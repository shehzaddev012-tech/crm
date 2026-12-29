import {
  date, doublePrecision, index, integer, jsonb, pgTable, text, unique, uuid, varchar, type AnyPgColumn,
} from "drizzle-orm/pg-core";

import { numericFloat, pk, tz } from "../../db/columns";
import { entity, fk } from "../../db/entity";
import { users } from "../auth/schema";
import { organizations } from "../contacts/schema";
import { properties } from "../properties/schema";

// NOT NULL ON DELETE CASCADE foreign key (typed as non-nullable, unlike the generic fk() helper)
const fkReq = (column: string, ref: () => AnyPgColumn) => uuid(column).notNull().references(ref, { onDelete: "cascade" });

export const LOAN_STATUSES = ["requested", "quoted", "approved", "active", "paid_off", "defeased", "refinanced", "default"] as const;
export const LOAN_TYPES = [
  "senior", "mezzanine", "bridge", "construction", "cmbs", "agency", "bank", "life_company", "seller_financing", "other",
] as const;
export const RATE_TYPES = ["fixed", "floating"] as const;
export const RECOURSE_TYPES = ["non_recourse", "partial", "full"] as const;
export const PREPAYMENT_TYPES = ["none", "open", "lockout", "yield_maintenance", "defeasance", "step_down"] as const;
export const EVENT_TYPES = [
  "created", "balance_change", "rate_change", "modification", "status_change", "payoff", "extension", "collateral_change",
] as const;
export const MATERIAL_FIELDS = new Set([
  "current_balance", "rate", "spread", "maturity_on", "status", "index_name", "amortization_months", "io_months",
  "cap_expires_on", "cap_strike", "prepayment", "recourse", "guarantors",
]);

export const loans = pgTable(
  "loans",
  {
    ...entity(),
    name: varchar("name", { length: 200 }),
    loan_number: varchar("loan_number", { length: 80 }),
    property_id: fk("property_id", () => properties.id),
    asset_id: uuid("asset_id"),
    lender_organization_id: fk("lender_organization_id", () => organizations.id),
    lender_name: varchar("lender_name", { length: 200 }),
    loan_type: varchar("loan_type", { length: 30 }).notNull().$defaultFn(() => "senior"),
    original_balance: numericFloat("original_balance", 16, 2),
    current_balance: numericFloat("current_balance", 16, 2),
    originated_on: date("originated_on", { mode: "string" }),
    maturity_on: date("maturity_on", { mode: "string" }),
    extension_options: jsonb("extension_options").$type<Array<Record<string, any>>>().notNull().$defaultFn(() => []), // [{months, fee_pct, conditions}]
    rate_type: varchar("rate_type", { length: 10 }).notNull().$defaultFn(() => "fixed"),
    rate: doublePrecision("rate"), // current all-in rate %
    index_name: varchar("index_name", { length: 40 }),
    spread: doublePrecision("spread"),
    rate_floor: doublePrecision("rate_floor"),
    amortization_months: integer("amortization_months"),
    io_months: integer("io_months"),
    recourse: varchar("recourse", { length: 20 }).notNull().$defaultFn(() => "non_recourse"),
    recourse_notes: text("recourse_notes"),
    // [{kind: person|organization, person_id, organization_id, name, guaranty_type, limit_amount}]
    guarantors: jsonb("guarantors").$type<Array<Record<string, any>>>().notNull().$defaultFn(() => []),
    prepayment: jsonb("prepayment").$type<Record<string, any>>().notNull().$defaultFn(() => ({})),
    cap_strike: doublePrecision("cap_strike"),
    cap_provider: varchar("cap_provider", { length: 160 }),
    cap_expires_on: date("cap_expires_on", { mode: "string" }),
    swap_rate: doublePrecision("swap_rate"),
    swap_expires_on: date("swap_expires_on", { mode: "string" }),
    status: varchar("status", { length: 20 }).notNull().$defaultFn(() => "active"),
    covenant_state: varchar("covenant_state", { length: 20 }).notNull().$defaultFn(() => "none"),
    owner_id: fk("owner_id", () => users.id),
    notes: text("notes"),
  },
  (t) => [
    index("ix_loans_deleted_at").on(t.deleted_at),
    index("ix_loans_property_id").on(t.property_id),
    index("ix_loans_asset_id").on(t.asset_id),
    index("ix_loans_lender_organization_id").on(t.lender_organization_id),
    index("ix_loans_lender_name").on(t.lender_name),
    index("ix_loans_loan_type").on(t.loan_type),
    index("ix_loans_maturity_on").on(t.maturity_on),
    index("ix_loans_rate_type").on(t.rate_type),
    index("ix_loans_cap_expires_on").on(t.cap_expires_on),
    index("ix_loans_status").on(t.status),
    index("ix_loans_covenant_state").on(t.covenant_state),
    index("ix_loans_owner_id").on(t.owner_id),
  ],
);
export type Loan = typeof loans.$inferSelect;

/** Cross-collateralisation: every property securing a loan, with allocated amount and release price. */
export const loanProperties = pgTable(
  "loan_properties",
  {
    id: pk(),
    loan_id: fkReq("loan_id", () => loans.id),
    property_id: fkReq("property_id", () => properties.id),
    allocated_amount: numericFloat("allocated_amount", 16, 2),
    release_price: numericFloat("release_price", 16, 2),
    added_at: tz("added_at").notNull().$defaultFn(() => new Date()),
    added_by_id: fk("added_by_id", () => users.id),
  },
  (t) => [
    unique("uq_loan_properties_pair").on(t.loan_id, t.property_id),
    index("ix_loan_properties_loan_id").on(t.loan_id),
    index("ix_loan_properties_property_id").on(t.property_id),
  ],
);
export type LoanProperty = typeof loanProperties.$inferSelect;

/** Immutable debt history: balance/rate/term/status changes are appended, never overwritten. */
export const loanEvents = pgTable(
  "loan_events",
  {
    id: pk(),
    loan_id: fkReq("loan_id", () => loans.id),
    event_type: varchar("event_type", { length: 30 }).notNull(),
    at: tz("at").notNull().$defaultFn(() => new Date()),
    effective_on: date("effective_on", { mode: "string" }),
    field: varchar("field", { length: 60 }),
    from_value: jsonb("from_value").$type<any>(),
    to_value: jsonb("to_value").$type<any>(),
    note: text("note"),
    actor_id: fk("actor_id", () => users.id),
    actor_name: varchar("actor_name", { length: 200 }),
  },
  (t) => [
    index("ix_loan_events_loan_id").on(t.loan_id),
    index("ix_loan_events_event_type").on(t.event_type),
    index("ix_loan_events_at").on(t.at),
  ],
);
export type LoanEvent = typeof loanEvents.$inferSelect;

/** Configurable lead times and current market terms (one JSON document per key). */
export const debtSettings = pgTable(
  "debt_settings",
  {
    ...entity(),
    key: varchar("key", { length: 60 }).notNull(),
    value: jsonb("value").$type<Record<string, any>>().notNull().$defaultFn(() => ({})),
  },
  (t) => [unique("uq_debt_settings_key").on(t.key), index("ix_debt_settings_deleted_at").on(t.deleted_at)],
);
export type DebtSetting = typeof debtSettings.$inferSelect;

// ---- Loan requests: one financing need sent to several lenders, each with its own follow-up and quote ----

export const LOAN_REQUEST_PURPOSES = ["acquisition", "refinance", "construction", "bridge", "other"] as const;
export const LOAN_REQUEST_STATUSES = ["open", "won", "closed"] as const;
export const LENDER_RESPONSES = ["sent", "quoted", "declined", "no_response", "accepted"] as const;

export const loanRequests = pgTable(
  "loan_requests",
  {
    ...entity(),
    title: varchar("title", { length: 200 }).notNull(),
    property_id: fk("property_id", () => properties.id),
    opportunity_id: uuid("opportunity_id"),
    purpose: varchar("purpose", { length: 20 }).notNull().$defaultFn(() => "acquisition"),
    amount: numericFloat("amount", 16, 2),
    needed_by: date("needed_by", { mode: "string" }),
    status: varchar("status", { length: 12 }).notNull().$defaultFn(() => "open"),
    owner_id: fk("owner_id", () => users.id),
    loan_id: fk("loan_id", () => loans.id), // set when a quote is accepted and becomes a loan
    notes: text("notes"),
  },
  (t) => [
    index("ix_loan_requests_deleted_at").on(t.deleted_at),
    index("ix_loan_requests_property_id").on(t.property_id),
    index("ix_loan_requests_opportunity_id").on(t.opportunity_id),
    index("ix_loan_requests_status").on(t.status),
  ],
);
export type LoanRequest = typeof loanRequests.$inferSelect;

export const loanRequestLenders = pgTable(
  "loan_request_lenders",
  {
    ...entity(),
    request_id: fkReq("request_id", () => loanRequests.id),
    lender_organization_id: fk("lender_organization_id", () => organizations.id),
    lender_name: varchar("lender_name", { length: 200 }).notNull(),
    contact_name: varchar("contact_name", { length: 160 }),
    contact_email: varchar("contact_email", { length: 200 }),
    sent_on: date("sent_on", { mode: "string" }),
    follow_up_on: date("follow_up_on", { mode: "string" }),
    response: varchar("response", { length: 12 }).notNull().$defaultFn(() => "sent"),
    quote_amount: numericFloat("quote_amount", 16, 2),
    quote_rate: doublePrecision("quote_rate"),
    quote_term_months: integer("quote_term_months"),
    quote_amortization_months: integer("quote_amortization_months"),
    quote_notes: text("quote_notes"),
    task_id: uuid("task_id"), // the open follow-up task on Home
  },
  (t) => [
    index("ix_loan_request_lenders_deleted_at").on(t.deleted_at),
    index("ix_loan_request_lenders_request_id").on(t.request_id),
    index("ix_loan_request_lenders_follow_up_on").on(t.follow_up_on),
  ],
);
export type LoanRequestLender = typeof loanRequestLenders.$inferSelect;
