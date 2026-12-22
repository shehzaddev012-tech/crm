/**
 * Status per property, document and suite. A document needed from every suite (estoppels, SNDAs, or any checklist item
 * split by suite) stays open until each suite's copy is in: 8 of 9 estoppels received leaves one suite open.
 */
import { and, asc, eq, inArray, isNull } from "drizzle-orm";

import * as audit from "../../common/audit";
import type { CurrentUser } from "../../core/deps";
import { HttpError } from "../../core/http";
import type { Db } from "../../db";
import { insert, patch } from "../../db/orm";
import { leases } from "../leases/schema";
import { spaces } from "../parcels/schema";
import { DD_DONE, ddItems, estoppels, type Contract, type DDItem } from "./schema";

const ESTOPPEL_DONE = new Set(["received", "approved", "waived"]);
const key = (t: string) => t.trim().toLowerCase().replace(/\s+/g, " ");

interface Part { id: string; suite: string | null; tenant: string | null; status: string; done: boolean }
interface DocStatus { document: string; source: "checklist" | "estoppel" | "snda"; total: number; done: number; complete: boolean; open: Part[]; parts: Part[] }

export async function documentStatus(db: Db, c: Contract) {
  const items = await db.select().from(ddItems).where(and(eq(ddItems.contract_id, c.id), isNull(ddItems.deleted_at))).orderBy(asc(ddItems.sort_order));
  const groups = new Map<string, DocStatus>();
  for (const i of items) {
    const k = `checklist:${key(i.title)}`;
    const g = groups.get(k) ?? { document: i.title, source: "checklist" as const, total: 0, done: 0, complete: false, open: [], parts: [] };
    const done = (DD_DONE as readonly string[]).includes(i.status);
    g.parts.push({ id: i.id, suite: i.suite, tenant: null, status: i.status, done });
    groups.set(k, g);
  }
  const es = await db.select().from(estoppels).where(and(eq(estoppels.contract_id, c.id), isNull(estoppels.deleted_at)));
  const leaseIds = es.map((e) => e.lease_id).filter((x): x is string => !!x);
  const suiteOf = new Map<string, string>();
  if (leaseIds.length) {
    const rows = await db.select({ id: leases.id, suite: spaces.suite }).from(leases).leftJoin(spaces, eq(spaces.id, leases.space_id)).where(inArray(leases.id, leaseIds));
    for (const r of rows) if (r.suite) suiteOf.set(r.id, r.suite);
  }
  for (const e of es) {
    const src = e.kind === "snda" ? "snda" : "estoppel";
    const k = `${src}`;
    const g = groups.get(k) ?? { document: src === "snda" ? "SNDA" : "Estoppel", source: src, total: 0, done: 0, complete: false, open: [], parts: [] };
    g.parts.push({ id: e.id, suite: e.lease_id ? suiteOf.get(e.lease_id) ?? null : null, tenant: e.tenant_name, status: e.status, done: ESTOPPEL_DONE.has(e.status) });
    groups.set(k, g);
  }
  const documents = [...groups.values()].map((g) => {
    g.total = g.parts.length;
    g.done = g.parts.filter((p) => p.done).length;
    g.complete = g.done === g.total;
    g.open = g.parts.filter((p) => !p.done);
    return g;
  });
  // Per-suite documents first (they are the ones that leave a suite open), then by what is still open.
  documents.sort((a, b) => Number(b.total > 1) - Number(a.total > 1) || Number(a.complete) - Number(b.complete) || a.document.localeCompare(b.document));
  const openSuites = new Map<string, string[]>();
  for (const d of documents) for (const p of d.open) {
    const s = p.suite ?? p.tenant;
    if (!s || d.total < 2) continue;
    openSuites.set(s, [...(openSuites.get(s) ?? []), d.document]);
  }
  return {
    property_id: c.property_id,
    documents,
    complete: documents.filter((d) => d.complete).length,
    total: documents.length,
    open_suites: [...openSuites.entries()].map(([suite, docs]) => ({ suite, documents: docs })),
  };
}

/** Turn one checklist item into one item per suite. The item keeps the first suite; the others get a copy each. */
export async function splitBySuite(db: Db, c: Contract, item: DDItem, suites: string[] | undefined, actor: CurrentUser) {
  if (item.contract_id !== c.id) throw new HttpError(404, "Checklist item not found");
  let list = (suites ?? []).map((s) => s.trim()).filter(Boolean);
  if (!list.length && c.property_id) {
    const rows = await db.select({ suite: spaces.suite }).from(spaces).where(and(eq(spaces.property_id, c.property_id), isNull(spaces.deleted_at))).orderBy(asc(spaces.suite));
    list = rows.map((r) => r.suite);
  }
  list = [...new Set(list)];
  if (list.length < 2) throw new HttpError(422, "Give at least two suites (or add the property's suites first)");
  const existing = await db
    .select({ suite: ddItems.suite, title: ddItems.title })
    .from(ddItems)
    .where(and(eq(ddItems.contract_id, c.id), isNull(ddItems.deleted_at)));
  const have = new Set(existing.filter((e) => key(e.title) === key(item.title) && e.suite).map((e) => e.suite!.toLowerCase()));
  const todo = list.filter((s) => !have.has(s.toLowerCase()));
  if (!item.suite && todo.length) {
    await patch(db, ddItems, item, { suite: todo.shift()!, updated_by_id: actor.id } as never);
  }
  const { id: _i, created_at: _c, updated_at: _u, suite: _s, completed_at: _ca, completed_by_id: _cb, status: _st, ...base } = item;
  for (const suite of todo) {
    await insert(db, ddItems, { ...base, suite, status: "not_started", depends_on: [], created_by_id: actor.id, updated_by_id: actor.id } as never);
  }
  await audit.record(db, {
    actor, action: "dd_item.split_by_suite", entity_type: "dd_item", entity_id: item.id, summary: `${item.title} split across ${list.length} suites`,
    ip_address: actor.ip_address,
  });
  await db.commit();
  return documentStatus(db, c);
}
