/**
 * Closing (spec 17).
 *
 * A closing cannot complete until every blocking checklist item is satisfied and the current wire instructions
 * passed an independent callback (phone number sourced separately from the instructions). Completion writes an
 * immutable transaction snapshot and marks the deal closed.
 */
import { createHash } from "node:crypto";

import { and, asc, desc, eq, inArray, isNull, notInArray, sql, type SQL } from "drizzle-orm";

import * as audit from "../../common/audit";
import { toJsonable } from "../../common/audit";
import { applySearch, inFilter } from "../../common/query";
import type { CurrentUser } from "../../core/deps";
import * as events from "../../core/events";
import { HttpError } from "../../core/http";
import type { Db } from "../../db";
import { get as dbGet, insert, insertMany, patch, raw } from "../../db/orm";
import { users } from "../auth/schema";
import { opportunities } from "../pipeline/schema";
import { properties } from "../properties/schema";
import {
  CHECKLIST_TEMPLATE,
  SATISFIED_STATUSES,
  closingChecklistItems,
  closingSnapshots,
  closings,
  wireVerifications,
  type Closing,
  type ClosingChecklistItem,
  type WireVerification,
} from "./schema";
import type {
  Blocker,
  CallbackIn,
  ChecklistItemIn,
  ChecklistItemUpdate,
  ClosingCreate,
  ClosingUpdate,
  CompleteIn,
  SourcesUsesIn,
  WireIn,
} from "./schemas";

export const ENTITY = "closing";
const DEBT_KINDS = ["senior_debt", "mezzanine", "seller_financing"];

// Sibling services are loaded lazily (the Python imported them inside functions to avoid import cycles).
const tasksService = () => import("../tasks/service");
const pipelineService = () => import("../pipeline/service");

const r2 = (v: number): number => Math.round(v * 100) / 100;
const fmt0 = (v: number): string => Math.round(v).toLocaleString("en-US");
const today = (): string => new Date().toISOString().slice(0, 10);
const actorId = (actor: { id?: string | null } | null | undefined): string | null => actor?.id ?? null;
const stripUndefined = (o: Record<string, any>): Record<string, any> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const pick = (row: Record<string, any>, keys: readonly string[]) => Object.fromEntries(keys.map((k) => [k, row[k]]));

// ----------------------------------------------------------------------------- lookups

export async function get(db: Db, closing_id: string): Promise<Closing> {
  const c = await dbGet(db, closings, closing_id);
  if (!c || c.deleted_at) throw new HttpError(404, "Closing not found");
  return c;
}

export async function getItem(db: Db, item_id: string): Promise<ClosingChecklistItem> {
  const i = await dbGet(db, closingChecklistItems, item_id);
  if (!i || i.deleted_at) throw new HttpError(404, "Checklist item not found");
  return i;
}

export async function getWire(db: Db, wire_id: string): Promise<WireVerification> {
  const w = await dbGet(db, wireVerifications, wire_id);
  if (!w || w.deleted_at) throw new HttpError(404, "Wire instructions not found");
  return w;
}

async function opportunity(db: Db, opportunity_id: string) {
  const opp = await dbGet(db, opportunities, opportunity_id);
  if (!opp || opp.deleted_at) throw new HttpError(404, "Opportunity not found");
  return opp;
}

async function acceptedOffer(db: Db, opportunity_id: string): Promise<Record<string, any> | null> {
  let offers: any;
  try {
    offers = (await import("../offers/schema")).offers;
  } catch {
    return null;
  }
  const [row] = await db
    .select()
    .from(offers)
    .where(and(eq(offers.opportunity_id, opportunity_id), eq(offers.status, "accepted"), isNull(offers.deleted_at)))
    .orderBy(sql`${offers.responded_at} desc nulls last`)
    .limit(1);
  return (row as Record<string, any>) ?? null;
}

/** Column names of an optional table owned by another module, or null when the table does not exist. */
async function tableColumns(db: Db, name: string): Promise<Set<string> | null> {
  const rows = await raw<{ column_name: string }>(
    db,
    sql`select column_name from information_schema.columns where table_schema = current_schema() and table_name = ${name}`,
  );
  return rows.length ? new Set(rows.map((r) => r.column_name)) : null;
}

/** Approved underwriting (shared `uw_models` contract), read without depending on the module's classes. */
async function uwModelRow(db: Db, model_id: string | null | undefined): Promise<Record<string, any> | null> {
  if (!model_id || !(await tableColumns(db, "uw_models"))) return null;
  const rows = await raw(db, sql`select * from uw_models where id = ${model_id} limit 1`);
  return rows[0] ?? null;
}

function requireOpen(c: Closing): void {
  if (c.status !== "open") {
    throw new HttpError(409, `Closing is ${c.status}; the final transaction record cannot be changed`);
  }
}

// ----------------------------------------------------------------------------- creation

function templateRow(c: Closing, t: (typeof CHECKLIST_TEMPLATE)[number], n: number, by: string | null) {
  return {
    closing_id: c.id, template_key: t.key, category: t.category, title: t.title, is_blocking: t.blocking,
    status: "open", owner_id: c.coordinator_id, due_on: t.blocking ? c.scheduled_closing_on : null, sort_order: n,
    created_by_id: by, updated_by_id: by,
  };
}

/** Idempotent per opportunity. Seeds the checklist from the template. Does not commit. */
export async function ensureClosing(
  db: Db,
  opportunity_id: string,
  actor: CurrentUser | null | undefined,
  opts: { scheduled_closing_on?: string | null; coordinator_id?: string | null; manager_id?: string | null } = {},
): Promise<[Closing, boolean]> {
  const [existing] = await db
    .select()
    .from(closings)
    .where(and(eq(closings.opportunity_id, opportunity_id), isNull(closings.deleted_at)))
    .limit(1);
  if (existing) return [existing, false];
  const opp = await opportunity(db, opportunity_id);
  const offer = await acceptedOffer(db, opportunity_id);
  const price: number | null = offer ? Number(offer.price) : (opp.closed_price || opp.offer_price || null);
  const by = actorId(actor);
  const c = await insert(db, closings, {
    opportunity_id: opp.id, property_id: opp.property_id, offer_id: offer ? offer.id : null,
    uw_model_id: offer ? offer.uw_model_id : null, status: "open",
    coordinator_id: opts.coordinator_id || opp.owner_id, manager_id: opts.manager_id ?? null,
    scheduled_closing_on: opts.scheduled_closing_on || opp.closing_date, purchase_price: price,
    sources: [],
    uses: price ? [{ label: "Purchase price", kind: "purchase_price", amount: Number(price), capitalized: true }] : [],
    total_sources: 0.0, total_uses: price ? Number(price) : null, capital_structure: {},
    created_by_id: by, updated_by_id: by,
  } as never);
  await insertMany(db, closingChecklistItems, CHECKLIST_TEMPLATE.map((t, n) => templateRow(c, t, n, by)) as never);
  await audit.record(db, {
    actor, action: "closing.created", entity_type: ENTITY, entity_id: c.id, summary: opp.title,
    changes: { opportunity_id: opp.id, offer_id: offer ? offer.id : null }, ip_address: actor?.ip_address ?? null,
  });
  return [c, true];
}

export async function create(db: Db, data: ClosingCreate, actor: CurrentUser): Promise<Closing> {
  const opp = await opportunity(db, data.opportunity_id);
  if (opp.stage === "dead" || opp.stage === "nurture") throw new HttpError(409, `Opportunity is ${opp.stage}`);
  const [c, created] = await ensureClosing(db, opp.id, actor, {
    scheduled_closing_on: data.scheduled_closing_on, coordinator_id: data.coordinator_id, manager_id: data.manager_id,
  });
  if (!created) throw new HttpError(409, { message: "This opportunity already has a closing", closing_id: c.id });
  await db.commit();
  return c;
}

export async function applyTemplate(db: Db, c: Closing, actor: CurrentUser): Promise<number> {
  requireOpen(c);
  const have = new Set(
    (
      await db
        .select({ k: closingChecklistItems.template_key })
        .from(closingChecklistItems)
        .where(and(eq(closingChecklistItems.closing_id, c.id), isNull(closingChecklistItems.deleted_at)))
    ).map((r) => r.k),
  );
  const rows = CHECKLIST_TEMPLATE.map((t, n) => [t, n] as const)
    .filter(([t]) => !have.has(t.key))
    .map(([t, n]) => templateRow(c, t, n, actor.id));
  await insertMany(db, closingChecklistItems, rows as never);
  if (rows.length) {
    await audit.record(db, {
      actor, action: "closing.template_applied", entity_type: ENTITY, entity_id: c.id,
      summary: `${rows.length} checklist items added`, ip_address: actor.ip_address,
    });
  }
  await db.commit();
  return rows.length;
}

export async function update(db: Db, c: Closing, data: ClosingUpdate, actor: CurrentUser): Promise<Closing> {
  const values = stripUndefined(data);
  if (c.status !== "open") {
    // After completion only the narrative carry-forward fields may be annotated; economics are frozen.
    if (Object.keys(values).some((k) => k !== "notes")) {
      throw new HttpError(409, "Completed closings are frozen; only notes can change");
    }
  }
  const changes = audit.diff(c, values);
  if (!Object.keys(changes).length) return c;
  await patch(db, closings, c, { ...values, updated_by_id: actor.id } as never);
  await audit.record(db, {
    actor, action: "closing.updated", entity_type: ENTITY, entity_id: c.id, changes, ip_address: actor.ip_address,
  });
  await db.commit();
  return c;
}

// ----------------------------------------------------------------------------- checklist

const ITEM_OUT = [
  "id", "closing_id", "template_key", "category", "title", "owner_id", "due_on", "status", "is_blocking",
  "document_id", "notes", "waived_reason", "completed_at", "completed_by_id", "sort_order", "updated_at",
] as const;

export async function items(db: Db, c: Closing): Promise<Record<string, any>[]> {
  const t = closingChecklistItems;
  const rows = await db
    .select()
    .from(t)
    .where(and(eq(t.closing_id, c.id), isNull(t.deleted_at)))
    .orderBy(asc(t.sort_order), asc(t.created_at));
  const names = await userNames(db, rows.map((i) => i.owner_id));
  const now = today();
  return rows.map((i) => ({
    ...pick(i, ITEM_OUT),
    owner_name: i.owner_id ? (names[i.owner_id] ?? null) : null,
    overdue: Boolean(i.due_on && i.due_on < now && !SATISFIED_STATUSES.includes(i.status)),
  }));
}

export async function addItem(db: Db, c: Closing, data: ChecklistItemIn, actor: CurrentUser): Promise<ClosingChecklistItem> {
  requireOpen(c);
  const t = closingChecklistItems;
  const [{ n }] = await db
    .select({ n: sql<number>`coalesce(max(${t.sort_order}), 0)::int` })
    .from(t)
    .where(eq(t.closing_id, c.id));
  const i = await insert(db, t, {
    ...data, closing_id: c.id, status: "open", sort_order: Number(n || 0) + 1,
    created_by_id: actor.id, updated_by_id: actor.id,
  } as never);
  await audit.record(db, {
    actor, action: "closing.item_added", entity_type: ENTITY, entity_id: c.id, summary: i.title,
    changes: { item_id: i.id, is_blocking: i.is_blocking }, ip_address: actor.ip_address,
  });
  await db.commit();
  return i;
}

export async function updateItem(
  db: Db,
  i: ClosingChecklistItem,
  data: ChecklistItemUpdate,
  actor: CurrentUser,
): Promise<ClosingChecklistItem> {
  const c = await get(db, i.closing_id);
  requireOpen(c);
  const values = stripUndefined(data);
  if ("title" in values && !values.title) delete values.title;
  if ("category" in values && values.category === null) delete values.category;
  if ("is_blocking" in values && values.is_blocking === null) delete values.is_blocking;
  if ("status" in values && values.status === null) delete values.status;
  const isBlocking: boolean = "is_blocking" in values ? values.is_blocking : i.is_blocking;
  const newStatus: string = "status" in values ? values.status : i.status;

  // Blocking control is enforced here, not in the UI.
  if (i.is_blocking && values.is_blocking === false && !actor.can("closing", "approve")) {
    throw new HttpError(403, "Removing the blocking flag requires closing approval");
  }
  if ((newStatus === "waived" || newStatus === "not_applicable") && newStatus !== i.status) {
    const reason = values.waived_reason || i.waived_reason;
    if (!(reason && reason.trim())) {
      throw new HttpError(422, "A reason is required to waive or mark an item not applicable");
    }
    if (isBlocking && !actor.can("closing", "approve")) {
      throw new HttpError(403, "Waiving a blocking item requires closing approval");
    }
  }

  const changes = audit.diff(i, values);
  if (!Object.keys(changes).length) return i;
  const set: Record<string, any> = { ...values };
  if ("status" in changes) {
    if (SATISFIED_STATUSES.includes(newStatus)) {
      set.completed_at = new Date();
      set.completed_by_id = actor.id;
    } else {
      set.completed_at = null;
      set.completed_by_id = null;
    }
  }
  set.updated_by_id = actor.id;
  await patch(db, closingChecklistItems, i, set as never);
  await audit.record(db, {
    actor, action: "closing.item_updated", entity_type: ENTITY, entity_id: c.id, summary: i.title,
    changes: { ...changes, item_id: i.id }, ip_address: actor.ip_address,
  });
  await db.commit();
  return i;
}

export async function deleteItem(db: Db, i: ClosingChecklistItem, actor: CurrentUser): Promise<void> {
  const c = await get(db, i.closing_id);
  requireOpen(c);
  if (i.is_blocking && !actor.can("closing", "approve")) {
    throw new HttpError(403, "Removing a blocking item requires closing approval");
  }
  await patch(db, closingChecklistItems, i, { deleted_at: new Date(), updated_by_id: actor.id });
  await audit.record(db, {
    actor, action: "closing.item_removed", entity_type: ENTITY, entity_id: c.id, summary: i.title,
    changes: { item_id: i.id, is_blocking: i.is_blocking }, ip_address: actor.ip_address,
  });
  await db.commit();
}

// ----------------------------------------------------------------------------- wire verification

const normSource = (s: string | null | undefined): string => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const digits = (s: string | null | undefined): string => (s ?? "").replace(/\D/g, "").slice(-10);

export function mask(account: string): string {
  return "•".repeat(Math.max(0, Math.min(account.length - 4, 8))) + account.slice(-4);
}

const WIRE_OUT = [
  "id", "closing_id", "is_current", "beneficiary_name", "bank_name", "routing_number", "account_number", "amount",
  "instruction_source", "instruction_received_from", "instruction_contact_phone", "received_at", "callback_phone",
  "callback_phone_source", "callback_contact_name", "verified_by_id", "verified_by_name", "verified_at", "result",
  "result_notes", "created_at", "created_by_id",
] as const;

export function wireOut(w: WireVerification, actor: CurrentUser): Record<string, any> {
  const out = pick(w, WIRE_OUT);
  if (!actor.can("closing", "view_sensitive")) out.account_number = mask(w.account_number);
  return out;
}

export async function currentWire(db: Db, closing_id: string): Promise<WireVerification | null> {
  const t = wireVerifications;
  const [w] = await db
    .select()
    .from(t)
    .where(and(eq(t.closing_id, closing_id), eq(t.is_current, true), isNull(t.deleted_at)))
    .orderBy(desc(t.created_at))
    .limit(1);
  return w ?? null;
}

/** New instructions always supersede the previous set and must be verified again from scratch. */
export async function addWire(db: Db, c: Closing, data: WireIn, actor: CurrentUser): Promise<WireVerification> {
  requireOpen(c);
  const previous = await currentWire(db, c.id);
  if (previous) {
    const set: Record<string, any> = { is_current: false, updated_by_id: actor.id };
    if (previous.result === "pending" || previous.result === "passed") set.result = "superseded";
    await patch(db, wireVerifications, previous, set as never);
  }
  const { received_at, ...rest } = data;
  const w = await insert(db, wireVerifications, {
    ...rest, received_at: received_at ?? new Date(), closing_id: c.id, is_current: true, result: "pending",
    created_by_id: actor.id, updated_by_id: actor.id,
  } as never);
  await audit.record(db, {
    actor, action: "closing.wire_instructions_recorded", entity_type: ENTITY, entity_id: c.id,
    summary: `${data.bank_name} ····${data.account_number.slice(-4)}`,
    changes: { wire_id: w.id, instruction_source: data.instruction_source, superseded: previous ? previous.id : null },
    ip_address: actor.ip_address,
  });
  if (previous) {
    const { raiseAlert } = await tasksService();
    await raiseAlert(db, {
      title: "Wire instructions changed", severity: "high", owner_id: c.coordinator_id,
      reason: "New wire instructions replaced a previous set. Changed instructions are a common fraud " +
        "pattern: verify by independent callback before funding.",
      related_type: "closing", related_id: c.id, related_label: "Closing wire", rule_key: "closing.wire_changed",
      idempotency_key: `closing-wire-changed:${w.id}`,
    });
  }
  await db.commit();
  return w;
}

export async function recordCallback(
  db: Db,
  w: WireVerification,
  data: CallbackIn,
  actor: CurrentUser,
): Promise<WireVerification> {
  const c = await get(db, w.closing_id);
  requireOpen(c);
  if (!w.is_current) throw new HttpError(409, "These instructions were superseded; verify the current set");
  if (w.result !== "pending") {
    throw new HttpError(409, `Callback already recorded (${w.result}). Record new instructions to verify again.`);
  }
  const srcA = normSource(data.callback_phone_source);
  const srcB = normSource(w.instruction_source);
  if (!srcA || srcA === srcB || srcB.includes(srcA) || srcA.includes(srcB)) {
    throw new HttpError(422, "The callback number must come from a source independent of the wire instructions");
  }
  if (w.instruction_contact_phone && digits(data.callback_phone) === digits(w.instruction_contact_phone)) {
    throw new HttpError(422, "The callback number must not be the phone number provided with the wire instructions");
  }
  await patch(db, wireVerifications, w, {
    callback_phone: data.callback_phone, callback_phone_source: data.callback_phone_source,
    callback_contact_name: data.callback_contact_name, result: data.result, result_notes: data.result_notes,
    verified_by_id: actor.id, verified_by_name: actor.full_name, verified_at: data.verified_at ?? new Date(),
    updated_by_id: actor.id,
  });
  await audit.record(db, {
    actor, action: `closing.wire_callback_${data.result}`, entity_type: ENTITY, entity_id: c.id,
    summary: `Callback to ${data.callback_contact_name} (${data.callback_phone_source})`,
    changes: { wire_id: w.id, result: data.result, callback_phone_source: data.callback_phone_source },
    ip_address: actor.ip_address,
  });
  if (data.result === "failed") {
    const { raiseAlert } = await tasksService();
    await raiseAlert(db, {
      title: "Wire verification failed — do not send funds", severity: "critical", owner_id: c.coordinator_id,
      reason: data.result_notes || "Independent callback did not confirm the wire instructions",
      related_type: "closing", related_id: c.id, related_label: "Closing wire", rule_key: "closing.wire_failed",
      idempotency_key: `closing-wire-failed:${w.id}`,
    });
  }
  await db.commit();
  return w;
}

// ----------------------------------------------------------------------------- sources & uses

export function capitalStructure(sources: Array<{ kind: string; amount: number }>, purchase_price: number | null | undefined) {
  const byKind: Record<string, number> = {};
  for (const s of sources) byKind[s.kind] = (byKind[s.kind] ?? 0) + Number(s.amount);
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const debt = sum(Object.entries(byKind).filter(([k]) => DEBT_KINDS.includes(k)).map(([, v]) => v));
  const equity = byKind.equity ?? 0;
  const total = sum(Object.values(byKind));
  return {
    equity: r2(equity), debt: r2(debt), total: r2(total), by_kind: byKind,
    ltv_pct: purchase_price ? r2((debt / purchase_price) * 100) : null,
    equity_pct: total ? r2((equity / total) * 100) : null,
  };
}

export async function setSourcesUses(db: Db, c: Closing, data: SourcesUsesIn, actor: CurrentUser): Promise<Closing> {
  requireOpen(c);
  const sources = data.sources.map((s) => ({ label: s.label, kind: s.kind, amount: s.amount }));
  const uses = data.uses.map((u) => ({ label: u.label, kind: u.kind, amount: u.amount, capitalized: u.capitalized }));
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const pp = sum(uses.filter((u) => u.kind === "purchase_price").map((u) => u.amount));
  const values: Record<string, any> = {
    sources, uses,
    total_sources: r2(sum(sources.map((s) => s.amount))),
    total_uses: r2(sum(uses.map((u) => u.amount))),
    basis: r2(sum(uses.filter((u) => u.capitalized).map((u) => u.amount))),
    purchase_price: pp ? pp : c.purchase_price,
  };
  values.capital_structure = capitalStructure(sources, values.purchase_price);
  const changes = audit.diff(c, values);
  if (!Object.keys(changes).length) return c;
  await patch(db, closings, c, { ...values, updated_by_id: actor.id } as never);
  await audit.record(db, {
    actor, action: "closing.sources_uses_updated", entity_type: ENTITY, entity_id: c.id,
    summary: `Sources $${fmt0(values.total_sources)} / uses $${fmt0(values.total_uses)}`, changes,
    ip_address: actor.ip_address,
  });
  await db.commit();
  return c;
}

// ----------------------------------------------------------------------------- readiness

const blocker = (key: string, label: string, detail: string | null = null): Blocker => ({ key, label, detail });

export async function blockers(_db: Db, c: Closing): Promise<Blocker[]> {
  return c.status === "open" ? [] : [blocker("status", `Closing is ${c.status}`)];
}

// ----------------------------------------------------------------------------- list / out

export interface ClosingFilters {
  /** Record limit for the person asking (common/access). */
  scope?: SQL;
  q?: string;
  status?: string[];
  coordinator_id?: string[];
  manager_id?: string[];
  opportunity_id?: string;
  property_id?: string;
  asset_pending?: boolean;
  scheduled_from?: string;
  scheduled_to?: string;
}

/** WHERE clause over `closings JOIN opportunities LEFT JOIN properties`; see `fromJoined`. */
export function buildWhere(f: ClosingFilters, skip: Set<string> = new Set()): SQL | undefined {
  const t = closings;
  return and(
    isNull(t.deleted_at),
    f.scope,
    applySearch(f.q, [opportunities.title, properties.name, properties.address_line, properties.city]),
    skip.has("status") ? undefined : inFilter(t.status, f.status),
    inFilter(t.coordinator_id, f.coordinator_id),
    inFilter(t.manager_id, f.manager_id),
    f.opportunity_id ? eq(t.opportunity_id, f.opportunity_id) : undefined,
    f.property_id ? eq(t.property_id, f.property_id) : undefined,
    f.asset_pending !== undefined ? eq(t.asset_pending, f.asset_pending) : undefined,
    f.scheduled_from ? sql`${t.scheduled_closing_on} >= ${f.scheduled_from}` : undefined,
    f.scheduled_to ? sql`${t.scheduled_closing_on} <= ${f.scheduled_to}` : undefined,
  );
}

/** Closing rows matching the filters, with the joins the search needs. */
export function selectClosings(db: Db, where: SQL | undefined) {
  return db
    .select({ c: closings })
    .from(closings)
    .innerJoin(opportunities, eq(opportunities.id, closings.opportunity_id))
    .leftJoin(properties, eq(properties.id, closings.property_id))
    .where(where);
}

export async function countClosings(db: Db, where: SQL | undefined): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(closings)
    .innerJoin(opportunities, eq(opportunities.id, closings.opportunity_id))
    .leftJoin(properties, eq(properties.id, closings.property_id))
    .where(where);
  return r?.n ?? 0;
}

export async function statusFacets(db: Db, where: SQL | undefined): Promise<Record<string, number>> {
  const rows = await db
    .select({ k: closings.status, n: sql<number>`count(*)::int` })
    .from(closings)
    .innerJoin(opportunities, eq(opportunities.id, closings.opportunity_id))
    .leftJoin(properties, eq(properties.id, closings.property_id))
    .where(where)
    .groupBy(closings.status);
  const out: Record<string, number> = {};
  for (const r of rows) if (r.k !== null && r.k !== undefined) out[String(r.k)] = Number(r.n);
  return out;
}

export async function userNames(db: Db, ids: Array<string | null | undefined>): Promise<Record<string, string>> {
  const set = [...new Set(ids.filter((i): i is string => !!i))];
  if (!set.length) return {};
  const rows = await db.select({ id: users.id, full_name: users.full_name }).from(users).where(inArray(users.id, set));
  return Object.fromEntries(rows.map((r) => [r.id, r.full_name]));
}

const LIST_ITEM = [
  "id", "opportunity_id", "property_id", "status", "scheduled_closing_on", "closed_on", "purchase_price", "basis",
  "coordinator_id", "manager_id", "asset_id", "asset_pending", "completed_at", "created_at", "updated_at",
] as const;

export async function toItems(db: Db, rows: Closing[]): Promise<Record<string, any>[]> {
  if (!rows.length) return [];
  const ids = rows.map((c) => c.id);
  const oppIds = [...new Set(rows.map((c) => c.opportunity_id))];
  const propIds = [...new Set(rows.map((c) => c.property_id).filter((p): p is string => !!p))];
  const opps = new Map(
    (await db.select({ id: opportunities.id, title: opportunities.title }).from(opportunities).where(inArray(opportunities.id, oppIds)))
      .map((r) => [r.id, r.title] as [string, string]),
  );
  const props = propIds.length
    ? new Map(
        (
          await db
            .select({ id: properties.id, name: properties.name, address_line: properties.address_line })
            .from(properties)
            .where(inArray(properties.id, propIds))
        ).map((r) => [r.id, r]),
      )
    : new Map<string, { name: string | null; address_line: string }>();
  const I = closingChecklistItems;
  const counts = new Map(
    (
      await db
        .select({
          closing_id: I.closing_id,
          total: sql<number>`count(*)::int`,
          done: sql<number>`coalesce(sum(case when ${inArray(I.status, SATISFIED_STATUSES)} then 1 else 0 end), 0)::int`,
          blocking_open: sql<number>`coalesce(sum(case when ${and(eq(I.is_blocking, true), notInArray(I.status, SATISFIED_STATUSES))} then 1 else 0 end), 0)::int`,
        })
        .from(I)
        .where(and(inArray(I.closing_id, ids), isNull(I.deleted_at)))
        .groupBy(I.closing_id)
    ).map((r) => [r.closing_id, r]),
  );
  const W = wireVerifications;
  const wires = new Map(
    (
      await db
        .select({ closing_id: W.closing_id, result: W.result })
        .from(W)
        .where(and(inArray(W.closing_id, ids), eq(W.is_current, true), isNull(W.deleted_at)))
    ).map((r) => [r.closing_id, r.result]),
  );
  const names = await userNames(db, [...rows.map((c) => c.coordinator_id), ...rows.map((c) => c.manager_id)]);
  return rows.map((c) => {
    const p = c.property_id ? props.get(c.property_id) : undefined;
    const k = counts.get(c.id);
    return {
      ...pick(c, LIST_ITEM),
      opportunity_title: opps.get(c.opportunity_id) ?? null,
      property_label: p ? p.name || p.address_line : null,
      coordinator_name: c.coordinator_id ? (names[c.coordinator_id] ?? null) : null,
      manager_name: c.manager_id ? (names[c.manager_id] ?? null) : null,
      blocking_open: k ? Number(k.blocking_open || 0) : 0,
      items_total: k ? Number(k.total) : 0,
      items_done: k ? Number(k.done || 0) : 0,
      wire_status: wires.get(c.id) ?? "missing",
    };
  });
}

const CLOSING_OUT_EXTRA = [
  "offer_id", "uw_model_id", "sources", "uses", "total_sources", "total_uses", "capital_structure", "hold_thesis",
  "business_plan", "target_hold_years", "notes", "completed_by_id", "asset_error",
  "created_by_id",
] as const;

export async function toOut(db: Db, c: Closing): Promise<Record<string, any>> {
  const [item] = await toItems(db, [c]);
  const found = await blockers(db, c);
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(closingSnapshots)
    .where(eq(closingSnapshots.closing_id, c.id));
  return {
    ...pick(c, CLOSING_OUT_EXTRA),
    ...item,
    blockers: found,
    can_complete: c.status === "open" && !found.length,
    has_snapshot: Boolean(n),
  };
}

// ----------------------------------------------------------------------------- completion

/** Every column of a row as JSON-safe values (optionally leaving some out). */
function rowJson(obj: Record<string, any>, exclude: string[] = []): Record<string, any> {
  return toJsonable(Object.fromEntries(Object.entries(obj).filter(([k]) => !exclude.includes(k))));
}

/** Python `json.dumps(sort_keys=True)` formatting so digests are stable and comparable. */
function stableStringify(v: any): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "string") {
    return JSON.stringify(v).replace(/[\u0080-￿]/g, (ch) => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"));
  }
  if (typeof v === "number" || typeof v === "boolean") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(stableStringify).join(", ") + "]";
  const keys = Object.keys(v).sort();
  return "{" + keys.map((k) => `${stableStringify(k)}: ${stableStringify(v[k])}`).join(", ") + "}";
}

async function buildSnapshot(db: Db, c: Closing, opp: Record<string, any>, actor: CurrentUser): Promise<Record<string, any>> {
  const snap: Record<string, any> = { opportunity: rowJson(opp, ["closed_snapshot"]) };
  const p = c.property_id ? await dbGet(db, properties, c.property_id) : undefined;
  if (p) snap.property = rowJson(p, ["location"]);
  const uw = await uwModelRow(db, c.uw_model_id);
  snap.underwriting = uw
    ? toJsonable(
        Object.fromEntries(
          ["id", "name", "version", "template", "status", "approved_by_id", "approved_at", "assumptions", "outputs"].map(
            (k) => [k, uw[k] ?? null],
          ),
        ),
      )
    : null;
  snap.offer = null;
  if (c.offer_id) {
    try {
      const { offers, offerApprovals } = await import("../offers/schema");
      const o = await dbGet(db, offers as any, c.offer_id);
      if (o) {
        snap.offer = rowJson(o, ["loi_payload", "model_outputs"]);
        const approvals = await db
          .select()
          .from(offerApprovals as any)
          .where(eq((offerApprovals as any).offer_id, (o as any).id))
          .orderBy((offerApprovals as any).decided_at);
        snap.offer.approvals = approvals.map((a: any) => rowJson(a));
      }
    } catch (e) {
      if (e instanceof HttpError) throw e;
    }
  }
  snap.closing = toJsonable(
    Object.fromEntries(
      [
        "id", "purchase_price", "sources", "uses", "total_sources", "total_uses", "basis", "capital_structure",
        "closed_on", "scheduled_closing_on", "hold_thesis", "business_plan", "target_hold_years", "manager_id",
        "coordinator_id", "uw_model_id", "offer_id",
      ].map((k) => [k, (c as Record<string, any>)[k]]),
    ),
  );
  const t = closingChecklistItems;
  snap.checklist = (await db.select().from(t).where(and(eq(t.closing_id, c.id), isNull(t.deleted_at)))).map((i) =>
    toJsonable(
      pick(i, [
        "id", "category", "title", "status", "is_blocking", "owner_id", "due_on", "document_id", "waived_reason",
        "completed_at", "completed_by_id",
      ]),
    ),
  );
  const w = await currentWire(db, c.id);
  snap.wire = w
    ? toJsonable({
        beneficiary_name: w.beneficiary_name, bank_name: w.bank_name, account_last4: w.account_number.slice(-4),
        amount: w.amount, instruction_source: w.instruction_source, callback_phone_source: w.callback_phone_source,
        callback_contact_name: w.callback_contact_name, verified_by_name: w.verified_by_name,
        verified_at: w.verified_at, result: w.result,
      })
    : null;
  snap.completed_by = { id: String(actor.id), name: actor.full_name };
  snap.completed_at = toJsonable(c.completed_at);
  return snap;
}

/** Moves the opportunity to closed through the pipeline's gated move (which commits). */
async function closeOpportunity(db: Db, c: Closing, opp: Record<string, any>, actor: CurrentUser): Promise<void> {
  if (["closed", "dead", "nurture"].includes(opp.stage)) {
    await db.commit();
    return;
  }
  const pipeline = await pipelineService();
  try {
    await pipeline.move(
      db, opp as never,
      { to_stage: "closed", fields: { closed_price: c.purchase_price, closed_on: c.closed_on, closing_date: c.closed_on } } as never,
      actor,
    );
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    await audit.record(db, {
      actor, action: "closing.pipeline_move_blocked", entity_type: ENTITY, entity_id: c.id,
      summary: "Could not move opportunity to closed", changes: { detail: toJsonable(e.detail) },
      ip_address: actor.ip_address,
    });
    await db.commit();
  }
}

export async function complete(db: Db, c: Closing, data: CompleteIn, actor: CurrentUser): Promise<Closing> {
  requireOpen(c);
  const price = data.purchase_price ?? c.purchase_price;
  if (!price) throw new HttpError(422, "Enter the final purchase price to close");
  if (data.purchase_price) await patch(db, closings, c, { purchase_price: data.purchase_price, updated_by_id: actor.id });
  const opp = await opportunity(db, c.opportunity_id);
  const now = new Date();
  await patch(db, closings, c, {
    status: "completed", closed_on: data.closed_on, completed_at: now, completed_by_id: actor.id,
    updated_by_id: actor.id, capital_structure: capitalStructure(c.sources ?? [], c.purchase_price),
  });

  const snap = await buildSnapshot(db, c, opp, actor);
  const digest = createHash("sha256").update(stableStringify(snap), "utf8").digest("hex");
  // A reopened closing is completed again: the new snapshot replaces the earlier one (the reopen is in the audit log).
  await db.delete(closingSnapshots).where(eq(closingSnapshots.closing_id, c.id));
  await insert(db, closingSnapshots, {
    closing_id: c.id, created_at: now, created_by_id: actor.id, created_by_name: actor.full_name, sha256: digest,
    data: snap,
  });

  const label = opp.title;
  await audit.record(db, {
    actor, action: "closing.completed", entity_type: ENTITY, entity_id: c.id,
    summary: label,
    changes: { closed_on: data.closed_on, basis: c.basis, asset_id: c.asset_id, snapshot_sha256: digest, note: data.note },
    ip_address: actor.ip_address,
  });
  await events.emit(db, "closing.completed", {
    closing_id: c.id, opportunity_id: c.opportunity_id, property_id: c.property_id, asset_id: c.asset_id, actor,
  });
  await closeOpportunity(db, c, opp, actor); // commits
  return c;
}

export async function reopen(db: Db, c: Closing, actor: CurrentUser): Promise<Closing> {
  if (c.status !== "completed") throw new HttpError(409, "Only a completed closing can be reopened");
  const opp = await opportunity(db, c.opportunity_id);
  await patch(db, closings, c, { status: "open", completed_at: null, completed_by_id: null, updated_by_id: actor.id });
  const pipeline = await pipelineService();
  await pipeline.reopenClosed(db, opp as never, actor);
  await audit.record(db, {
    actor, action: "closing.reopened", entity_type: ENTITY, entity_id: c.id,
    summary: String(opp.title ?? "Closing") + " reopened", changes: null, ip_address: actor.ip_address,
  });
  await db.commit();
  return c;
}

// ----------------------------------------------------------------------------- handlers support

export async function reassignUser(db: Db, user_id: string, reassign_to_id: string | null | undefined): Promise<void> {
  if (!reassign_to_id) return;
  await db
    .update(closings)
    .set({ coordinator_id: reassign_to_id })
    .where(and(eq(closings.coordinator_id, user_id), eq(closings.status, "open"), isNull(closings.deleted_at)));
  await db
    .update(closings)
    .set({ manager_id: reassign_to_id })
    .where(and(eq(closings.manager_id, user_id), eq(closings.status, "open"), isNull(closings.deleted_at)));
  const openClosings = db.select({ id: closings.id }).from(closings).where(eq(closings.status, "open"));
  await db
    .update(closingChecklistItems)
    .set({ owner_id: reassign_to_id })
    .where(
      and(
        eq(closingChecklistItems.owner_id, user_id),
        notInArray(closingChecklistItems.status, SATISFIED_STATUSES),
        inArray(closingChecklistItems.closing_id, openClosings),
      ),
    );
}
