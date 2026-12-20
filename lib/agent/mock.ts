import { AgentInput, AgentSnapshot } from "./types";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function* mockAgent(input: AgentInput): AsyncIterable<AgentSnapshot> {
  const conversationId = input.conversationId || `mock-${Date.now()}`;
  const isVideo = input.prompt.toLowerCase().includes("video");
  const isAsk = input.prompt.toLowerCase().includes("ask");
  const isFail = input.prompt.toLowerCase().includes("fail");

  // Initial thinking
  yield {
    status: "working",
    text: "Analyzing your request...",
    media: [],
    conversationId,
  };
  await sleep(800);

  if (isFail) {
    yield {
      status: "error",
      text: "Failed to process request.",
      media: [],
      error: "Mock failure triggered by prompt",
      conversationId,
    };
    return;
  }

  if (isAsk && !input.answer) {
    yield {
      status: "working",
      text: "Thinking about options...",
      media: [],
      conversationId,
    };
    await sleep(800);
    yield {
      status: "needs_input",
      text: "I need more information to proceed.",
      media: [],
      question: {
        id: "mock-q1",
        text: "What style would you like?",
        options: ["Cinematic", "Abstract", "Realistic"],
      },
      conversationId,
    };
    return;
  }

  yield {
    status: "working",
    text: input.answer ? `Got it, generating with ${input.answer} style...` : "Generating your creative content...",
    media: [],
    conversationId,
  };
  await sleep(1000);

  if (input.imageUrl) {
    yield {
      status: "done",
      text: "Here is your edited image based on the input.",
      media: [{ kind: "image", url: input.imageUrl }],
      conversationId,
    };
    return;
  }

  if (isVideo) {
    yield {
      status: "done",
      text: "I've created a video for you.",
      media: [{ kind: "video", url: "/mock/sample.mp4" }],
      conversationId,
    };
  } else {
    yield {
      status: "done",
      text: "Here is the image I generated.",
      media: [{ kind: "image", url: "/mock/sample.jpg" }],
      conversationId,
    };
  }
}
