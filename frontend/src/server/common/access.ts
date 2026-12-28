/**
 * Record limits per person, and for the AI acting for them.
 *
 * A person whose record scope is "assigned" sees only the deals they own, records shared with them (record_grants), the
 * properties of those deals, and files linked to them. Everyone else sees what their role allows. The AI features run as
 * the person, so they inherit the same limits; a person's AI access can also be switched off entirely.
 */
import { sql, type SQL } from "drizzle-orm";

import type { CurrentUser } from "../core/deps";
import { HttpError } from "../core/http";
import type { Db } from "../db";
import { raw } from "../db/orm";

export const GRANT_TYPES = ["property", "opportunity"] as const;

export function isRestricted(u: CurrentUser | null | undefined): boolean {
  return !!u && !u.is_admin && u.user.record_scope === "assigned";
}

const grants = (uid: string, type: string) => sql`select entity_id from record_grants where user_id = ${uid} and entity_type = ${type}`;

/** Deal ids the person may see. */
export const opportunityIds = (uid: string) => sql`select o.id from opportunities o where o.deleted_at is null and (
  o.owner_id = ${uid} or o.id in (${grants(uid, "opportunity")}) or o.property_id in (${grants(uid, "property")}))`;

/** Property ids the person may see: granted ones and the properties of their deals. */
export const propertyIds = (uid: string) => sql`select entity_id from record_grants where user_id = ${uid} and entity_type = 'property'
  union select o.property_id from opportunities o where o.deleted_at is null and o.property_id is not null and (
  o.owner_id = ${uid} or o.id in (${grants(uid, "opportunity")}))`;

/** WHERE condition on a property id column, or undefined when the person is not limited. */
export function propertyScope(u: CurrentUser | null | undefined, column: SQL | unknown): SQL | undefined {
  return isRestricted(u) ? sql`${column} in (${propertyIds(u!.id)})` : undefined;
}

/** WHERE condition on a deal id column. */
export function opportunityScope(u: CurrentUser | null | undefined, column: SQL | unknown): SQL | undefined {
  return isRestricted(u) ? sql`${column} in (${opportunityIds(u!.id)})` : undefined;
}

/** Files: a file linked to a property or deal is visible only if one of those links is visible. Other files follow the role. */
export function documentScope(u: CurrentUser | null | undefined, rootColumn: SQL): SQL | undefined {
  if (!isRestricted(u)) return undefined;
  const uid = u!.id;
  return sql`(not exists (select 1 from document_links l where l.document_id = ${rootColumn} and l.entity_type in ('property', 'opportunity'))
    or exists (select 1 from document_links l where l.document_id = ${rootColumn} and (
      (l.entity_type = 'property' and l.entity_id in (${propertyIds(uid)}))
      or (l.entity_type = 'opportunity' and l.entity_id in (${opportunityIds(uid)})))))`;
}

async function exists(db: Db, q: SQL): Promise<boolean> {
  return (await raw(db, q)).length > 0;
}

/** Path params that name a record are checked for limited people: a record they may not see is "not found". */
export async function guardParams(db: Db, u: CurrentUser, params: Record<string, string>) {
  if (!isRestricted(u)) return;
  const uid = u.id;
  const UUID = /^[0-9a-f-]{36}$/i;
  const pid = params.property_id;
  if (pid && UUID.test(pid) && !(await exists(db, sql`select 1 from (${propertyIds(uid)}) x(id) where x.id = ${pid}`))) {
    throw new HttpError(404, "Property not found");
  }
  const oid = params.opportunity_id;
  if (oid && UUID.test(oid) && !(await exists(db, sql`select 1 from (${opportunityIds(uid)}) x where x.id = ${oid}`))) {
    throw new HttpError(404, "Opportunity not found");
  }
  const did = params.document_id;
  if (did && UUID.test(did)) {
    const root = sql`(select coalesce(d.parent_document_id, d.id) from documents d where d.id = ${did})`;
    if (!(await exists(db, sql`select 1 where ${documentScope(u, root)}`))) throw new HttpError(404, "Document not found");
  }
}

/** The AI acts for a person only if their AI access is on. */
export function assertAi(u: CurrentUser) {
  if (!u.is_admin && u.user.ai_access === false) throw new HttpError(403, "AI features are switched off for your account");
}
