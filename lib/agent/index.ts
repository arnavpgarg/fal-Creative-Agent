import { AgentInput, AgentSnapshot } from "./types";
import { mockAgent } from "./mock";
import { falAgent } from "./fal";

export type RunAgent = (input: AgentInput) => AsyncIterable<AgentSnapshot>;

// "animate" is its own branch: bare "\banimate\b.*\b(video...)\b" never matched "animate this".
const VIDEO_RE =
  /\b(make|create|generate|produce|render|animate)\b.*\b(video|clip|animation|movie)\b|\bvideo of\b|\banimate\b/i;

// Video requests are refused up front, for both mock and real agents.
async function* videoGuard(input: AgentInput): AsyncIterable<AgentSnapshot> {
  yield {
    status: "done",
    text: "Video isn't available in this version. I can create or edit images. Try: a cat on a windowsill at sunset.",
    media: [],
    conversationId: input.conversationId || crypto.randomUUID(),
  };
}

/** Pick the agent by env; fall back to mock so the app never crashes in dev. */
export const runAgent: RunAgent = (input) => {
  // "video game(s)" isn't a video request; strip it so the guard doesn't fire on "a video game cover".
  const withoutGames = input.prompt.replace(/video[\s-]?games?/gi, "");
  if (!input.answer && VIDEO_RE.test(withoutGames)) return videoGuard(input);
  const useMock =
    process.env.USE_MOCK === "true" || process.env.USE_MOCK === "1";
  if (!useMock && process.env.FAL_KEY) {
    return falAgent(input);
  }
  return mockAgent(input);
};

export { mockAgent, falAgent };
export type { AgentInput, AgentSnapshot } from "./types";
