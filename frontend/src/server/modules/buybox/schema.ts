import { boolean, doublePrecision, index, integer, pgTable, text, uuid, varchar } from "drizzle-orm/pg-core";

import { numericFloat, tz } from "../../db/columns";
import { entity, fk } from "../../db/entity";
import { organizations, people } from "../contacts/schema";
import { properties } from "../properties/schema";

export const TENANT_CREDIT = ["investment_grade", "national", "regional", "local"] as const;
export const LEASE_TYPES = ["absolute_nnn", "nnn", "ground_lease", "modified_gross", "gross"] as const;

/** A buyer's buying criteria. Every criterion is optional; a property is scored only on the ones that are set. */
export const buyBoxes = pgTable(
  "buy_boxes",
  {
    ...entity(),
    name: varchar("name", { length: 200 }).notNull(),
    person_id: fk("person_id", () => people.id, { onDelete: "cascade" }),
    organization_id: fk("organization_id", () => organizations.id, { onDelete: "cascade" }),
    is_active: boolean("is_active").notNull().$defaultFn(() => true),
    // Areas
    states: varchar("states", { length: 40 }).array().notNull().$defaultFn(() => []),
    cities: varchar("cities", { length: 120 }).array().notNull().$defaultFn(() => []),
    counties: varchar("counties", { length: 120 }).array().notNull().$defaultFn(() => []),
    // Product
    property_types: varchar("property_types", { length: 40 }).array().notNull().$defaultFn(() => []),
    min_price: numericFloat("min_price", 16, 2),
    max_price: numericFloat("max_price", 16, 2),
    min_cap_rate: doublePrecision("min_cap_rate"),
    max_cap_rate: doublePrecision("max_cap_rate"),
    min_building_sf: numericFloat("min_building_sf", 14, 2),
    max_building_sf: numericFloat("max_building_sf", 14, 2),
    // Tenant and lease preferences
    tenant_credit: varchar("tenant_credit", { length: 30 }).array().notNull().$defaultFn(() => []),
    lease_types: varchar("lease_types", { length: 30 }).array().notNull().$defaultFn(() => []),
    min_lease_years: doublePrecision("min_lease_years"),
    min_occupancy_pct: integer("min_occupancy_pct"),
    tenant_notes: text("tenant_notes"),
    notes: text("notes"),
  },
  (t) => [
    index("ix_buy_boxes_deleted_at").on(t.deleted_at),
    index("ix_buy_boxes_person_id").on(t.person_id),
    index("ix_buy_boxes_organization_id").on(t.organization_id),
    index("ix_buy_boxes_is_active").on(t.is_active),
  ],
);
export type BuyBox = typeof buyBoxes.$inferSelect;

export const INTEREST_STATUSES = ["suggested", "contacted", "interested", "touring", "offer", "passed"] as const;
export const PASS_REASONS = [
  "price", "cap_rate", "location", "tenant", "lease_term", "size", "property_type", "timing", "already_bought", "other",
] as const;

/** One buyer's interest in one property. A pass here closes only this property for the buyer, never the buyer. */
export const propertyInterests = pgTable(
  "property_interests",
  {
    ...entity(),
    property_id: fk("property_id", () => properties.id, { notNull: true, onDelete: "cascade" }),
    person_id: fk("person_id", () => people.id, { onDelete: "cascade" }),
    organization_id: fk("organization_id", () => organizations.id, { onDelete: "cascade" }),
    buy_box_id: fk("buy_box_id", () => buyBoxes.id),
    status: varchar("status", { length: 20 }).notNull().$defaultFn(() => "suggested"),
    pass_reason: varchar("pass_reason", { length: 30 }),
    pass_notes: text("pass_notes"),
    notes: text("notes"),
    status_changed_at: tz("status_changed_at").notNull().$defaultFn(() => new Date()),
    // What went to the buyer and when: the approved brochure, the NDA, a tour.
    brochure_sent_at: tz("brochure_sent_at"),
    nda_sent_at: tz("nda_sent_at"),
    nda_signed_at: tz("nda_signed_at"),
    nda_document_id: uuid("nda_document_id"),
    tour_at: tz("tour_at"),
    tour_status: varchar("tour_status", { length: 12 }),
  },
  (t) => [
    index("ix_property_interests_deleted_at").on(t.deleted_at),
    index("ix_property_interests_property_id").on(t.property_id),
    index("ix_property_interests_person_id").on(t.person_id),
    index("ix_property_interests_organization_id").on(t.organization_id),
    index("ix_property_interests_status").on(t.status),
  ],
);
export type PropertyInterest = typeof propertyInterests.$inferSelect;
