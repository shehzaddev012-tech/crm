import { jwtVerify, SignJWT } from "jose";

export const SESSION_COOKIE = "eqf_session";
export const SESSION_HOURS = 8;

export interface Session {
  sub: string;
  name: string;
  email: string;
  role: string;
}

function key() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) throw new Error("JWT_SECRET must be set to a random value of at least 32 characters");
  return new TextEncoder().encode(secret);
}

export async function signSession(session: Session): Promise<string> {
  const { sub, ...claims } = session;
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(sub)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_HOURS}h`)
    .sign(key());
}

export async function readSession(token: string | undefined): Promise<Session | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"] });
    return { sub: String(payload.sub), name: String(payload.name), email: String(payload.email), role: String(payload.role) };
  } catch {
    return null;
  }
}
