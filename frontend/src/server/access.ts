import { and, eq, exists, or, sql, type SQL } from "drizzle-orm";

import { db } from "@/db";
import { dealMembers, deals, tasks } from "@/db/schema";
import type { CurrentUser } from "@/lib/auth";

const one = sql`1`;

/** SQL condition for the deals this user may open, or undefined when every deal is allowed (admin). */
export function authorizedDeals(user: Pick<CurrentUser, "id" | "role">): SQL | undefined {
  if (user.role === "admin") return undefined;
  const leads = eq(deals.owner_id, user.id);
  const hasTask = exists(db.select({ one }).from(tasks).where(and(eq(tasks.deal_id, deals.id), eq(tasks.owner_id, user.id))));
  if (user.role === "limited") return or(leads, hasTask);
  const shared = exists(db.select({ one }).from(dealMembers).where(and(eq(dealMembers.deal_id, deals.id), eq(dealMembers.user_id, user.id))));
  return or(leads, hasTask, shared);
}
