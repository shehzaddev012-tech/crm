/**
 * Checklist workbook rows in, conflicts out. New rows become checklist items; a blank field in the CRM is filled from the
 * sheet; a field the sheet and the CRM disagree on is never overwritten either way, it becomes a conflict for the team.
 * Two rows of the same sheet that disagree are flagged the same way. (Pasted today; the Drive sync feeds the same path.)
 */
import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";

import * as audit from "../../common/audit";
import type { CurrentUser } from "../../core/deps";
import { HttpError } from "../../core/http";
import type { Db } from "../../db";
import { insert, patch } from "../../db/orm";
import { DD_STATUSES, ddItems, worksheetConflicts, type Contract, type DDItem, type WorksheetConflict } from "./schema";
import { createDdItem, updateDdItem } from "./service";

export const workbookRow = z.object({
  title: z.string().min(1).max(300),
  status: z.enum(DD_STATUSES).nullish(),
  due_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  description: z.string().max(4000).nullish(),
  suite: z.string().max(60).nullish(),
});
export const workbookIn = z.object({ source: z.string().min(1).max(80).default("Checklist workbook"), rows: z.array(workbookRow).min(1).max(2000) });
export const resolveIn = z.object({ resolution: z.enum(["crm", "sheet"]) });

type Row = z.infer<typeof workbookRow>;
const FIELDS = ["status", "due_on", "description"] as const;
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const keyOf = (title: string, suite?: string | null) => `${norm(title)}|${(suite ?? "").trim().toUpperCase()}`;
const val = (v: unknown) => (v === null || v === undefined || v === "" ? null : String(v).trim());

async function flag(db: Db, c: Contract, o: { item: DDItem | null; title: string; suite: string | null; field: string; crm: string | null; sheet: string | null; source: string }, actor: CurrentUser) {
  const open = await db
    .select()
    .from(worksheetConflicts)
    .where(and(eq(worksheetConflicts.contract_id, c.id), eq(worksheetConflicts.status, "open"), isNull(worksheetConflicts.deleted_at)));
  const same = open.find((x) => x.item_title === o.title && (x.suite ?? null) === o.suite && x.field === o.field && x.sheet_value === o.sheet && x.crm_value === o.crm);
  if (same) return false;
  await insert(db, worksheetConflicts, {
    contract_id: c.id, dd_item_id: o.item?.id ?? null, item_title: o.title, suite: o.suite, field: o.field,
    crm_value: o.crm, sheet_value: o.sheet, source: o.source, status: "open", created_by_id: actor.id, updated_by_id: actor.id,
  } as never);
  return true;
}

export async function importRows(db: Db, c: Contract, data: z.infer<typeof workbookIn>, actor: CurrentUser) {
  const out = { created: 0, filled: 0, unchanged: 0, conflicts: 0 };
  // Rows of the same sheet that disagree with each other.
  const seen = new Map<string, { row: Row; n: number }>();
  const unique: Row[] = [];
  data.rows.forEach((original, n) => {
    const row = { ...original };
    const k = keyOf(row.title, row.suite);
    const prev = seen.get(k);
    if (!prev) {
      seen.set(k, { row, n });
      unique.push(row);
      return;
    }
    for (const f of FIELDS) {
      const a = val(prev.row[f]), b = val(row[f]);
      if (a && b && a !== b) Object.assign(prev.row, { [`__conflict_${f}`]: `${a}||${b}||${prev.n + 2}||${n + 2}` });
    }
  });
  const items = await db.select().from(ddItems).where(and(eq(ddItems.contract_id, c.id), isNull(ddItems.deleted_at))).orderBy(asc(ddItems.sort_order));
  const byKey = new Map(items.map((i) => [keyOf(i.title, i.suite), i]));

  for (const row of unique) {
    const suite = val(row.suite)?.toUpperCase() ?? null;
    for (const f of FIELDS) {
      const marker = (row as Record<string, unknown>)[`__conflict_${f}`] as string | undefined;
      if (!marker) continue;
      const [a, b, ra, rb] = marker.split("||");
      if (await flag(db, c, { item: byKey.get(keyOf(row.title, suite)) ?? null, title: row.title, suite, field: f, crm: `${a} (row ${ra})`, sheet: `${b} (row ${rb})`, source: `${data.source}: two rows disagree` }, actor)) out.conflicts++;
    }
    const item = byKey.get(keyOf(row.title, suite));
    if (!item) {
      const created = await createDdItem(db, c, {
        title: row.title.trim(), suite, status: row.status ?? "not_started", due_on: row.due_on ?? null, description: row.description ?? null,
        category: "general", depends_on: [], source: "workbook",
      } as never, actor);
      byKey.set(keyOf(created.title, created.suite), created);
      out.created++;
      continue;
    }
    const fill: Record<string, unknown> = {};
    let changed = false;
    for (const f of FIELDS) {
      const sheet = val(row[f]);
      const crm = val(item[f]);
      if (!sheet || sheet === crm) continue;
      // "not_started" in the CRM is the default, not a decision: the sheet may move it on.
      if (!crm || (f === "status" && crm === "not_started")) {
        fill[f] = row[f];
        continue;
      }
      if (await flag(db, c, { item, title: item.title, suite: item.suite, field: f, crm, sheet, source: data.source }, actor)) out.conflicts++;
      changed = true;
    }
    if (Object.keys(fill).length) {
      await updateDdItem(db, item, fill as never, actor);
      out.filled++;
    } else if (!changed) out.unchanged++;
  }
  await audit.record(db, {
    actor, action: "dd_items.workbook_imported", entity_type: "contract", entity_id: c.id,
    summary: `${data.source}: ${out.created} new, ${out.filled} filled, ${out.conflicts} conflicts`, changes: out, ip_address: actor.ip_address,
  });
  await db.commit();
  return out;
}

export async function listConflicts(db: Db, contractId: string, status = "open") {
  return db
    .select()
    .from(worksheetConflicts)
    .where(and(eq(worksheetConflicts.contract_id, contractId), eq(worksheetConflicts.status, status), isNull(worksheetConflicts.deleted_at)))
    .orderBy(asc(worksheetConflicts.created_at));
}

export async function getConflict(db: Db, id: string): Promise<WorksheetConflict> {
  const [r] = await db.select().from(worksheetConflicts).where(and(eq(worksheetConflicts.id, id), isNull(worksheetConflicts.deleted_at)));
  if (!r) throw new HttpError(404, "Conflict not found");
  return r;
}

/** Keep the CRM value, or take the sheet's. Conflicts between two sheet rows are settled by editing the item itself. */
export async function resolve(db: Db, r: WorksheetConflict, resolution: "crm" | "sheet", actor: CurrentUser) {
  if (r.status !== "open") throw new HttpError(422, "This conflict is already settled");
  if (resolution === "sheet") {
    if (!r.dd_item_id || / \(row \d+\)$/.test(r.sheet_value ?? "")) throw new HttpError(422, "Two sheet rows disagree: fix the item directly, then mark it settled with Keep");
    const [item] = await db.select().from(ddItems).where(eq(ddItems.id, r.dd_item_id));
    if (!item) throw new HttpError(404, "Checklist item not found");
    await updateDdItem(db, item, { [r.field]: r.sheet_value } as never, actor);
  }
  await patch(db, worksheetConflicts, r, { status: "resolved", resolution, resolved_at: new Date(), resolved_by_id: actor.id, updated_by_id: actor.id } as never);
  await audit.record(db, {
    actor, action: "worksheet_conflict.resolved", entity_type: "contract", entity_id: r.contract_id,
    summary: `${r.item_title}${r.suite ? ` (Suite ${r.suite})` : ""} ${r.field}: kept ${resolution === "crm" ? "CRM" : "sheet"} value`, ip_address: actor.ip_address,
  });
  await db.commit();
  return r;
}
