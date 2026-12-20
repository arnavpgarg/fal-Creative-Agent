export type AgentSnapshot = {
  status: "working" | "needs_input" | "done" | "error";
  text: string;
  media: { kind: "image" | "video"; url: string }[];
  question?: { id: string; text: string; options?: string[]; kind?: "approval" };
  error?: string;
  progress?: number; // 0-100, optional (the real fal agent doesn't provide it)
  stage?: string;
  conversationId: string;
};

// Stage names shared by the mock agent and the progress card in the UI.
export const STAGES = ["Understanding your request", "Planning", "Generating", "Finalizing"];

export type AgentInput = {
  prompt: string;
  imageUrl?: string;
  conversationId?: string;
  answer?: string;
};
