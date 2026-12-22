/**
 * Buyer interest per property: suggested → contacted → interested → touring → offer, or passed (with a reason).
 * A pass closes this one property for the buyer; the buyer stays open for every other property.
 */
import { and, desc, eq, inArray, isNull, type SQL } from "drizzle-orm";

import * as audit from "../../common/audit";
import type { CurrentUser } from "../../core/deps";
import { HttpError } from "../../core/http";
import { utcnow } from "../../core/security";
import type { Db } from "../../db";
import { insert, patch } from "../../db/orm";
import { organizations, people } from "../contacts/schema";
import { properties } from "../properties/schema";
import { propertyInterests, type PropertyInterest } from "./schema";
import type { InterestCreate, InterestUpdate, MilestoneIn } from "./schemas";

const ENTITY = "property_interest";

export interface InterestFilters {
  property_id?: string;
  person_id?: string;
  organization_id?: string;
  status?: string[];
}

export function buildWhere(f: InterestFilters): SQL | undefined {
  return and(
    isNull(propertyInterests.deleted_at),
    f.property_id ? eq(propertyInterests.property_id, f.property_id) : undefined,
    f.person_id ? eq(propertyInterests.person_id, f.person_id) : undefined,
    f.organization_id ? eq(propertyInterests.organization_id, f.organization_id) : undefined,
    f.status?.length ? inArray(propertyInterests.status, f.status) : undefined,
  );
}

export async function get(db: Db, id: string): Promise<PropertyInterest> {
  const [r] = await db.select().from(propertyInterests).where(and(eq(propertyInterests.id, id), isNull(propertyInterests.deleted_at)));
  if (!r) throw new HttpError(404, "Buyer interest not found");
  return r;
}

export async function toOuts(db: Db, rows: PropertyInterest[]) {
  const ids = (k: "person_id" | "organization_id" | "property_id") => [...new Set(rows.map((r) => r[k]).filter((x): x is string => !!x))];
  const [pids, oids, prids] = [ids("person_id"), ids("organization_id"), ids("property_id")];
  const ps = pids.length ? await db.select({ id: people.id, n: people.full_name }).from(people).where(inArray(people.id, pids)) : [];
  const os = oids.length ? await db.select({ id: organizations.id, n: organizations.name }).from(organizations).where(inArray(organizations.id, oids)) : [];
  const prs = prids.length
    ? await db.select({ id: properties.id, n: properties.name, a: properties.address_line, c: properties.city, s: properties.state }).from(properties).where(inArray(properties.id, prids))
    : [];
  const names = new Map([...ps, ...os].map((r) => [r.id, r.n]));
  const props = new Map(prs.map((r) => [r.id, { label: r.n || r.a, place: [r.c, r.s].filter(Boolean).join(", ") }]));
  return rows.map((r) => ({
    ...r,
    buyer_label: names.get(r.person_id ?? r.organization_id ?? "") ?? null,
    buyer_href: r.person_id ? `/people/${r.person_id}` : r.organization_id ? `/organizations/${r.organization_id}` : null,
    property_label: props.get(r.property_id)?.label ?? null,
    property_place: props.get(r.property_id)?.place ?? null,
  }));
}

export async function list(db: Db, f: InterestFilters) {
  return toOuts(db, await db.select().from(propertyInterests).where(buildWhere(f)).orderBy(desc(propertyInterests.status_changed_at)).limit(1000));
}

async function findExisting(db: Db, propertyId: string, personId?: string | null, orgId?: string | null) {
  const [r] = await db
    .select()
    .from(propertyInterests)
    .where(
      and(
        isNull(propertyInterests.deleted_at),
        eq(propertyInterests.property_id, propertyId),
        personId ? eq(propertyInterests.person_id, personId) : and(isNull(propertyInterests.person_id), eq(propertyInterests.organization_id, orgId!)),
      ),
    );
  return r;
}

const clean = (status: string | null | undefined, v: Record<string, unknown>) =>
  status && status !== "passed" ? { ...v, pass_reason: null, pass_notes: null } : v;

/** Creates the buyer's row for this property, or updates the one that exists (one row per buyer per property). */
export async function upsert(db: Db, data: InterestCreate, actor: CurrentUser): Promise<PropertyInterest> {
  const existing = await findExisting(db, data.property_id, data.person_id, data.organization_id);
  if (existing) return update(db, existing, { status: data.status, pass_reason: data.pass_reason, pass_notes: data.pass_notes, notes: data.notes ?? undefined }, actor);
  const r = await insert(db, propertyInterests, {
    ...clean(data.status, { ...data }), status_changed_at: utcnow(), created_by_id: actor.id, updated_by_id: actor.id,
  } as never);
  await audit.record(db, {
    actor, action: "property_interest.created", entity_type: ENTITY, entity_id: r.id, summary: `Buyer marked ${r.status}`, ip_address: actor.ip_address,
  });
  await db.commit();
  return r;
}

export async function update(db: Db, r: PropertyInterest, data: InterestUpdate, actor: CurrentUser): Promise<PropertyInterest> {
  const values: Record<string, unknown> = clean(data.status, Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)));
  const status = (values.status as string | undefined) ?? r.status;
  if (status === "passed" && !(values.pass_reason ?? r.pass_reason)) throw new HttpError(422, "Say why the buyer passed");
  const changes = audit.diff(r, values);
  if (!Object.keys(changes).length) return r;
  if ("status" in changes) values.status_changed_at = utcnow();
  await patch(db, propertyInterests, r, { ...values, updated_by_id: actor.id } as never);
  await audit.record(db, {
    actor, action: "property_interest.updated", entity_type: ENTITY, entity_id: r.id,
    summary: "status" in changes ? `Buyer marked ${status}` : "Buyer interest updated", changes, ip_address: actor.ip_address,
  });
  await db.commit();
  return r;
}

export async function archive(db: Db, r: PropertyInterest, actor: CurrentUser): Promise<void> {
  await patch(db, propertyInterests, r, { deleted_at: utcnow(), updated_by_id: actor.id } as never);
  await audit.record(db, { actor, action: "property_interest.deleted", entity_type: ENTITY, entity_id: r.id, summary: "Buyer interest removed", ip_address: actor.ip_address });
  await db.commit();
}

/** Status per buyer for one property, keyed by person or company id. */
export async function statusByBuyer(db: Db, propertyId: string) {
  const rows = await db.select().from(propertyInterests).where(buildWhere({ property_id: propertyId }));
  return new Map(rows.map((r) => [r.person_id ?? r.organization_id ?? "", r]));
}

const STAGE_ORDER = ["suggested", "contacted", "interested", "touring", "offer"];
const atLeast = (cur: string, want: string) => (cur === "passed" || STAGE_ORDER.indexOf(cur) >= STAGE_ORDER.indexOf(want) ? cur : want);

/** Record what went to the buyer: brochure (only once approved), NDA sent/signed, tour booked/done/cancelled. */
export async function milestone(db: Db, r: PropertyInterest, m: MilestoneIn, actor: CurrentUser): Promise<PropertyInterest> {
  const at = m.at ?? utcnow();
  const set: Record<string, unknown> = {};
  let summary = "";
  switch (m.kind) {
    case "brochure_sent": {
      const [p] = await db.select({ ok: properties.brochure_approved_at }).from(properties).where(eq(properties.id, r.property_id));
      if (!p?.ok) throw new HttpError(422, "The brochure isn't approved yet, so it can't be sent");
      Object.assign(set, { brochure_sent_at: at, status: atLeast(r.status, "contacted") });
      summary = "Brochure sent";
      break;
    }
    case "clear_brochure":
      Object.assign(set, { brochure_sent_at: null });
      summary = "Brochure sent date cleared";
      break;
    case "nda_sent":
      Object.assign(set, { nda_sent_at: at, status: atLeast(r.status, "contacted") });
      summary = "NDA sent";
      break;
    case "nda_signed":
      Object.assign(set, { nda_signed_at: at, nda_sent_at: r.nda_sent_at ?? at, nda_document_id: m.document_id ?? r.nda_document_id, status: atLeast(r.status, "interested") });
      summary = "NDA signed";
      break;
    case "clear_nda":
      Object.assign(set, { nda_sent_at: null, nda_signed_at: null, nda_document_id: null });
      summary = "NDA cleared";
      break;
    case "tour_booked":
      if (!m.at) throw new HttpError(422, "Pick the tour date");
      Object.assign(set, { tour_at: m.at, tour_status: "booked", status: atLeast(r.status, "touring") });
      summary = "Tour booked";
      break;
    case "tour_done":
      Object.assign(set, { tour_at: r.tour_at ?? at, tour_status: "done", status: atLeast(r.status, "touring") });
      summary = "Tour done";
      break;
    case "tour_cancelled":
      Object.assign(set, { tour_status: "cancelled" });
      summary = "Tour cancelled";
      break;
  }
  if (set.status && set.status !== r.status) set.status_changed_at = utcnow();
  else delete set.status;
  const changes = audit.diff(r, set);
  await patch(db, propertyInterests, r, { ...set, updated_by_id: actor.id } as never);
  await audit.record(db, { actor, action: `property_interest.${m.kind}`, entity_type: ENTITY, entity_id: r.id, summary, changes, ip_address: actor.ip_address });
  await audit.record(db, { actor, action: `property.buyer_${m.kind}`, entity_type: "property", entity_id: r.property_id, summary, ip_address: actor.ip_address });
  await db.commit();
  return r;
}
