import { sql } from "drizzle-orm";

import { db } from "@/db";

/**
 * Failed sign-ins allowed inside the window. The limits are chosen so one attacker cannot lock someone else out:
 *  - pair:  one email from one IP (the normal "you typed it wrong" limit); only that IP is slowed.
 *  - ip:    one IP guessing many accounts; only that IP is blocked.
 *  - email: many IPs against one account. This never blocks the owner's usual networks; it only stops
 *           addresses that account has not signed in from in the last 30 days.
 * Counters exist whether or not the email belongs to a real account, so answers never reveal which emails exist.
 * Without a trusted IP (see clientIp) one client cannot be told from another, so nothing is blocked (that would let
 * anyone lock anyone out); repeated failures for an email are slowed down instead, see slowDownMs.
 */
const LIMITS = { pair: 5, ip: 20, email: 40 };
const WINDOW_MINUTES = 15;
const KNOWN_DAYS = 30;

const pairKey = (email: string, ip: string) => `pair:${email}|${ip}`;
const ipKey = (ip: string) => `ip:${ip}`;
const emailKey = (email: string) => `email:${email}`;

/** Seconds the caller must wait, or 0 when another attempt is allowed. Stored in the database so every instance shares it. */
export async function retryAfterSeconds(email: string, ip: string | null): Promise<number> {
  if (!ip) return 0;
  const wanted = [emailKey(email), pairKey(email, ip), ipKey(ip)];
  const rows = await db.execute<{ key: string; failures: number; wait: number }>(sql`
    select key, failures,
           ceil(extract(epoch from (window_start + make_interval(mins => ${WINDOW_MINUTES}) - now())))::int as wait
    from equitify.login_attempts
    where key in (${sql.join(wanted.map((k) => sql`${k}`), sql`, `)})
      and window_start > now() - make_interval(mins => ${WINDOW_MINUTES})`);

  const k = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from equitify.login_known
    where email = ${email} and ip = ${ip} and last_success > now() - make_interval(days => ${KNOWN_DAYS})`);
  const known = (k[0]?.n ?? 0) > 0;

  let wait = 0;
  for (const r of rows) {
    const blocked = r.key.startsWith("pair:") ? r.failures >= LIMITS.pair : r.key.startsWith("ip:") ? r.failures >= LIMITS.ip : r.failures >= LIMITS.email && !known;
    if (blocked) wait = Math.max(wait, r.wait);
  }
  return wait;
}

/** With no trusted IP: delay (never refuse) attempts on an email that keeps failing, 1s per failure past the fifth, up to 5s. */
export async function slowDownMs(email: string): Promise<number> {
  const rows = await db.execute<{ failures: number }>(sql`
    select failures from equitify.login_attempts
    where key = ${emailKey(email)} and window_start > now() - make_interval(mins => ${WINDOW_MINUTES})`);
  return Math.min(Math.max((rows[0]?.failures ?? 0) - LIMITS.pair + 1, 0), 5) * 1000;
}

export async function recordFailure(email: string, ip: string | null): Promise<void> {
  for (const key of [emailKey(email), ...(ip ? [pairKey(email, ip), ipKey(ip)] : [])]) {
    await db.execute(sql`
      insert into equitify.login_attempts (key, failures, window_start) values (${key}, 1, now())
      on conflict (key) do update set
        failures = case when equitify.login_attempts.window_start > now() - make_interval(mins => ${WINDOW_MINUTES}) then equitify.login_attempts.failures + 1 else 1 end,
        window_start = case when equitify.login_attempts.window_start > now() - make_interval(mins => ${WINDOW_MINUTES}) then equitify.login_attempts.window_start else now() end`);
  }
}

/** A real sign-in: forget the pair's failures and remember this network as one the owner uses. */
export async function recordSuccess(email: string, ip: string | null): Promise<void> {
  if (!ip) return;
  await db.execute(sql`delete from equitify.login_attempts where key = ${pairKey(email, ip)}`);
  await db.execute(sql`
    insert into equitify.login_known (email, ip, last_success) values (${email}, ${ip}, now())
    on conflict (email, ip) do update set last_success = now()`);
}
