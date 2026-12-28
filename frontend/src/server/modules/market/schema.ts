import { doublePrecision, index, integer, jsonb, pgTable, text, unique, uuid, varchar } from "drizzle-orm/pg-core";

import { numericFloat, pk, tz } from "../../db/columns";
import { entity, fk } from "../../db/entity";
import { properties } from "../properties/schema";

export const SOURCES = ["crexi", "loopnet", "costar", "upload", "other"] as const;
export const DECISIONS = ["pursue", "watch", "pass"] as const;
export const LISTING_REVIEW = ["new", "reviewing", "added", "dismissed"] as const;

export interface Reason { label: string; points: number; tone: "good" | "bad" | "neutral" }

/** A property listed for sale on Crexi, LoopNet or CoStar, scored against the EquitiFy buy box. One row per listing. */
export const marketListings = pgTable(
  "market_listings",
  {
    ...entity(),
    /** source:listing id when the site gives one, else addr:normalized address. Keeps one row per listing. */
    dedup_key: varchar("dedup_key", { length: 420 }).notNull(),
    source: varchar("source", { length: 20 }).notNull(),
    source_id: varchar("source_id", { length: 120 }),
    url: text("url"),
    name: varchar("name", { length: 300 }),
    address_line: varchar("address_line", { length: 255 }),
    city: varchar("city", { length: 120 }),
    state: varchar("state", { length: 40 }),
    postal_code: varchar("postal_code", { length: 20 }),
    normalized_address: varchar("normalized_address", { length: 400 }),
    property_type: varchar("property_type", { length: 40 }),
    tenant_name: varchar("tenant_name", { length: 200 }),
    asking_price: numericFloat("asking_price", 16, 2),
    cap_rate: doublePrecision("cap_rate"),
    building_sf: numericFloat("building_sf", 14, 2),
    land_acres: numericFloat("land_acres", 12, 4),
    year_built: integer("year_built"),
    lease_type: varchar("lease_type", { length: 30 }),
    lease_years: doublePrecision("lease_years"),
    broker: varchar("broker", { length: 200 }),
    description: text("description"),
    score: integer("score").notNull().$defaultFn(() => 0),
    decision: varchar("decision", { length: 10 }).notNull().$defaultFn(() => "watch"),
    reasons: jsonb("reasons").$type<Reason[]>().notNull().$defaultFn(() => []),
    review: varchar("review", { length: 20 }).notNull().$defaultFn(() => "new"),
    review_note: text("review_note"),
    price_history: jsonb("price_history").$type<{ at: string; price: number | null; cap_rate: number | null }[]>().notNull().$defaultFn(() => []),
    first_seen_at: tz("first_seen_at").notNull().$defaultFn(() => new Date()),
    last_seen_at: tz("last_seen_at").notNull().$defaultFn(() => new Date()),
    seen_count: integer("seen_count").notNull().$defaultFn(() => 1),
    gmail_id: varchar("gmail_id", { length: 64 }),
    property_id: fk("property_id", () => properties.id),
  },
  (t) => [
    unique("uq_market_listings_dedup_key").on(t.dedup_key),
    index("ix_market_listings_decision").on(t.decision),
    index("ix_market_listings_review").on(t.review),
    index("ix_market_listings_normalized_address").on(t.normalized_address),
  ],
);
export type MarketListing = typeof marketListings.$inferSelect;

/** Alert emails already read, so each email is parsed once. */
export const marketMailSeen = pgTable(
  "market_mail_seen",
  {
    id: pk(),
    created_at: tz("created_at").notNull().$defaultFn(() => new Date()),
    account_id: uuid("account_id").notNull(),
    gmail_id: varchar("gmail_id", { length: 64 }).notNull(),
    subject: varchar("subject", { length: 500 }),
    found: integer("found").notNull().$defaultFn(() => 0),
  },
  (t) => [unique("uq_market_mail_seen").on(t.account_id, t.gmail_id)],
);
