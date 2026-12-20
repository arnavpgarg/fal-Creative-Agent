import { readdirSync } from "node:fs";
import { join } from "node:path";
import { AgentInput, AgentSnapshot, STAGES } from "./types";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Mock timing constants: how long each request kind takes before its final snapshot.
const IMAGE_TOTAL_MS = 9000; // image requests: ~8-10s
const VIDEO_TOTAL_MS = 22000; // video requests: ~20-25s
const ASK_TOTAL_MS = 3000; // "style" flow: short progress before the question
const FAIL_AT_PROGRESS = 40; // "fail" flow fails partway, around 40%
const TICK_MS = 1000; // one working snapshot per second

// Match a prompt word to a file in public/mock/ (e.g. "bike" -> bike.webp).
// Only file names from the directory listing are ever returned, never prompt text.
function pickMockImage(prompt: string): string {
  try {
    const names = readdirSync(join(process.cwd(), "public", "mock")).filter((f) => /\.(jpe?g|png|webp)$/i.test(f));
    const words = new Set(prompt.toLowerCase().split(/\s+/));
    for (const name of names) {
      if (name === "sample.jpg") continue;
      if (words.has(name.replace(/\.[^.]+$/, ""))) return `/mock/${name}`;
    }
  } catch {
    // Directory unreadable: fall back to the default sample.
  }
  return "/mock/sample.jpg";
}

export async function* mockAgent(input: AgentInput): AsyncIterable<AgentSnapshot> {
  const conversationId = input.conversationId || `mock-${Date.now()}`;
  const lower = input.prompt.toLowerCase();
  const isVideo = lower.includes("video");
  const isFail = lower.includes("fail");
  const isStyle = lower.includes("style");

  // Answering a question skips the understanding stage; the question flow is short.
  const stages = input.answer ? STAGES.slice(1) : STAGES;
  const total = isFail ? IMAGE_TOTAL_MS : isVideo ? VIDEO_TOTAL_MS : isStyle && !input.answer ? ASK_TOTAL_MS : IMAGE_TOTAL_MS;
  const ticks = Math.max(2, Math.round(total / TICK_MS));

  yield { status: "working", text: "", media: [], stage: stages[0], progress: 0, conversationId };

  for (let t = 1; t <= ticks; t++) {
    await sleep(TICK_MS);
    const progress = Math.min(100, Math.round((t / ticks) * 100));
    if (isFail && progress >= FAIL_AT_PROGRESS) {
      yield { status: "error", text: "", media: [], error: "Mock failure triggered by prompt", conversationId };
      return;
    }
    const idx = Math.min(stages.length - 1, Math.floor((t / (ticks + 1)) * stages.length));
    yield { status: "working", text: "", media: [], stage: stages[idx], progress, conversationId };
  }

  if (isStyle && !input.answer) {
    yield {
      status: "needs_input",
      text: "I need more information to proceed.",
      media: [],
      question: {
        id: "mock-q1",
        text: "What style would you like?",
        options: ["Cinematic", "Abstract", "Realistic"],
      },
      progress: 100,
      conversationId,
    };
    return;
  }

  if (input.imageUrl) {
    const text = input.answer
      ? `Here is your image in the ${input.answer} style.`
      : "Here is your edited image based on the input.";
    yield { status: "done", text, media: [{ kind: "image", url: input.imageUrl }], progress: 100, conversationId };
    return;
  }

  if (isVideo) {
    yield { status: "done", text: "I've created a video for you.", media: [{ kind: "video", url: "/mock/sample.mp4" }], progress: 100, conversationId };
    return;
  }

  yield { status: "done", text: "Here is the image I generated.", media: [{ kind: "image", url: pickMockImage(input.prompt) }], progress: 100, conversationId };
}
