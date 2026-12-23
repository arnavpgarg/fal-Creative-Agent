import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  MAX_AGENT_REQUESTS,
  SESSION_COOKIE,
  SESSION_TTL_S,
  createSession,
  verifySession,
} from "./lib/auth";

const CAP_MESSAGE =
  "You've used all 30 agent requests in this session. Log out and back in to continue.";

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // The login endpoints themselves must stay reachable.
  if (pathname === "/api/login" || pathname === "/api/logout")
    return NextResponse.next();

  const raw = request.cookies.get(SESSION_COOKIE)?.value;
  const session = verifySession(raw);
  if (session) {
    if (pathname === "/login")
      return NextResponse.redirect(new URL("/", request.url));
    if (pathname === "/api/agent" && request.method === "POST") {
      if (session.count >= MAX_AGENT_REQUESTS)
        // NDJSON error snapshot so the chat UI shows it as a normal agent error.
        return new Response(
          JSON.stringify({ status: "error", text: "", media: [], error: CAP_MESSAGE, conversationId: "" }) + "\n",
          { status: 429, headers: { "Content-Type": "application/x-ndjson" } },
        );
      const response = NextResponse.next();
      // Count the request up-front; the re-signed cookie carries the new total.
      response.cookies.set(SESSION_COOKIE, createSession(session.user, session.count + 1), {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: SESSION_TTL_S,
      });
      return response;
    }
    return NextResponse.next();
  }
  // API routes get a 401; pages get sent to /login — but /login itself must
  // render, or unauthenticated users loop on the redirect.
  if (pathname === "/login") return NextResponse.next();
  if (pathname.startsWith("/api/"))
    return NextResponse.json({ error: "Please log in." }, { status: 401 });
  return NextResponse.redirect(new URL("/login", request.url));
}

export const config = {
  matcher: "/((?!_next/static|_next/image|favicon.ico|mock/).*)",
};
