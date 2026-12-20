import {
  createFalClient,
  AgentResponseView,
  AgentInputRequest,
  AgentRequest,
} from "@fal-ai/client";
import { AgentInput, AgentSnapshot } from "./types";

// Server-only: FAL_KEY is read from the process environment and never
// forwarded to the browser.
const fal = createFalClient({ credentials: process.env.FAL_KEY });

/** Map the SDK's derived view onto our UI snapshot. */
function mapFalResponse(view: AgentResponseView): AgentSnapshot {
  const media: AgentSnapshot["media"] = [];
  for (const artifact of view.artifacts) {
    if (artifact.kind !== "media") continue;
    // shortcut: only image/video render in this UI; audio/3d are dropped.
    const kind = artifact.media_type === "video" ? "video" : "image";
    for (const file of artifact.files ?? []) {
      media.push({ kind, url: file.url });
    }
  }

  let status: AgentSnapshot["status"] = "working";
  const pending = view.pending_inputs;
  if (view.status === "completed" || view.status === "incomplete") {
    status = "done";
  } else if (view.status === "failed" || view.status === "cancelled") {
    status = "error";
  } else if (pending.length > 0) {
    status = "needs_input";
  }

  let question: AgentSnapshot["question"] | undefined;
  if (status === "needs_input") {
    // shortcut: only the first clarification question surfaces.
    const req = pending[0] as AgentInputRequest;
    const q =
      req.kind === "clarification" && req.questions[0]
        ? {
            id: req.id,
            text: req.questions[0].text,
            options: req.questions[0].options.map((o) => o.label),
          }
        : undefined;
    question = q;
  }

  // TODO: the real artifact payload hasn't been seen yet; artifact/media_type/
  // files shape is inferred from the SDK types and should be confirmed against
  // live responses.
  return {
    status,
    text: view.output_text,
    media,
    question,
    error: view.error ? view.error.message : undefined,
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
  const responseId = conversation.active_response_ids.at(-1) as string;
  const view = await fal.agent.responses.retrieve(responseId);
  const pending = view.pending_inputs[0] as AgentInputRequest;

  await fal.agent.responses.answer(responseId, {
    input_request_id: pending.id,
    // shortcut: we submit the free-text answer with empty selected_option_ids;
    // mapping the chosen option back to its id would need the option list.
    answer: {
      kind: "answers",
      answers: [
        {
          question_id: pending.kind === "clarification" ? pending.questions[0].id : "",
          selected_option_ids: [],
          text: input.answer,
        },
      ],
    },
  });

  for await (const next of fal.agent.responses.stream(responseId)) {
    yield mapFalResponse(next);
  }
}

export async function* falAgent(input: AgentInput): AsyncIterable<AgentSnapshot> {
  if (input.answer && input.conversationId) {
    yield* answerAndStream(input);
    return;
  }

  const request: AgentRequest = input.imageUrl
    ? {
        input: [
          {
            role: "user",
            content: [
              { type: "input_text", text: input.prompt },
              { type: "input_image", image_url: input.imageUrl },
            ],
          },
        ],
        conversation: input.conversationId,
      }
    : { input: input.prompt, conversation: input.conversationId };

  for await (const view of fal.agent.stream(request)) {
    yield mapFalResponse(view);
  }
}
