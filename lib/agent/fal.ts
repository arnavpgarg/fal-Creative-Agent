import {
  createFalClient,
  AgentProtocolError,
  AgentRequestError,
  ApiError,
  AgentResponseView,
  AgentRequest,
  AgentAnswer,
} from "@fal-ai/client";
import { AgentInput, AgentSnapshot } from "./types";

// Server-only: FAL_KEY is read from the process environment and never
// forwarded to the browser.
const fal = createFalClient({ credentials: process.env.FAL_KEY });

/** Upload an image to fal storage and return a URL the agent can reference. */
export function uploadFileToFal(file: Blob): Promise<string> {
  return fal.storage.upload(file);
}

/** One plain-language message per failure category; never a stack trace. */
export function describeFalError(err: unknown): string {
  const status =
    err instanceof AgentRequestError || err instanceof ApiError
      ? err.status
      : undefined;
  const msg = err instanceof Error ? err.message : String(err);
  if (status === 401 || status === 403)
    return "Your fal key is missing, invalid, or lacks Agent access. Check FAL_KEY.";
  if (status === 402) return "Your fal account has no credits left for this task.";
  if (status === 429) return "fal is rate-limited right now. Wait a moment and try again.";
  if (status === 404)
    return "fal no longer has that conversation. Start a new chat and try again.";
  if (status === 400 || status === 422)
    return `fal rejected the request: ${msg}`;
  if (status !== undefined && status >= 500)
    return "fal had a server problem. Try again in a moment.";
  if (/timed?\s*out/i.test(msg))
    return "The request to fal timed out. Try again, or keep the task smaller.";
  // Network hiccups, aborts, or unexpected shapes: one short message.
  return "Couldn't reach fal. Check your connection and try again.";
}

/** Map the SDK's derived view onto our UI snapshot (fields verified against the SDK types and fal docs). */
function mapFalResponse(view: AgentResponseView): AgentSnapshot {
  const media: AgentSnapshot["media"] = [];
  for (const artifact of view.artifacts) {
    // shortcut: only image/video render in this UI; audio/3d/non-media are dropped.
    const kind =
      artifact.media_type === "video"
        ? "video"
        : artifact.media_type === "image"
          ? "image"
          : null;
    if (!kind) continue;
    for (const file of artifact.files ?? []) media.push({ kind, url: file.url });
  }

  let status: AgentSnapshot["status"] = "working";
  let error: string | undefined;
  const first = view.pending_inputs[0];
  if (view.status === "completed" || view.status === "incomplete") {
    status = "done";
  } else if (view.status === "failed" || view.status === "cancelled") {
    status = "error";
    error = view.error?.message ?? "fal stopped this task without finishing.";
  } else if (first?.kind === "clarification" || first?.kind === "approval") {
    status = "needs_input";
  }

  let question: AgentSnapshot["question"] | undefined;
  if (status === "needs_input") {
    if (first?.kind === "approval") {
      question = { id: first.id, text: first.prompt, options: ["Approve", "Reject"], kind: "approval" };
    } else if (first?.kind === "clarification") {
      const q = first.questions[0];
      // shortcut: only the first clarification question surfaces.
      question = q
        ? { id: q.id, text: q.text, options: q.options.map((o) => o.label) }
        : undefined;
    }
  }

  return {
    status,
    text: view.output_text,
    media,
    question,
    error,
    conversationId: view.fal.conversation_id,
  };
}

/**
 * Answer flow: the browser only carries a conversationId and the chosen option.
 * We locate the pending input request on the conversation's active response,
 * submit the answer, then keep streaming the same response id.
 */
async function* answerAndStream(input: AgentInput): AsyncGenerator<AgentSnapshot> {
  const conversation = await fal.agent.conversations.retrieve(
    input.conversationId as string,
  );
  const responseId = conversation.active_response_ids.at(-1);
  if (!responseId)
    throw new AgentProtocolError("No active response on that conversation.");
  const view = await fal.agent.responses.retrieve(responseId);
  const pending = view.pending_inputs[0];
  if (!pending)
    throw new AgentProtocolError("The agent is no longer waiting for this answer.");

  let answer: AgentAnswer;
  if (pending.kind === "approval") {
    answer = { kind: "approval", decision: input.answer === "Approve" ? "approve" : "reject" };
  } else {
    const q = pending.questions[0];
    if (!q) throw new AgentProtocolError("The pending question is unavailable.");
    answer = {
      kind: "answers",
      answers: [
        {
          question_id: q.id,
          // shortcut: we submit the user's text with empty selected_option_ids; mapping
          // a clicked option back to its id would need the option list in the UI snapshot.
          selected_option_ids: [],
          text: input.answer,
        },
      ],
    };
  }

  await fal.agent.responses.answer(responseId, {
    input_request_id: pending.id,
    answer,
  });

  for await (const next of fal.agent.responses.stream(responseId)) {
    yield mapFalResponse(next);
  }
}

// AgentRequest has no instructions/system field and no model allowlist (its
// generation_settings_overrides only *hint* a single preferred model per task),
// so steer via prompt text.
const rules =
  "Images only — video is not available. Use only these models: fal-ai/flux/schnell, fal-ai/flux/dev, google/nano-banana-2.1, openai/gpt-image-2 (edits: google/nano-banana-2.1/edit, openai/gpt-image-2/edit). Before generating, if a request leaves out a detail that would clearly change the result, ask one short clarification question and offer 3 to 4 suggested options of your own. If the request is already specific, generate straight away.";

export async function* falAgent(input: AgentInput): AsyncGenerator<AgentSnapshot> {
  const fail = (err: unknown): AgentSnapshot => ({
    status: "error",
    text: "",
    media: [],
    error: describeFalError(err),
    conversationId: input.conversationId ?? "",
  });

  if (input.answer && input.conversationId) {
    try {
      yield* answerAndStream(input);
    } catch (err) {
      yield fail(err);
    }
    return;
  }

  try {
    const prompt = `${rules} ${input.prompt}`;
    const request: AgentRequest = input.imageUrl
      ? {
        input: [
          {
            role: "user",
            content: [
              { type: "input_text", text: prompt },
              { type: "input_image", image_url: input.imageUrl },
            ],
          },
        ],
        conversation: input.conversationId,
      }
      : { input: prompt, conversation: input.conversationId };

    for await (const view of fal.agent.stream(request)) {
      yield mapFalResponse(view);
    }
  } catch (err) {
    yield fail(err);
  }
}
