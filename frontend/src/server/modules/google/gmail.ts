/**
 * Gmail: list mail, save an original once (the .eml plus each attachment), keep the source message link, and create
 * reply drafts with a file attached. Only read and draft scopes are used, so labels (unread) never change.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { and, eq, inArray, isNull } from "drizzle-orm";

import * as audit from "../../common/audit";
import type { CurrentUser } from "../../core/deps";
import { HttpError } from "../../core/http";
import type { Db } from "../../db";
import { insert } from "../../db/orm";
import { documents } from "../documents/schema";
import * as docs from "../documents/service";
import * as outreach from "../outreach/service";
import { opportunities } from "../pipeline/schema";
import { properties } from "../properties/schema";
import { call } from "./client";
import { googleMessages, type GoogleAccount, type GoogleMessage } from "./schema";

const API = "https://gmail.googleapis.com/gmail/v1/users/me";

interface Part { partId?: string; filename?: string; mimeType?: string; headers?: { name: string; value: string }[]; body?: { size?: number; data?: string; attachmentId?: string }; parts?: Part[] }
interface Msg { id: string; threadId: string; labelIds?: string[]; snippet?: string; internalDate?: string; payload?: Part; raw?: string }

export const b64 = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");
const header = (p: Part | undefined, name: string) => p?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? null;
export const messageLink = (email: string, id: string) => `https://mail.google.com/mail/u/${encodeURIComponent(email)}/#all/${id}`;

function walk(p: Part | undefined, out: Part[] = []): Part[] {
  if (!p) return out;
  out.push(p);
  for (const c of p.parts ?? []) walk(c, out);
  return out;
}

export function attachmentsOf(p: Part | undefined) {
  return walk(p)
    .filter((x) => x.filename && x.body?.attachmentId)
    .map((x) => ({ name: x.filename!, mime: x.mimeType ?? "application/octet-stream", size: x.body?.size ?? 0, attachment_id: x.body!.attachmentId!, inline: /^image\//.test(x.mimeType ?? "") && (x.body?.size ?? 0) < 30_000 }));
}

function plainBody(p: Part | undefined): string {
  const parts = walk(p);
  const plain = parts.find((x) => x.mimeType === "text/plain" && x.body?.data);
  if (plain) return b64(plain.body!.data!).toString("utf-8");
  const html = parts.find((x) => x.mimeType === "text/html" && x.body?.data);
  return html ? b64(html.body!.data!).toString("utf-8").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+\n/g, "\n").replace(/[ \t]+/g, " ").trim() : "";
}

export function docClassFor(name: string): string {
  const n = name.toLowerCase();
  if (/\bloi\b|letter of intent/.test(n)) return "loi";
  if (/estoppel/.test(n)) return "estoppel";
  if (/snda/.test(n)) return "snda";
  if (/rent ?roll|lease/.test(n)) return "lease";
  if (/title|commitment/.test(n)) return "title";
  if (/survey/.test(n)) return "survey";
  if (/insurance|coi\b|certificate of insurance/.test(n)) return "insurance";
  if (/appraisal/.test(n)) return "appraisal";
  if (/settlement|closing statement|alta/.test(n)) return "settlement_statement";
  if (/environmental|phase i|esa\b/.test(n)) return "environmental";
  if (/contract|psa|purchase agreement/.test(n)) return "contract";
  if (/brochure|\bom\b|offering memorandum/.test(n)) return "brochure";
  return "other";
}

/** Property and open deal named in the text (name or street address), when exactly one fits. */
export async function guessRecord(db: Db, text: string) {
  const lower = text.toLowerCase();
  const all = await db.select({ id: properties.id, n: properties.name, a: properties.address_line, c: properties.city }).from(properties).where(isNull(properties.deleted_at));
  const hits = all
    .map((p) => {
      const street = p.a?.toLowerCase().replace(/\s+/g, " ").trim();
      const s = street && street.length > 5 && lower.includes(street) ? 1 : p.n && p.n.length > 3 && lower.includes(p.n.toLowerCase()) ? 0.8 : 0;
      return { id: p.id, label: [p.n || p.a, p.c].filter(Boolean).join(", "), score: s };
    })
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score);
  const property = hits.length === 1 || (hits.length > 1 && hits[0].score > hits[1].score) ? hits[0] : null;
  let deal: { id: string; label: string } | null = null;
  if (property) {
    const os = await db.select({ id: opportunities.id, t: opportunities.title, s: opportunities.stage }).from(opportunities)
      .where(and(eq(opportunities.property_id, property.id), isNull(opportunities.deleted_at)));
    const open = os.filter((o) => o.s !== "dead");
    if (open.length === 1) deal = { id: open[0].id, label: `${open[0].t} (${open[0].s.replace(/_/g, " ")})` };
  }
  return { property, deal, property_options: hits.slice(0, 5) };
}

const LIST_FIELDS = "id,threadId,labelIds,snippet,internalDate,payload(mimeType,headers,filename,body/size,body/attachmentId,parts(mimeType,filename,body/size,body/attachmentId,parts(mimeType,filename,body/size,body/attachmentId,parts(mimeType,filename,body/size,body/attachmentId))))";

async function getMeta(db: Db, acc: GoogleAccount, id: string): Promise<Msg> {
  return call<Msg>(db, acc, `${API}/messages/${id}?format=full&fields=${encodeURIComponent(LIST_FIELDS)}`);
}

/** Recent mail for the account matching a Gmail search, with what is already saved and a record guess. */
export async function list(db: Db, acc: GoogleAccount, q: string, pageToken?: string) {
  const p = new URLSearchParams({ q, maxResults: "20" });
  if (pageToken) p.set("pageToken", pageToken);
  const res = await call<{ messages?: { id: string }[]; nextPageToken?: string; resultSizeEstimate?: number }>(db, acc, `${API}/messages?${p}`);
  const ids = (res.messages ?? []).map((m) => m.id);
  const msgs = await Promise.all(ids.map((id) => getMeta(db, acc, id)));
  const saved = ids.length ? await db.select().from(googleMessages).where(and(eq(googleMessages.account_id, acc.id), inArray(googleMessages.gmail_id, ids))) : [];
  const byId = new Map(saved.map((s) => [s.gmail_id, s]));
  const items = [];
  for (const m of msgs) {
    const subject = header(m.payload, "Subject") ?? "(no subject)";
    const atts = attachmentsOf(m.payload);
    const s = byId.get(m.id);
    items.push({
      id: m.id, thread_id: m.threadId, subject, from: header(m.payload, "From"), to: header(m.payload, "To"),
      date: m.internalDate ? new Date(Number(m.internalDate)).toISOString() : null, snippet: m.snippet ?? "",
      unread: (m.labelIds ?? []).includes("UNREAD"), link: messageLink(acc.email, m.id),
      attachments: atts.map(({ attachment_id: _a, ...a }) => a),
      saved: s ? { document_id: s.document_id, opportunity_id: s.opportunity_id, property_id: s.property_id, attachments: s.attachment_document_ids.length, saved_at: s.created_at } : null,
      guess: s ? null : await guessRecord(db, [subject, m.snippet, ...atts.map((a) => a.name)].join(" \n ")),
    });
  }
  return { items, next_page_token: res.nextPageToken ?? null };
}

async function existingBySha(db: Db, sha: string) {
  const [d] = await db.select().from(documents).where(and(eq(documents.sha256, sha), isNull(documents.deleted_at), eq(documents.is_latest, true))).limit(1);
  return d ?? null;
}

/**
 * Save one message: the original .eml, each real attachment as its own document (a file already in the CRM is linked,
 * not copied), a timeline entry on the deal, and the source link. Saving the same message again returns the first save.
 */
export async function save(
  db: Db, acc: GoogleAccount, gmailId: string,
  target: { opportunity_id?: string | null; property_id?: string | null; skip_attachments?: string[] | null },
  actor: CurrentUser,
): Promise<{ message: GoogleMessage; already: boolean }> {
  const [prior] = await db.select().from(googleMessages).where(and(eq(googleMessages.account_id, acc.id), eq(googleMessages.gmail_id, gmailId)));
  if (prior) return { message: prior, already: true };

  let propertyId = target.property_id ?? null;
  if (target.opportunity_id) {
    const [o] = await db.select().from(opportunities).where(eq(opportunities.id, target.opportunity_id));
    if (!o || o.deleted_at) throw new HttpError(404, "Deal not found");
    propertyId = propertyId ?? o.property_id;
  }
  const linkTo = target.opportunity_id ? { entity_type: "opportunity", entity_id: target.opportunity_id } : propertyId ? { entity_type: "property", entity_id: propertyId } : {};

  const full = await call<Msg>(db, acc, `${API}/messages/${gmailId}?format=full`);
  const raw = await call<Msg>(db, acc, `${API}/messages/${gmailId}?format=raw&fields=raw`);
  const subject = (header(full.payload, "Subject") ?? "(no subject)").slice(0, 300);
  const from = header(full.payload, "From") ?? "";
  const to = header(full.payload, "To") ?? "";
  const sentAt = full.internalDate ? new Date(Number(full.internalDate)) : new Date();
  const link = messageLink(acc.email, gmailId);
  const body = plainBody(full.payload);
  const source = `${subject} (${from}, ${sentAt.toISOString().slice(0, 10)})`;

  // The original message, once.
  const bytes = b64(raw.raw ?? "");
  const sha = createHash("sha256").update(bytes).digest("hex");
  let emlDoc = await existingBySha(db, sha);
  if (!emlDoc) {
    const safe = subject.replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 120) || "email";
    [emlDoc] = await docs.upload(db, {
      file: new File([bytes], `${safe}.eml`, { type: "message/rfc822" }), actor, title: subject.slice(0, 200), doc_class: "correspondence",
      description: `Original email from ${acc.email}. Source: ${link}`.slice(0, 1000), auto_extract: false, ...linkTo,
    });
    if (body) await docs.setText(db, emlDoc, `From: ${from}\nTo: ${to}\nSubject: ${subject}\n\n${body}`.slice(0, 200_000), actor);
  } else if (linkTo.entity_type) {
    await docs.link(db, emlDoc.id, linkTo.entity_type, linkTo.entity_id!, actor).catch(() => undefined);
  }

  // Attachments: each its own document; a file already in the CRM is linked instead of copied.
  const attIds: string[] = [];
  const skip = new Set(target.skip_attachments ?? []);
  for (const a of attachmentsOf(full.payload)) {
    if (a.inline || skip.has(a.name)) continue;
    const data = await call<{ data: string }>(db, acc, `${API}/messages/${gmailId}/attachments/${a.attachment_id}`);
    const buf = b64(data.data);
    const h = createHash("sha256").update(buf).digest("hex");
    let d = await existingBySha(db, h);
    if (d) {
      if (linkTo.entity_type) await docs.link(db, d.id, linkTo.entity_type, linkTo.entity_id!, actor).catch(() => undefined);
    } else {
      [d] = await docs.upload(db, {
        file: new File([buf], a.name, { type: a.mime }), actor, title: a.name.replace(/\.[^.]+$/, "").slice(0, 200) || a.name, doc_class: docClassFor(a.name),
        description: `Attachment from "${source}". Source: ${link}`.slice(0, 1000), ...linkTo,
      });
    }
    attIds.push(d.id);
  }

  // Timeline entry on the deal or property.
  let interactionId: string | null = null;
  if (target.opportunity_id || propertyId) {
    const outbound = from.toLowerCase().includes(acc.email);
    const it = await outreach.logInteraction(db, {
      channel: "email", direction: outbound ? "outbound" : "inbound", occurred_at: sentAt > new Date() ? new Date() : sentAt,
      opportunity_id: target.opportunity_id ?? null, property_id: propertyId, contact_value: outbound ? null : from.replace(/.*<([^>]+)>.*/, "$1").slice(0, 320),
      subject, summary: `From: ${from}\nTo: ${to}\nGmail: ${link}\n\n${body}`.slice(0, 20000), loop_closed: true, closed_reason: "Saved from Gmail",
    } as never, actor);
    interactionId = it.id;
  }

  const message = await insert(db, googleMessages, {
    account_id: acc.id, gmail_id: gmailId, thread_id: full.threadId, rfc_message_id: header(full.payload, "Message-ID")?.slice(0, 500) ?? null,
    subject, from_addr: from.slice(0, 500), to_addr: to, sent_at: sentAt, link, document_id: emlDoc.id, attachment_document_ids: attIds,
    opportunity_id: target.opportunity_id ?? null, property_id: propertyId, interaction_id: interactionId, saved_by_id: actor.id,
  } as never);
  await audit.record(db, { actor, action: "gmail.saved", entity_type: target.opportunity_id ? "opportunity" : "document", entity_id: target.opportunity_id ?? emlDoc.id, summary: `Saved email "${subject}" with ${attIds.length} attachment(s)`, ip_address: actor.ip_address });
  await db.commit();
  return { message, already: false };
}

/** Saved mail on a deal, newest first, one line per message. */
export async function forDeal(db: Db, opportunityId: string) {
  return db.select().from(googleMessages).where(eq(googleMessages.opportunity_id, opportunityId)).orderBy(googleMessages.sent_at);
}

const wrap = (s: string) => (s.match(/.{1,76}/g) ?? []).join("\r\n");
const encodeHeader = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString("base64")}?=`);

/**
 * A reply draft in the original thread with a CRM document attached. Gmail keeps it as a draft: a person opens it,
 * reviews it and presses send.
 */
export async function draftReply(
  db: Db, acc: GoogleAccount,
  o: { thread_id: string; document_id: string; to?: string | null; body: string; subject?: string | null },
  actor: CurrentUser,
) {
  const thread = await call<{ messages: Msg[] }>(db, acc, `${API}/threads/${o.thread_id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Reply-To&metadataHeaders=Message-ID&metadataHeaders=References`);
  const last = [...thread.messages].reverse().find((m) => !(header(m.payload, "From") ?? "").toLowerCase().includes(acc.email)) ?? thread.messages[thread.messages.length - 1];
  const subj0 = header(thread.messages[0].payload, "Subject") ?? "";
  const subject = o.subject?.trim() || (/^re:/i.test(subj0) ? subj0 : `Re: ${subj0}`);
  const to = o.to?.trim() || header(last.payload, "Reply-To") || header(last.payload, "From") || "";
  if (!to) throw new HttpError(422, "No one to reply to in that thread: enter who the draft is for");
  const msgId = header(last.payload, "Message-ID");
  const refs = [header(last.payload, "References"), msgId].filter(Boolean).join(" ");

  const d = await docs.get(db, o.document_id, actor);
  const file = await readFile(docs.filePath(d.storage_key));
  const boundary = `crm_${Date.now().toString(36)}`;
  const mime = [
    `To: ${to}`, `Subject: ${encodeHeader(subject)}`, ...(msgId ? [`In-Reply-To: ${msgId}`, `References: ${refs}`] : []),
    "MIME-Version: 1.0", `Content-Type: multipart/mixed; boundary="${boundary}"`, "",
    `--${boundary}`, 'Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", wrap(Buffer.from(o.body).toString("base64")), "",
    `--${boundary}`, `Content-Type: ${d.mime_type}; name="${d.filename.replace(/"/g, "")}"`, `Content-Disposition: attachment; filename="${d.filename.replace(/"/g, "")}"`,
    "Content-Transfer-Encoding: base64", "", wrap(file.toString("base64")), "", `--${boundary}--`, "",
  ].join("\r\n");
  const raw = Buffer.from(mime).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const draft = await call<{ id: string; message: { id: string } }>(db, acc, `${API}/drafts`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: { raw, threadId: o.thread_id } }),
  });
  await audit.record(db, { actor, action: "gmail.draft_created", entity_type: "document", entity_id: d.id, summary: `Gmail draft to ${to} with ${d.filename} in ${acc.email}`, ip_address: actor.ip_address });
  await db.commit();
  return { draft_id: draft.id, to, subject, link: `https://mail.google.com/mail/u/${encodeURIComponent(acc.email)}/#drafts?compose=${draft.message.id}` };
}
