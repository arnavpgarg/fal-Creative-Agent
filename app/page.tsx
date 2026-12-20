"use client";

import { useRef, useState } from "react";
import type { AgentSnapshot } from "@/lib/agent/types";

type Entry =
  | { role: "user"; text: string }
  | { role: "agent"; snapshot: AgentSnapshot; pending?: boolean };

export default function Home() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [answerDraft, setAnswerDraft] = useState("");
  const conversationId = useRef<string | undefined>(undefined);
  const lastPrompt = useRef("");
  const listRef = useRef<HTMLDivElement>(null);

  // Update (or append) the agent entry for the current turn in place, so each
  // streamed snapshot replaces the previous text/media.
  const upsertAgent = (snapshot: AgentSnapshot, pending: boolean) => {
    setEntries((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.role === "agent") {
        return [...prev.slice(0, -1), { role: "agent", snapshot, pending }];
      }
      return [...prev, { role: "agent", snapshot, pending }];
    });
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  };

  async function send(text: string, answer?: string) {
    lastPrompt.current = text;
    const body: Record<string, string> = { prompt: text };
    if (answer !== undefined) body.answer = answer;
    if (conversationId.current) body.conversationId = conversationId.current;

    setEntries((prev) => [
      ...prev,
      { role: "user", text: answer ?? text },
      { role: "agent", pending: true, snapshot: { status: "working", text: "", media: [], conversationId: "" } },
    ]);
    setBusy(true);

    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.body) throw new Error("No response stream");

      // Read the NDJSON stream line by line as it arrives.
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let terminal = false;
      for (; ;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const snapshot = JSON.parse(line) as AgentSnapshot;
          if (snapshot.conversationId) conversationId.current = snapshot.conversationId;
          if (snapshot.status !== "working") terminal = true; // done, error or needs_input all end the request
          upsertAgent(snapshot, !terminal);
        }
      }
      if (!terminal) {
        upsertAgent(
          { status: "error", text: "", media: [], error: "The response ended unexpectedly. Please try again.", conversationId: conversationId.current ?? "" },
          false,
        );
      }
    } catch {
      upsertAgent(
        { status: "error", text: "", media: [], error: "Couldn't reach the agent. Check your connection and try again.", conversationId: conversationId.current ?? "" },
        false,
      );
    } finally {
      setBusy(false);
    }
  }

  const active = entries[entries.length - 1];
  const agent = active?.role === "agent" ? active : undefined;
  const waiting = agent?.snapshot.status === "needs_input";

  return (
    <main className="flex h-screen flex-col bg-zinc-50 dark:bg-zinc-950">
      <div className="flex-1 overflow-y-auto px-4 py-6" ref={listRef}>
        <div className="mx-auto flex max-w-2xl flex-col gap-4">
          {entries.length === 0 && (
            <p className="py-16 text-center text-sm text-zinc-500">
              Ask for an image, a video, or type{" "}
              <code className="rounded bg-zinc-200 px-1 dark:bg-zinc-800">ask</code> to see options,{" "}
              <code className="rounded bg-zinc-200 px-1 dark:bg-zinc-800">fail</code> for an error.
            </p>
          )}
          {entries.map((entry, i) =>
            entry.role === "user" ? (
              <div key={i} className="self-end rounded-2xl bg-zinc-900 px-4 py-2 text-sm text-white dark:bg-zinc-100 dark:text-zinc-900">
                {entry.text}
              </div>
            ) : (
              <div key={i} className="self-start w-full rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
                {entry.snapshot.text && (
                  <p className="whitespace-pre-wrap text-sm text-zinc-800 dark:text-zinc-200">{entry.snapshot.text}</p>
                )}
                {entry.pending !== false && entry.snapshot.status === "working" && !entry.snapshot.text && (
                  <p className="text-sm text-zinc-400">Working…</p>
                )}

                {entry.snapshot.media.length > 0 && (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {entry.snapshot.media.map((m, j) =>
                      m.kind === "video" ? (
                        <video key={j} src={m.url} controls className="h-fit w-full rounded-lg bg-black" />
                      ) : (
                        <img key={j} src={m.url} alt="generated media" className="h-fit w-full rounded-lg" />
                      ),
                    )}
                  </div>
                )}

                {entry.snapshot.status === "needs_input" && entry.snapshot.question && (
                  <div className="mt-3 flex flex-col gap-2">
                    <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{entry.snapshot.question.text}</p>
                    <div className="flex flex-wrap gap-2">
                      {entry.snapshot.question.options?.map((opt) => (
                        <button
                          key={opt}
                          disabled={busy}
                          onClick={() => send(lastPrompt.current, opt)}
                          className="rounded-full border border-zinc-300 px-3 py-1 text-sm hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                    <div className="flex gap-2">
                      <input
                        value={answerDraft}
                        onChange={(e) => setAnswerDraft(e.target.value)}
                        placeholder="Or type a custom answer…"
                        disabled={busy}
                        className="flex-1 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm outline-none focus:border-zinc-500 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900"
                      />
                      <button
                        type="button"
                        disabled={busy || !answerDraft.trim()}
                        onClick={() => {
                          const a = answerDraft.trim();
                          setAnswerDraft("");
                          void send(lastPrompt.current, a);
                        }}
                        className="rounded-lg bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900"
                      >
                        Send
                      </button>
                    </div>
                  </div>
                )}

                {entry.snapshot.status === "error" && (
                  <div className="mt-2 rounded-xl border border-red-200 bg-red-50 p-3 dark:border-red-900 dark:bg-red-950">
                    <p className="text-sm font-medium text-red-700 dark:text-red-300">Something went wrong</p>
                    <p className="mt-1 text-sm text-red-600 dark:text-red-400">
                      {entry.snapshot.error ?? "The agent hit an unexpected problem."}
                    </p>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void send(lastPrompt.current)}
                      className="mt-2 rounded-lg border border-red-300 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-100 disabled:opacity-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-900"
                    >
                      Retry
                    </button>
                  </div>
                )}
              </div>
            ),
          )}
        </div>
      </div>

      <form
        className="border-t border-zinc-200 dark:border-zinc-800"
        onSubmit={(e) => {
          e.preventDefault();
          const text = prompt.trim();
          if (!text || busy || waiting) return;
          setPrompt("");
          void send(text);
        }}
      >
        <div className="mx-auto flex max-w-2xl gap-2 px-4 py-3">
          <input
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={waiting ? "Answer the question above first" : "Describe what you want to create…"}
            disabled={waiting}
            className="flex-1 rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-sm outline-none focus:border-zinc-500 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:focus:border-zinc-500"
          />
          <button
            type="submit"
            disabled={waiting || busy || !prompt.trim()}
            className="rounded-xl bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900"
          >
            {busy ? "…" : "Send"}
          </button>
        </div>
      </form>
    </main>
  );
}
