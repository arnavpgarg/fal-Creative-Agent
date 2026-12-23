import { NextResponse } from "next/server";
import {
  createSession,
  SESSION_COOKIE,
  SESSION_TTL_S,
  safeCompare,
} from "@/lib/auth";

export async function POST(request: Request) {
  const { id, password } = ((await request.json().catch(() => ({}))) ??
    {}) as { id?: string; password?: string };
  const wantId = process.env.APP_USER;
  const wantPw = process.env.APP_PASSWORD;
  // Constant-time on both sides (safeCompare hashes first, so length never leaks).
  const ok =
    !!id &&
    !!password &&
    !!wantId &&
    !!wantPw &&
    safeCompare(id, wantId) &&
    safeCompare(password, wantPw);
  if (!ok)
    return Response.json(
      { error: "Wrong ID or password. Try again." },
      { status: 401 },
    );

  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE, createSession(id, 0), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_S,
  });
  return response;
}
