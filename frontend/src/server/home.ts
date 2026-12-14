import { and, asc, eq, exists, isNotNull, notInArray, or, sql } from "drizzle-orm";

import { db } from "@/db";
import { deals, properties, tasks, users } from "@/db/schema";
import type { CurrentUser } from "@/lib/auth";
import { localDay } from "@/lib/dates";
import type { HomeData, HomeDeal, HomeRow, Scope } from "@/lib/home-types";

import { authorizedDeals } from "./access";

/** Stages that no longer count as active work. */
export const INACTIVE_STAGES = ["Closed", "Not pursuing"];

/**
 * What Home shows for one user:
 *  - mine: their own open tasks, and the deals they lead or hold a task on;
 *  - team: everyone's open tasks, and every deal, on the deals they are authorized for (see access.ts).
 * A limited user only ever sees their own tasks, including as the "next action" on a deal; everyone else sees the
 * earliest open task on each deal, whoever it is assigned to.
 */
export async function loadHome(user: Pick<CurrentUser, "id" | "role">, scope: Scope): Promise<HomeData> {
  const today = localDay(new Date());
  const mine = scope === "mine";

  const rows: HomeRow[] = await db
    .select({
      id: tasks.id,
      dealId: deals.id,
      propertyId: properties.id,
      title: tasks.title,
      kind: tasks.kind,
      due: tasks.due_on,
      propertyName: properties.name,
      propertyCity: properties.city,
      assetType: properties.asset_type,
      stage: deals.stage,
      waitingOn: deals.waiting_on,
      assignee: users.name,
      assigneeId: tasks.owner_id,
    })
    .from(tasks)
    .innerJoin(deals, eq(deals.id, tasks.deal_id))
    .innerJoin(properties, eq(properties.id, deals.property_id))
    .leftJoin(users, eq(users.id, tasks.owner_id))
    .where(and(eq(tasks.status, "open"), isNotNull(tasks.due_on), mine ? eq(tasks.owner_id, user.id) : authorizedDeals(user)))
    .orderBy(asc(tasks.due_on), asc(properties.name));

  const myTask = exists(db.select({ one: sql`1` }).from(tasks).where(and(eq(tasks.deal_id, deals.id), eq(tasks.owner_id, user.id), eq(tasks.status, "open"))));
  const dealRows = await db
    .select({
      id: deals.id,
      propertyId: properties.id,
      propertyName: properties.name,
      propertyCity: properties.city,
      assetType: properties.asset_type,
      stage: deals.stage,
      lead: users.name,
      waitingOn: deals.waiting_on,
    })
    .from(deals)
    .innerJoin(properties, eq(properties.id, deals.property_id))
    .leftJoin(users, eq(users.id, deals.owner_id))
    .where(and(notInArray(deals.stage, INACTIVE_STAGES), mine ? or(eq(deals.owner_id, user.id), myTask) : authorizedDeals(user)))
    .orderBy(asc(properties.name));

  // Next action per deal: the earliest open task, dated ones first.
  const openTasks = await db
    .select({ dealId: tasks.deal_id, title: tasks.title, due: tasks.due_on, assignee: users.name })
    .from(tasks)
    .leftJoin(users, eq(users.id, tasks.owner_id))
    .where(and(eq(tasks.status, "open"), user.role === "limited" ? eq(tasks.owner_id, user.id) : undefined))
    .orderBy(sql`${tasks.due_on} asc nulls last`, asc(tasks.created_at));
  const next = new Map<string, (typeof openTasks)[number]>();
  for (const t of openTasks) if (!next.has(t.dealId)) next.set(t.dealId, t);

  const activeDeals: HomeDeal[] = dealRows
    .map((d) => {
      const n = next.get(d.id);
      return { ...d, nextAction: n?.title ?? null, nextAssignee: n?.assignee ?? null, nextDue: n?.due ?? null };
    })
    // Deals with a dated next step first (soonest first), then the rest by property name.
    .sort((a, b) => (a.nextDue ?? "9999").localeCompare(b.nextDue ?? "9999") || a.propertyName.localeCompare(b.propertyName));

  return {
    today,
    attention: rows.filter((r) => r.due! <= today),
    upcoming: rows.filter((r) => r.due! >= today),
    deals: activeDeals,
  };
}
