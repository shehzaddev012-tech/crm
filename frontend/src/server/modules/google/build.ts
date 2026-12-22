/**
 * Build a deal record from old mail (e.g. everything about "Vidorra"): read the matching messages, propose the property,
 * stage, price and dates, then create the record and save every message onto it. A deal whose mail says it closed is
 * never marked closed here: it waits for a person to confirm the purchase.
 */
import { and, eq, isNull, ne } from "drizzle-orm";
import { z } from "zod";

import type { CurrentUser } from "../../core/deps";
import type { Db } from "../../db";
import { patch } from "../../db/orm";
import { opportunities } from "../pipeline/schema";
import * as pipeline from "../pipeline/service";
import { properties } from "../properties/schema";
import * as propertyService from "../properties/service";
import { propertyCreate } from "../properties/schemas";
import { call } from "./client";
import { attachmentsOf, guessRecord, messageLink, save } from "./gmail";
import type { GoogleAccount } from "./schema";

const API = "https://gmail.googleapis.com/gmail/v1/users/me";

const SIGNALS: [string, RegExp][] = [
  ["closed", /\b(closing statement|settlement statement|alta statement|deed recorded|recorded deed|funds? (have been )?(wired|received)|wire (sent|received)|we closed|has closed|closed (today|yesterday)|congratulations on (the )?closing)\b/i],
  ["closing", /\b(closing (date|scheduled|docs|documents)|clear to close|title commitment|estoppel|snda)\b/i],
  ["under_contract", /\b(purchase (and sale )?agreement|\bpsa\b|executed contract|fully executed|earnest money|due diligence period)\b/i],
  ["offer", /\b(letter of intent|\bloi\b|offer (price|letter)|counter ?offer)\b/i],
];
const ORDER = ["research", "offer", "under_contract", "closing", "closed"];

const money = (t: string) => [...t.matchAll(/\$\s?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s?(m|mm|million|k)?\b/gi)].map((m) => {
  const n = Number(m[1].replace(/,/g, ""));
  const u = (m[2] ?? "").toLowerCase();
  return u.startsWith("m") ? n * 1_000_000 : u === "k" ? n * 1000 : n;
}).filter((n) => n >= 100_000);

const header = (m: any, name: string) => (m.payload?.headers ?? []).find((h: any) => h.name.toLowerCase() === name.toLowerCase())?.value ?? null;

export async function preview(db: Db, acc: GoogleAccount, q: string) {
  const res = await call<{ messages?: { id: string; threadId: string }[] }>(db, acc, `${API}/messages?${new URLSearchParams({ q, maxResults: "100" })}`);
  const ids = (res.messages ?? []).map((m) => m.id);
  const msgs: any[] = [];
  for (let i = 0; i < ids.length; i += 10) {
    msgs.push(...(await Promise.all(ids.slice(i, i + 10).map((id) => call(db, acc, `${API}/messages/${id}?format=full&fields=${encodeURIComponent("id,threadId,snippet,internalDate,labelIds,payload(headers,filename,mimeType,body/attachmentId,body/size,parts(filename,mimeType,body/attachmentId,body/size,parts(filename,mimeType,body/attachmentId,body/size)))")}`)))));
  }
  msgs.sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
  const evidence: Record<string, { subject: string; date: string; link: string }[]> = {};
  const prices: number[] = [];
  const people = new Map<string, number>();
  let text = "";
  const items = msgs.map((m) => {
    const subject = header(m, "Subject") ?? "(no subject)";
    const atts = attachmentsOf(m.payload).filter((a) => !a.inline).map((a) => a.name);
    const blob = [subject, m.snippet, ...atts].join(" \n ");
    text += `${blob}\n`;
    prices.push(...money(blob));
    const date = new Date(Number(m.internalDate)).toISOString();
    for (const [stage, re] of SIGNALS) if (re.test(blob)) (evidence[stage] ??= []).push({ subject, date: date.slice(0, 10), link: messageLink(acc.email, m.id) });
    for (const who of [header(m, "From"), ...(header(m, "To") ?? "").split(",")]) {
      const w = (who ?? "").trim();
      if (w && !w.toLowerCase().includes(acc.email)) people.set(w, (people.get(w) ?? 0) + 1);
    }
    return { id: m.id, thread_id: m.threadId, subject, from: header(m, "From"), date, snippet: m.snippet ?? "", attachments: atts, link: messageLink(acc.email, m.id) };
  });
  const best = ORDER.slice().reverse().find((s) => evidence[s]?.length) ?? "research";
  const guess = await guessRecord(db, text);
  let existingDeal: { id: string; title: string; stage: string } | null = null;
  if (guess.property) {
    const [o] = await db.select({ id: opportunities.id, title: opportunities.title, stage: opportunities.stage }).from(opportunities)
      .where(and(eq(opportunities.property_id, guess.property.id), isNull(opportunities.deleted_at), ne(opportunities.stage, "dead")));
    existingDeal = o ?? null;
  }
  const freq = new Map<number, number>();
  for (const p of prices) freq.set(p, (freq.get(p) ?? 0) + 1);
  const price = [...freq.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? null;
  return {
    query: q, count: items.length, messages: items,
    first_date: items[0]?.date ?? null, last_date: items[items.length - 1]?.date ?? null,
    property: guess.property, property_options: guess.property_options, existing_deal: existingDeal,
    suggested_stage: best === "closed" ? "closing" : best,
    says_closed: !!evidence.closed?.length,
    evidence,
    price, prices: [...new Set(prices)].slice(0, 8),
    people: [...people.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, n]) => ({ name, messages: n })),
  };
}

export const buildIn = z.object({
  account_id: z.string().uuid(),
  query: z.string().min(1).max(300),
  message_ids: z.array(z.string().max(64)).min(1).max(100),
  property_id: z.string().uuid().nullish(),
  property: z.object({ name: z.string().max(255).nullish(), address_line: z.string().min(1).max(255), city: z.string().max(120).nullish(), state: z.string().max(40).nullish() }).nullish(),
  title: z.string().max(255).nullish(),
  stage: z.enum(["research", "offer", "under_contract", "due_diligence", "closing"]),
  price: z.number().min(0).nullish(),
  says_closed: z.boolean().default(false),
});

export async function build(db: Db, acc: GoogleAccount, data: z.infer<typeof buildIn>, actor: CurrentUser) {
  const done: string[] = [];
  let propertyId = data.property_id ?? null;
  if (!propertyId) {
    if (!data.property) throw new Error("Pick a property or enter its address");
    const p = await propertyService.create(db, propertyCreate.parse({ name: data.property.name || null, address_line: data.property.address_line, city: data.property.city || null, state: data.property.state || null }), actor, true);
    propertyId = p.id;
    done.push("property created");
  }
  const [prop] = await db.select().from(properties).where(eq(properties.id, propertyId));
  let [deal] = await db.select().from(opportunities).where(and(eq(opportunities.property_id, propertyId), isNull(opportunities.deleted_at), ne(opportunities.stage, "dead")));
  if (!deal) {
    deal = await pipeline.create(db, { property_id: propertyId, title: data.title || prop?.name || prop?.address_line || data.query, source: `Gmail: ${data.query}`.slice(0, 80), tags: ["from-email"] } as never, actor, { force: true });
    done.push("deal created");
  }
  if (deal.stage !== "closed") {
    const values: Record<string, unknown> = { updated_by_id: actor.id };
    if (deal.stage !== data.stage) Object.assign(values, { stage: data.stage, stage_entered_at: new Date() });
    if (data.price != null && deal.offer_price == null) values.offer_price = data.price;
    if (data.says_closed) values.purchase_check_needed = true;
    const line = `Built from ${acc.email} mail matching "${data.query}".${data.says_closed ? " The mail says it closed: confirm the purchase before marking it closed." : ""}`;
    if (!deal.notes?.includes(line)) values.notes = [deal.notes, line].filter(Boolean).join("\n");
    await patch(db, opportunities, deal, values as never);
    await db.commit();
  }
  let saved = 0, already = 0;
  const failed: string[] = [];
  for (const id of data.message_ids) {
    try {
      const r = await save(db, acc, id, { opportunity_id: deal.id }, actor);
      if (r.already) already++;
      else saved++;
    } catch (e) {
      failed.push(`${id}: ${(e as Error).message}`);
    }
  }
  return { opportunity_id: deal.id, property_id: propertyId, done, saved, already, failed, purchase_check_needed: data.says_closed };
}
