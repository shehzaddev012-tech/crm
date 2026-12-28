/** Records shared with a person whose record scope is "assigned" (see common/access). */
import { and, eq, inArray } from "drizzle-orm";

import * as audit from "../../common/audit";
import type { CurrentUser, UserWithRole } from "../../core/deps";
import { HttpError } from "../../core/http";
import type { Db } from "../../db";
import { insert } from "../../db/orm";
import { opportunities } from "../pipeline/schema";
import { properties } from "../properties/schema";
import { recordGrants } from "./schema";

export async function listGrants(db: Db, userId: string) {
  const rows = await db.select().from(recordGrants).where(eq(recordGrants.user_id, userId));
  const pids = rows.filter((r) => r.entity_type === "property").map((r) => r.entity_id);
  const oids = rows.filter((r) => r.entity_type === "opportunity").map((r) => r.entity_id);
  const ps = pids.length ? await db.select({ id: properties.id, n: properties.name, a: properties.address_line, c: properties.city }).from(properties).where(inArray(properties.id, pids)) : [];
  const os = oids.length ? await db.select({ id: opportunities.id, t: opportunities.title }).from(opportunities).where(inArray(opportunities.id, oids)) : [];
  const label = new Map<string, string>([
    ...ps.map((p) => [p.id, [p.n || p.a, p.c].filter(Boolean).join(", ")] as [string, string]),
    ...os.map((o) => [o.id, o.t] as [string, string]),
  ]);
  return rows.map((r) => ({ ...r, label: label.get(r.entity_id) ?? "Removed record" }));
}

export async function addGrant(db: Db, user: UserWithRole, data: { entity_type: string; entity_id: string }, actor: CurrentUser) {
  const table = data.entity_type === "property" ? properties : opportunities;
  const [hit] = await db.select({ id: table.id }).from(table).where(eq(table.id, data.entity_id));
  if (!hit) throw new HttpError(404, data.entity_type === "property" ? "Property not found" : "Deal not found");
  const [dupe] = await db
    .select()
    .from(recordGrants)
    .where(and(eq(recordGrants.user_id, user.id), eq(recordGrants.entity_type, data.entity_type), eq(recordGrants.entity_id, data.entity_id)));
  if (dupe) return dupe;
  const g = await insert(db, recordGrants, { user_id: user.id, entity_type: data.entity_type, entity_id: data.entity_id, created_by_id: actor.id } as never);
  await audit.record(db, {
    actor, action: "user.record_granted", entity_type: "user", entity_id: user.id, summary: `${data.entity_type} ${data.entity_id} shared with ${user.full_name}`,
    ip_address: actor.ip_address,
  });
  await db.commit();
  return g;
}

export async function removeGrant(db: Db, userId: string, grantId: string, actor: CurrentUser) {
  const rows = await db.delete(recordGrants).where(and(eq(recordGrants.id, grantId), eq(recordGrants.user_id, userId))).returning();
  if (!rows.length) throw new HttpError(404, "Grant not found");
  await audit.record(db, {
    actor, action: "user.record_revoked", entity_type: "user", entity_id: userId, summary: `${rows[0].entity_type} ${rows[0].entity_id} no longer shared`,
    ip_address: actor.ip_address,
  });
  await db.commit();
}
