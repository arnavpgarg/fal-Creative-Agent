import { AgentInput, AgentSnapshot } from "./types";
import { mockAgent } from "./mock";
import { falAgent } from "./fal";

export type RunAgent = (input: AgentInput) => AsyncIterable<AgentSnapshot>;

/** Pick the agent by env; fall back to mock so the app never crashes in dev. */
export const runAgent: RunAgent = (input) => {
  const useMock =
    process.env.USE_MOCK === "true" || process.env.USE_MOCK === "1";
  if (!useMock && process.env.FAL_KEY) {
    return falAgent(input);
  }
  return mockAgent(input);
};

export { mockAgent, falAgent };
export type { AgentInput, AgentSnapshot } from "./types";
