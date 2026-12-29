/**
 * Google OAuth and API calls (Gmail + Drive) with plain fetch. Read-only Gmail access never changes labels, so unread
 * mail stays unread; drafts are created with gmail.compose and nothing is ever sent from here.
 */
import { eq } from "drizzle-orm";

import * as audit from "../../common/audit";
import type { CurrentUser } from "../../core/deps";
import { HttpError } from "../../core/http";
import { createToken, decodeToken } from "../../core/security";
import type { Db } from "../../db";
import { insert, patch } from "../../db/orm";
import { decryptJson, encryptJson } from "../../common/crypto";
import { googleAccounts, type GoogleAccount } from "./schema";

export const SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/drive.readonly",
  "openid",
  "email",
];

const env = () => ({ id: process.env.GOOGLE_CLIENT_ID ?? "", secret: process.env.GOOGLE_CLIENT_SECRET ?? "" });
export const configured = () => !!(env().id && env().secret);

export function redirectUri(req: Request): string {
  if (process.env.GOOGLE_REDIRECT_URI) return process.env.GOOGLE_REDIRECT_URI;
  const u = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") ?? u.host;
  const proto = req.headers.get("x-forwarded-proto") ?? u.protocol.replace(":", "");
  return `${proto}://${host}/api/v1/integrations/google/callback`;
}

export function authUrl(req: Request, userId: string, loginHint?: string): string {
  if (!configured()) throw new HttpError(422, "Google is not set up: add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to the server settings");
  const p = new URLSearchParams({
    client_id: env().id,
    redirect_uri: redirectUri(req),
    response_type: "code",
    scope: SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent select_account",
    include_granted_scopes: "true",
    state: createToken(userId, "google_oauth", 15),
  });
  if (loginHint) p.set("login_hint", loginHint);
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

export function stateUser(state: string | null): string {
  try {
    const t = decodeToken(state ?? "");
    if (t.purpose !== "google_oauth") throw new Error("purpose");
    return String(t.sub);
  } catch {
    throw new HttpError(400, "The Google sign-in link expired. Start again from the CRM.");
  }
}

interface Tokens { access_token: string; refresh_token?: string; expires_at: number }

async function tokenCall(body: Record<string, string>): Promise<Record<string, any>> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env().id, client_secret: env().secret, ...body }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(502, `Google refused the request: ${data.error_description ?? data.error ?? res.status}`);
  return data;
}

/** Exchange the callback code, find out which mailbox it is, and store the account (reconnecting replaces tokens). */
export async function connect(db: Db, req: Request, code: string, actor: CurrentUser): Promise<GoogleAccount> {
  const t = await tokenCall({ code, grant_type: "authorization_code", redirect_uri: redirectUri(req) });
  const profile = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", { headers: { Authorization: `Bearer ${t.access_token}` } }).then((r) => r.json());
  const email = String(profile.emailAddress ?? "").toLowerCase();
  if (!email) throw new HttpError(502, "Google did not say which mailbox was connected");
  const [existing] = await db.select().from(googleAccounts).where(eq(googleAccounts.email, email));
  const prev = existing ? (decryptJson(existing.token_enc) as Tokens) : null;
  const refresh = t.refresh_token ?? prev?.refresh_token;
  if (!refresh) throw new HttpError(502, "Google did not return a refresh token. Remove the CRM from the Google account's third-party access and connect again.");
  const tokens: Tokens = { access_token: t.access_token, refresh_token: refresh, expires_at: Date.now() + (Number(t.expires_in) || 3600) * 1000 };
  const values = { token_enc: encryptJson(tokens as never), scopes: String(t.scope ?? ""), status: "connected", last_error: null, deleted_at: null, updated_by_id: actor.id };
  const acc = existing
    ? (await patch(db, googleAccounts, existing, values as never), { ...existing, ...values } as GoogleAccount)
    : await insert(db, googleAccounts, { email, ...values, created_by_id: actor.id } as never);
  await audit.record(db, { actor, action: "google.connected", entity_type: "google_account", entity_id: acc.id, summary: `Connected ${email}`, ip_address: actor.ip_address });
  await db.commit();
  return acc;
}

async function accessToken(db: Db, acc: GoogleAccount): Promise<string> {
  const t = decryptJson(acc.token_enc) as Tokens;
  if (t.access_token && t.expires_at > Date.now() + 60_000) return t.access_token;
  if (!t.refresh_token) throw new HttpError(409, `${acc.email} needs to be connected again`);
  let data: Record<string, any>;
  try {
    data = await tokenCall({ refresh_token: t.refresh_token, grant_type: "refresh_token" });
  } catch (e) {
    await patch(db, googleAccounts, acc, { status: "error", last_error: (e as Error).message } as never);
    await db.commit();
    throw new HttpError(409, `${acc.email} needs to be connected again (${(e as Error).message})`);
  }
  const next: Tokens = { ...t, access_token: data.access_token, expires_at: Date.now() + (Number(data.expires_in) || 3600) * 1000 };
  const enc = encryptJson(next as never);
  await patch(db, googleAccounts, acc, { token_enc: enc, status: "connected", last_error: null, last_used_at: new Date() } as never);
  acc.token_enc = enc;
  await db.commit();
  return next.access_token;
}

/** Authorised call to a Google API. Returns parsed JSON, or the raw Response with `raw: true`. */
export async function call(db: Db, acc: GoogleAccount, url: string, init: RequestInit & { raw: true }): Promise<Response>;
export async function call<T = any>(db: Db, acc: GoogleAccount, url: string, init?: RequestInit): Promise<T>;
export async function call(db: Db, acc: GoogleAccount, url: string, init: RequestInit & { raw?: boolean } = {}): Promise<any> {
  const token = await accessToken(db, acc);
  const res = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` } });
  if (init.raw && res.ok) return res;
  if (!res.ok) {
    const body = await res.text();
    let msg = body.slice(0, 300);
    try { msg = JSON.parse(body).error?.message ?? msg; } catch { /* plain text */ }
    throw new HttpError(res.status === 404 ? 404 : 502, `Google: ${msg}`);
  }
  return res.status === 204 ? null : res.json();
}

export async function account(db: Db, id: string): Promise<GoogleAccount> {
  const [a] = await db.select().from(googleAccounts).where(eq(googleAccounts.id, id));
  if (!a || a.deleted_at) throw new HttpError(404, "Google account not found");
  return a;
}

export const accountOut = (a: GoogleAccount) => ({
  id: a.id, email: a.email, status: a.status, last_error: a.last_error, last_used_at: a.last_used_at, connected_at: a.created_at,
  can_draft: (a.scopes ?? "").includes("gmail.compose"), can_drive: (a.scopes ?? "").includes("drive"),
});
