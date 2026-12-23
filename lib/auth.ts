import { createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "session";
export const SESSION_TTL_S = 7 * 24 * 3600;
export const MAX_AGENT_REQUESTS = 30;

const hmac = (s: string) =>
  createHmac("sha256", process.env.APP_SECRET ?? "").update(s).digest();

/** Equal-length digest compare, so wrong credentials don't leak via timing. */
export function safeCompare(a: string, b: string): boolean {
  return timingSafeEqual(hmac(a), hmac(b));
}

const sign = (payload: string) => hmac(payload).toString("base64url");

/** value = user.exp.count.signature — signed with APP_SECRET. */
export function createSession(user: string, count: number): string {
  const payload = `${user}.${Date.now() + SESSION_TTL_S * 1000}.${count}`;
  return `${payload}.${sign(payload)}`;
}

export function verifySession(
  value: string | undefined,
): { user: string; exp: number; count: number } | null {
  if (!value || !process.env.APP_SECRET) return null;
  const dot = value.lastIndexOf(".");
  if (dot < 1) return null;
  const payload = value.slice(0, dot);
  const sig = Buffer.from(value.slice(dot + 1));
  const expected = Buffer.from(sign(payload));
  if (sig.length !== expected.length || !timingSafeEqual(sig, expected)) return null;
  // The user ID may contain dots, so read exp/count from the right.
  const c = payload.lastIndexOf(".");
  const e = payload.lastIndexOf(".", c - 1);
  if (e < 1) return null;
  const exp = Number(payload.slice(e + 1, c));
  const count = Number(payload.slice(c + 1));
  if (!Number.isFinite(exp) || exp < Date.now()) return null;
  return { user: payload.slice(0, e), exp, count };
}
