/**
 * Buy boxes: a buyer's buying criteria, and scoring a property against them.
 * Each criterion that is set is checked; a property passes only when every set criterion passes,
 * fails as soon as one fails, and otherwise needs data (some fact about the property is not known yet).
 */
import { and, desc, eq, inArray, isNull, type SQL } from "drizzle-orm";

import * as audit from "../../common/audit";
import type { CurrentUser } from "../../core/deps";
import { HttpError } from "../../core/http";
import { utcnow } from "../../core/security";
import type { Db } from "../../db";
import { insert, patch } from "../../db/orm";
import { organizations, people } from "../contacts/schema";
import { properties, type Property } from "../properties/schema";
import { buyBoxes, LEASE_TYPES, TENANT_CREDIT, type BuyBox } from "./schema";
import { statusByBuyer } from "./interests";
import type { BuyBoxCreate, BuyBoxUpdate } from "./schemas";

const ENTITY = "buy_box";

export type CheckState = "pass" | "fail" | "unknown";
export type MatchResult = "pass" | "fail" | "insufficient_data";
export interface Check {
  key: string;
  label: string;
  state: CheckState;
  detail: string;
}

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const lower = (xs: readonly string[] | null | undefined) => (xs ?? []).map((x) => x.trim().toLowerCase());

export function capRate(p: Pick<Property, "noi" | "asking_price">): number | null {
  return p.noi != null && p.asking_price ? (Number(p.noi) / Number(p.asking_price)) * 100 : null;
}

/** Score one property against one buy box. */
export function evaluate(b: BuyBox, p: Property): { result: MatchResult; checks: Check[] } {
  const checks: Check[] = [];
  const add = (key: string, label: string, state: CheckState, detail: string) => checks.push({ key, label, state, detail });

  const inList = (key: string, label: string, wanted: readonly string[], have: string | null | undefined) => {
    if (!wanted.length) return;
    if (!have) return add(key, label, "unknown", `Property has no ${label.toLowerCase()} yet`);
    const ok = lower(wanted).includes(have.trim().toLowerCase());
    add(key, label, ok ? "pass" : "fail", ok ? have : `${have} is not in ${wanted.join(", ")}`);
  };
  inList("state", "State", b.states, p.state);
  inList("city", "City", b.cities, p.city);
  inList("county", "County", b.counties, p.county);
  inList("property_type", "Property type", b.property_types, p.property_type);

  const range = (key: string, label: string, min: number | null, max: number | null, have: number | null, fmt: (n: number) => string) => {
    if (min == null && max == null) return;
    if (have == null) return add(key, label, "unknown", `Property has no ${label.toLowerCase()} yet`);
    const ok = (min == null || have >= min) && (max == null || have <= max);
    const want = min != null && max != null ? `${fmt(min)} to ${fmt(max)}` : min != null ? `at least ${fmt(min)}` : `at most ${fmt(max!)}`;
    add(key, label, ok ? "pass" : "fail", `${fmt(have)}${ok ? "" : `, wants ${want}`}`);
  };
  range("price", "Asking price", b.min_price, b.max_price, p.asking_price, money);
  range("cap_rate", "Cap rate", b.min_cap_rate, b.max_cap_rate, capRate(p), (n) => `${n.toFixed(2)}%`);
  range("building_sf", "Building size", b.min_building_sf, b.max_building_sf, p.building_area_sf, (n) => `${Math.round(n).toLocaleString("en-US")} SF`);
  range("lease_years", "Lease term remaining", b.min_lease_years, null, p.wale_years, (n) => `${n.toFixed(1)} years`);
  range("occupancy", "Occupancy", b.min_occupancy_pct, null, p.occupancy_pct, (n) => `${Math.round(n)}%`);

  // Tenant credit and lease type come from the property's lease fields, else its tags (and a ground-lease type).
  const tags = lower(p.tags);
  const tagged = (key: string, label: string, wanted: readonly string[], vocab: readonly string[], extra: (string | null)[] = []) => {
    if (!wanted.length) return;
    const field = extra.filter((x): x is string => !!x);
    const have = field.length ? field : tags.filter((t) => vocab.includes(t));
    if (!have.length) return add(key, label, "unknown", `Property has no ${label.toLowerCase()} yet`);
    const ok = have.some((h) => wanted.includes(h));
    add(key, label, ok ? "pass" : "fail", ok ? have.join(", ") : `${have.join(", ")}, wants ${wanted.join(", ")}`);
  };
  tagged("tenant_credit", "Tenant credit", b.tenant_credit, TENANT_CREDIT, [p.tenant_credit]);
  tagged("lease_type", "Lease type", b.lease_types, LEASE_TYPES, [p.lease_type ?? (p.property_type === "ground_lease" ? "ground_lease" : null)]);

  const result: MatchResult = checks.some((c) => c.state === "fail")
    ? "fail"
    : checks.some((c) => c.state === "unknown")
      ? "insufficient_data"
      : "pass";
  return { result, checks };
}

// ---- records ----

export async function get(db: Db, id: string): Promise<BuyBox> {
  const [b] = await db.select().from(buyBoxes).where(and(eq(buyBoxes.id, id), isNull(buyBoxes.deleted_at)));
  if (!b) throw new HttpError(404, "Buy box not found");
  return b;
}

export function buildWhere(f: { person_id?: string; organization_id?: string; active?: boolean }): SQL | undefined {
  return and(
    isNull(buyBoxes.deleted_at),
    f.person_id ? eq(buyBoxes.person_id, f.person_id) : undefined,
    f.organization_id ? eq(buyBoxes.organization_id, f.organization_id) : undefined,
    f.active === undefined ? undefined : eq(buyBoxes.is_active, f.active),
  );
}

async function buyerLabels(db: Db, rows: BuyBox[]) {
  const pids = [...new Set(rows.map((b) => b.person_id).filter((x): x is string => !!x))];
  const oids = [...new Set(rows.map((b) => b.organization_id).filter((x): x is string => !!x))];
  const ps = pids.length ? await db.select({ id: people.id, n: people.full_name }).from(people).where(inArray(people.id, pids)) : [];
  const os = oids.length ? await db.select({ id: organizations.id, n: organizations.name }).from(organizations).where(inArray(organizations.id, oids)) : [];
  return new Map([...ps, ...os].map((r) => [r.id, r.n]));
}

export async function toOuts(db: Db, rows: BuyBox[]) {
  const names = await buyerLabels(db, rows);
  return rows.map((b) => ({
    ...b,
    buyer_label: (b.person_id && names.get(b.person_id)) || (b.organization_id && names.get(b.organization_id)) || null,
    buyer_href: b.person_id ? `/people/${b.person_id}` : b.organization_id ? `/organizations/${b.organization_id}` : null,
  }));
}

export async function list(db: Db, where: SQL | undefined, limit = 200) {
  return toOuts(db, await db.select().from(buyBoxes).where(where).orderBy(desc(buyBoxes.updated_at)).limit(limit));
}

export async function create(db: Db, data: BuyBoxCreate, actor: CurrentUser): Promise<BuyBox> {
  const b = await insert(db, buyBoxes, { ...data, created_by_id: actor.id, updated_by_id: actor.id } as never);
  await audit.record(db, { actor, action: "buy_box.created", entity_type: ENTITY, entity_id: b.id, summary: b.name, ip_address: actor.ip_address });
  await db.commit();
  return b;
}

export async function update(db: Db, b: BuyBox, data: BuyBoxUpdate, actor: CurrentUser): Promise<BuyBox> {
  const values = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
  const changes = audit.diff(b, values);
  if (!Object.keys(changes).length) return b;
  await patch(db, buyBoxes, b, { ...values, updated_by_id: actor.id } as never);
  await audit.record(db, { actor, action: "buy_box.updated", entity_type: ENTITY, entity_id: b.id, summary: b.name, changes, ip_address: actor.ip_address });
  await db.commit();
  return b;
}

export async function archive(db: Db, b: BuyBox, actor: CurrentUser): Promise<void> {
  await patch(db, buyBoxes, b, { deleted_at: utcnow(), updated_by_id: actor.id } as never);
  await audit.record(db, { actor, action: "buy_box.deleted", entity_type: ENTITY, entity_id: b.id, summary: b.name, ip_address: actor.ip_address });
  await db.commit();
}

// ---- matching ----

const propLabel = (p: Property) => p.name || p.address_line;
const MATCH_ORDER: Record<MatchResult, number> = { pass: 0, insufficient_data: 1, fail: 2 };

/** Properties scored against one buy box: matches first, then ones needing data. Fails only when asked. */
export async function propertiesFor(db: Db, b: BuyBox, o: { include_fail?: boolean } = {}) {
  const rows = await db.select().from(properties).where(isNull(properties.deleted_at)).orderBy(desc(properties.updated_at)).limit(5000);
  return rows
    .map((p) => ({ p, ...evaluate(b, p) }))
    .filter((x) => o.include_fail || x.result !== "fail")
    .sort((a, b2) => MATCH_ORDER[a.result] - MATCH_ORDER[b2.result])
    .map(({ p, result, checks }) => ({
      property_id: p.id, property_label: propLabel(p), city: p.city, state: p.state, property_type: p.property_type,
      status: p.status, asking_price: p.asking_price, cap_rate: capRate(p), result, checks,
    }));
}

/** Active buy boxes scored against one property: which buyers it fits. */
export async function buyersFor(db: Db, p: Property, o: { include_fail?: boolean } = {}) {
  const boxes = await list(db, buildWhere({ active: true }), 5000);
  const interest = await statusByBuyer(db, p.id);
  return boxes
    .map((b) => ({ b, ...evaluate(b, p) }))
    .filter((x) => o.include_fail || x.result !== "fail")
    .sort((a, b2) => MATCH_ORDER[a.result] - MATCH_ORDER[b2.result])
    .map(({ b, result, checks }) => ({
      buy_box_id: b.id, buy_box_name: b.name, person_id: b.person_id, organization_id: b.organization_id,
      buyer_label: b.buyer_label, buyer_href: b.buyer_href, result, checks,
      interest_id: interest.get(b.person_id ?? b.organization_id ?? "")?.id ?? null,
      interest_status: interest.get(b.person_id ?? b.organization_id ?? "")?.status ?? null,
    }));
}
