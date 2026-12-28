/** Google Drive: find files, file an original into Documents once, and sync a checklist workbook tab into a contract. */
import { createHash } from "node:crypto";

import { and, eq, isNull } from "drizzle-orm";

import { parseTable } from "@/lib/table";

import * as audit from "../../common/audit";
import type { CurrentUser } from "../../core/deps";
import { HttpError } from "../../core/http";
import type { Db } from "../../db";
import { insert, patch } from "../../db/orm";
import * as workbook from "../contracts/workbook";
import type { Contract } from "../contracts/schema";
import { documents } from "../documents/schema";
import * as docs from "../documents/service";
import { call } from "./client";
import { docClassFor } from "./gmail";
import { googleDriveFiles, workbookLinks, type GoogleAccount, type WorkbookLink } from "./schema";

const API = "https://www.googleapis.com/drive/v3";
const FIELDS = "id,name,mimeType,modifiedTime,webViewLink,size,iconLink";
const EXPORT: Record<string, [string, string]> = {
  "application/vnd.google-apps.document": ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".docx"],
  "application/vnd.google-apps.spreadsheet": ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".xlsx"],
  "application/vnd.google-apps.presentation": ["application/vnd.openxmlformats-officedocument.presentationml.presentation", ".pptx"],
  "application/vnd.google-apps.drawing": ["application/pdf", ".pdf"],
};
const common = "supportsAllDrives=true&includeItemsFromAllDrives=true";

interface DriveFile { id: string; name: string; mimeType: string; modifiedTime?: string; webViewLink?: string; size?: string }

/** Drive file id from a link or a bare id; also the sheet tab (gid) when the link has one. */
export function parseLink(input: string): { file_id: string; gid: string | null } {
  const s = input.trim();
  const id = s.match(/\/d\/([a-zA-Z0-9_-]{10,})/)?.[1] ?? s.match(/[?&]id=([a-zA-Z0-9_-]{10,})/)?.[1] ?? (/^[a-zA-Z0-9_-]{10,}$/.test(s) ? s : null);
  if (!id) throw new HttpError(422, "That is not a Google Drive link");
  return { file_id: id, gid: s.match(/[#&?]gid=(\d+)/)?.[1] ?? null };
}

export async function search(db: Db, acc: GoogleAccount, q: string) {
  const clauses = ["trashed = false", "mimeType != 'application/vnd.google-apps.folder'"];
  if (q.trim()) clauses.push(`(name contains '${q.trim().replace(/\\/g, "\\\\").replace(/'/g, "\\'")}' or fullText contains '${q.trim().replace(/\\/g, "\\\\").replace(/'/g, "\\'")}')`);
  const p = new URLSearchParams({ q: clauses.join(" and "), pageSize: "25", fields: `files(${FIELDS})` });
  if (!q.trim()) p.set("orderBy", "modifiedTime desc");
  const res = await call<{ files: DriveFile[] }>(db, acc, `${API}/files?${p}&${common}`);
  const saved = await db.select().from(googleDriveFiles).where(eq(googleDriveFiles.account_id, acc.id));
  const byId = new Map(saved.map((s) => [s.file_id, s]));
  return res.files.map((f) => ({
    id: f.id, name: f.name, mime_type: f.mimeType, modified_at: f.modifiedTime ?? null, link: f.webViewLink ?? null, size: f.size ? Number(f.size) : null,
    saved: byId.get(f.id) ? { document_id: byId.get(f.id)!.document_id, saved_at: byId.get(f.id)!.created_at } : null,
  }));
}

/** File a Drive original into Documents once (Google Docs/Sheets/Slides are saved as Word/Excel/PowerPoint). */
export async function save(
  db: Db, acc: GoogleAccount, fileId: string, target: { entity_type?: string | null; entity_id?: string | null; doc_class?: string | null }, actor: CurrentUser,
) {
  const [prior] = await db.select().from(googleDriveFiles).where(and(eq(googleDriveFiles.account_id, acc.id), eq(googleDriveFiles.file_id, fileId)));
  if (prior?.document_id) {
    if (target.entity_type && target.entity_id) await docs.link(db, prior.document_id, target.entity_type, target.entity_id, actor).catch(() => undefined);
    await db.commit();
    return { document_id: prior.document_id, already: true };
  }
  const f = await call<DriveFile>(db, acc, `${API}/files/${fileId}?fields=${FIELDS}&${common}`);
  const exp = EXPORT[f.mimeType];
  if (!exp && f.mimeType.startsWith("application/vnd.google-apps.")) throw new HttpError(422, "That kind of Google file cannot be saved as a file");
  const res = exp
    ? await call(db, acc, `${API}/files/${fileId}/export?mimeType=${encodeURIComponent(exp[0])}`, { raw: true })
    : await call(db, acc, `${API}/files/${fileId}?alt=media&${common}`, { raw: true });
  const buf = Buffer.from(await res.arrayBuffer());
  const name = exp && !f.name.toLowerCase().endsWith(exp[1]) ? `${f.name}${exp[1]}` : f.name;
  const sha = createHash("sha256").update(buf).digest("hex");
  const linkTo = target.entity_type && target.entity_id ? { entity_type: target.entity_type, entity_id: target.entity_id } : {};

  const [same] = await db.select().from(documents).where(and(eq(documents.sha256, sha), isNull(documents.deleted_at), eq(documents.is_latest, true))).limit(1);
  let documentId: string;
  if (same) {
    documentId = same.id;
    if (linkTo.entity_type) await docs.link(db, same.id, linkTo.entity_type, linkTo.entity_id!, actor).catch(() => undefined);
  } else {
    const [d] = await docs.upload(db, {
      file: new File([buf], name, { type: exp ? exp[0] : f.mimeType }), actor, title: f.name.replace(/\.[^.]+$/, "").slice(0, 200) || f.name,
      doc_class: target.doc_class || docClassFor(f.name), description: `Original from Google Drive (${acc.email}). Source: ${f.webViewLink ?? fileId}`.slice(0, 1000), ...linkTo,
    });
    documentId = d.id;
  }
  await insert(db, googleDriveFiles, {
    account_id: acc.id, file_id: f.id, name: f.name.slice(0, 500), mime_type: f.mimeType, modified_at: f.modifiedTime ? new Date(f.modifiedTime) : null,
    link: f.webViewLink ?? null, document_id: documentId, saved_by_id: actor.id,
  } as never);
  await audit.record(db, { actor, action: "drive.saved", entity_type: "document", entity_id: documentId, summary: `Filed ${f.name} from Google Drive`, ip_address: actor.ip_address });
  await db.commit();
  return { document_id: documentId, already: !!same };
}

// --- Checklist workbook ---------------------------------------------------------------------------

export async function getLink(db: Db, contractId: string): Promise<WorkbookLink | null> {
  const [l] = await db.select().from(workbookLinks).where(eq(workbookLinks.contract_id, contractId));
  return l ?? null;
}

export async function setLink(db: Db, acc: GoogleAccount, c: Contract, url: string, actor: CurrentUser) {
  const { file_id, gid } = parseLink(url);
  const f = await call<DriveFile>(db, acc, `${API}/files/${file_id}?fields=${FIELDS}&${common}`);
  if (f.mimeType !== "application/vnd.google-apps.spreadsheet") throw new HttpError(422, "The workbook must be a Google Sheet");
  const prior = await getLink(db, c.id);
  const values = { account_id: acc.id, file_id, gid, file_name: f.name.slice(0, 500), last_error: null };
  if (prior) await patch(db, workbookLinks, prior, values as never);
  else await insert(db, workbookLinks, { contract_id: c.id, ...values, created_by_id: actor.id } as never);
  await db.commit();
  return (await getLink(db, c.id))!;
}

const STATUS = (raw: string) => {
  const s = raw.trim().toLowerCase();
  if (!s) return "not_started";
  if (/^(done|complete|completed|received|yes|y|ok|approved|cleared)$/.test(s)) return "complete";
  if (/(n\/a|waived|^na$|not needed)/.test(s)) return "waived";
  if (/(blocked|issue|problem|hold)/.test(s)) return "blocked";
  if (/(progress|pending|ordered|requested|waiting|sent|review)/.test(s)) return "in_progress";
  return "not_started";
};

/** "3/15/2026", "2026-03-15", "Mar 15, 2026" -> "2026-03-15" (no timezone shift). */
export function isoDate(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2}|\d{4})$/);
  if (m) {
    let [mo, da] = [Number(m[1]), Number(m[2])];
    if (mo > 12 && da <= 12) [mo, da] = [da, mo];
    if (mo < 1 || mo > 12 || da < 1 || da > 31) return null;
    return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${String(mo).padStart(2, "0")}-${String(da).padStart(2, "0")}`;
  }
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Sheet rows -> checklist rows. A header row names the columns; without one: item, status, due, notes, suite. */
export function toRows(table: string[][]) {
  const head = table[0]?.map((h) => h.trim().toLowerCase()) ?? [];
  const find = (re: RegExp) => head.findIndex((h) => re.test(h));
  const hasHeader = find(/^(item|items|checklist|checklist item|document|documents|description|task)$/) >= 0 || find(/^status$/) >= 0;
  const col = hasHeader
    ? { title: Math.max(find(/^(item|items|checklist|checklist item|document|documents|task)$/), find(/^description$/), 0), status: find(/status/), due: find(/due|deadline|date/), notes: find(/note|comment|remark/), suite: find(/suite|unit|tenant space/) }
    : { title: 0, status: 1, due: 2, notes: 3, suite: 4 };
  const rows = [];
  for (const r of hasHeader ? table.slice(1) : table) {
    const title = (r[col.title] ?? "").trim();
    if (!title) continue;
    rows.push({
      title: title.slice(0, 300),
      status: col.status >= 0 ? STATUS(r[col.status] ?? "") : "not_started",
      due_on: col.due >= 0 ? isoDate(r[col.due] ?? "") : null,
      description: col.notes >= 0 ? (r[col.notes] ?? "").trim().slice(0, 4000) || null : null,
      suite: col.suite >= 0 ? (r[col.suite] ?? "").trim().slice(0, 60) || null : null,
    });
  }
  return rows;
}

/** Pull the linked tab and run it through the workbook import: new items, filled blanks, conflicts flagged. */
export async function sync(db: Db, acc: GoogleAccount, c: Contract, l: WorkbookLink, actor: CurrentUser) {
  try {
    const res = await call(db, acc, `https://docs.google.com/spreadsheets/d/${l.file_id}/export?format=csv${l.gid ? `&gid=${l.gid}` : ""}`, { raw: true });
    const rows = toRows(parseTable(await res.text()));
    if (!rows.length) throw new HttpError(422, "The workbook tab has no checklist rows");
    const result = await workbook.importRows(db, c, { source: `Drive: ${l.file_name ?? "Checklist workbook"}`.slice(0, 80), rows: rows as never }, actor);
    await patch(db, workbookLinks, l, { last_synced_at: new Date(), last_result: result as never, last_error: null } as never);
    await db.commit();
    return result;
  } catch (e) {
    await patch(db, workbookLinks, l, { last_error: (e as Error).message?.slice(0, 1000) ?? String(e) } as never);
    await db.commit();
    throw e;
  }
}

/** Scheduler: sync every linked workbook (each failure is kept on its link and does not stop the others). */
export async function syncAll(db: Db, actor: CurrentUser) {
  const { googleAccounts } = await import("./schema");
  const { contracts } = await import("../contracts/schema");
  const links = await db.select().from(workbookLinks);
  let ok = 0;
  for (const l of links) {
    try {
      const [acc] = await db.select().from(googleAccounts).where(and(eq(googleAccounts.id, l.account_id), isNull(googleAccounts.deleted_at)));
      const [c] = await db.select().from(contracts).where(and(eq(contracts.id, l.contract_id), isNull(contracts.deleted_at)));
      if (!acc || !c) continue;
      await sync(db, acc, c, l, actor);
      ok++;
    } catch (e) {
      console.error("[workbook sync]", l.contract_id, (e as Error).message);
    }
  }
  return { synced: ok, links: links.length };
}
