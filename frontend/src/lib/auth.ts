import { eq } from "drizzle-orm";
import { cookies } from "next/headers";

import { db } from "@/db";
import { users } from "@/db/schema";

import { readSession, SESSION_COOKIE } from "./session";

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
  role: string;
}

/**
 * The signed-in user for this request, or null.
 * The cookie only proves who signed in; name and role are re-read from the database on every request,
 * so a removed user or a changed role takes effect immediately instead of when the cookie expires.
 */
export async function getSession(): Promise<CurrentUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = await readSession(token);
  if (!session) return null;
  const [user] = await db
    .select({ id: users.id, name: users.name, email: users.email, role: users.role })
    .from(users)
    .where(eq(users.id, session.sub))
    .limit(1);
  return user ?? null;
}
