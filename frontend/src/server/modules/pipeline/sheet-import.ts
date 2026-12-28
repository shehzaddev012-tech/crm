/**
 * Commercial sheet import: one row per deal. Maps property, buyer, dates, price, lender and commission onto the deal,
 * the property, the buyer, a loan and a commission record. Preview first (matches and problems), then import row by row.
 */
import { and, eq, ilike, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";

import * as audit from "../../common/audit";
import { normalizeAddress, normalizeName } from "../../common/normalize";
import type { CurrentUser } from "../../core/deps";
import type { Db } from "../../db";
import { patch } from "../../db/orm";
import { users } from "../auth/schema";
import * as commissionService from "../commissions/service";
import { commissions } from "../commissions/schema";
import { commissionCreate } from "../commissions/schemas";
import * as contacts from "../contacts/service";
import { organizations, people } from "../contacts/schema";
import { organizationCreate, personCreate } from "../contacts/schemas";
import * as debt from "../debt/service";
import { loans } from "../debt/schema";
import { loanCreate } from "../debt/schemas";
import * as propertyService from "../properties/service";
import { properties } from "../properties/schema";
import { propertyCreate } from "../properties/schemas";
import { opportunities } from "./schema";
import * as pipeline from "./service";

const cell = z.string().max(2000).optional();
export const sheetRow = z.object({
  property: cell, address: cell, city: cell, state: cell, postal_code: cell,
  buyer: cell, seller: cell, price: cell, status: cell,
  contract_date: cell, dd_date: cell, closing_date: cell, closed_date: cell,
  lender: cell, loan_amount: cell, commission: cell, commission_pct: cell, agent: cell, notes: cell,
});
export type SheetRow = z.infer<typeof sheetRow>;
export const sheetPreviewIn = z.object({ rows: z.array(sheetRow).min(1).max(2000) });
export const sheetImportIn = z.object({
  source: z.string().min(1).max(80).default("Commercial sheet"),
  rows: z.array(z.object({ row: sheetRow, action: z.enum(["import", "skip"]) })).min(1).max(2000),
});

const clean = (s?: string | null) => (s ?? "").trim();

/** "$1,250,000", "1.25M", "950k" -> number. */
export function parseMoney(s?: string | null): number | null | undefined {
  const t = clean(s).replace(/[$,\s]/g, "").toLowerCase();
  if (!t) return undefined;
  const m = t.match(/^(-?\d+(?:\.\d+)?)(k|m|mm|b)?$/);
  if (!m) return null;
  const mult = { k: 1e3, m: 1e6, mm: 1e6, b: 1e9 }[m[2] ?? ""] ?? 1;
  return Math.round(Number(m[1]) * mult * 100) / 100;
}

/** "3%", "3", "0.03" -> percent (3). */
function parsePct(s?: string | null): number | null | undefined {
  const t = clean(s).replace(/[%\s]/g, "");
  if (!t) return undefined;
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  return n < 1 ? n * 100 : n;
}

/** "3/15/2025", "03/15/25", "2025-03-15", "Mar 15, 2025" -> "2025-03-15". */
export function parseDate(s?: string | null): string | null | undefined {
  const t = clean(s);
  if (!t) return undefined;
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    const mo = Number(m[1]), d = Number(m[2]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

const ORG_WORDS = /\b(llc|l\.l\.c|inc|corp|co|company|lp|llp|ltd|trust|partners|group|holdings|capital|fund|reit|properties|realty|investments?|bank|ventures|associates)\b|&/i;

/** Sheet status text -> deal stage. Dates decide when the status is blank. */
function stageOf(r: SheetRow, d: Parsed): string {
  const s = clean(r.status).toLowerCase();
  if (/(dead|cancel|terminat|lost|fell)/.test(s)) return "dead";
  if (/closed|sold|funded/.test(s) || d.closed_on) return "closed";
  if (/(closing|clear to close)/.test(s)) return "closing";
  if (/(due diligence|\bdd\b|inspection)/.test(s)) return "due_diligence";
  if (/(contract|pending|escrow)/.test(s) || d.contract_on) return "under_contract";
  if (/(loi|offer)/.test(s)) return "offer";
  return "negotiation";
}

interface Parsed {
  price: number | null; contract_on: string | null; dd_on: string | null; closing_on: string | null; closed_on: string | null;
  loan_amount: number | null; gross: number | null;
}

function parse(r: SheetRow) {
  const problems: string[] = [];
  const warnings: string[] = [];
  const money = (label: string, v?: string) => {
    const n = parseMoney(v);
    if (n === null) problems.push(`${label} "${v}" is not an amount`);
    return n ?? null;
  };
  const date = (label: string, v?: string) => {
    const d = parseDate(v);
    if (d === null) problems.push(`${label} "${v}" is not a date`);
    return d ?? null;
  };
  const price = money("Price", r.price);
  const d: Parsed = {
    price,
    contract_on: date("Contract date", r.contract_date),
    dd_on: date("Due diligence date", r.dd_date),
    closing_on: date("Closing date", r.closing_date),
    closed_on: date("Closed date", r.closed_date),
    loan_amount: money("Loan amount", r.loan_amount),
    gross: null,
  };
  const commission = money("Commission", r.commission);
  const pct = parsePct(r.commission_pct);
  if (pct === null) problems.push(`Commission % "${r.commission_pct}" is not a percent`);
  if (commission) d.gross = commission;
  else if (pct) {
    if (price) d.gross = Math.round(price * pct) / 100;
    else warnings.push("Commission % without a price: no commission is recorded");
  }
  if (!clean(r.address) && !clean(r.property)) problems.push("No property or address");
  return { d, problems, warnings };
}

async function findProperty(db: Db, r: SheetRow) {
  if (clean(r.address)) {
    const [hit] = await propertyService.findDuplicates(db, normalizeAddress(r.address, r.city, r.state, r.postal_code));
    if (hit) return hit;
  }
  const name = clean(r.property);
  if (!name) return null;
  const [hit] = await db
    .select()
    .from(properties)
    .where(and(isNull(properties.deleted_at), or(ilike(properties.name, name), ilike(properties.address_line, name))))
    .limit(1);
  return hit ?? null;
}

async function findOrg(db: Db, name: string) {
  const n = normalizeName(name);
  if (!n) return null;
  const [o] = await db.select({ id: organizations.id, name: organizations.name }).from(organizations).where(and(isNull(organizations.deleted_at), eq(organizations.normalized_name, n))).limit(1);
  return o ?? null;
}

async function findParty(db: Db, name: string): Promise<{ kind: "organization" | "person"; id: string; name: string } | null> {
  const o = await findOrg(db, name);
  if (o) return { kind: "organization", ...o };
  const [p] = await db.select({ id: people.id, name: people.full_name }).from(people).where(and(isNull(people.deleted_at), ilike(people.full_name, name.trim()))).limit(1);
  return p ? { kind: "person", ...p } : null;
}

async function findAgent(db: Db, v: string) {
  const t = v.trim();
  if (!t) return null;
  const [u] = await db.select({ id: users.id, name: users.full_name }).from(users).where(or(ilike(users.email, t), ilike(users.full_name, t))).limit(1);
  return u ?? null;
}

async function openDeal(db: Db, propertyId: string) {
  const [o] = await db
    .select()
    .from(opportunities)
    .where(and(eq(opportunities.property_id, propertyId), isNull(opportunities.deleted_at), ne(opportunities.stage, "dead")))
    .orderBy(sql`${opportunities.created_at} desc`)
    .limit(1);
  return o ?? null;
}

const label = (p: { name: string | null; address_line: string; city: string | null }) => [p.name || p.address_line, p.city].filter(Boolean).join(", ");

export async function preview(db: Db, rows: SheetRow[]) {
  const out = [];
  const seen = new Map<string, number>();
  for (const [index, r] of rows.entries()) {
    const { d, problems, warnings } = parse(r);
    const prop = problems.includes("No property or address") ? null : await findProperty(db, r);
    const deal = prop ? await openDeal(db, prop.id) : null;
    const buyer = clean(r.buyer) ? await findParty(db, r.buyer!) : null;
    const lender = clean(r.lender) ? await findOrg(db, r.lender!) : null;
    const agent = clean(r.agent) ? await findAgent(db, r.agent!) : null;
    if (clean(r.agent) && !agent) warnings.push(`No teammate called "${r.agent}": the commission goes to you`);
    if (prop && d.gross) {
      const [c] = await db.select({ id: commissions.id }).from(commissions).where(and(eq(commissions.property_id, prop.id), isNull(commissions.deleted_at), ne(commissions.status, "cancelled"))).limit(1);
      if (c) warnings.push("The property already has a commission: it is left as is");
    }
    if (prop && (lender || clean(r.lender))) {
      const [l] = lender
        ? await db.select({ id: loans.id }).from(loans).where(and(eq(loans.property_id, prop.id), eq(loans.lender_organization_id, lender.id), isNull(loans.deleted_at))).limit(1)
        : [];
      if (l) warnings.push("This lender's loan is already on the property: it is left as is");
    }
    const key = prop?.id ?? normalizeAddress(r.address || r.property, r.city, r.state);
    const dup = seen.get(key);
    if (dup !== undefined) warnings.push(`Same property as row ${dup + 2}: both rows update one deal`);
    else seen.set(key, index);
    out.push({
      index,
      property: prop ? { id: prop.id, label: label(prop) } : null,
      property_new: !prop && !problems.length ? [clean(r.property) || clean(r.address), clean(r.city)].filter(Boolean).join(", ") : null,
      deal: deal ? { id: deal.id, title: deal.title, stage: deal.stage } : null,
      stage: stageOf(r, d),
      buyer: clean(r.buyer) ? { name: clean(r.buyer), match: buyer } : null,
      lender: clean(r.lender) ? { name: clean(r.lender), match: lender } : null,
      agent,
      ...d,
      problems,
      warnings,
      suggested: problems.length ? "skip" : "import",
    });
  }
  return {
    rows: out,
    counts: {
      total: out.length,
      new_properties: out.filter((r) => r.property_new).length,
      existing_deals: out.filter((r) => r.deal).length,
      problems: out.filter((r) => r.problems.length).length,
    },
  };
}

async function importRow(db: Db, r: SheetRow, source: string, actor: CurrentUser) {
  const { d, problems } = parse(r);
  if (problems.length) throw new Error(problems.join("; "));
  const done: string[] = [];

  let prop = await findProperty(db, r);
  if (!prop) {
    prop = await propertyService.create(
      db,
      propertyCreate.parse({ name: clean(r.property) || null, address_line: clean(r.address) || clean(r.property), city: clean(r.city) || null, state: clean(r.state) || null, postal_code: clean(r.postal_code) || null }),
      actor,
      true,
    );
    done.push("property created");
  }

  let buyer = clean(r.buyer) ? await findParty(db, r.buyer!) : null;
  if (clean(r.buyer) && !buyer) {
    const name = clean(r.buyer);
    if (ORG_WORDS.test(name)) {
      const o = await contacts.createOrg(db, organizationCreate.parse({ name, source }), actor, true);
      buyer = { kind: "organization", id: o.id, name: o.name };
    } else {
      const p = await contacts.createPerson(db, personCreate.parse({ full_name: name, source }), actor, true);
      buyer = { kind: "person", id: p.id, name: p.full_name };
    }
    done.push("buyer created");
  }

  const stage = stageOf(r, d);
  let deal = await openDeal(db, prop.id);
  if (!deal) {
    deal = await pipeline.create(
      db,
      { property_id: prop.id, title: label(prop), source, primary_organization_id: buyer?.kind === "organization" ? buyer.id : null, primary_person_id: buyer?.kind === "person" ? buyer.id : null } as never,
      actor,
      { force: true },
    );
    done.push("deal created");
  }
  const values: Record<string, unknown> = {};
  const set = (k: string, v: unknown) => { if (v !== null && v !== undefined && v !== "") values[k] = v; };
  set("contract_executed_on", d.contract_on);
  set("dd_deadline", d.dd_on);
  set("closing_date", d.closing_on);
  set("closed_on", d.closed_on);
  if (stage === "closed") set("closed_price", d.price);
  else set("offer_price", d.price);
  if (buyer && !deal.primary_organization_id && !deal.primary_person_id) set(buyer.kind === "organization" ? "primary_organization_id" : "primary_person_id", buyer.id);
  // Notes are added once: importing the same sheet again leaves them as they are.
  const add = (cur: string | null, line: string) => (cur?.includes(line) ? undefined : [cur, line].filter(Boolean).join("\n"));
  if (clean(r.notes)) set("notes", add(deal.notes, `${source}: ${clean(r.notes)}`));
  if (clean(r.seller)) set("research_notes", add(deal.research_notes, `Seller: ${clean(r.seller)}`));
  if (stage !== deal.stage) Object.assign(values, { stage, stage_entered_at: new Date(), ...(stage === "dead" ? { dead_at: new Date(), dead_reason: "other" } : {}) });
  const changes = audit.diff(deal, values);
  if (Object.keys(changes).length) {
    await patch(db, opportunities, deal, { ...values, updated_by_id: actor.id } as never);
    await audit.record(db, { actor, action: "opportunity.imported", entity_type: "opportunity", entity_id: deal.id, summary: `Updated from ${source}`, changes, ip_address: actor.ip_address });
    await db.commit();
    done.push("deal updated");
  }

  if (clean(r.lender)) {
    let lender = await findOrg(db, r.lender!);
    if (!lender) {
      const o = await contacts.createOrg(db, organizationCreate.parse({ name: clean(r.lender), org_type: "lender", source }), actor, true);
      lender = { id: o.id, name: o.name };
    }
    const [l] = await db.select({ id: loans.id }).from(loans).where(and(eq(loans.property_id, prop.id), eq(loans.lender_organization_id, lender.id), isNull(loans.deleted_at))).limit(1);
    if (!l) {
      await debt.create(db, loanCreate.parse({ property_id: prop.id, lender_organization_id: lender.id, original_balance: d.loan_amount, originated_on: d.closed_on ?? d.closing_on, name: `${lender.name} loan` }), actor);
      done.push("loan added");
    }
  }

  if (d.gross) {
    const [c] = await db.select({ id: commissions.id }).from(commissions).where(and(eq(commissions.property_id, prop.id), isNull(commissions.deleted_at), ne(commissions.status, "cancelled"))).limit(1);
    if (!c) {
      const agent = clean(r.agent) ? await findAgent(db, r.agent!) : null;
      await commissionService.create(
        db,
        commissionCreate.parse({ title: label(prop), property_id: prop.id, deal_volume: d.price, gross: d.gross, expected_close_on: d.closed_on ?? d.closing_on, agent_id: agent?.id ?? actor.id, source }),
        actor,
      );
      done.push("commission added");
    }
  }
  return { deal_id: deal.id, done };
}

export async function runImport(db: Db, data: z.infer<typeof sheetImportIn>, actor: CurrentUser) {
  const results: { index: number; deal_id?: string; done?: string[]; error?: string }[] = [];
  let skipped = 0;
  for (const [index, { row, action }] of data.rows.entries()) {
    if (action === "skip") { skipped++; continue; }
    try {
      results.push({ index, ...(await importRow(db, row, data.source, actor)) });
    } catch (e) {
      await db.rollback();
      const err = e as { detail?: unknown; message?: string };
      const msg = typeof err.detail === "string" ? err.detail : (err.detail as { message?: string })?.message ?? err.message ?? "Failed";
      results.push({ index, error: msg });
    }
  }
  return { imported: results.filter((r) => !r.error).length, skipped, results };
}
