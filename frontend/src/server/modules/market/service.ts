/**
 * On-market listings: Crexi / LoopNet / CoStar listings come in from saved-search alert emails (read from the
 * connected Gmail) and from exported files, are scored against the buy box, and kept once each. A listing seen again
 * updates its price and cap rate (with history) instead of making a duplicate.
 */
import { and, count, desc, eq, ilike, isNull, or, type SQL } from "drizzle-orm";

import * as audit from "../../common/audit";
import { normalizeAddress } from "../../common/normalize";
import type { CurrentUser } from "../../core/deps";
import { HttpError } from "../../core/http";
import type { Db } from "../../db";
import { insert, patch } from "../../db/orm";
import { call } from "../google/client";
import { googleAccounts, type GoogleAccount } from "../google/schema";
import * as propertyService from "../properties/service";
import { propertyCreate } from "../properties/schemas";
import { evaluate, guessType } from "./buybox";
import { parseAlert, type Draft } from "./parse";
import { marketListings, marketMailSeen, type MarketListing } from "./schema";

const ENTITY = "market_listing";
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
/** Saved-search alerts from the three sites. */
export const ALERT_QUERY = "from:(crexi.com OR loopnet.com OR costar.com) newer_than:30d";

const keyOf = (d: Draft, normalized: string | null) =>
  (d.source_id ? `${d.source}:${d.source_id}` : `addr:${normalized ?? (d.name ?? "").toUpperCase()}`).slice(0, 420);

/** The CRM property at this address, with or without the zip code. */
async function propertyAt(db: Db, a: { address_line: string | null; city: string | null; state: string | null; postal_code: string | null }) {
  if (!a.address_line) return null;
  for (const key of [normalizeAddress(a.address_line, a.city, a.state, a.postal_code), normalizeAddress(a.address_line, a.city, a.state)]) {
    const [p] = await propertyService.findDuplicates(db, key);
    if (p) return p.id;
  }
  return null;
}

export interface IngestResult { found: number; created: number; updated: number; pursue: number; ids: string[] }

/** Saves listings: new ones are scored and added, known ones get the latest price and cap rate. */
export async function ingest(db: Db, drafts: Draft[], actor: CurrentUser, o: { gmail_id?: string | null; at?: Date } = {}): Promise<IngestResult> {
  const r: IngestResult = { found: drafts.length, created: 0, updated: 0, pursue: 0, ids: [] };
  for (const d of drafts) {
    if (!d.address_line && !d.source_id) continue;
    // Listings match on street, city and state only: one site shows the zip, another does not.
    const normalized = d.address_line ? normalizeAddress(d.address_line, d.city, d.state) : null;
    const key = keyOf(d, normalized);
    const type = d.property_type ?? guessType([d.name, d.description].filter(Boolean).join(" "));
    const facts = { ...d, property_type: type };
    // Same listing by its site id, or the same address seen from another site or file.
    const [old] = await db.select().from(marketListings).where(and(
      isNull(marketListings.deleted_at),
      normalized ? or(eq(marketListings.dedup_key, key), eq(marketListings.normalized_address, normalized)) : eq(marketListings.dedup_key, key),
    )).limit(1);
    const now = o.at ?? new Date();
    if (old) {
      const merged = {
        ...Object.fromEntries(Object.entries(facts).filter(([k, v]) => v != null && k !== "source" && k !== "source_id" && k !== "description")),
        description: old.description && d.description && !old.description.includes(d.description.slice(0, 60)) ? `${old.description} | ${d.description}`.slice(0, 4000) : old.description ?? d.description,
      } as Partial<MarketListing>;
      const next = { ...old, ...merged };
      const s = evaluate({ ...next, asking_price: next.asking_price, cap_rate: next.cap_rate });
      const priceChanged = (d.asking_price != null && d.asking_price !== old.asking_price) || (d.cap_rate != null && d.cap_rate !== old.cap_rate);
      await patch(db, marketListings, old, {
        ...merged, score: s.score, decision: s.decision, reasons: s.reasons, last_seen_at: now > old.last_seen_at ? now : old.last_seen_at, seen_count: old.seen_count + 1,
        url: old.url ?? d.url, source_id: old.source_id ?? d.source_id,
        price_history: priceChanged ? [...old.price_history, { at: now.toISOString(), price: d.asking_price, cap_rate: d.cap_rate }] : old.price_history,
        updated_by_id: actor.id,
      } as never);
      r.updated++; r.ids.push(old.id);
      continue;
    }
    const s = evaluate(facts);
    const row = await insert(db, marketListings, {
      ...facts, dedup_key: key, normalized_address: normalized, score: s.score, decision: s.decision, reasons: s.reasons,
      price_history: [{ at: now.toISOString(), price: d.asking_price, cap_rate: d.cap_rate }], gmail_id: o.gmail_id ?? null,
      first_seen_at: now, last_seen_at: now,
      created_by_id: actor.id, updated_by_id: actor.id,
      // Already a CRM property at this address: link it so nobody adds it twice.
      property_id: d.address_line ? await propertyAt(db, d) : null,
    } as never);
    r.created++; r.ids.push(row.id);
    if (s.decision === "pursue") r.pursue++;
  }
  return r;
}

// ---- Gmail alerts ----

interface Part { mimeType?: string; headers?: { name: string; value: string }[]; body?: { data?: string }; parts?: Part[] }
const b64 = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf-8");
function bodyOf(p: Part | undefined): string {
  const all: Part[] = [];
  const walk = (x?: Part) => { if (!x) return; all.push(x); x.parts?.forEach(walk); };
  walk(p);
  const html = all.find((x) => x.mimeType === "text/html" && x.body?.data);
  if (html) return b64(html.body!.data!);
  const plain = all.find((x) => x.mimeType === "text/plain" && x.body?.data);
  return plain ? b64(plain.body!.data!).replace(/(https?:\/\/\S+)/g, " [[$1]] ").replace(/\n/g, "<br>") : "";
}

/** Reads new alert emails in one Google account. Each email is read once. */
export async function scanAccount(db: Db, acc: GoogleAccount, actor: CurrentUser, q = ALERT_QUERY) {
  const total = { emails: 0, found: 0, created: 0, updated: 0, pursue: 0 };
  // Gmail lists newest first; read oldest first so a later email's price and facts win and price history runs in order.
  const ids: string[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 5; page++) {
    const list = await call<{ messages?: { id: string }[]; nextPageToken?: string }>(db, acc, `${GMAIL}/messages?${new URLSearchParams({ q, maxResults: "100", ...(pageToken ? { pageToken } : {}) })}`);
    ids.push(...(list.messages ?? []).map((m) => m.id));
    pageToken = list.nextPageToken;
    if (!pageToken) break;
  }
  for (const id of ids.reverse()) {
    const [seen] = await db.select({ id: marketMailSeen.id }).from(marketMailSeen).where(and(eq(marketMailSeen.account_id, acc.id), eq(marketMailSeen.gmail_id, id))).limit(1);
    if (seen) continue;
    const full = await call<{ payload?: Part; internalDate?: string }>(db, acc, `${GMAIL}/messages/${id}?format=full`);
    const h = (n: string) => full.payload?.headers?.find((x) => x.name.toLowerCase() === n)?.value ?? null;
    const drafts = parseAlert(bodyOf(full.payload), h("from"), h("subject") ?? "");
    const r = await ingest(db, drafts, actor, { gmail_id: id, at: full.internalDate ? new Date(Number(full.internalDate)) : undefined });
    await insert(db, marketMailSeen, { account_id: acc.id, gmail_id: id, subject: (h("subject") ?? "").slice(0, 500), found: r.found } as never);
    await db.commit();
    total.emails++; total.found += r.found; total.created += r.created; total.updated += r.updated; total.pursue += r.pursue;
  }
  return total;
}

/** All connected accounts (scheduled every 15 minutes). An account that fails is skipped, not fatal. */
export async function scanAll(db: Db, actor: CurrentUser) {
  const accs = await db.select().from(googleAccounts).where(and(isNull(googleAccounts.deleted_at), eq(googleAccounts.status, "connected")));
  const out: Record<string, unknown> = {};
  for (const a of accs) {
    try { out[a.email] = await scanAccount(db, a, actor); }
    catch (e) { out[a.email] = { error: (e as Error).message }; }
  }
  return { accounts: accs.length, ...out };
}

// ---- review ----

export interface ListFilters { decision?: string; review?: string; source?: string; q?: string; city?: string }

export function buildWhere(f: ListFilters, skip?: "decision" | "review"): SQL | undefined {
  const like = f.q ? `%${f.q}%` : null;
  return and(
    isNull(marketListings.deleted_at),
    f.decision && skip !== "decision" ? eq(marketListings.decision, f.decision) : undefined,
    f.review && skip !== "review" ? (f.review === "open" ? or(eq(marketListings.review, "new"), eq(marketListings.review, "reviewing")) : eq(marketListings.review, f.review)) : undefined,
    f.source ? eq(marketListings.source, f.source) : undefined,
    f.city ? ilike(marketListings.city, f.city) : undefined,
    like ? or(ilike(marketListings.name, like), ilike(marketListings.address_line, like), ilike(marketListings.city, like), ilike(marketListings.tenant_name, like), ilike(marketListings.description, like)) : undefined,
  );
}

export async function list(db: Db, f: ListFilters, limit = 300) {
  const items = await db.select().from(marketListings).where(buildWhere(f)).orderBy(desc(marketListings.score), desc(marketListings.first_seen_at)).limit(limit);
  const counts = async (col: typeof marketListings.decision | typeof marketListings.review, skip: "decision" | "review") =>
    Object.fromEntries((await db.select({ k: col, n: count() }).from(marketListings).where(buildWhere(f, skip)).groupBy(col)).map((r) => [r.k, r.n]));
  return { items, counts: { decision: await counts(marketListings.decision, "decision"), review: await counts(marketListings.review, "review") } };
}

export async function get(db: Db, id: string): Promise<MarketListing> {
  const [l] = await db.select().from(marketListings).where(and(eq(marketListings.id, id), isNull(marketListings.deleted_at)));
  if (!l) throw new HttpError(404, "Listing not found");
  return l;
}

export async function setReview(db: Db, l: MarketListing, review: string, note: string | null | undefined, actor: CurrentUser) {
  await patch(db, marketListings, l, { review, review_note: note ?? l.review_note, updated_by_id: actor.id } as never);
  await audit.record(db, { actor, action: `market_listing.${review}`, entity_type: ENTITY, entity_id: l.id, summary: l.name || l.address_line || "", ip_address: actor.ip_address });
  await db.commit();
  return l;
}

const TYPES = new Set(["retail", "stnl", "multi_tenant_retail", "gas_convenience", "medical", "office", "industrial", "multifamily", "hospitality", "ground_lease", "land", "mixed_use", "other"]);

/** Adds the listing to Properties (or links the property already at that address) so the team can work it. */
export async function addToProperties(db: Db, l: MarketListing, actor: CurrentUser) {
  if (!l.address_line) throw new HttpError(422, "This listing has no street address, so it cannot be added as a property");
  let propertyId = l.property_id;
  let existed = !!propertyId;
  if (!propertyId) {
    const at = await propertyAt(db, l);
    if (at) { propertyId = at; existed = true; }
  }
  if (!propertyId) {
    const site = { crexi: "Crexi", loopnet: "LoopNet", costar: "CoStar" }[l.source] ?? "Listing export";
    const noi = l.asking_price && l.cap_rate ? Math.round(l.asking_price * l.cap_rate) / 100 : null;
    const p = await propertyService.create(db, propertyCreate.parse({
      name: l.name?.slice(0, 200) ?? null, address_line: l.address_line, city: l.city, state: l.state, postal_code: l.postal_code,
      property_type: l.property_type && TYPES.has(l.property_type) ? l.property_type : "other",
      building_area_sf: l.building_sf, land_area_acres: l.land_acres, year_built: l.year_built && l.year_built >= 1700 && l.year_built <= 2100 ? l.year_built : null,
      asking_price: l.asking_price, noi, wale_years: l.lease_years, tenant_name: l.tenant_name?.slice(0, 200) ?? null,
      lease_type: l.lease_type && ["absolute_nnn", "nnn", "ground_lease", "modified_gross", "gross"].includes(l.lease_type) ? l.lease_type : null,
      listing_status: "off_market", tags: ["on-market", l.source],
      notes: [`On-market listing from ${site} (buy box ${l.score}/100, ${l.decision}).`, l.url ? `Listing: ${l.url}` : null, l.broker ? `Broker: ${l.broker}` : null].filter(Boolean).join("\n"),
      provenance: { source: site, confidence: 0.6 },
    }), actor);
    propertyId = p.id;
  }
  await patch(db, marketListings, l, { property_id: propertyId, review: "added", updated_by_id: actor.id } as never);
  await audit.record(db, { actor, action: "market_listing.added", entity_type: ENTITY, entity_id: l.id, summary: l.name || l.address_line || "", ip_address: actor.ip_address });
  await db.commit();
  return { property_id: propertyId, existed };
}

/** Scores every listing again (after the buy box rules change). */
export async function rescoreAll(db: Db) {
  const rows = await db.select().from(marketListings).where(isNull(marketListings.deleted_at));
  for (const l of rows) {
    // Keep a type the listing site gave; guess only when there is none.
    const type = l.property_type ?? guessType([l.name, l.tenant_name, l.description].filter(Boolean).join(" "));
    const s = evaluate({ ...l, property_type: type });
    if (type !== l.property_type) await db.update(marketListings).set({ property_type: type }).where(eq(marketListings.id, l.id));
    if (s.score !== l.score || s.decision !== l.decision) await patch(db, marketListings, l, { score: s.score, decision: s.decision, reasons: s.reasons } as never);
    else await db.update(marketListings).set({ reasons: s.reasons }).where(eq(marketListings.id, l.id));
  }
  await db.commit();
  return { rescored: rows.length };
}
