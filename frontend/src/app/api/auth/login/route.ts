import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";

import { db } from "@/db";
import { users } from "@/db/schema";
import { clientIp, sameOrigin } from "@/lib/request";
import { SESSION_COOKIE, SESSION_HOURS, signSession } from "@/lib/session";
import { recordFailure, recordSuccess, retryAfterSeconds, slowDownMs } from "@/server/login-limit";

// bcrypt only reads the first 72 bytes; capping the length also stops huge passwords being used to burn CPU.
const body = z.object({ email: z.string().trim().toLowerCase().email().max(254), password: z.string().min(1).max(128) });

// Compared against when the email is unknown so a missing account takes as long as a wrong password.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

let warned = false;

export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ detail: "Request blocked" }, { status: 403 });

  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ detail: "Enter your email and password" }, { status: 422 });
  const { email, password } = parsed.data;
  const ip = clientIp(req);

  if (!ip) {
    if (process.env.NODE_ENV === "production" && !warned) {
      warned = true;
      console.warn("Login limits are degraded: set TRUSTED_PROXY_HOPS (or deploy on Vercel) so client IPs can be trusted");
    }
    const delay = await slowDownMs(email);
    if (delay) await new Promise((r) => setTimeout(r, delay));
  }
  const wait = await retryAfterSeconds(email, ip);
  if (wait > 0) {
    return NextResponse.json(
      { detail: `Too many failed attempts. Try again in ${Math.ceil(wait / 60)} minute(s).` },
      { status: 429, headers: { "Retry-After": String(wait) } },
    );
  }

  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  const valid = bcrypt.compareSync(password, user?.password_hash ?? DUMMY_HASH) && !!user;
  if (!user || !valid) {
    await recordFailure(email, ip);
    // Same message for an unknown email and a wrong password.
    return NextResponse.json({ detail: "Incorrect email or password" }, { status: 401 });
  }

  await recordSuccess(email, ip);
  const token = await signSession({ sub: user.id, name: user.name, email: user.email, role: user.role });
  const res = NextResponse.json({ name: user.name });
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_HOURS * 3600,
  });
  return res;
}
