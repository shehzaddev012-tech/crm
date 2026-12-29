/** Encryption at rest for stored secrets (Google tokens). Fernet, same key derivation as before. */
import { createHash } from "node:crypto";

// @ts-ignore -- the `fernet` package ships no type declarations
import fernet from "fernet";

import { settings } from "../config";

let cachedSecret: any;

function secret(): any {
  if (!cachedSecret) {
    let key = settings.ENCRYPTION_KEY.trim();
    if (!key) {
      // Development fallback only: production must set ENCRYPTION_KEY.
      key = createHash("sha256").update(`equitify:${settings.JWT_SECRET}`).digest("base64").replace(/\+/g, "-").replace(/\//g, "_");
    }
    cachedSecret = new fernet.Secret(key);
  }
  return cachedSecret;
}

const encryptRaw = (value: string): string => new fernet.Token({ secret: secret(), ttl: 0 }).encode(value);
// ttl 0 = never expire
const decryptRaw = (token: string): string => new fernet.Token({ secret: secret(), token, ttl: 0 }).decode();

export function encryptJson(data: Record<string, any>): string {
  return encryptRaw(JSON.stringify(data));
}

export function decryptJson(token: string | null | undefined): Record<string, any> {
  if (!token) return {};
  try {
    return JSON.parse(decryptRaw(token));
  } catch {
    return {};
  }
}
