/**
 * Caller scripts: voicemail, relevance email, close-the-loop email and the live pass script. Managers edit them; the call
 * queue fills them in for the buyer, the listing and the caller with {field} placeholders.
 */
import { and, eq, isNull } from "drizzle-orm";

import * as audit from "../../common/audit";
import type { CurrentUser } from "../../core/deps";
import { HttpError } from "../../core/http";
import type { Db } from "../../db";
import { insert, patch } from "../../db/orm";
import { users } from "../auth/schema";
import { people } from "../contacts/schema";
import { properties } from "../properties/schema";
import { callScripts, type CallAssignment } from "./schema";

export const SCRIPT_KEYS = ["voicemail", "relevance", "close_loop", "live_pass"] as const;
export type ScriptKey = (typeof SCRIPT_KEYS)[number];
export const SCRIPT_FIELDS = ["first_name", "buyer_name", "property", "city", "state", "price", "noi", "cap_rate", "tenant", "caller_name", "caller_phone", "caller_email"];

export const DEFAULT_SCRIPTS: Record<ScriptKey, { title: string; subject: string | null; body: string }> = {
  voicemail: {
    title: "Voicemail",
    subject: null,
    body:
      "Hi {first_name}, this is {caller_name} with EquitiFy. I'm calling about {property} in {city}. " +
      "It looks close to what you buy, so I wanted you to see it first. Call me back at {caller_phone}. I'll also send you a short email. Thanks.",
  },
  relevance: {
    title: "Relevance email",
    subject: "{property}, {city}: fits what you buy",
    body:
      "Hi {first_name},\n\nI left you a message about {property} in {city}. Here is why I thought of you:\n\n" +
      "- Tenant: {tenant}\n- Price: {price}\n- Cap rate: {cap_rate}\n- NOI: {noi}\n\n" +
      "If it fits, reply and I'll send the offering memo. If it doesn't, a one-line reply on why helps me send you better ones.\n\n{caller_name}\n{caller_phone}",
  },
  close_loop: {
    title: "Close-the-loop email",
    subject: "Closing the file on {property}",
    body:
      "Hi {first_name},\n\nI've reached out a few times about {property} in {city} and haven't heard back, so I'll close the file on my side and stop following up on this one.\n\n" +
      "If the timing changes, or you'd rather see a different kind of deal, just reply and tell me what you're buying now.\n\n{caller_name}\n{caller_phone}",
  },
  live_pass: {
    title: "Live pass script",
    subject: null,
    body:
      "Understood, thanks for telling me. So I only send you deals that fit, what made you pass on {property}: price, cap rate, location, tenant, lease term or timing?\n\n" +
      "Is the rest of what you buy still the same? Any markets or tenants you'd add or drop?\n\n" +
      "Thanks {first_name}. I'll keep this listing off your list and send the next one that fits.",
  },
};

const isKey = (k: string): k is ScriptKey => (SCRIPT_KEYS as readonly string[]).includes(k);

async function current(db: Db, key: string) {
  const [r] = await db.select().from(callScripts).where(and(eq(callScripts.key, key), isNull(callScripts.deleted_at)));
  return r;
}

export async function list(db: Db) {
  const rows = await db.select().from(callScripts).where(isNull(callScripts.deleted_at));
  const saved = new Map(rows.map((r) => [r.key, r]));
  return SCRIPT_KEYS.map((key) => {
    const r = saved.get(key);
    const d = DEFAULT_SCRIPTS[key];
    return {
      key, title: d.title, is_email: d.subject !== null, subject: r ? r.subject : d.subject, body: r?.body ?? d.body,
      customized: !!r, updated_at: r?.updated_at ?? null,
    };
  });
}

export async function save(db: Db, key: string, data: { subject?: string | null; body: string }, actor: CurrentUser) {
  if (!isKey(key)) throw new HttpError(404, "Unknown script");
  const isEmail = DEFAULT_SCRIPTS[key].subject !== null;
  if (isEmail && !data.subject?.trim()) throw new HttpError(422, "An email script needs a subject");
  if (!data.body.trim()) throw new HttpError(422, "Write the script");
  const cur = await current(db, key);
  const values = { subject: isEmail ? data.subject!.trim() : null, body: data.body.trim(), updated_by_id: actor.id };
  const row = cur ? (await patch(db, callScripts, cur, values as never), cur) : await insert(db, callScripts, { key, ...values, created_by_id: actor.id } as never);
  await audit.record(db, {
    actor, action: "call_script.saved", entity_type: "call_script", entity_id: row.id, summary: `${DEFAULT_SCRIPTS[key].title} script saved`,
    ip_address: actor.ip_address,
  });
  await db.commit();
  return (await list(db)).find((s) => s.key === key)!;
}

/** Back to the built-in text. */
export async function reset(db: Db, key: string, actor: CurrentUser) {
  if (!isKey(key)) throw new HttpError(404, "Unknown script");
  const cur = await current(db, key);
  if (cur) {
    await patch(db, callScripts, cur, { deleted_at: new Date(), updated_by_id: actor.id } as never);
    await audit.record(db, {
      actor, action: "call_script.reset", entity_type: "call_script", entity_id: cur.id, summary: `${DEFAULT_SCRIPTS[key].title} script reset`,
      ip_address: actor.ip_address,
    });
    await db.commit();
  }
  return (await list(db)).find((s) => s.key === key)!;
}

const money = (n: number | null | undefined) => (n == null ? "" : `$${Math.round(n).toLocaleString("en-US")}`);

/**
 * Fill {field} placeholders. A "- Label: {field}" line, or a sentence, whose fields are all empty is dropped,
 * so a missing phone number never leaves "Call me back at." behind.
 */
export function fill(text: string, fields: Record<string, string>): string {
  const sub = (t: string) => {
    let used = 0;
    let empty = 0;
    const out = t.replace(/\{(\w+)\}/g, (_, k: string) => {
      used++;
      const v = fields[k] ?? "";
      if (!v) empty++;
      return v;
    });
    return { out, blank: used > 0 && empty === used };
  };
  const lines: string[] = [];
  for (const line of text.split("\n")) {
    if (line.trimStart().startsWith("- ")) {
      const r = sub(line);
      if (!r.blank) lines.push(r.out);
      continue;
    }
    const sentences = line.split(/(?<=[.!?])\s+/).map(sub);
    const kept = sentences.filter((r, i) => !r.blank || sentences.length === 1 && i === 0 && !line.includes("{"));
    if (line.trim() && !kept.length) continue;
    lines.push(kept.map((r) => r.out).join(" ").replace(/ {2,}/g, " ").replace(/ ([,.])/g, "$1").replace(/ in([.,])/g, "$1"));
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Every script filled in for one queued touch. */
export async function forCall(db: Db, r: CallAssignment, actorId: string) {
  const [p] = await db.select({ first: people.first_name, full: people.full_name, email: people.primary_email }).from(people).where(eq(people.id, r.person_id));
  const [pr] = r.property_id
    ? await db
        .select({
          name: properties.name, address: properties.address_line, city: properties.city, state: properties.state,
          price: properties.asking_price, noi: properties.noi, tenant: properties.tenant_name,
        })
        .from(properties)
        .where(eq(properties.id, r.property_id))
    : [];
  const [u] = await db.select({ name: users.full_name, phone: users.phone, email: users.email }).from(users).where(eq(users.id, r.caller_id ?? actorId));
  const fields: Record<string, string> = {
    first_name: p?.first || p?.full?.split(" ")[0] || "there",
    buyer_name: p?.full ?? "",
    property: pr ? pr.name || pr.address || "the property" : "the property",
    city: pr?.city ?? "",
    state: pr?.state ?? "",
    price: money(pr?.price),
    noi: money(pr?.noi),
    cap_rate: pr?.price && pr?.noi ? `${((pr.noi / pr.price) * 100).toFixed(2)}%` : "",
    tenant: pr?.tenant ?? "",
    caller_name: u?.name ?? "",
    caller_phone: u?.phone ?? "",
    caller_email: u?.email ?? "",
  };
  const all = await list(db);
  return {
    to: p?.email ?? null,
    scripts: all.map((s) => ({ key: s.key, title: s.title, is_email: s.is_email, subject: s.subject ? fill(s.subject, fields) : null, body: fill(s.body, fields) })),
  };
}
