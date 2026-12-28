import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";

import { HttpError } from "../../core/http";
import { Router } from "../../core/router";
import { googleAccounts } from "../google/schema";
import { fileRows, parseAlert, parseRows } from "./parse";
import * as svc from "./service";

export const router = new Router();

const reviewIn = z.object({ review: z.enum(["new", "reviewing", "dismissed"]), note: z.string().max(2000).nullish() });

router.get("/market/listings", async (ctx) => {
  await ctx.require("properties", "view");
  const f = {
    decision: ctx.query.str("decision", { max: 10 }), review: ctx.query.str("review", { max: 20 }) ?? "open",
    source: ctx.query.str("source", { max: 20 }), q: ctx.query.str("q", { max: 200 }), city: ctx.query.str("city", { max: 120 }),
  };
  if (f.review === "all") f.review = undefined as never;
  const r = await svc.list(ctx.db, f);
  const accounts = await ctx.db.select({ email: googleAccounts.email }).from(googleAccounts).where(and(isNull(googleAccounts.deleted_at), eq(googleAccounts.status, "connected")));
  return { ...r, mail_accounts: accounts.map((a) => a.email), alert_query: svc.ALERT_QUERY };
});

router.get("/market/listings/{listing_id}", async (ctx) => {
  await ctx.require("properties", "view");
  return svc.get(ctx.db, ctx.uuid("listing_id"));
});

/** Reads new Crexi / LoopNet / CoStar alert emails now (the scheduler also does this every 15 minutes). */
router.post("/market/scan-mail", async (ctx) => {
  const user = await ctx.require("properties", "create");
  const r = await svc.scanAll(ctx.db, user);
  if (!r.accounts) throw new HttpError(422, "No Gmail account is connected. Connect hisham@equitify.net in Mail & Drive first.");
  return r;
});

/** An exported file (CSV or XLSX from Crexi "Export Results", CoStar or LoopNet). */
router.post("/market/import", async (ctx) => {
  const user = await ctx.require("properties", "create");
  const form = await ctx.form();
  const file = form.get("file");
  if (!(file instanceof File)) throw new HttpError(422, "Choose a file to upload");
  if (file.size > 20 * 1024 * 1024) throw new HttpError(413, "The file is larger than 20 MB");
  const source = String(form.get("source") ?? "upload").slice(0, 20);
  let rows: string[][];
  try { rows = fileRows(file.name, Buffer.from(await file.arrayBuffer())); }
  catch (e) { throw new HttpError(422, `Could not read the file: ${(e as Error).message}`); }
  const { drafts, columns } = parseRows(rows, ["crexi", "loopnet", "costar"].includes(source) ? source : "upload");
  if (!drafts.length) throw new HttpError(422, `No rows with an address were found. Columns seen: ${(rows[0] ?? []).slice(0, 12).join(", ") || "none"}`);
  const r = await svc.ingest(ctx.db, drafts, user);
  await ctx.db.commit();
  return { ...r, rows: rows.length - 1, columns };
});

/** A pasted alert email or listing text, for when an alert is forwarded or copied by hand. */
router.post("/market/paste", async (ctx) => {
  const user = await ctx.require("properties", "create");
  const body = await ctx.body(z.object({ text: z.string().min(10).max(500_000), source: z.string().max(20).nullish() }));
  const html = /<[a-z][\s\S]*>/i.test(body.text) ? body.text : body.text.replace(/(https?:\/\/\S+)/g, " [[$1]] ").replace(/\n/g, "<br>");
  const drafts = parseAlert(html, body.source ?? body.text.slice(0, 4000));
  if (!drafts.length) throw new HttpError(422, "No address like \"123 Main St, Dallas, TX 75201\" was found in the text");
  const r = await svc.ingest(ctx.db, drafts, user);
  await ctx.db.commit();
  return r;
});

router.post("/market/listings/{listing_id}/review", async (ctx) => {
  const user = await ctx.require("properties", "edit");
  const l = await svc.get(ctx.db, ctx.uuid("listing_id"));
  const body = await ctx.body(reviewIn);
  return svc.setReview(ctx.db, l, body.review, body.note, user);
});

router.post("/market/listings/{listing_id}/add-property", async (ctx) => {
  const user = await ctx.require("properties", "create");
  return svc.addToProperties(ctx.db, await svc.get(ctx.db, ctx.uuid("listing_id")), user);
});

router.post("/market/rescore", async (ctx) => {
  await ctx.require("properties", "edit");
  return svc.rescoreAll(ctx.db);
});
