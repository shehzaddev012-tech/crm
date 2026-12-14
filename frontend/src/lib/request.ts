/** Browsers send Origin on cross-site POSTs; reject any that does not match this host (CSRF defence beside SameSite=Lax). */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // non-browser clients
  try {
    return new URL(origin).host === (req.headers.get("x-forwarded-host") ?? req.headers.get("host"));
  } catch {
    return false;
  }
}

/**
 * The caller's IP, but only from a source we trust. Headers like X-Forwarded-For can be forged by anyone who
 * reaches the server directly, so they are used only behind a known proxy:
 *  - on Vercel, the platform sets x-vercel-forwarded-for itself;
 *  - elsewhere, set TRUSTED_PROXY_HOPS to the number of proxies in front of the app and the address added by the
 *    outermost trusted one is taken from the right-hand end of X-Forwarded-For.
 * With neither, there is no trustworthy IP and this returns null, so IP-based limits are skipped instead of
 * letting a forged header dodge them (or one shared bucket lock everybody out).
 */
export function clientIp(req: Request): string | null {
  if (process.env.VERCEL) return req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() || null;
  const hops = Number(process.env.TRUSTED_PROXY_HOPS ?? 0);
  if (!Number.isInteger(hops) || hops < 1) return null;
  const parts = (req.headers.get("x-forwarded-for") ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  return parts[parts.length - hops] ?? null;
}
