import { index, jsonb, pgTable, text, unique, uuid, varchar } from "drizzle-orm/pg-core";

import { pk, tz } from "../../db/columns";
import { entity } from "../../db/entity";
import { contracts } from "../contracts/schema";
import { documents } from "../documents/schema";
import { opportunities } from "../pipeline/schema";
import { properties } from "../properties/schema";

/** A connected Google account (Gmail + Drive). Tokens are stored encrypted. */
export const googleAccounts = pgTable(
  "google_accounts",
  {
    ...entity(),
    email: varchar("email", { length: 320 }).notNull(),
    token_enc: text("token_enc").notNull(),
    scopes: text("scopes"),
    status: varchar("status", { length: 20 }).notNull().$defaultFn(() => "connected"),
    last_error: text("last_error"),
    last_used_at: tz("last_used_at"),
  },
  (t) => [unique("uq_google_accounts_email").on(t.email)],
);
export type GoogleAccount = typeof googleAccounts.$inferSelect;

/** A Gmail message saved into the CRM. One row per message per account, so an original is saved once. */
export const googleMessages = pgTable(
  "google_messages",
  {
    id: pk(),
    created_at: tz("created_at").notNull().$defaultFn(() => new Date()),
    account_id: uuid("account_id").notNull().references(() => googleAccounts.id, { onDelete: "cascade" }),
    gmail_id: varchar("gmail_id", { length: 64 }).notNull(),
    thread_id: varchar("thread_id", { length: 64 }).notNull(),
    rfc_message_id: varchar("rfc_message_id", { length: 500 }),
    subject: varchar("subject", { length: 500 }),
    from_addr: varchar("from_addr", { length: 500 }),
    to_addr: text("to_addr"),
    sent_at: tz("sent_at"),
    link: text("link").notNull(),
    document_id: uuid("document_id").references(() => documents.id, { onDelete: "set null" }),
    attachment_document_ids: jsonb("attachment_document_ids").$type<string[]>().notNull().$defaultFn(() => []),
    opportunity_id: uuid("opportunity_id").references(() => opportunities.id, { onDelete: "set null" }),
    property_id: uuid("property_id").references(() => properties.id, { onDelete: "set null" }),
    interaction_id: uuid("interaction_id"),
    saved_by_id: uuid("saved_by_id"),
  },
  (t) => [
    unique("uq_google_messages_account_gmail").on(t.account_id, t.gmail_id),
    index("ix_google_messages_thread").on(t.thread_id),
    index("ix_google_messages_opportunity").on(t.opportunity_id),
  ],
);
export type GoogleMessage = typeof googleMessages.$inferSelect;

/** A Drive file filed into the CRM, so the same original is filed once. */
export const googleDriveFiles = pgTable(
  "google_drive_files",
  {
    id: pk(),
    created_at: tz("created_at").notNull().$defaultFn(() => new Date()),
    account_id: uuid("account_id").notNull().references(() => googleAccounts.id, { onDelete: "cascade" }),
    file_id: varchar("file_id", { length: 200 }).notNull(),
    name: varchar("name", { length: 500 }).notNull(),
    mime_type: varchar("mime_type", { length: 200 }),
    modified_at: tz("modified_at"),
    link: text("link"),
    document_id: uuid("document_id").references(() => documents.id, { onDelete: "set null" }),
    saved_by_id: uuid("saved_by_id"),
  },
  (t) => [unique("uq_google_drive_files_account_file").on(t.account_id, t.file_id)],
);

/** The Drive checklist workbook tab that feeds one contract's checklist. */
export const workbookLinks = pgTable(
  "workbook_links",
  {
    id: pk(),
    created_at: tz("created_at").notNull().$defaultFn(() => new Date()),
    contract_id: uuid("contract_id").notNull().references(() => contracts.id, { onDelete: "cascade" }),
    account_id: uuid("account_id").notNull().references(() => googleAccounts.id, { onDelete: "cascade" }),
    file_id: varchar("file_id", { length: 200 }).notNull(),
    gid: varchar("gid", { length: 40 }),
    tab_name: varchar("tab_name", { length: 200 }),
    file_name: varchar("file_name", { length: 500 }),
    last_synced_at: tz("last_synced_at"),
    last_result: jsonb("last_result").$type<Record<string, unknown>>(),
    last_error: text("last_error"),
    created_by_id: uuid("created_by_id"),
  },
  (t) => [unique("uq_workbook_links_contract").on(t.contract_id)],
);
export type WorkbookLink = typeof workbookLinks.$inferSelect;
