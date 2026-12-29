/** A commission recorded on a deal (shown and added in Deal facts). */
import { date, doublePrecision, index, jsonb, pgTable, text, uuid, varchar } from "drizzle-orm/pg-core";

import { numericFloat, tz } from "../../db/columns";
import { entity, fk } from "../../db/entity";
import { teams, users } from "../auth/schema";
import { properties } from "../properties/schema";

export const SIDES = ["listing", "buyer", "tenant", "landlord", "dual", "other"] as const;

export const commissions = pgTable(
  "commissions",
  {
    ...entity(),
    // Brokerage module is loaded independently; plain UUID keeps this table independent of load order.
    brokerage_deal_id: uuid("brokerage_deal_id"),
    title: varchar("title", { length: 255 }).notNull(),
    agent_id: fk("agent_id", () => users.id),
    team_id: fk("team_id", () => teams.id),
    property_id: fk("property_id", () => properties.id),
    property_type: varchar("property_type", { length: 40 }),
    source: varchar("source", { length: 80 }),
    side: varchar("side", { length: 20 }),
    deal_volume: numericFloat("deal_volume", 16, 2),
    gross: numericFloat("gross", 16, 2).notNull().$defaultFn(() => 0),
    status: varchar("status", { length: 20 }).notNull().$defaultFn(() => "forecast"),
    probability: doublePrecision("probability"), // percent 0-100
    expected_close_on: date("expected_close_on", { mode: "string" }),
    expected_on: date("expected_on", { mode: "string" }), // expected payment date
    earned_on: date("earned_on", { mode: "string" }),
    paid_on: date("paid_on", { mode: "string" }),
    split_plan_id: uuid("split_plan_id"),
    // [{agent_id, share_pct, override_agent_pct}] - share of net GCI after referral
    participants: jsonb("participants").$type<any[]>().notNull().$defaultFn(() => []),
    referral_party: varchar("referral_party", { length: 200 }),
    referral_pct: doublePrecision("referral_pct"),
    referral_amount: numericFloat("referral_amount", 16, 2),
    // [{label, amount, agent_id}]
    deductions: jsonb("deductions").$type<any[]>().notNull().$defaultFn(() => []),
    house_amount: numericFloat("house_amount", 16, 2).notNull().$defaultFn(() => 0),
    agent_net_total: numericFloat("agent_net_total", 16, 2).notNull().$defaultFn(() => 0),
    calc: jsonb("calc").$type<Record<string, any>>().notNull().$defaultFn(() => ({})),
    approved_by_id: fk("approved_by_id", () => users.id),
    approved_at: tz("approved_at"),
    paid_total: numericFloat("paid_total", 16, 2).notNull().$defaultFn(() => 0),
    discrepancy: numericFloat("discrepancy", 16, 2).notNull().$defaultFn(() => 0),
    reconciliation_status: varchar("reconciliation_status", { length: 20 }).notNull().$defaultFn(() => "unpaid"),
    released_by_id: fk("released_by_id", () => users.id),
    released_at: tz("released_at"),
    release_note: text("release_note"),
    notes: text("notes"),
  },
  (t) => [
    index("ix_commissions_deleted_at").on(t.deleted_at),
    index("ix_commissions_brokerage_deal_id").on(t.brokerage_deal_id),
    index("ix_commissions_agent_id").on(t.agent_id),
    index("ix_commissions_team_id").on(t.team_id),
    index("ix_commissions_property_id").on(t.property_id),
    index("ix_commissions_property_type").on(t.property_type),
    index("ix_commissions_source").on(t.source),
    index("ix_commissions_side").on(t.side),
    index("ix_commissions_status").on(t.status),
    index("ix_commissions_expected_close_on").on(t.expected_close_on),
    index("ix_commissions_expected_on").on(t.expected_on),
    index("ix_commissions_earned_on").on(t.earned_on),
    index("ix_commissions_paid_on").on(t.paid_on),
    index("ix_commissions_split_plan_id").on(t.split_plan_id),
    index("ix_commissions_reconciliation_status").on(t.reconciliation_status),
  ],
);

export type Commission = typeof commissions.$inferSelect;
