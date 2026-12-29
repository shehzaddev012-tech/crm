import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, stat, unlink as rmFile } from "node:fs/promises";
import path from "node:path";

import {
  and, asc, desc, eq, gte, ilike, inArray, isNull, ne, notInArray, or, sql, type SQL,
} from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import jwt from "jsonwebtoken";

import * as audit from "../../common/audit";
import { applySearch, facetCounts, inFilter } from "../../common/query";
import { settings } from "../../config";
import { loadUser, type CurrentUser as CurrentUserT } from "../../core/deps";
import { documentScope } from "../../common/access";
import * as events from "../../core/events";
import { HttpError } from "../../core/http";
import { utcnow } from "../../core/security";
import type { Db } from "../../db";
import { get as ormGet, insert, patch, remove } from "../../db/orm";
import { allows } from "../auth/permissions";
import { users } from "../auth/schema";
import { properties } from "../properties/schema";
import { DOC_CLASSES, documentAccessLog, documentLinks, documents, type Document, type DocumentLink } from "./schema";
import { type DocumentUpdate, type LinkOut } from "./schemas";
import { filePath, storageRoot } from "./storage";

export { filePath, storageRoot };

const ENTITY = "document";
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const CHUNK = 1024 * 1024;
const MAX_TEXT_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_CHARS = 2_000_000;
const DETAIL_TEXT_CHARS = 200_000;
const VIEW_LOG_THROTTLE_MS = 5 * 60 * 1000;
const TEXT_MIME = new Set(["application/json", "application/xml"]);
// Only these types are ever served inline; everything else is forced to download.
export const INLINE_MIME = new Set([
  "application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp", "text/plain", "text/markdown",
]);

// Root of a version chain: links, holds and retention apply to the logical document.
const ROOT = sql`coalesce(${documents.parent_document_id}, ${documents.id})`;

const today = () => new Date().toISOString().slice(0, 10);

// --- Polymorphic record helpers ----------------------------------------------------------------

type Target = { table: PgTable & { id: any }; label: (r: any) => string | null | undefined };

// entity_type -> loader of the table + label getter. Missing modules are tolerated.
const TARGETS: Record<string, () => Promise<Target>> = {
  property: async () => ({ table: properties, label: (r) => r.name || r.address_line }),
  person: async () => ({ table: (await import("../contacts/schema")).people, label: (r) => r.full_name }),
  organization: async () => ({ table: (await import("../contacts/schema")).organizations, label: (r) => r.name }),
  opportunity: async () => ({ table: (await import("../pipeline/schema")).opportunities, label: (r) => r.title }),
  loan: async () => ({ table: (await import("../debt/schema")).loans, label: (r) => r.lender_name }),
  contract: async () => ({ table: (await import("../contracts/schema")).contracts, label: (r) => r.title }),
  dd_item: async () => ({ table: (await import("../contracts/schema")).ddItems, label: (r) => r.title }),
};
// Linked records are only shown to users who can view the owning module.
const LINK_MODULES: Record<string, string> = {
  property: "properties", person: "contacts", organization: "contacts", opportunity: "pipeline",
  offer: "offers", contract: "contracts", dd_item: "contracts", closing: "closing", loan: "debt",
};

const keyOf = (type: string, id: string) => `${type}:${id}`;

async function targetSpec(entityType: string | null | undefined): Promise<Target | null> {
  const loader = TARGETS[entityType ?? ""];
  if (!loader) return null;
  try {
    return await loader();
  } catch {
    return null;
  }
}

interface Loaded {
  row: Record<string, any>;
  table: PgTable & { id: any };
  label: string | null;
}

async function loadTargets(db: Db, pairs: Array<[string, string]>): Promise<Map<string, Loaded>> {
  const byType = new Map<string, Set<string>>();
  for (const [t, i] of pairs) byType.set(t, (byType.get(t) ?? new Set()).add(i));
  const out = new Map<string, Loaded>();
  for (const [t, ids] of byType) {
    const spec = await targetSpec(t);
    if (!spec) continue;
    try {
      const rows = await db.select().from(spec.table as PgTable).where(inArray(spec.table.id, [...ids]));
      for (const row of rows as Record<string, any>[]) {
        let label: string | null = null;
        try {
          label = spec.label(row) ?? null;
        } catch {
          label = null;
        }
        out.set(keyOf(t, row.id), { row, table: spec.table, label });
      }
    } catch (exc) {
      // a missing table in another module must not break documents
      console.warn(`documents: could not load ${t} targets`, exc);
    }
  }
  return out;
}

async function userNames(db: Db, ids: Iterable<string | null | undefined>): Promise<Map<string, string>> {
  const set = [...new Set([...ids].filter((i): i is string => !!i))];
  if (!set.length) return new Map();
  const rows = await db.select({ id: users.id, name: users.full_name }).from(users).where(inArray(users.id, set));
  return new Map(rows.map((r) => [r.id, r.name]));
}

function linkVisible(user: CurrentUserT, entityType: string): boolean {
  const module = LINK_MODULES[entityType];
  return module === undefined || user.can(module, "view");
}

// --- Storage -----------------------------------------------------------------------------------

const MIME_BY_EXT: Record<string, string> = {
  ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
  ".webp": "image/webp", ".svg": "image/svg+xml", ".bmp": "image/bmp", ".tif": "image/tiff", ".tiff": "image/tiff",
  ".txt": "text/plain", ".md": "text/markdown", ".csv": "text/csv", ".html": "text/html", ".htm": "text/html",
  ".json": "application/json", ".xml": "application/xml", ".rtf": "application/rtf", ".zip": "application/zip",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".eml": "message/rfc822", ".mp3": "audio/mpeg", ".wav": "audio/x-wav", ".mp4": "video/mp4",
};

function guessMime(file: File): string {
  let ctype = (file.type || "").split(";")[0].trim().toLowerCase();
  if (!ctype || ctype === "application/octet-stream") {
    ctype = MIME_BY_EXT[path.extname(file.name || "").toLowerCase()] ?? "application/octet-stream";
  }
  return ctype.slice(0, 120);
}

/** Stream the upload to private storage (year/month folders) while hashing. Returns [key, size, sha256]. */
async function store(file: File): Promise<[string, number, string]> {
  const now = utcnow();
  let ext = path.extname(file.name || "").toLowerCase();
  if (!/^\.[a-z0-9]{1,9}$/.test(ext)) ext = "";
  const yyyy = String(now.getUTCFullYear());
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const key = `documents/${yyyy}/${mm}/${randomUUID().replace(/-/g, "")}${ext}`;
  const full = path.join(storageRoot(), key);
  await mkdir(path.dirname(full), { recursive: true });
  const digest = createHash("sha256");
  let size = 0;
  const fh = await open(full, "w");
  try {
    const reader = file.stream().getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (let off = 0; off < value.length; off += CHUNK) {
        const chunk = value.subarray(off, off + CHUNK);
        size += chunk.length;
        if (size > MAX_UPLOAD_BYTES) {
          throw new HttpError(413, `File exceeds the ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB limit`);
        }
        digest.update(chunk);
        await fh.write(chunk);
      }
    }
    if (size === 0) throw new HttpError(422, "File is empty");
  } catch (err) {
    await fh.close().catch(() => {});
    await rmFile(full).catch(() => {});
    throw err;
  }
  await fh.close();
  return [key, size, digest.digest("hex")];
}

async function readText(key: string, mime: string, size: number): Promise<string | null> {
  if (!(mime.startsWith("text/") || TEXT_MIME.has(mime)) || size > MAX_TEXT_BYTES) return null;
  try {
    return (await readFile(filePath(key))).toString("utf-8").slice(0, MAX_TEXT_CHARS);
  } catch {
    return null;
  }
}

// --- Queries -----------------------------------------------------------------------------------

export interface DocFilters {
  q?: string;
  doc_class?: string[];
  sensitivity?: string[];
  linked_type?: string[];
  entity_type?: string;
  entity_id?: string;
  legal_hold?: boolean;
  uploaded_by_id?: string;
  created_from?: string;
  created_to?: string;
}

function linkedRoots(entityTypes?: string[], entityId?: string): SQL {
  const where = and(
    entityTypes && entityTypes.length ? inArray(documentLinks.entity_type, entityTypes) : undefined,
    entityId ? eq(documentLinks.entity_id, entityId) : undefined,
  );
  return where
    ? sql`select ${documentLinks.document_id} from ${documentLinks} where ${where}`
    : sql`select ${documentLinks.document_id} from ${documentLinks}`;
}

/** Offer files (LOIs, brochures/OMs) are limited to people who work offers. */
export const OFFER_FILE_CLASSES = ["loi", "brochure"];

export function visible(user: CurrentUserT): SQL | undefined {
  return and(
    user.can("documents", "view_sensitive") ? undefined : eq(documents.is_sensitive, false),
    user.can("offers", "view") ? undefined : notInArray(documents.doc_class, OFFER_FILE_CLASSES),
    documentScope(user, ROOT),
  );
}

export function buildQuery(fl: DocFilters, user: CurrentUserT, o: { skip?: Set<string> } = {}): SQL | undefined {
  const skip = o.skip ?? new Set<string>();
  const t = documents;
  let sensitivity: SQL | undefined;
  if (!skip.has("sensitivity") && fl.sensitivity?.length) {
    const wanted = new Set(fl.sensitivity.map((v) => v === "sensitive"));
    if (wanted.size === 1) sensitivity = eq(t.is_sensitive, [...wanted][0]);
  }
  return and(
    isNull(t.deleted_at),
    eq(t.is_latest, true),
    visible(user),
    applySearch(fl.q, [t.title, t.filename, t.description]),
    skip.has("doc_class") ? undefined : inFilter(t.doc_class, fl.doc_class),
    sensitivity,
    !skip.has("linked_type") && fl.linked_type?.length ? sql`${ROOT} in (${linkedRoots(fl.linked_type)})` : undefined,
    fl.entity_type && fl.entity_id ? sql`${ROOT} in (${linkedRoots([fl.entity_type], fl.entity_id)})` : undefined,
    fl.legal_hold !== undefined ? eq(t.legal_hold, fl.legal_hold) : undefined,
    fl.uploaded_by_id ? eq(t.uploaded_by_id, fl.uploaded_by_id) : undefined,
    fl.created_from ? sql`${t.created_at}::date >= ${fl.created_from}::date` : undefined,
    fl.created_to ? sql`${t.created_at}::date <= ${fl.created_to}::date` : undefined,
  );
}

export async function facets(db: Db, fl: DocFilters, user: CurrentUserT) {
  const sens = await facetCounts(db, documents, buildQuery(fl, user, { skip: new Set(["sensitivity"]) }), documents.is_sensitive);
  const linked = await db
    .select({ k: documentLinks.entity_type, n: sql<number>`count(distinct ${documents.id})::int` })
    .from(documentLinks)
    .innerJoin(documents, sql`${documentLinks.document_id} = ${ROOT}`)
    .where(buildQuery(fl, user, { skip: new Set(["linked_type"]) }))
    .groupBy(documentLinks.entity_type);
  return {
    doc_class: await facetCounts(db, documents, buildQuery(fl, user, { skip: new Set(["doc_class"]) }), documents.doc_class),
    sensitivity: { sensitive: sens["true"] ?? 0, standard: sens["false"] ?? 0 },
    linked_type: Object.fromEntries(linked.filter((r) => r.k).map((r) => [String(r.k), Number(r.n)])),
  };
}

export async function get(db: Db, documentId: string, user: CurrentUserT): Promise<Document> {
  const d = await ormGet(db, documents, documentId);
  if (!d || d.deleted_at) throw new HttpError(404, "Document not found");
  if (d.is_sensitive && !user.can("documents", "view_sensitive")) {
    throw new HttpError(403, "This document is marked sensitive");
  }
  if (OFFER_FILE_CLASSES.includes(d.doc_class) && !user.can("offers", "view")) {
    throw new HttpError(403, "Offer files are limited to people who work offers");
  }
  return d;
}

async function chain(db: Db, d: Document, includeDeleted = false): Promise<Document[]> {
  return db
    .select()
    .from(documents)
    .where(and(sql`${ROOT} = ${rootOf(d)}`, includeDeleted ? undefined : isNull(documents.deleted_at)))
    .orderBy(desc(documents.version));
}

const rootOf = (d: Pick<Document, "id" | "parent_document_id">): string => d.parent_document_id || d.id;

async function linksFor(db: Db, roots: Set<string>, user: CurrentUserT): Promise<Map<string, LinkOut[]>> {
  if (!roots.size) return new Map();
  const rows = await db
    .select()
    .from(documentLinks)
    .where(inArray(documentLinks.document_id, [...roots]))
    .orderBy(asc(documentLinks.created_at));
  const links = rows.filter((l) => linkVisible(user, l.entity_type));
  const loaded = await loadTargets(db, links.map((l) => [l.entity_type, l.entity_id]));
  const out = new Map<string, LinkOut[]>();
  for (const l of links) {
    const list = out.get(l.document_id) ?? [];
    list.push({
      id: l.id, document_id: l.document_id, entity_type: l.entity_type, entity_id: l.entity_id,
      label: loaded.get(keyOf(l.entity_type, l.entity_id))?.label ?? null, created_at: l.created_at,
    });
    out.set(l.document_id, list);
  }
  return out;
}

export async function toListItems(db: Db, docs: Document[], user: CurrentUserT) {
  if (!docs.length) return [];
  const links = await linksFor(db, new Set(docs.map(rootOf)), user);
  const names = await userNames(db, docs.map((d) => d.uploaded_by_id));
  return docs.map((d) => ({
    id: d.id,
    title: d.title,
    doc_class: d.doc_class,
    filename: d.filename,
    mime_type: d.mime_type,
    size_bytes: d.size_bytes,
    version: d.version,
    is_sensitive: d.is_sensitive,
    legal_hold: d.legal_hold,
    retention_until: d.retention_until,
    uploaded_by_id: d.uploaded_by_id,
    uploaded_by_name: d.uploaded_by_id ? names.get(d.uploaded_by_id) ?? null : null,
    links: links.get(rootOf(d)) ?? [],
    tags: d.tags || [],
    created_at: d.created_at,
    updated_at: d.updated_at,
  }));
}

export function deleteBlockReason(d: Document): string | null {
  if (d.legal_hold) return "Document is on legal hold";
  if (d.retention_until && d.retention_until > today()) return `Retention period runs until ${d.retention_until}`;
  return null;
}

async function duplicates(db: Db, d: Document, user: CurrentUserT) {
  const rows = await db
    .select()
    .from(documents)
    .where(and(eq(documents.sha256, d.sha256), ne(documents.id, d.id), isNull(documents.deleted_at), visible(user)))
    .orderBy(asc(documents.created_at))
    .limit(5);
  return rows.map((x) => ({ id: x.id, title: x.title, filename: x.filename, version: x.version, created_at: x.created_at }));
}

export async function toOut(db: Db, d: Document, user: CurrentUserT) {
  const item = (await toListItems(db, [d], user))[0];
  const reason = deleteBlockReason(d);
  return {
    ...item,
    description: d.description,
    sha256: d.sha256,
    parent_document_id: d.parent_document_id,
    is_latest: d.is_latest,
    has_text: Boolean(d.text_content),
    text_content: d.text_content ? d.text_content.slice(0, DETAIL_TEXT_CHARS) : null,
    text_source: d.text_source,
    can_delete: reason === null && user.can("documents", "delete"),
    delete_blocked_reason: reason,
    duplicates: await duplicates(db, d, user),
  };
}

// --- Access logging & signed URLs --------------------------------------------------------------

/** Writes document_access_log + audit. Does not commit. */
export async function logAccess(
  db: Db,
  d: Document,
  o: { action: string; actor: audit.Actor | null; ip: string | null; throttle?: boolean },
): Promise<void> {
  const userId = o.actor?.id ?? null;
  if (o.throttle && userId) {
    const [recent] = await db
      .select({ id: documentAccessLog.id })
      .from(documentAccessLog)
      .where(and(
        eq(documentAccessLog.document_id, d.id), eq(documentAccessLog.user_id, userId),
        eq(documentAccessLog.action, o.action), gte(documentAccessLog.occurred_at, new Date(Date.now() - VIEW_LOG_THROTTLE_MS)),
      ))
      .limit(1);
    if (recent) return;
  }
  await insert(db, documentAccessLog, { document_id: d.id, user_id: userId, action: o.action, ip_address: o.ip } as never);
  await audit.record(db, {
    actor: o.actor, action: `document.${o.action}`, entity_type: ENTITY, entity_id: d.id, summary: d.title, ip_address: o.ip,
  });
}

/** Short-lived download link. The token is the credential, so browsers can open it directly. */
export function signedUrl(documentId: string, minutes = 10, o: { user_id?: string | null; inline?: boolean } = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: Record<string, unknown> = {
    purpose: "doc",
    doc: documentId,
    disp: o.inline ? "inline" : "attachment",
    iat: now,
    exp: now + minutes * 60,
  };
  if (o.user_id) payload.sub = o.user_id;
  const token = jwt.sign(payload, settings.JWT_SECRET, { algorithm: settings.JWT_ALGORITHM });
  return `${settings.API_PREFIX}/documents/download?token=${token}`;
}

export function canInline(mime: string): boolean {
  return INLINE_MIME.has(mime);
}

export async function resolveDownload(db: Db, token: string, ip: string | null): Promise<[Document, string, boolean]> {
  const denied = () => new HttpError(403, "This link is invalid or has expired");
  let payload: Record<string, any>;
  try {
    payload = jwt.verify(token, settings.JWT_SECRET, { algorithms: [settings.JWT_ALGORITHM] }) as Record<string, any>;
  } catch {
    throw denied();
  }
  if (payload.purpose !== "doc" || !payload.doc) throw denied();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(payload.doc))) throw denied();
  const d = await ormGet(db, documents, payload.doc);
  if (!d || d.deleted_at) throw new HttpError(404, "Document not found");

  let actor: audit.Actor | null = null;
  if (payload.sub) {
    const user = await loadUser(db, payload.sub);
    if (!user || user.status !== "active" || user.deleted_at) throw denied();
    const perms = ((user.role.permissions as Record<string, string[]>) ?? {});
    if (
      !allows(perms, "documents", "view") || (d.is_sensitive && !allows(perms, "documents", "view_sensitive")) ||
      (OFFER_FILE_CLASSES.includes(d.doc_class) && !allows(perms, "offers", "view"))
    ) {
      throw denied();
    }
    actor = user;
  }

  const inline = payload.disp === "inline" && canInline(d.mime_type);
  const p = filePath(d.storage_key);
  const ok = await stat(p).then((st) => st.isFile()).catch(() => false);
  if (!ok) throw new HttpError(404, "File is missing from storage");
  await logAccess(db, d, { action: inline ? "preview" : "download", actor, ip });
  await db.commit();
  return [d, p, inline];
}

// --- Mutations ---------------------------------------------------------------------------------

function cleanTags(raw: string[] | string | null | undefined): string[] {
  if (raw === null || raw === undefined) return [];
  const items = typeof raw === "string" ? raw.split(",") : raw;
  const out: string[] = [];
  for (const t of items.map((i) => i.trim().slice(0, 60))) {
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

function checkClass(docClass: string | null | undefined): void {
  if (docClass !== null && docClass !== undefined && !DOC_CLASSES.includes(docClass)) {
    throw new HttpError(422, `Unknown document class '${docClass}'`);
  }
}

export async function upload(
  db: Db,
  o: {
    file: File;
    actor: CurrentUserT;
    title?: string | null;
    doc_class?: string | null;
    description?: string | null;
    is_sensitive?: boolean;
    retention_until?: string | null;
    tags?: string | null;
    entity_type?: string | null;
    entity_id?: string | null;
  },
): Promise<Document> {
  const { file, actor, doc_class, entity_type, entity_id } = o;
  const isSensitive = o.is_sensitive ?? false;
  checkClass(doc_class);
  if (isSensitive && !actor.can("documents", "view_sensitive")) {
    throw new HttpError(403, "Marking a document sensitive requires documents:view_sensitive");
  }
  if (Boolean(entity_type) !== Boolean(entity_id)) {
    throw new HttpError(422, "entity_type and entity_id must be sent together");
  }
  const filename = (path.basename(file.name || "upload") || "upload").slice(0, 300);
  const mime = guessMime(file);
  const [key, size, sha] = await store(file);
  try {
    const text = await readText(key, mime, size);
    const d = await insert(db, documents, {
      title: (o.title || path.parse(filename).name || filename).slice(0, 300),
      description: o.description ?? null,
      doc_class: doc_class || "other",
      classification_source: doc_class ? "manual" : "default",
      filename, mime_type: mime, size_bytes: size, sha256: sha, storage_key: key, version: 1,
      is_latest: true, retention_until: o.retention_until ?? null, is_sensitive: isSensitive,
      uploaded_by_id: actor.id, tags: cleanTags(o.tags), created_by_id: actor.id, updated_by_id: actor.id,
      text_content: text, text_source: text ? "file" : null,
    } as never);
    if (entity_type && entity_id) await link(db, d.id, entity_type, entity_id, actor);
    await audit.record(db, {
      actor, action: "document.uploaded", entity_type: ENTITY, entity_id: d.id, summary: `${d.title} (${filename})`,
      ip_address: actor.ip_address, changes: { doc_class: d.doc_class, size_bytes: size, sha256: sha },
    });
    await events.emit(db, "document.uploaded", { document_id: d.id, actor });
    await db.commit();
    return d;
  } catch (err) {
    await db.rollback();
    await rmFile(filePath(key)).catch(() => {});
    throw err;
  }
}

export async function newVersion(
  db: Db,
  base: Document,
  o: { file: File; actor: CurrentUserT },
): Promise<Document> {
  const { file, actor } = o;
  const ch = await chain(db, base);
  const latest = ch.find((c) => c.is_latest) ?? ch[0] ?? base;
  const filename = (path.basename(file.name || latest.filename) || latest.filename).slice(0, 300);
  const mime = guessMime(file);
  const [key, size, sha] = await store(file);
  try {
    await db.update(documents).set({ is_latest: false }).where(sql`${ROOT} = ${rootOf(base)}`);
    const text = await readText(key, mime, size);
    const d = await insert(db, documents, {
      title: latest.title, description: latest.description, doc_class: latest.doc_class,
      classification_source: latest.classification_source,
      classification_confidence: latest.classification_confidence,
      filename, mime_type: mime, size_bytes: size, sha256: sha, storage_key: key,
      version: ch.length ? Math.max(...ch.map((c) => c.version)) + 1 : base.version + 1,
      parent_document_id: rootOf(base), is_latest: true, retention_until: latest.retention_until,
      legal_hold: latest.legal_hold, is_sensitive: latest.is_sensitive, uploaded_by_id: actor.id,
      tags: [...(latest.tags || [])], created_by_id: actor.id, updated_by_id: actor.id,
      text_content: text, text_source: text ? "file" : null,
    } as never);
    await audit.record(db, {
      actor, action: "document.versioned", entity_type: ENTITY, entity_id: d.id, summary: `${d.title} v${d.version}`,
      ip_address: actor.ip_address, changes: { previous_version_id: latest.id, version: d.version, sha256: sha },
    });
    await events.emit(db, "document.uploaded", { document_id: d.id, actor });
    await db.commit();
    return d;
  } catch (err) {
    await db.rollback();
    await rmFile(filePath(key)).catch(() => {});
    throw err;
  }
}

export async function updateDocument(db: Db, d: Document, data: DocumentUpdate, actor: CurrentUserT): Promise<Document> {
  const values: Record<string, any> = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
  checkClass(values.doc_class);
  for (const key of ["title", "doc_class", "is_sensitive", "legal_hold"]) {
    if (key in values && values[key] === null) delete values[key];
  }
  if ("tags" in values) values.tags = cleanTags(values.tags);
  if (values.legal_hold === false && d.legal_hold && !actor.can("documents", "approve")) {
    throw new HttpError(403, "Releasing a legal hold requires documents:approve");
  }
  if ("retention_until" in values && d.retention_until && !actor.can("documents", "approve")) {
    const next = values.retention_until;
    if (next === null || next < d.retention_until) {
      throw new HttpError(403, "Shortening retention requires documents:approve");
    }
  }
  if (values.is_sensitive && !actor.can("documents", "view_sensitive")) {
    throw new HttpError(403, "Marking a document sensitive requires documents:view_sensitive");
  }
  if ("doc_class" in values && values.doc_class !== d.doc_class) {
    values.classification_source = "manual";
    values.classification_confidence = null;
  }

  const changes = audit.diff(d, values);
  if (!Object.keys(changes).length) return d;
  // Metadata, holds and retention belong to the logical document: apply to every version.
  const ids = (await chain(db, d, true)).map((c) => c.id);
  await db.update(documents).set({ ...values, updated_by_id: actor.id } as never).where(inArray(documents.id, ids));
  Object.assign(d, values, { updated_by_id: actor.id });
  let action = "document.updated";
  if ("legal_hold" in changes) action = values.legal_hold ? "document.legal_hold_placed" : "document.legal_hold_released";
  await audit.record(db, {
    actor, action, entity_type: ENTITY, entity_id: d.id, changes, summary: d.title, ip_address: actor.ip_address,
  });
  await db.commit();
  return d;
}

export async function setText(db: Db, d: Document, text: string, actor: CurrentUserT): Promise<Document> {
  const oldLen = (d.text_content || "").length;
  const content = text.slice(0, MAX_TEXT_CHARS) || null;
  await patch(db, documents, d, {
    text_content: content, text_source: content ? "manual" : null, updated_by_id: actor.id,
  });
  await audit.record(db, {
    actor, action: "document.text_set", entity_type: ENTITY, entity_id: d.id,
    changes: { text_length: { from: oldLen, to: (d.text_content || "").length } }, summary: d.title,
    ip_address: actor.ip_address,
  });
  await db.commit();
  return d;
}

export async function deleteDocument(db: Db, d: Document, actor: CurrentUserT): Promise<void> {
  const reason = deleteBlockReason(d);
  if (reason) throw new HttpError(409, `Cannot delete: ${reason.toLowerCase()}`);
  const wasLatest = d.is_latest;
  await patch(db, documents, d, { deleted_at: utcnow(), updated_by_id: actor.id, ...(wasLatest ? { is_latest: false } : {}) });
  if (wasLatest) {
    const [prev] = await db
      .select()
      .from(documents)
      .where(and(sql`${ROOT} = ${rootOf(d)}`, ne(documents.id, d.id), isNull(documents.deleted_at)))
      .orderBy(desc(documents.version))
      .limit(1);
    if (prev) await patch(db, documents, prev, { is_latest: true });
  }
  await audit.record(db, {
    actor, action: "document.deleted", entity_type: ENTITY, entity_id: d.id, summary: `${d.title} v${d.version}`,
    ip_address: actor.ip_address,
  });
  await db.commit();
}

/** Public contract: link a document (any version) to a record. Idempotent. Does not commit. */
export async function link(
  db: Db,
  documentId: string,
  entityType: string,
  entityId: string,
  actor: (audit.Actor & { ip_address?: string | null }) | null,
): Promise<DocumentLink> {
  const d = await ormGet(db, documents, documentId);
  if (!d || d.deleted_at) throw new HttpError(404, "Document not found");
  if (!/^[a-z][a-z_]{1,39}$/.test(entityType || "")) throw new HttpError(422, "Invalid entity type");
  const root = rootOf(d);
  const [existing] = await db
    .select()
    .from(documentLinks)
    .where(and(eq(documentLinks.document_id, root), eq(documentLinks.entity_type, entityType), eq(documentLinks.entity_id, entityId)))
    .limit(1);
  if (existing) return existing;
  const lnk = await insert(db, documentLinks, {
    document_id: root, entity_type: entityType, entity_id: entityId, created_by_id: actor?.id ?? null,
  } as never);
  await audit.record(db, {
    actor, action: "document.linked", entity_type: ENTITY, entity_id: d.id,
    changes: { entity_type: entityType, entity_id: entityId }, summary: d.title, ip_address: actor?.ip_address ?? null,
  });
  return lnk;
}

export async function unlink(db: Db, d: Document, linkId: string, actor: CurrentUserT): Promise<void> {
  const lnk = await ormGet(db, documentLinks, linkId);
  if (!lnk || lnk.document_id !== rootOf(d)) throw new HttpError(404, "Link not found");
  await audit.record(db, {
    actor, action: "document.unlinked", entity_type: ENTITY, entity_id: d.id,
    changes: { entity_type: lnk.entity_type, entity_id: lnk.entity_id }, summary: d.title, ip_address: actor.ip_address,
  });
  await remove(db, documentLinks, lnk);
  await db.commit();
}

export async function versions(db: Db, d: Document, user: CurrentUserT) {
  return toListItems(db, await chain(db, d), user);
}

export async function accessLog(db: Db, d: Document) {
  const ids = (await chain(db, d, true)).map((c) => c.id);
  const rows = await db
    .select()
    .from(documentAccessLog)
    .where(inArray(documentAccessLog.document_id, ids))
    .orderBy(desc(documentAccessLog.occurred_at))
    .limit(200);
  const names = await userNames(db, rows.map((r) => r.user_id));
  return rows.map((r) => ({
    id: r.id, action: r.action, occurred_at: r.occurred_at, user_id: r.user_id,
    user_name: r.user_id ? names.get(r.user_id) ?? null : null, ip_address: r.ip_address,
  }));
}

// --- Search ------------------------------------------------------------------------------------

const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "do", "does", "for", "from", "has", "have", "how", "in", "is",
  "it", "of", "on", "or", "show", "me", "the", "this", "that", "to", "was", "what", "when", "where", "which",
  "who", "with", "find", "all", "any", "our", "we", "documents", "document", "docs",
]);

export function searchTerms(q: string): string[] {
  const terms = (q.toLowerCase().match(/[\p{L}\p{N}_$.%/-]+/gu) ?? []).filter((t) => !STOPWORDS.has(t) && t.length > 1);
  return [...new Set(terms)].slice(0, 8);
}

function snippet(text: string | null | undefined, terms: string[], width = 140): string | null {
  if (!text) return null;
  const low = text.toLowerCase();
  for (const t of terms) {
    const idx = low.indexOf(t);
    if (idx >= 0) {
      const start = Math.max(0, idx - width);
      const end = Math.min(text.length, idx + t.length + width);
      const body = text.slice(start, end).replace(/\s+/g, " ").trim();
      return `${start ? "…" : ""}${body}${end < text.length ? "…" : ""}`;
    }
  }
  return null;
}

export async function search(db: Db, q: string, user: CurrentUserT, limit = 20) {
  const terms = searchTerms(q);
  if (!terms.length) return [];
  const conds = terms.map((t) => {
    const pattern = `%${t}%`;
    return or(
      ilike(documents.title, pattern), ilike(documents.filename, pattern), ilike(documents.description, pattern),
      ilike(documents.text_content, pattern),
    );
  });
  let docs = await db
    .select()
    .from(documents)
    .where(and(isNull(documents.deleted_at), eq(documents.is_latest, true), or(...conds), visible(user)))
    .orderBy(desc(documents.updated_at))
    .limit(200);

  const score = (d: Document): [number, number] => {
    const meta = `${d.title} ${d.filename} ${d.description || ""}`.toLowerCase();
    const body = (d.text_content || "").toLowerCase();
    return [
      terms.filter((t) => meta.includes(t)).length * 3 + terms.filter((t) => body.includes(t)).length,
      Math.floor(d.updated_at.getTime() / 1000),
    ];
  };
  docs = docs
    .map((d) => ({ d, s: score(d) }))
    .sort((a, b) => b.s[0] - a.s[0] || b.s[1] - a.s[1])
    .map((x) => x.d)
    .slice(0, limit);
  if (!docs.length) return [];
  const ids = docs.map((d) => d.id);
  const links = await linksFor(db, new Set(docs.map(rootOf)), user);
  return docs.map((d) => {
    const meta = `${d.title} ${d.filename} ${d.description || ""}`.toLowerCase();
    const matched: string[] = [];
    if (terms.some((t) => meta.includes(t))) matched.push("metadata");
    if (terms.some((t) => (d.text_content || "").toLowerCase().includes(t))) matched.push("text");
    return {
      document_id: d.id, title: d.title, doc_class: d.doc_class, filename: d.filename, is_sensitive: d.is_sensitive,
      matched_in: matched, snippet: snippet(d.text_content, terms) ?? snippet(d.description, terms),
      links: links.get(rootOf(d)) ?? [],
    };
  });
}
