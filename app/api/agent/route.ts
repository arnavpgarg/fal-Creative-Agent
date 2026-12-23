import { cookies } from "next/headers";
import { runAgent, AgentInput } from "@/lib/agent";
import { MAX_AGENT_REQUESTS, SESSION_COOKIE, verifySession } from "@/lib/auth";

export const maxDuration = 60;

// FAL_KEY is read server-only inside the fal agent; it is never part of this
// response, so the client never sees it.

export async function POST(request: Request) {
  // Second guard behind the proxy.ts cap: counts the same way (the incremented
  // count only reaches the browser, so request N carries N-1; >= MAX = cap hit).
  const session = verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session || session.count >= MAX_AGENT_REQUESTS)
    return Response.json(
      {
        error:
          "You've used all 30 agent requests in this session. Log out and back in to continue.",
      },
      { status: 429 },
    );

  const input = (await request.json()) as AgentInput;

  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      try {
        for await (const snapshot of runAgent(input)) {
          // Newline-delimited JSON: one complete snapshot per line.
          controller.enqueue(encoder.encode(JSON.stringify(snapshot) + "\n"));
        }
      } catch (err) {
        const error = {
          status: "error",
          text: "",
          media: [],
          error: err instanceof Error ? err.message : String(err),
          conversationId: input.conversationId ?? "",
        };
        controller.enqueue(encoder.encode(JSON.stringify(error) + "\n"));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-cache",
    },
  });
}
