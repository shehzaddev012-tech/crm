/**
 * Deal facts: commission on the deal's property plus the tenant contact and six-month rent roll.
 * The tenancy table is created on first use so existing databases keep working before `db:push` is run.
 */
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import type { CurrentUser } from "../../core/deps";
import type { Db } from "../../db";
import { users } from "../auth/schema";
import { commissions } from "../commissions/schema";
import { dealTenancy, opportunities } from "./schema";

let ready = false;
async function ensureTable(db: Db) {
  if (ready) return;
  await db.execute(sql`
    create table if not exists deal_tenancy (
      opportunity_id uuid primary key references opportunities(id) on delete cascade,
      tenant_name varchar(200),
      contact_name varchar(200),
      contact_email varchar(200),
      contact_phone varchar(60),
      rent_roll jsonb not null default '[]'::jsonb,
      updated_at timestamptz not null default now(),
      updated_by_id uuid references users(id)
    )`);
  await db.commit();
  ready = true;
}

export const tenancyIn = z.object({
  tenant_name: z.string().max(200).nullish(),
  contact_name: z.string().max(200).nullish(),
  contact_email: z.string().max(200).nullish(),
  contact_phone: z.string().max(60).nullish(),
  rent_roll: z
    .array(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), rent: z.number().nullable(), note: z.string().max(300).nullish() }))
    .max(12)
    .default([]),
});

export async function getFacts(db: Db, opportunityId: string) {
  await ensureTable(db);
  const [opp] = await db.select().from(opportunities).where(eq(opportunities.id, opportunityId)).limit(1);
  const rows = opp?.property_id
    ? await db
        .select({
          id: commissions.id, title: commissions.title, gross: commissions.gross, status: commissions.status, side: commissions.side,
          expected_close_on: commissions.expected_close_on, agent: users.full_name,
        })
        .from(commissions)
        .leftJoin(users, eq(users.id, commissions.agent_id))
        .where(and(eq(commissions.property_id, opp.property_id), isNull(commissions.deleted_at)))
        .orderBy(desc(commissions.created_at))
        .limit(10)
    : [];
  const [t] = await db.select().from(dealTenancy).where(eq(dealTenancy.opportunity_id, opportunityId)).limit(1);
  return {
    commissions: rows,
    tenancy: t
      ? { tenant_name: t.tenant_name, contact_name: t.contact_name, contact_email: t.contact_email, contact_phone: t.contact_phone, rent_roll: t.rent_roll, updated_at: t.updated_at }
      : { tenant_name: null, contact_name: null, contact_email: null, contact_phone: null, rent_roll: [], updated_at: null },
  };
}

export async function saveTenancy(db: Db, opportunityId: string, data: z.infer<typeof tenancyIn>, actor: CurrentUser) {
  await ensureTable(db);
  const values = {
    tenant_name: data.tenant_name ?? null, contact_name: data.contact_name ?? null, contact_email: data.contact_email ?? null,
    contact_phone: data.contact_phone ?? null, rent_roll: data.rent_roll, updated_at: new Date(), updated_by_id: actor.id,
  };
  await db
    .insert(dealTenancy)
    .values({ opportunity_id: opportunityId, ...values })
    .onConflictDoUpdate({ target: dealTenancy.opportunity_id, set: values });
  await db.commit();
  return getFacts(db, opportunityId);
}
