import {
  bigint, boolean, date, doublePrecision, index, integer, jsonb, pgTable, text, unique, uuid, varchar,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

import { pk, tz } from "../../db/columns";
import { entity, fk } from "../../db/entity";
import { users } from "../auth/schema";

export const DOC_CLASSES = [
  "acquisition", "lease", "amendment", "estoppel", "snda", "debt", "loan_agreement", "tax", "insurance",
  "closing", "settlement_statement", "survey", "title", "environmental", "pca", "appraisal", "bov", "entity",
  "correspondence", "contract", "loi", "brochure", "other",
];
export const ACCESS_ACTIONS = ["view", "download", "preview"];
// Record types a document can be linked to (polymorphic). Any lower_snake type is accepted; these are offered in the UI.
export const LINK_TYPES = [
  "property", "person", "organization", "opportunity", "offer", "contract", "closing", "loan",
];

/** A stored file version. Versions of one logical document share `parent_document_id` (the chain root). */
export const documents = pgTable(
  "documents",
  {
    ...entity(),
    title: varchar("title", { length: 300 }).notNull(),
    description: text("description"),
    // What the file covers: the suite it belongs to and the period (2026-03, 2026-Q1 or 2026).
    suite: varchar("suite", { length: 60 }),
    period: varchar("period", { length: 20 }),
    doc_class: varchar("doc_class", { length: 40 }).notNull().$defaultFn(() => "other"),
    classification_source: varchar("classification_source", { length: 20 }).notNull().$defaultFn(() => "manual"), // manual | ai
    classification_confidence: doublePrecision("classification_confidence"),
    filename: varchar("filename", { length: 300 }).notNull(),
    mime_type: varchar("mime_type", { length: 120 }).notNull().$defaultFn(() => "application/octet-stream"),
    size_bytes: bigint("size_bytes", { mode: "number" }).notNull().$defaultFn(() => 0),
    sha256: varchar("sha256", { length: 64 }).notNull(),
    storage_key: varchar("storage_key", { length: 400 }).notNull(),
    version: integer("version").notNull().$defaultFn(() => 1),
    parent_document_id: fk("parent_document_id", (): AnyPgColumn => documents.id),
    is_latest: boolean("is_latest").notNull().$defaultFn(() => true),
    retention_until: date("retention_until", { mode: "string" }),
    legal_hold: boolean("legal_hold").notNull().$defaultFn(() => false),
    is_sensitive: boolean("is_sensitive").notNull().$defaultFn(() => false),
    uploaded_by_id: fk("uploaded_by_id", () => users.id),
    tags: varchar("tags", { length: 60 }).array().notNull().$defaultFn(() => []),
    // Plain text used for search/extraction: read from text files, or pasted / supplied by a future extractor.
    text_content: text("text_content"),
    text_source: varchar("text_source", { length: 20 }), // file | manual | extractor
    extraction_status: varchar("extraction_status", { length: 20 }).notNull().$defaultFn(() => "none"),
  },
  (t) => [
    index("ix_documents_deleted_at").on(t.deleted_at),
    index("ix_documents_doc_class").on(t.doc_class),
    index("ix_documents_sha256").on(t.sha256),
    index("ix_documents_parent_document_id").on(t.parent_document_id),
    index("ix_documents_is_latest").on(t.is_latest),
    index("ix_documents_legal_hold").on(t.legal_hold),
    index("ix_documents_is_sensitive").on(t.is_sensitive),
    index("ix_documents_uploaded_by_id").on(t.uploaded_by_id),
    index("ix_documents_extraction_status").on(t.extraction_status),
  ],
);
export type Document = typeof documents.$inferSelect;

/** Chain root id (Python `Document.root_id`). */
export const rootId = (d: Pick<Document, "id" | "parent_document_id">): string => d.parent_document_id || d.id;

/** Polymorphic record linkage. Links are attached to the chain root so they follow every version. */
export const documentLinks = pgTable(
  "document_links",
  {
    id: pk(),
    document_id: uuid("document_id").notNull().references(() => documents.id, { onDelete: "cascade" }),
    entity_type: varchar("entity_type", { length: 40 }).notNull(),
    entity_id: uuid("entity_id").notNull(),
    created_at: tz("created_at").notNull().$defaultFn(() => new Date()),
    created_by_id: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    unique("uq_document_links_target").on(t.document_id, t.entity_type, t.entity_id),
    index("ix_document_links_document_id").on(t.document_id),
    index("ix_document_links_entity_type").on(t.entity_type),
    index("ix_document_links_entity_id").on(t.entity_id),
  ],
);
export type DocumentLink = typeof documentLinks.$inferSelect;

/** Immutable access trail: every view, download and preview. */
export const documentAccessLog = pgTable(
  "document_access_log",
  {
    id: pk(),
    document_id: uuid("document_id").notNull().references(() => documents.id, { onDelete: "cascade" }),
    user_id: fk("user_id", () => users.id),
    action: varchar("action", { length: 20 }).notNull(),
    occurred_at: tz("occurred_at").notNull().$defaultFn(() => new Date()),
    ip_address: varchar("ip_address", { length: 64 }),
  },
  (t) => [
    index("ix_document_access_log_document_id").on(t.document_id),
    index("ix_document_access_log_user_id").on(t.user_id),
    index("ix_document_access_log_action").on(t.action),
    index("ix_document_access_log_occurred_at").on(t.occurred_at),
  ],
);
export type DocumentAccessLog = typeof documentAccessLog.$inferSelect;
