import { and, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";

import * as audit from "../../common/audit";
import type { Actor } from "../../common/audit";
import { applySearch, inFilter, rangeFilter } from "../../common/query";
import type { CurrentUser } from "../../core/deps";
import * as events from "../../core/events";
import { HttpError } from "../../core/http";
import type { Db } from "../../db";
import { get as getRow, insert, patch, remove } from "../../db/orm";
import {
  addDays, addMonths, daysBetween, fmtMoney, monthsBetween, pyStr, todayStr,
} from "../../common/calc";
import { users } from "../auth/schema";
import { organizations } from "../contacts/schema";
import { properties } from "../properties/schema";
import { alerts } from "../tasks/schema";
import * as calc from "./calc";
import { debtSettings, loanEvents, loanProperties, loans, MATERIAL_FIELDS, type Loan, type LoanProperty } from "./schema";
import {
  debtSettingsIn, guarantorIn, prepaymentIn, type CollateralIn, type DebtSettingsIn, type LoanCreate, type LoanUpdate,
} from "./schemas";

export const ENTITY = "loan";
export const DEFAULT_SETTINGS: Record<string, any> = debtSettingsIn.parse({});
export const KIND_LABELS: Record<string, string> = {
  dscr: "DSCR", debt_yield: "Debt yield", ltv: "LTV", occupancy: "Occupancy", net_worth: "Guarantor net worth",
};
export const DEFAULT_OPERATOR: Record<string, string> = {
  dscr: "min", debt_yield: "min", ltv: "max", occupancy: "min", net_worth: "min",
};

/** 17:00 UTC on the given date. */
const dueDt = (d: string): Date => new Date(`${d}T17:00:00Z`);

/** Python `str.strip(chars)` */
function stripChars(s: string, chars: string): string {
  let a = 0;
  let b = s.length;
  while (a < b && chars.includes(s[a])) a++;
  while (b > a && chars.includes(s[b - 1])) b--;
  return s.slice(a, b);
}

/** Order-insensitive structural equality (Python `==` on dicts/lists). */
function deepEqual(a: any, b: any): boolean {
  if (a === b) return true;
  if ((a ?? null) === null && (b ?? null) === null) return true;
  if (a instanceof Date || b instanceof Date) return new Date(a).getTime() === new Date(b).getTime();
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => k in b && deepEqual(a[k], b[k]));
  }
  return false;
}

/** audit.diff with order-insensitive comparison of JSON columns (jsonb does not preserve key order). */
function diffObj(obj: Record<string, any>, data: Record<string, any>): Record<string, { from: any; to: any }> {
  const changes: Record<string, { from: any; to: any }> = {};
  for (const [field, next] of Object.entries(data)) {
    if (next === undefined) continue;
    const old = obj[field];
    if (!deepEqual(old, next)) changes[field] = { from: audit.toJsonable(old ?? null), to: audit.toJsonable(next) };
  }
  return changes;
}

// --------------------------------------------------------------------------- settings / lookups

export async function getSettings(db: Db): Promise<Record<string, any>> {
  const [row] = await db.select().from(debtSettings).where(eq(debtSettings.key, "config")).limit(1);
  const merged: Record<string, any> = { ...DEFAULT_SETTINGS, ...((row?.value as Record<string, any>) ?? {}) };
  merged.market = { ...DEFAULT_SETTINGS.market, ...(merged.market || {}) };
  return merged;
}

export async function saveSettings(db: Db, data: DebtSettingsIn, actor: CurrentUser): Promise<Record<string, any>> {
  const [existing] = await db.select().from(debtSettings).where(eq(debtSettings.key, "config")).limit(1);
  const before = await getSettings(db);
  let row = existing;
  if (!row) {
    row = await insert(db, debtSettings, { key: "config", value: data, created_by_id: actor.id, updated_by_id: actor.id });
  } else {
    row = await patch(db, debtSettings, row, { value: data, updated_by_id: actor.id });
  }
  await audit.record(db, {
    actor, action: "debt.settings_updated", entity_type: "debt_settings", changes: { from: before, to: row.value },
    ip_address: actor.ip_address,
  });
  await db.commit();
  return getSettings(db);
}

export function loanLabel(l: Loan): string {
  return l.name || [l.lender_name, l.loan_number].filter(Boolean).join(" · ") || "Loan";
}

export async function get(db: Db, loanId: string): Promise<Loan> {
  const l = await getRow(db, loans, loanId);
  if (!l || l.deleted_at) throw new HttpError(404, "Loan not found");
  return l;
}

export async function propLabels(db: Db, ids: Iterable<string | null | undefined>): Promise<Record<string, string>> {
  const set = [...new Set([...ids].filter((i): i is string => !!i))];
  if (!set.length) return {};
  const rows = await db.select().from(properties).where(inArray(properties.id, set));
  return Object.fromEntries(rows.map((p) => [p.id, p.name || p.address_line]));
}

async function userNames(db: Db, ids: Iterable<string | null | undefined>): Promise<Record<string, string>> {
  const set = [...new Set([...ids].filter((i): i is string => !!i))];
  if (!set.length) return {};
  const rows = await db.select({ id: users.id, full_name: users.full_name }).from(users).where(inArray(users.id, set));
  return Object.fromEntries(rows.map((u) => [u.id, u.full_name]));
}

export function refiWindow(l: Loan, s: Record<string, any>): [string | null, boolean, number | null] {
  if (!l.maturity_on) return [null, false, null];
  const opens = addMonths(l.maturity_on, -Math.trunc(Number(s.refi_window_months)));
  const today = todayStr();
  return [opens, l.status === "active" && opens <= today && today <= l.maturity_on, monthsBetween(today, l.maturity_on)];
}

// --------------------------------------------------------------------------- list

export interface LoanFilters {
  /** Record limit for the person asking (common/access). */
  scope?: SQL;
  q?: string;
  status?: string[];
  rate_type?: string[];
  loan_type?: string[];
  covenant_state?: string[];
  lender_name?: string[];
  property_id?: string;
  asset_id?: string;
  maturity_from?: string;
  maturity_to?: string;
}

export function buildWhere(f: LoanFilters, skip: Set<string> = new Set()): SQL | undefined {
  const t = loans;
  const cols: Array<[keyof LoanFilters, any]> = [
    ["status", t.status], ["rate_type", t.rate_type], ["loan_type", t.loan_type],
    ["covenant_state", t.covenant_state], ["lender_name", t.lender_name],
  ];
  return and(
    isNull(t.deleted_at),
    f.scope,
    applySearch(f.q, [t.name, t.loan_number, t.lender_name]),
    ...cols.map(([key, col]) => (skip.has(key) ? undefined : inFilter(col, f[key] as string[] | undefined))),
    f.property_id
      ? or(
          eq(t.property_id, f.property_id),
          sql`${t.id} in (select ${loanProperties.loan_id} from ${loanProperties} where ${loanProperties.property_id} = ${f.property_id})`,
        )
      : undefined,
    f.asset_id ? eq(t.asset_id, f.asset_id) : undefined,
    rangeFilter(t.maturity_on, f.maturity_from, f.maturity_to),
  );
}

export async function toItems(db: Db, rows: Loan[]): Promise<Record<string, any>[]> {
  const s = await getSettings(db);
  const labels = await propLabels(db, rows.map((l) => l.property_id));
  return rows.map((l) => {
    const [, inWin, mtm] = refiWindow(l, s);
    return {
      id: l.id, name: l.name, loan_number: l.loan_number, label: loanLabel(l),
      property_id: l.property_id, property_label: l.property_id ? (labels[l.property_id] ?? null) : null,
      asset_id: l.asset_id, lender_name: l.lender_name, loan_type: l.loan_type, current_balance: l.current_balance,
      rate: l.rate, rate_type: l.rate_type, maturity_on: l.maturity_on, months_to_maturity: mtm,
      in_refi_window: inWin, cap_expires_on: l.cap_expires_on, status: l.status,
      covenant_state: l.covenant_state, updated_at: l.updated_at,
    };
  });
}

export async function toOut(db: Db, l: Loan): Promise<Record<string, any>> {
  const s = await getSettings(db);
  const links = await db.select().from(loanProperties).where(eq(loanProperties.loan_id, l.id));
  const labels = await propLabels(db, [l.property_id, ...links.map((x) => x.property_id)]);
  const owner = await userNames(db, [l.owner_id]);
  const [opens, inWin, mtm] = refiWindow(l, s);
  const g = parseGuarantors(l.guarantors);
  const pp = prepaymentIn.safeParse(l.prepayment ?? {});
  return {
    name: l.name, loan_number: l.loan_number, property_id: l.property_id, asset_id: l.asset_id,
    lender_organization_id: l.lender_organization_id, lender_name: l.lender_name, loan_type: l.loan_type,
    original_balance: l.original_balance, current_balance: l.current_balance, originated_on: l.originated_on,
    maturity_on: l.maturity_on, extension_options: l.extension_options ?? [], rate_type: l.rate_type, rate: l.rate,
    index_name: l.index_name, spread: l.spread, rate_floor: l.rate_floor, amortization_months: l.amortization_months,
    io_months: l.io_months, recourse: l.recourse, recourse_notes: l.recourse_notes, guarantors: g,
    prepayment: pp.success ? pp.data : l.prepayment, cap_strike: l.cap_strike, cap_provider: l.cap_provider,
    cap_expires_on: l.cap_expires_on, swap_rate: l.swap_rate, swap_expires_on: l.swap_expires_on, status: l.status,
    owner_id: l.owner_id, notes: l.notes,
    id: l.id, label: loanLabel(l),
    property_label: l.property_id ? (labels[l.property_id] ?? null) : null,
    lender_label: l.lender_name,
    owner_name: l.owner_id ? (owner[l.owner_id] ?? null) : null,
    covenant_state: l.covenant_state,
    annual_debt_service: l.status === "active" ? calc.annualDebtService(l) : null,
    months_to_maturity: mtm, refi_window_opens_on: opens, in_refi_window: inWin,
    collateral: links.map((x) => ({
      id: x.id, property_id: x.property_id, property_label: labels[x.property_id] ?? null,
      allocated_amount: x.allocated_amount, release_price: x.release_price, is_primary: x.property_id === l.property_id,
    })),
    created_at: l.created_at, updated_at: l.updated_at,
  };
}

function parseGuarantors(v: unknown): any[] {
  const list = (v as any[]) ?? [];
  const parsed = guarantorIn.array().safeParse(list);
  return parsed.success ? parsed.data : list;
}

// --------------------------------------------------------------------------- history

export async function addEvent(
  db: Db, loan: Loan, eventType: string, actor: Actor | null | undefined,
  o: { field?: string | null; from_value?: any; to_value?: any; effective_on?: string | null; note?: string | null } = {},
) {
  return insert(db, loanEvents, {
    loan_id: loan.id, event_type: eventType, field: o.field ?? null,
    from_value: audit.toJsonable(o.from_value ?? null), to_value: audit.toJsonable(o.to_value ?? null),
    effective_on: o.effective_on || todayStr(), note: o.note ?? null, actor_id: actor?.id ?? null,
    actor_name: actor?.full_name ?? null,
  });
}

function eventType(field: string, old: any, next: any): string {
  if (field === "current_balance") return "balance_change";
  if (["rate", "spread", "index_name", "rate_floor"].includes(field)) return "rate_change";
  if (field === "status") return ["paid_off", "defeased", "refinanced"].includes(next) ? "payoff" : "status_change";
  if (field === "maturity_on" && old && next && String(next) > String(old)) return "extension";
  return "modification";
}

// --------------------------------------------------------------------------- mutations

/** Lists and search show `lender_name`, so a linked lender organization fills it in. */
async function nameLender(db: Db, values: Record<string, any>): Promise<void> {
  if (!values.lender_organization_id || values.lender_name) return;
  const [org] = await db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, values.lender_organization_id)).limit(1);
  if (org) values.lender_name = org.name;
}

export async function create(db: Db, data: LoanCreate, actor: CurrentUser): Promise<Loan> {
  const values: Record<string, any> = { ...data };
  await nameLender(db, values);
  if (values.current_balance === null || values.current_balance === undefined) values.current_balance = values.original_balance;
  const loan = await insert(db, loans, { ...values, covenant_state: "none", created_by_id: actor.id, updated_by_id: actor.id } as never);
  if (loan.property_id) {
    await insert(db, loanProperties, { loan_id: loan.id, property_id: loan.property_id, added_by_id: actor.id });
  }
  await addEvent(db, loan, "created", actor, {
    to_value: { balance: loan.current_balance, rate: loan.rate, maturity_on: loan.maturity_on },
    effective_on: loan.originated_on,
  });
  await audit.record(db, {
    actor, action: "loan.created", entity_type: ENTITY, entity_id: loan.id, summary: loanLabel(loan), ip_address: actor.ip_address,
  });
  await events.emit(db, "loan.created", { loan_id: loan.id, property_id: loan.property_id, actor });
  await db.commit();
  return loan;
}

export async function update(db: Db, loan: Loan, data: LoanUpdate, actor: CurrentUser): Promise<Loan> {
  const { effective_on, change_note, ...raw } = data;
  const values: Record<string, any> = Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== undefined));
  for (const k of ["guarantors", "prepayment", "extension_options"]) {
    if (k in values && values[k] === null) values[k] = k !== "prepayment" ? [] : {};
  }
  if (values.lender_organization_id && values.lender_organization_id !== loan.lender_organization_id) await nameLender(db, values);
  const changes = diffObj(loan, values);
  if (!Object.keys(changes).length) return loan;
  for (const [field, ch] of Object.entries(changes)) {
    if (MATERIAL_FIELDS.has(field)) {
      await addEvent(db, loan, eventType(field, ch.from, ch.to), actor, {
        field, from_value: ch.from, to_value: ch.to, effective_on, note: change_note,
      });
    }
  }
  await patch(db, loans, loan, { ...values, updated_by_id: actor.id } as never);
  if ("property_id" in changes && loan.property_id) {
    const [exists] = await db
      .select()
      .from(loanProperties)
      .where(and(eq(loanProperties.loan_id, loan.id), eq(loanProperties.property_id, loan.property_id)))
      .limit(1);
    if (!exists) await insert(db, loanProperties, { loan_id: loan.id, property_id: loan.property_id, added_by_id: actor.id });
  }
  await audit.record(db, {
    actor, action: "loan.updated", entity_type: ENTITY, entity_id: loan.id, changes, summary: change_note,
    ip_address: actor.ip_address,
  });
  await events.emit(db, "loan.updated", {
    loan_id: loan.id, property_id: loan.property_id, changed: new Set(Object.keys(changes)), actor,
  });
  await db.commit();
  return loan;
}

export async function archive(db: Db, loan: Loan, actor: CurrentUser): Promise<void> {
  await patch(db, loans, loan, { deleted_at: new Date(), updated_by_id: actor.id });
  await audit.record(db, {
    actor, action: "loan.archived", entity_type: ENTITY, entity_id: loan.id, summary: loanLabel(loan), ip_address: actor.ip_address,
  });
  await db.commit();
}

export async function addCollateral(db: Db, loan: Loan, data: CollateralIn, actor: CurrentUser): Promise<LoanProperty> {
  const prop = await getRow(db, properties, data.property_id);
  if (!prop || prop.deleted_at) throw new HttpError(404, "Property not found");
  const [existing] = await db
    .select()
    .from(loanProperties)
    .where(and(eq(loanProperties.loan_id, loan.id), eq(loanProperties.property_id, data.property_id)))
    .limit(1);
  let link: LoanProperty;
  if (!existing) {
    link = await insert(db, loanProperties, {
      loan_id: loan.id, property_id: data.property_id, added_by_id: actor.id,
      allocated_amount: data.allocated_amount, release_price: data.release_price,
    });
  } else {
    link = await patch(db, loanProperties, existing, { allocated_amount: data.allocated_amount, release_price: data.release_price });
  }
  await addEvent(db, loan, "collateral_change", actor, {
    field: "collateral", to_value: data, note: `Collateral: ${prop.name || prop.address_line}`,
  });
  await audit.record(db, {
    actor, action: "loan.collateral_added", entity_type: ENTITY, entity_id: loan.id, changes: data, ip_address: actor.ip_address,
  });
  await db.commit();
  return link;
}

export async function removeCollateral(db: Db, loan: Loan, linkId: string, actor: CurrentUser): Promise<void> {
  const link = await getRow(db, loanProperties, linkId);
  if (!link || link.loan_id !== loan.id) throw new HttpError(404, "Collateral link not found");
  if (link.property_id === loan.property_id) {
    throw new HttpError(409, "The primary property cannot be removed; change the loan's property instead");
  }
  await addEvent(db, loan, "collateral_change", actor, {
    field: "collateral", from_value: { property_id: link.property_id, allocated_amount: link.allocated_amount },
    note: "Collateral released",
  });
  await remove(db, loanProperties, link);
  await audit.record(db, {
    actor, action: "loan.collateral_removed", entity_type: ENTITY, entity_id: loan.id,
    changes: { property_id: link.property_id }, ip_address: actor.ip_address,
  });
  await db.commit();
}

// --------------------------------------------------------------------------- automation scan

/** Maturity windows, refi windows, cap expirations, due covenant tests and overdue lender reports. Does not commit. */
export async function scan(db: Db, actor: Actor): Promise<Record<string, any>> {
  const { createTask, raiseAlert } = await import("../tasks/service");
  const s = await getSettings(db);
  const today = todayStr();
  const rows = await db.select().from(loans).where(and(isNull(loans.deleted_at), eq(loans.status, "active")));
  const labels = await propLabels(db, rows.map((l) => l.property_id));
  const counts: Record<string, number> = {};
  const bump = (k: string) => (counts[k] = (counts[k] ?? 0) + 1);
  for (const l of rows) {
    const label = stripChars(`${loanLabel(l)} · ${l.property_id ? (labels[l.property_id] ?? "") : ""}`, " ·");
    const owner = l.owner_id;
    if (l.maturity_on) {
      const mtm = monthsBetween(today, l.maturity_on);
      for (const lead of [...(s.maturity_lead_months as number[])].sort((x, y) => x - y)) {
        if (mtm <= lead) {
          const key = `loan:${l.id}:maturity:${lead}:${l.maturity_on}`;
          const [found] = await db.select({ id: alerts.id }).from(alerts).where(eq(alerts.idempotency_key, key)).limit(1);
          if (!found) {
            await raiseAlert(db, {
              title: `Loan matures in ${Math.max(mtm, 0)} months: ${loanLabel(l)}`,
              reason: `Maturity ${l.maturity_on} is within the ${lead}-month lead time. ` +
                `Balance ${fmtMoney(Number(l.current_balance || 0), 0)}.`,
              severity: mtm <= 3 ? "critical" : mtm <= 6 ? "high" : "medium",
              owner_id: owner, related_type: "loan", related_id: l.id, related_label: label,
              rule_key: "debt.maturity_window", idempotency_key: key, due_at: dueDt(l.maturity_on),
            });
            await events.emit(db, "loan.maturity_window", {
              loan_id: l.id, property_id: l.property_id, months_to_maturity: mtm, actor,
            });
            bump("maturity_alerts");
          }
          break;
        }
      }
      const [opens, inWin] = refiWindow(l, s);
      if (inWin) {
        const key = `loan:${l.id}:refi_window:${l.maturity_on}`;
        await createTask(db, {
          title: `Refinance analysis: ${loanLabel(l)}`, assignee_id: owner, due_at: dueDt(addDays(today, 14)),
          task_type: "review", priority: "high",
          description: `Refinance window opened ${opens} ahead of maturity ${l.maturity_on}.`,
          related_type: "loan", related_id: l.id, related_label: label, source: "debt.refi_window",
          idempotency_key: key, actor_id: actor?.id ?? null,
        });
        bump("refi_windows");
      }
    }
    if (l.rate_type === "floating" && l.cap_expires_on) {
      const days = daysBetween(l.cap_expires_on, today);
      for (const lead of [...(s.cap_lead_days as number[])].sort((x, y) => x - y)) {
        if (days >= 0 && days <= lead) {
          await raiseAlert(db, {
            title: `Rate cap expires in ${days} days: ${loanLabel(l)}`,
            reason: `Interest rate cap (${l.cap_strike ? pyStr(l.cap_strike) : "—"}% strike) expires ${l.cap_expires_on}; ` +
              "floating exposure becomes unhedged.",
            severity: days <= 30 ? "high" : "medium", owner_id: owner, related_type: "loan", related_id: l.id,
            related_label: label, rule_key: "debt.cap_expiration",
            idempotency_key: `loan:${l.id}:cap:${lead}:${l.cap_expires_on}`,
          });
          bump("cap_alerts");
          break;
        }
      }
    }
  }
  await audit.record(db, {
    actor, action: "loan.scan", entity_type: ENTITY, summary: `${rows.length} active loans`, changes: { ...counts },
  });
  return { loans: rows.length, ...counts };
}
