export type AgentSnapshot = {
  status: "working" | "needs_input" | "done" | "error";
  text: string;
  media: { kind: "image" | "video"; url: string }[];
  question?: { id: string; text: string; options?: string[] };
  error?: string;
  conversationId: string;
};

export type AgentInput = {
  prompt: string;
  imageUrl?: string;
  conversationId?: string;
  answer?: string;
};
