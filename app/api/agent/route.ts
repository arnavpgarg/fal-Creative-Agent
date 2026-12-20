import { runAgent, AgentInput } from "@/lib/agent";

// FAL_KEY is read server-only inside the fal agent; it is never part of this
// response, so the client never sees it.

export async function POST(request: Request) {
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
