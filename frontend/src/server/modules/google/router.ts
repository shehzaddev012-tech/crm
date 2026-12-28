import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";

import * as audit from "../../common/audit";
import { CurrentUser, loadUser } from "../../core/deps";
import { HttpError } from "../../core/http";
import { Router } from "../../core/router";
import { patch } from "../../db/orm";
import * as contractService from "../contracts/service";
import { documentLinks, documents } from "../documents/schema";
import * as pipeline from "../pipeline/service";
import * as build from "./build";
import * as google from "./client";
import * as drive from "./drive";
import * as gmail from "./gmail";
import { googleAccounts, googleMessages } from "./schema";

export const router = new Router();

const saveMailIn = z.object({ opportunity_id: z.string().uuid().nullish(), property_id: z.string().uuid().nullish(), skip_attachments: z.array(z.string().max(300)).max(50).nullish() });
const saveFileIn = z.object({ entity_type: z.string().max(40).nullish(), entity_id: z.string().uuid().nullish(), doc_class: z.string().max(40).nullish() });
const draftIn = z.object({ thread_id: z.string().min(1).max(64), document_id: z.string().uuid(), to: z.string().max(500).nullish(), subject: z.string().max(300).nullish(), body: z.string().max(20000) });
const confirmIn = z.object({ closed_price: z.number().min(0).nullish(), closed_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(), note: z.string().max(2000).nullish() });

router.get("/integrations/google", async (ctx) => {
  await ctx.require("documents", "view");
  const rows = await ctx.db.select().from(googleAccounts).where(isNull(googleAccounts.deleted_at)).orderBy(googleAccounts.email);
  return { configured: google.configured(), redirect_uri: google.redirectUri(ctx.req), accounts: rows.map(google.accountOut) };
});

router.post("/integrations/google/connect", async (ctx) => {
  const user = await ctx.require("platform", "edit");
  const body = await ctx.bodyOpt(z.object({ login_hint: z.string().email().nullish() }), {});
  return { url: google.authUrl(ctx.req, user.id, body.login_hint ?? undefined) };
});

/** Google sends the browser back here after sign-in. The signed state says which CRM user started it. */
router.get("/integrations/google/callback", async (ctx) => {
  const back = (q: string) => Response.redirect(new URL(`/mail?${q}`, google.redirectUri(ctx.req)).toString(), 302);
  const err = ctx.query.str("error");
  if (err) return back(`google_error=${encodeURIComponent(err === "access_denied" ? "Google access was not allowed" : err)}`);
  try {
    const row = await loadUser(ctx.db, google.stateUser(ctx.query.str("state") ?? null));
    if (!row || row.status !== "active" || row.deleted_at) throw new HttpError(401, "Your CRM session ended. Sign in and connect again.");
    const user = new CurrentUser(row, (row.role.permissions as Record<string, string[]>) ?? {}, {}, null, ctx.ip);
    if (!user.can("platform", "edit")) throw new HttpError(403, "Only admins can connect Google accounts");
    const acc = await google.connect(ctx.db, ctx.req, ctx.query.need("code"), user);
    return back(`google_connected=${encodeURIComponent(acc.email)}`);
  } catch (e) {
    return back(`google_error=${encodeURIComponent(e instanceof HttpError ? String(typeof e.detail === "string" ? e.detail : "Could not connect") : (e as Error).message)}`);
  }
});

router.delete("/integrations/google/accounts/{account_id}", async (ctx) => {
  const user = await ctx.require("platform", "edit");
  const acc = await google.account(ctx.db, ctx.uuid("account_id"));
  await patch(ctx.db, googleAccounts, acc, { deleted_at: new Date(), status: "disconnected", updated_by_id: user.id } as never);
  await audit.record(ctx.db, { actor: user, action: "google.disconnected", entity_type: "google_account", entity_id: acc.id, summary: `Disconnected ${acc.email}`, ip_address: user.ip_address });
  await ctx.db.commit();
  return { ok: true };
});

// --- Gmail ---------------------------------------------------------------------------------------

router.get("/integrations/google/accounts/{account_id}/mail", async (ctx) => {
  await ctx.require("documents", "create");
  const acc = await google.account(ctx.db, ctx.uuid("account_id"));
  return gmail.list(ctx.db, acc, ctx.query.str("q", { max: 500 }) ?? "has:attachment newer_than:30d", ctx.query.str("page_token", { max: 200 }));
});

router.post("/integrations/google/accounts/{account_id}/mail/{gmail_id}/save", async (ctx) => {
  const user = await ctx.require("documents", "create");
  const acc = await google.account(ctx.db, ctx.uuid("account_id"));
  const body = await ctx.body(saveMailIn);
  const r = await gmail.save(ctx.db, acc, ctx.param("gmail_id").slice(0, 64), body, user);
  return { ...r.message, already: r.already };
});

// --- Drive ---------------------------------------------------------------------------------------

router.get("/integrations/google/accounts/{account_id}/drive", async (ctx) => {
  await ctx.require("documents", "create");
  const acc = await google.account(ctx.db, ctx.uuid("account_id"));
  return { items: await drive.search(ctx.db, acc, ctx.query.str("q", { max: 200 }) ?? "") };
});

router.post("/integrations/google/accounts/{account_id}/drive/save", async (ctx) => {
  const user = await ctx.require("documents", "create");
  const acc = await google.account(ctx.db, ctx.uuid("account_id"));
  const body = await ctx.body(saveFileIn.extend({ file: z.string().min(5).max(500) }));
  if (Boolean(body.entity_type) !== Boolean(body.entity_id)) throw new HttpError(422, "entity_type and entity_id must be sent together");
  return drive.save(ctx.db, acc, drive.parseLink(body.file).file_id, body, user);
});

// --- Build a record from old mail ----------------------------------------------------------------

router.post("/integrations/google/accounts/{account_id}/build/preview", async (ctx) => {
  await ctx.require("pipeline", "create");
  const acc = await google.account(ctx.db, ctx.uuid("account_id"));
  const { q } = await ctx.body(z.object({ q: z.string().min(2).max(300) }));
  return build.preview(ctx.db, acc, q);
});

router.post("/integrations/google/build", async (ctx) => {
  const user = await ctx.require("pipeline", "create");
  await ctx.require("documents", "create");
  const body = await ctx.body(build.buildIn);
  const acc = await google.account(ctx.db, body.account_id);
  try {
    return await build.build(ctx.db, acc, body, user);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(422, (e as Error).message);
  }
});

router.post("/opportunities/{opportunity_id}/confirm-purchase", async (ctx) => {
  const user = await ctx.require("pipeline", "edit");
  const o = await pipeline.get(ctx.db, ctx.uuid("opportunity_id"));
  const body = await ctx.body(confirmIn);
  return pipeline.toOut(ctx.db, await pipeline.confirmPurchase(ctx.db, o, body, user));
});

// --- Mail on a deal and the LOI draft ------------------------------------------------------------

router.get("/opportunities/{opportunity_id}/gmail", async (ctx) => {
  await ctx.require("pipeline", "view");
  const id = ctx.uuid("opportunity_id");
  const msgs = await ctx.db.select({ m: googleMessages, email: googleAccounts.email }).from(googleMessages)
    .innerJoin(googleAccounts, eq(googleAccounts.id, googleMessages.account_id))
    .where(eq(googleMessages.opportunity_id, id)).orderBy(desc(googleMessages.sent_at));
  const docIds = (await ctx.db.select({ id: documentLinks.document_id }).from(documentLinks)
    .where(and(eq(documentLinks.entity_type, "opportunity"), eq(documentLinks.entity_id, id)))).map((r) => r.id);
  const lois = docIds.length
    ? await ctx.db.select({ id: documents.id, title: documents.title, filename: documents.filename, created_at: documents.created_at }).from(documents)
      .where(and(inArray(documents.id, docIds), eq(documents.doc_class, "loi"), isNull(documents.deleted_at), eq(documents.is_latest, true))).orderBy(desc(documents.created_at))
    : [];
  return {
    messages: msgs.map(({ m, email }) => ({ id: m.id, account_id: m.account_id, account_email: email, thread_id: m.thread_id, subject: m.subject, from: m.from_addr, sent_at: m.sent_at, link: m.link, document_id: m.document_id, attachments: m.attachment_document_ids.length })),
    lois,
  };
});

router.post("/opportunities/{opportunity_id}/gmail-draft", async (ctx) => {
  const user = await ctx.require("offers", "create");
  const id = ctx.uuid("opportunity_id");
  const body = await ctx.body(draftIn);
  const [m] = await ctx.db.select().from(googleMessages).where(and(eq(googleMessages.opportunity_id, id), eq(googleMessages.thread_id, body.thread_id))).limit(1);
  if (!m) throw new HttpError(404, "That email thread is not saved on this deal");
  const acc = await google.account(ctx.db, m.account_id);
  if (!google.accountOut(acc).can_draft) throw new HttpError(409, `${acc.email} was connected without permission to make drafts: connect it again`);
  return gmail.draftReply(ctx.db, acc, body, user);
});

// --- Checklist workbook --------------------------------------------------------------------------

router.get("/contracts/{contract_id}/workbook-link", async (ctx) => {
  await ctx.require("contracts", "view");
  return drive.getLink(ctx.db, ctx.uuid("contract_id"));
});

router.put("/contracts/{contract_id}/workbook-link", async (ctx) => {
  const user = await ctx.require("contracts", "edit");
  const body = await ctx.body(z.object({ account_id: z.string().uuid(), url: z.string().min(10).max(1000) }));
  const c = await contractService.getContract(ctx.db, ctx.uuid("contract_id"));
  return drive.setLink(ctx.db, await google.account(ctx.db, body.account_id), c, body.url, user);
});

router.post("/contracts/{contract_id}/workbook-sync", async (ctx) => {
  const user = await ctx.require("contracts", "edit");
  const c = await contractService.getContract(ctx.db, ctx.uuid("contract_id"));
  const l = await drive.getLink(ctx.db, c.id);
  if (!l) throw new HttpError(404, "No workbook is linked to this contract");
  return drive.sync(ctx.db, await google.account(ctx.db, l.account_id), c, l, user);
});
