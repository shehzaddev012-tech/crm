/** Commission records on deals: created from Deal facts and from the commercial sheet import. */
import * as audit from "../../common/audit";
import type { CurrentUser } from "../../core/deps";
import type { Db } from "../../db";
import { get as ormGet, insert } from "../../db/orm";
import { users } from "../auth/schema";
import { properties } from "../properties/schema";
import { commissions, type Commission } from "./schema";
import type { CommissionCreate } from "./schemas";

const PAYMENT_LAG_DAYS = 30; // default expected payment date = expected close + lag

type Actor = CurrentUser | null | undefined;

const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function addDays(s: string, n: number): string {
  const [y, m, d] = s.slice(0, 10).split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

const nullify = (o: Record<string, any>) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === undefined ? null : v]));

async function userTeam(db: Db, userId: string | null | undefined): Promise<string | null> {
  if (!userId) return null;
  const u = await ormGet(db, users, userId);
  return u ? u.team_id ?? null : null;
}

async function propertyTypeOf(db: Db, propertyId: string | null | undefined): Promise<string | null> {
  if (!propertyId) return null;
  const p = await ormGet(db, properties, propertyId);
  return p ? p.property_type : null;
}

export async function create(
  db: Db, data: CommissionCreate, actor: Actor, { commit = true }: { commit?: boolean } = {},
): Promise<Commission> {
  const values: Record<string, any> = nullify(data);
  values.agent_id = values.agent_id || actor?.id || null;
  if (!(values.participants ?? []).length && values.agent_id) {
    values.participants = [{ agent_id: String(values.agent_id), share_pct: 100, override_agent_pct: null }];
  }
  values.participants = audit.toJsonable(values.participants ?? []);
  values.deductions = audit.toJsonable(values.deductions || []);
  values.property_type = values.property_type || (await propertyTypeOf(db, values.property_id));
  if (!values.expected_on && values.expected_close_on) values.expected_on = addDays(values.expected_close_on, PAYMENT_LAG_DAYS);
  values.title = String(values.title || "Commission").slice(0, 255);
  const c = await insert(db, commissions, {
    ...values, team_id: await userTeam(db, values.agent_id), status: "forecast",
    created_by_id: actor?.id ?? null, updated_by_id: actor?.id ?? null,
  } as never);
  await audit.record(db, {
    actor, action: "commission.created", entity_type: "commission", entity_id: c.id,
    summary: `${c.title} — gross ${money(Number(c.gross))}`, ip_address: actor?.ip_address ?? null,
  });
  if (commit) await db.commit();
  return c;
}

export const toOut = (c: Commission) => ({
  id: c.id, title: c.title, agent_id: c.agent_id, property_id: c.property_id, side: c.side, gross: c.gross,
  status: c.status, expected_close_on: c.expected_close_on, expected_on: c.expected_on, created_at: c.created_at,
});
