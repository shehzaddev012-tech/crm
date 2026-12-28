/**
 * Attachment matching: work out which deal, checklist item, suite and period a file belongs to from its name, title and
 * text. Confident answers are proposed; anything unclear comes back as a question for a person instead of a guess.
 */
import { and, eq, inArray, isNull, ne } from "drizzle-orm";

import * as audit from "../../common/audit";
import type { CurrentUser } from "../../core/deps";
import { HttpError } from "../../core/http";
import type { Db } from "../../db";
import { patch } from "../../db/orm";
import { contracts, ddItems } from "../contracts/schema";
import { spaces } from "../parcels/schema";
import { opportunities } from "../pipeline/schema";
import { properties } from "../properties/schema";
import { documentLinks, documents, type Document } from "./schema";
import { link } from "./service";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const PERIODIC = new Set(["tax", "insurance", "debt", "estoppel"]);
const STOP = new Set(["the", "and", "of", "for", "a", "to", "in", "on", "pdf", "doc", "docx", "copy", "final", "signed", "scan", "v1", "v2", "draft"]);

/** "Suite 104", "Ste. 104", "Unit B2", "#104" -> "104" / "B2". */
export function findSuite(text: string): string | null {
  const m = text.match(/\b(?:suite|ste\.?|unit|space|spc)\s*#?\s*([a-z]?\d{1,5}[a-z]?)\b/i) ?? text.match(/(?:^|\s)#\s?([a-z]?\d{1,5}[a-z]?)\b/i);
  return m ? m[1].toUpperCase() : null;
}

/** "Q1 2026" -> "2026-Q1"; "March 2026", "Mar-26", "03/2026", "2026-03" -> "2026-03"; "FY2025", "2025" -> "2025". */
export function findPeriod(text: string): string | null {
  const t = text.toLowerCase();
  let m = t.match(/\bq([1-4])[\s\-_]*(20\d{2})\b/) ?? t.match(/\b(20\d{2})[\s\-_]*q([1-4])\b/);
  if (m) return /^20/.test(m[1]) ? `${m[1]}-Q${m[2]}` : `${m[2]}-Q${m[1]}`;
  m = t.match(new RegExp(`\\b(${MONTHS.join("|")})[a-z]*[\\s\\-_.,']*(20\\d{2}|\\d{2})\\b`));
  if (m) return `${m[2].length === 2 ? `20${m[2]}` : m[2]}-${String(MONTHS.indexOf(m[1]) + 1).padStart(2, "0")}`;
  m = t.match(/\b(20\d{2})[\-_.](0[1-9]|1[0-2])\b/) ?? null;
  if (m) return `${m[1]}-${m[2]}`;
  m = t.match(/\b(0?[1-9]|1[0-2])[\/\-_.](20\d{2})\b/);
  if (m) return `${m[2]}-${m[1].padStart(2, "0")}`;
  m = t.match(/\b(?:fy\s?)?(20\d{2})\b/);
  return m ? m[1] : null;
}

const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)));
function overlap(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const w of b) if (a.has(w)) n++;
  return n / b.size;
}

interface Option { id: string; label: string; score?: number }

export async function suggest(db: Db, d: Document) {
  const text = [d.filename, d.title, d.description, (d.text_content ?? "").slice(0, 4000)].filter(Boolean).join(" \n ");
  const lower = text.toLowerCase();
  const questions: string[] = [];
  const root = d.parent_document_id ?? d.id;
  const links = await db.select().from(documentLinks).where(eq(documentLinks.document_id, root));

  // Property: an existing link wins; otherwise a name or street address found in the file.
  const linked = links.filter((l) => l.entity_type === "property").map((l) => l.entity_id);
  let props: Option[] = [];
  if (linked.length) {
    const rows = await db.select({ id: properties.id, n: properties.name, a: properties.address_line, c: properties.city }).from(properties).where(inArray(properties.id, linked));
    props = rows.map((p) => ({ id: p.id, label: [p.n || p.a, p.c].filter(Boolean).join(", "), score: 1 }));
  } else {
    const all = await db.select({ id: properties.id, n: properties.name, a: properties.address_line, c: properties.city }).from(properties).where(isNull(properties.deleted_at));
    for (const p of all) {
      const street = p.a?.toLowerCase().replace(/\s+/g, " ").trim();
      const hitAddr = !!street && street.length > 5 && lower.includes(street);
      const hitName = !!p.n && p.n.length > 3 && lower.includes(p.n.toLowerCase());
      if (hitAddr || hitName) props.push({ id: p.id, label: [p.n || p.a, p.c].filter(Boolean).join(", "), score: hitAddr ? 1 : 0.8 });
    }
    props.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  }
  if (!props.length) questions.push("Which property is this file for?");
  else if (props.length > 1 && props[0].score === props[1].score) questions.push(`It mentions ${props.length} properties: which one is it for?`);
  const property = props.length === 1 || (props.length > 1 && props[0].score !== props[1].score) ? props[0] : null;

  // Deal and checklist items on that property.
  let deals: Option[] = [];
  let items: Option[] = [];
  let suites: string[] = [];
  if (property) {
    const os = await db.select({ id: opportunities.id, t: opportunities.title, s: opportunities.stage }).from(opportunities)
      .where(and(eq(opportunities.property_id, property.id), isNull(opportunities.deleted_at), ne(opportunities.stage, "dead")));
    deals = os.map((o) => ({ id: o.id, label: `${o.t} (${o.s.replace(/_/g, " ")})` }));
    if (deals.length > 1) questions.push("The property has more than one open deal: which one is this for?");
    const cs = await db.select({ id: contracts.id }).from(contracts).where(and(eq(contracts.property_id, property.id), isNull(contracts.deleted_at)));
    const sp = await db.select({ suite: spaces.suite }).from(spaces).where(and(eq(spaces.property_id, property.id), isNull(spaces.deleted_at)));
    suites = sp.map((s) => s.suite);
    if (cs.length) {
      const rows = await db.select().from(ddItems).where(and(inArray(ddItems.contract_id, cs.map((c) => c.id)), isNull(ddItems.deleted_at)));
      const w = words(`${d.filename} ${d.title} ${d.doc_class.replace(/_/g, " ")}`);
      items = rows
        .map((i) => ({ id: i.id, label: i.suite ? `${i.title} (Suite ${i.suite})` : i.title, score: overlap(w, words(i.title)), suite: i.suite, taken: !!i.document_id }))
        .filter((i) => i.score >= 0.5)
        .sort((a, b) => b.score - a.score);
    }
  }

  const suite = d.suite ?? findSuite(text);
  if (suite && suites.length && !suites.map((s) => s.toUpperCase()).includes(suite)) questions.push(`It says suite ${suite}, which isn't one of the property's suites: which suite is it?`);
  // With a suite, prefer the checklist item for that suite.
  if (suite) items.sort((a, b) => Number((b as { suite?: string | null }).suite?.toUpperCase() === suite) - Number((a as { suite?: string | null }).suite?.toUpperCase() === suite) || (b.score ?? 0) - (a.score ?? 0));
  const perSuite = items.length > 1 && items.some((i) => (i as { suite?: string | null }).suite);
  if (perSuite && !suite) questions.push("This document is tracked per suite: which suite is it for?");
  else if (items.length > 1 && items[0].score === items[1].score && !suite) questions.push("More than one checklist item fits: which one does it complete?");

  const period = d.period ?? findPeriod(text);
  if (!period && PERIODIC.has(d.doc_class)) questions.push("Which period does it cover (month, quarter or year)?");

  return {
    property, property_options: props,
    deal: deals.length === 1 ? deals[0] : null, deal_options: deals,
    checklist_item: items.length && !questions.some((q) => /checklist|suite/.test(q)) ? items[0] : null, checklist_options: items,
    suite, suites, period,
    questions,
    confident: questions.length === 0,
  };
}

export async function apply(
  db: Db, d: Document,
  data: { property_id?: string | null; opportunity_id?: string | null; dd_item_id?: string | null; suite?: string | null; period?: string | null },
  actor: CurrentUser,
) {
  if (data.property_id) await link(db, d.id, "property", data.property_id, actor);
  if (data.opportunity_id) await link(db, d.id, "opportunity", data.opportunity_id, actor);
  if (data.dd_item_id) {
    const [item] = await db.select().from(ddItems).where(and(eq(ddItems.id, data.dd_item_id), isNull(ddItems.deleted_at)));
    if (!item) throw new HttpError(404, "Checklist item not found");
    if (item.document_id && item.document_id !== d.id) throw new HttpError(409, "That checklist item already has a file. Open it to replace the file.");
    await patch(db, ddItems, item, { document_id: d.id, suite: item.suite ?? data.suite ?? null, updated_by_id: actor.id } as never);
    await link(db, d.id, "dd_item", item.id, actor);
  }
  const values: Record<string, unknown> = {};
  if (data.suite !== undefined) values.suite = data.suite?.trim().toUpperCase() || null;
  if (data.period !== undefined) values.period = data.period?.trim() || null;
  const changes = audit.diff(d, values);
  if (Object.keys(changes).length) await patch(db, documents, d, { ...values, updated_by_id: actor.id } as never);
  await audit.record(db, {
    actor, action: "document.matched", entity_type: "document", entity_id: d.id, summary: d.title,
    changes: { ...changes, property_id: data.property_id, opportunity_id: data.opportunity_id, dd_item_id: data.dd_item_id }, ip_address: actor.ip_address,
  });
  await db.commit();
  return suggest(db, d);
}
