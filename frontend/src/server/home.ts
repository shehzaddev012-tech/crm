import { and, asc, eq, isNotNull } from "drizzle-orm";

import { db } from "@/db";
import { deals, properties, tasks, users } from "@/db/schema";
import { localDay } from "@/lib/dates";
import type { CurrentUser } from "@/lib/auth";
import type { HomeData, HomeRow, Scope } from "@/lib/home-types";

import { authorizedDeals } from "./access";

/** Open, dated tasks: the user's own ("mine"), or everyone's on the deals the user is authorized for ("team"). */
export async function loadHome(user: Pick<CurrentUser, "id" | "role">, scope: Scope): Promise<HomeData> {
  const today = localDay(new Date());

  const rows: HomeRow[] = (
    await db
      .select({
        id: tasks.id,
        dealId: deals.id,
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
      .where(and(eq(tasks.status, "open"), isNotNull(tasks.due_on), scope === "mine" ? eq(tasks.owner_id, user.id) : authorizedDeals(user)))
      .orderBy(asc(tasks.due_on), asc(properties.name))
  );

  return {
    today,
    attention: rows.filter((r) => r.due! <= today),
    upcoming: rows.filter((r) => r.due! >= today),
  };
}
