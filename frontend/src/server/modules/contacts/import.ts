/**
 * Contact import (CSV or rows pasted from Google Sheets). Preview first: every row is checked against existing people
 * and the other rows in the file. Matches are never merged automatically: the user picks skip, add details to the
 * existing person, or create anyway (which queues the pair for duplicate review).
 */
import { z } from "zod";

import * as audit from "../../common/audit";
import { normalizeName } from "../../common/normalize";
import type { CurrentUser } from "../../core/deps";
import { HttpError } from "../../core/http";
import type { Db } from "../../db";
import { and, eq, isNull } from "drizzle-orm";
import { contactPoints } from "./schema";
import { addContactPoint, createPerson, findPersonDuplicates, normEmail, normPhone, personName } from "./service";
import { BUYER_TYPES } from "./schema";

export const importRow = z.object({
  first_name: z.string().max(120).nullish(),
  last_name: z.string().max(120).nullish(),
  full_name: z.string().max(240).nullish(),
  email: z.string().max(255).nullish(),
  phone: z.string().max(60).nullish(),
  title: z.string().max(160).nullish(),
  city: z.string().max(120).nullish(),
  state: z.string().max(40).nullish(),
  buyer_type: z.string().max(40).nullish(),
  linkedin_url: z.string().max(300).nullish(),
  tags: z.string().max(400).nullish(),
  notes: z.string().max(4000).nullish(),
});
export type ImportRow = z.infer<typeof importRow>;

export const previewIn = z.object({ rows: z.array(importRow).min(1).max(2000) });
export const importIn = z.object({
  source: z.string().max(200).default("Import"),
  rows: z.array(
    z.object({
      row: importRow,
      action: z.enum(["create", "skip", "add_to_existing", "create_anyway"]),
      existing_id: z.string().uuid().nullish(),
    }),
  ).min(1).max(2000),
});

const clean = (s?: string | null) => (s ?? "").trim();
/** "Direct buyer", "direct", "JV" ... -> the stored key, or null. */
export function buyerTypeKey(v?: string | null): string | null {
  const k = clean(v).toLowerCase().replace(/[^a-z]+/g, "_").replace(/^_|_$/g, "");
  if (!k) return null;
  if ((BUYER_TYPES as readonly string[]).includes(k)) return k;
  if (k.startsWith("direct") || k === "buyer" || k === "principal") return "direct_buyer";
  if (k.startsWith("broker") || k === "agent") return "broker";
  if (k.startsWith("wholesal")) return "wholesaler";
  if (k.startsWith("jv") || k.startsWith("joint")) return "jv_partner";
  return null;
}
const validEmail = (s: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);

export async function preview(db: Db, rows: ImportRow[]) {
  const seen = new Map<string, number>();
  const out = [];
  for (const [i, r] of rows.entries()) {
    const name = personName(clean(r.first_name), clean(r.last_name), clean(r.full_name));
    const email = clean(r.email);
    const phone = clean(r.phone);
    const problems: string[] = [];
    if (!name && !email && !phone) problems.push("No name, email or phone");
    if (email && !validEmail(email)) problems.push("Email looks wrong");
    if (phone && normPhone(phone).length < 10) problems.push("Phone looks too short");
    const warnings: string[] = [];
    if (clean(r.buyer_type) && !buyerTypeKey(r.buyer_type)) warnings.push(`Buyer type "${r.buyer_type}" not recognised; it will be left empty`);
    const keys = [email && `e:${normEmail(email)}`, phone && `p:${normPhone(phone)}`, name && `n:${normalizeName(name)}`].filter(Boolean) as string[];
    const sameAs = keys.map((k) => seen.get(k)).find((x) => x !== undefined);
    for (const k of keys) if (!seen.has(k)) seen.set(k, i);
    const matches = name || email || phone
      ? (await findPersonDuplicates(db, name ? normalizeName(name) : "", email ? [email] : [], phone ? [phone] : [])).map((p) => ({
          id: p.id, name: p.full_name, email: p.primary_email, phone: p.primary_phone, city: p.city,
        }))
      : [];
    out.push({
      index: i,
      name,
      email: email || null,
      phone: phone || null,
      problems,
      warnings,
      duplicate_of_row: sameAs ?? null,
      matches,
      suggested: problems.length || sameAs !== undefined ? "skip" : matches.length ? "add_to_existing" : "create",
    });
  }
  return {
    rows: out,
    counts: {
      total: out.length,
      new: out.filter((r) => r.suggested === "create").length,
      matches: out.filter((r) => r.matches.length).length,
      in_file_duplicates: out.filter((r) => r.duplicate_of_row !== null).length,
      problems: out.filter((r) => r.problems.length).length,
    },
  };
}

async function addMissingPoints(db: Db, personId: string, r: ImportRow, source: string, actor: CurrentUser) {
  const have = new Set(
    (await db
      .select({ v: contactPoints.normalized_value })
      .from(contactPoints)
      .where(and(eq(contactPoints.person_id, personId), isNull(contactPoints.deleted_at)))).map((x) => x.v),
  );
  let added = 0;
  const email = clean(r.email), phone = clean(r.phone);
  if (email && validEmail(email) && !have.has(normEmail(email))) {
    await addContactPoint(db, "person", personId, { kind: "email", value: email, is_primary: false, source }, actor);
    added++;
  }
  if (phone && !have.has(normPhone(phone))) {
    await addContactPoint(db, "person", personId, { kind: "phone", value: phone, is_primary: false, source }, actor);
    added++;
  }
  return added;
}

export async function runImport(db: Db, data: z.infer<typeof importIn>, actor: CurrentUser) {
  const result = { created: 0, created_anyway: 0, updated: 0, skipped: 0, errors: [] as { index: number; message: string }[] };
  for (const [i, item] of data.rows.entries()) {
    const r = item.row;
    try {
      if (item.action === "skip") {
        result.skipped++;
        continue;
      }
      if (item.action === "add_to_existing") {
        if (!item.existing_id) throw new HttpError(422, "Choose which existing person to add the details to");
        await addMissingPoints(db, item.existing_id, r, data.source, actor);
        result.updated++;
        continue;
      }
      await createPerson(
        db,
        {
          first_name: clean(r.first_name) || null, last_name: clean(r.last_name) || null, full_name: clean(r.full_name) || null,
          title: clean(r.title) || null, city: clean(r.city) || null, state: clean(r.state).toUpperCase() || null,
          buyer_type: buyerTypeKey(r.buyer_type) as never,
          linkedin_url: /linkedin\.com/i.test(clean(r.linkedin_url)) ? clean(r.linkedin_url) : null,
          tags: clean(r.tags).split(/[,;]/).map((t) => t.trim()).filter(Boolean),
          notes: clean(r.notes) || null, source: data.source,
          emails: clean(r.email) && validEmail(clean(r.email)) ? [clean(r.email)] : [], phones: clean(r.phone) ? [clean(r.phone)] : [],
          contact_preferences: {}, preferences: {}, responsiveness: "unknown", relationship_strength: "none",
        } as never,
        actor,
        item.action === "create_anyway",
      );
      if (item.action === "create_anyway") result.created_anyway++;
      else result.created++;
    } catch (e) {
      await db.rollback();
      const msg = e instanceof HttpError ? (typeof e.detail === "string" ? e.detail : (e.detail as { message?: string })?.message ?? "Failed") : "Failed";
      result.errors.push({ index: i, message: msg });
    }
  }
  await audit.record(db, {
    actor, action: "people.imported", entity_type: "person", entity_id: null,
    summary: `Import "${data.source}": ${result.created + result.created_anyway} created, ${result.updated} updated, ${result.skipped} skipped, ${result.errors.length} failed`,
    ip_address: actor.ip_address,
  });
  await db.commit();
  return result;
}

