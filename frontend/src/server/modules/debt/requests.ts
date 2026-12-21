/**
 * Loan requests: one financing need (acquisition, refinance, ...) sent to several lenders.
 * Each lender row keeps when it was sent, when to follow up and the lender's response or quote.
 * A follow-up date puts an open task on Home; a response closes it. Accepting a quote creates the loan.
 */
import { and, desc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";

import * as audit from "../../common/audit";
import type { CurrentUser } from "../../core/deps";
import { HttpError } from "../../core/http";
import { utcnow } from "../../core/security";
import type { Db } from "../../db";
import { insert, patch } from "../../db/orm";
import { organizations } from "../contacts/schema";
import { properties } from "../properties/schema";
import { tasks } from "../tasks/schema";
import { createTask, OPEN_TASK, userNames } from "../tasks/service";
import { loanCreate, type LoanRequestCreate, type LoanRequestUpdate, type RequestLenderIn } from "./schemas";
import { loanRequestLenders, loanRequests, type LoanRequest, type LoanRequestLender } from "./schema";
import * as loanSvc from "./service";

const ENTITY = "loan_request";
/** Lenders still owing an answer: these keep a follow-up task open. */
const WAITING = ["sent", "no_response"];

export interface RequestFilters {
  q?: string;
  status?: string[];
  property_id?: string;
  opportunity_id?: string;
}

export function buildWhere(f: RequestFilters): SQL | undefined {
  const r = loanRequests;
  return and(
    isNull(r.deleted_at),
    f.q ? sql`(${r.title} ilike ${`%${f.q}%`} or ${r.notes} ilike ${`%${f.q}%`})` : undefined,
    f.status?.length ? inArray(r.status, f.status) : undefined,
    f.property_id ? eq(r.property_id, f.property_id) : undefined,
    f.opportunity_id ? eq(r.opportunity_id, f.opportunity_id) : undefined,
  );
}

export async function get(db: Db, id: string): Promise<LoanRequest> {
  const [r] = await db.select().from(loanRequests).where(and(eq(loanRequests.id, id), isNull(loanRequests.deleted_at)));
  if (!r) throw new HttpError(404, "Loan request not found");
  return r;
}

async function getLender(db: Db, req: LoanRequest, lenderId: string): Promise<LoanRequestLender> {
  const [l] = await db
    .select()
    .from(loanRequestLenders)
    .where(and(eq(loanRequestLenders.id, lenderId), eq(loanRequestLenders.request_id, req.id), isNull(loanRequestLenders.deleted_at)));
  if (!l) throw new HttpError(404, "Lender not found on this request");
  return l;
}

async function lendersOf(db: Db, ids: string[]): Promise<LoanRequestLender[]> {
  if (!ids.length) return [];
  return db
    .select()
    .from(loanRequestLenders)
    .where(and(inArray(loanRequestLenders.request_id, ids), isNull(loanRequestLenders.deleted_at)))
    .orderBy(loanRequestLenders.created_at);
}

const today = () => new Date().toISOString().slice(0, 10);

const lenderOut = (l: LoanRequestLender) => ({
  id: l.id, request_id: l.request_id, lender_organization_id: l.lender_organization_id, lender_name: l.lender_name,
  contact_name: l.contact_name, contact_email: l.contact_email, sent_on: l.sent_on, follow_up_on: l.follow_up_on,
  follow_up_overdue: !!l.follow_up_on && WAITING.includes(l.response) && l.follow_up_on < today(),
  response: l.response, quote_amount: l.quote_amount, quote_rate: l.quote_rate, quote_term_months: l.quote_term_months,
  quote_amortization_months: l.quote_amortization_months, quote_notes: l.quote_notes, updated_at: l.updated_at,
});

/** List rows with lender counts and the next follow-up, plus the full lender list. */
export async function toOuts(db: Db, rows: LoanRequest[]) {
  const lenders = await lendersOf(db, rows.map((r) => r.id));
  const propIds = [...new Set(rows.map((r) => r.property_id).filter((x): x is string => !!x))];
  const props = new Map(
    propIds.length
      ? (await db.select({ id: properties.id, name: properties.name, a: properties.address_line }).from(properties).where(inArray(properties.id, propIds))).map(
          (p) => [p.id, p.name || p.a],
        )
      : [],
  );
  const owners = await userNames(db, rows.map((r) => r.owner_id));
  return rows.map((r) => {
    const mine = lenders.filter((l) => l.request_id === r.id).map(lenderOut);
    const waiting = mine.filter((l) => WAITING.includes(l.response) && l.follow_up_on).map((l) => l.follow_up_on!).sort();
    return {
      id: r.id, title: r.title, property_id: r.property_id, property_label: r.property_id ? (props.get(r.property_id) ?? null) : null,
      opportunity_id: r.opportunity_id, purpose: r.purpose, amount: r.amount, needed_by: r.needed_by, status: r.status,
      owner_id: r.owner_id, owner_name: r.owner_id ? (owners.get(r.owner_id) ?? null) : null, loan_id: r.loan_id, notes: r.notes,
      lenders: mine,
      lender_count: mine.length,
      quote_count: mine.filter((l) => l.response === "quoted" || l.response === "accepted").length,
      next_follow_up_on: waiting[0] ?? null,
      overdue_follow_ups: mine.filter((l) => l.follow_up_overdue).length,
      created_at: r.created_at, updated_at: r.updated_at,
    };
  });
}

export async function list(db: Db, f: RequestFilters, page: number, pageSize: number) {
  const where = buildWhere(f);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(loanRequests).where(where);
  const rows = await db.select().from(loanRequests).where(where).orderBy(desc(loanRequests.updated_at)).limit(pageSize).offset((page - 1) * pageSize);
  return { items: await toOuts(db, rows), total: Number(n) };
}

export async function toOut(db: Db, r: LoanRequest) {
  return (await toOuts(db, [r]))[0];
}

export async function create(db: Db, data: LoanRequestCreate, actor: CurrentUser): Promise<LoanRequest> {
  const r = await insert(db, loanRequests, {
    ...data, owner_id: data.owner_id ?? actor.id, status: "open", created_by_id: actor.id, updated_by_id: actor.id,
  } as never);
  await audit.record(db, { actor, action: "loan_request.created", entity_type: ENTITY, entity_id: r.id, summary: r.title, ip_address: actor.ip_address });
  await db.commit();
  return r;
}

export async function update(db: Db, r: LoanRequest, data: LoanRequestUpdate, actor: CurrentUser): Promise<LoanRequest> {
  const values = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
  await patch(db, loanRequests, r, { ...values, updated_by_id: actor.id } as never);
  await audit.record(db, { actor, action: "loan_request.updated", entity_type: ENTITY, entity_id: r.id, summary: r.title, changes: values, ip_address: actor.ip_address });
  await db.commit();
  return r;
}

export async function archive(db: Db, r: LoanRequest, actor: CurrentUser): Promise<void> {
  const ls = await lendersOf(db, [r.id]);
  for (const l of ls) await closeFollowUp(db, l, actor);
  await patch(db, loanRequests, r, { deleted_at: utcnow(), updated_by_id: actor.id } as never);
  await audit.record(db, { actor, action: "loan_request.deleted", entity_type: ENTITY, entity_id: r.id, summary: r.title, ip_address: actor.ip_address });
  await db.commit();
}

// ---- follow-up task on Home ----

async function closeFollowUp(db: Db, l: LoanRequestLender, actor: CurrentUser) {
  if (!l.task_id) return;
  await db
    .update(tasks)
    .set({ status: "done", completed_at: utcnow(), completed_by_id: actor.id, resolution_note: "Lender follow-up resolved", updated_by_id: actor.id })
    .where(and(eq(tasks.id, l.task_id), inArray(tasks.status, OPEN_TASK)));
  await patch(db, loanRequestLenders, l, { task_id: null } as never);
}

/** Keep exactly one open follow-up task per waiting lender, due on its follow-up date. */
async function syncFollowUp(db: Db, req: LoanRequest, l: LoanRequestLender, actor: CurrentUser) {
  if (!l.follow_up_on || !WAITING.includes(l.response)) return closeFollowUp(db, l, actor);
  const due = new Date(`${l.follow_up_on}T15:00:00Z`);
  if (l.task_id) {
    const [t] = await db.select().from(tasks).where(eq(tasks.id, l.task_id));
    if (t && OPEN_TASK.includes(t.status)) {
      await db.update(tasks).set({ due_at: due, updated_by_id: actor.id }).where(eq(tasks.id, t.id));
      return;
    }
  }
  const t = await createTask(db, {
    title: `Follow up with ${l.lender_name} on ${req.title}`,
    description: `Loan request${req.amount ? ` for $${Math.round(req.amount).toLocaleString("en-US")}` : ""}. Record the lender's response or quote on the request.`,
    assignee_id: req.owner_id ?? actor.id,
    due_at: due,
    task_type: "follow_up",
    related_type: "loan_request",
    related_id: req.id,
    related_label: req.title,
    source: "loan_request",
    actor_id: actor.id,
  });
  await patch(db, loanRequestLenders, l, { task_id: t.id } as never);
}

async function lenderName(db: Db, values: Record<string, any>) {
  if (!values.lender_organization_id || values.lender_name) return;
  const [org] = await db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, values.lender_organization_id));
  if (org) values.lender_name = org.name;
}

export async function addLender(db: Db, req: LoanRequest, data: RequestLenderIn, actor: CurrentUser) {
  if (req.status !== "open") throw new HttpError(409, "This request is no longer open");
  const values: Record<string, any> = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
  await lenderName(db, values);
  if (!values.lender_name) throw new HttpError(422, "Choose a lender or type its name");
  values.sent_on ??= today();
  const l = await insert(db, loanRequestLenders, { ...values, request_id: req.id, created_by_id: actor.id, updated_by_id: actor.id } as never);
  await syncFollowUp(db, req, l, actor);
  await audit.record(db, { actor, action: "loan_request.lender_added", entity_type: ENTITY, entity_id: req.id, summary: `${req.title}: ${l.lender_name}`, ip_address: actor.ip_address });
  await db.commit();
  return l;
}

export async function updateLender(db: Db, req: LoanRequest, lenderId: string, data: RequestLenderIn, actor: CurrentUser) {
  const l = await getLender(db, req, lenderId);
  if (l.response === "accepted") throw new HttpError(409, "This quote was accepted and became a loan");
  const values: Record<string, any> = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
  if (values.response === "accepted") throw new HttpError(422, "Use Accept quote to turn a quote into a loan");
  if ("lender_organization_id" in values) await lenderName(db, values);
  await patch(db, loanRequestLenders, l, { ...values, updated_by_id: actor.id } as never);
  await syncFollowUp(db, req, l, actor);
  await audit.record(db, { actor, action: "loan_request.lender_updated", entity_type: ENTITY, entity_id: req.id, summary: `${req.title}: ${l.lender_name}`, changes: values, ip_address: actor.ip_address });
  await db.commit();
  return l;
}

export async function removeLender(db: Db, req: LoanRequest, lenderId: string, actor: CurrentUser) {
  const l = await getLender(db, req, lenderId);
  if (l.response === "accepted") throw new HttpError(409, "This quote became a loan and cannot be removed");
  await closeFollowUp(db, l, actor);
  await patch(db, loanRequestLenders, l, { deleted_at: utcnow(), updated_by_id: actor.id } as never);
  await db.commit();
}

/** Turn one lender's quote into an approved loan; the request is won and other open follow-ups close. */
export async function acceptQuote(db: Db, req: LoanRequest, lenderId: string, actor: CurrentUser) {
  if (req.status !== "open") throw new HttpError(409, "This request is no longer open");
  const l = await getLender(db, req, lenderId);
  if (l.response !== "quoted") throw new HttpError(409, "Only a quoted lender can be accepted. Record the quote first.");
  const loan = await loanSvc.create(
    db,
    loanCreate.parse({
      name: req.title,
      property_id: req.property_id,
      lender_organization_id: l.lender_organization_id,
      lender_name: l.lender_name,
      original_balance: l.quote_amount ?? req.amount,
      rate: l.quote_rate,
      amortization_months: l.quote_amortization_months,
      status: "approved",
      owner_id: req.owner_id,
      notes: [l.quote_notes, `From loan request "${req.title}".`].filter(Boolean).join("\n"),
    }),
    actor,
  );
  await patch(db, loanRequestLenders, l, { response: "accepted", updated_by_id: actor.id } as never);
  for (const other of await lendersOf(db, [req.id])) await closeFollowUp(db, other, actor);
  await patch(db, loanRequests, req, { status: "won", loan_id: loan.id, updated_by_id: actor.id } as never);
  await audit.record(db, {
    actor, action: "loan_request.quote_accepted", entity_type: ENTITY, entity_id: req.id, summary: `${req.title}: ${l.lender_name}`,
    changes: { loan_id: loan.id }, ip_address: actor.ip_address,
  });
  await db.commit();
  return loan;
}
