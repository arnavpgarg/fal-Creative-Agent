"use client";

import { useEffect, useRef, useState } from "react";
import { STAGES } from "@/lib/agent/types";
import type { AgentSnapshot } from "@/lib/agent/types";

type Entry =
  | { role: "user"; text: string; image?: string }
  | { role: "agent"; snapshot: AgentSnapshot; pending?: boolean; startedAt?: number };

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

// When the agent doesn't report progress (real fal agent), estimate it from
// elapsed time: ease toward ~90%, the server jumps to 100 on done.
const estimatedProgress = (elapsedMs: number) => 90 * (1 - Math.exp(-elapsedMs / 6000));

type SavedChat = {
  id: string;
  title: string;
  conversationId?: string;
  entries: Entry[];
};

const STORAGE_KEY = "fal-chats";

// Corrupt or missing data falls back to an empty list rather than crashing.
function loadChats(): SavedChat[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    return (data as SavedChat[]).filter(
      (c) =>
        c &&
        typeof c.id === "string" &&
        Array.isArray(c.entries) &&
        c.entries.every((e) => (e.role === "user" ? typeof e.text === "string" : e.snapshot && Array.isArray(e.snapshot.media))),
    );
  } catch {
    return [];
  }
}

function saveChats(chats: SavedChat[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(chats));
  } catch (err) {
    // Usually the 5MB quota (attached images are data URLs); keep going.
    console.warn("Could not save chats to localStorage", err);
  }
}

function ProgressCard({ snapshot, startedAt, now }: { snapshot: AgentSnapshot; startedAt: number; now: number }) {
  const elapsed = Math.max(0, Math.round((now - startedAt) / 1000));
  const progress = snapshot.progress;
  const pct = progress !== undefined ? Math.min(100, progress) : Math.round(estimatedProgress(now - startedAt));
  const stageIndex = snapshot.stage ? STAGES.indexOf(snapshot.stage) : -1;
  const label = snapshot.stage ?? snapshot.text ?? "Working…";

  return (
    <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-950">
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium text-zinc-800 dark:text-zinc-200">{label}</span>
        <span className="tabular-nums text-zinc-500 dark:text-zinc-400">{elapsed}s</span>
      </div>
      <div
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800"
      >
        <div className="h-full rounded-full bg-zinc-900 transition-all dark:bg-zinc-100" style={{ width: `${pct}%` }} />
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
        {STAGES.map((stage, i) => (
          <li key={stage} className={i === stageIndex ? "font-medium text-zinc-800 dark:text-zinc-200" : i < stageIndex ? "text-zinc-400 dark:text-zinc-500" : ""}>
            {i < stageIndex ? "✓ " : ""}
            {stage}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function Home() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [answerDraft, setAnswerDraft] = useState("");
  const [attachedImage, setAttachedImage] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [chats, setChats] = useState<SavedChat[]>(loadChats);
  const [activeId, setActiveId] = useState<string | null>(null);
  const conversationId = useRef<string | undefined>(undefined);
  const lastPrompt = useRef("");
  const lastImage = useRef<string | null>(null);
  const chatIdRef = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  function newChat() {
    setActiveId(null);
    setEntries([]);
    setPrompt("");
    setAttachedImage(null);
    setUploadError(null);
    conversationId.current = undefined;
    lastPrompt.current = "";
    lastImage.current = null;
    chatIdRef.current = null;
  }

  function openChat(id: string) {
    const chat = chats.find((c) => c.id === id);
    if (!chat || busy) return;
    setActiveId(id);
    setEntries(chat.entries);
    setPrompt("");
    conversationId.current = chat.conversationId;
    chatIdRef.current = id;
  }

  // Persist the active chat whenever its entries settle (no pending response).
  useEffect(() => {
    if (entries.length === 0 || !chatIdRef.current || busy) return;
    if (entries.some((e) => e.role === "agent" && e.pending !== false)) return;
    const id = chatIdRef.current;
    const title = entries.find((e) => e.role === "user")?.text ?? "New chat";
    const convo = conversationId.current;
    setChats((prev) => {
      const next = [
        { id, title, conversationId: convo, entries },
        ...prev.filter((c) => c.id !== id),
      ];
      saveChats(next);
      return next;
    });
  }, [entries, busy]);

  function pickFile(file: File | undefined | null) {
    setUploadError(null);
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type)) {
      setUploadError("That file isn't a supported image. Use JPG, PNG, or WebP.");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setUploadError("That image is too large. Keep it under 5 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setAttachedImage(reader.result as string);
    reader.readAsDataURL(file);
  }

  // Update (or append) the agent entry for the current turn in place, so each
  // streamed snapshot replaces the previous text/media.
  const upsertAgent = (snapshot: AgentSnapshot, pending: boolean, startedAt: number) => {
    setEntries((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.role === "agent") {
        return [...prev.slice(0, -1), { role: "agent", snapshot, pending, startedAt }];
      }
      return [...prev, { role: "agent", snapshot, pending, startedAt }];
    });
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  };

  async function send(text: string, answer?: string, image?: string | null) {
    lastPrompt.current = text;
    lastImage.current = image ?? null;
    const body: Record<string, string> = { prompt: text };
    if (answer !== undefined) body.answer = answer;
    if (lastImage.current) body.imageUrl = lastImage.current;
    if (conversationId.current) body.conversationId = conversationId.current;

    const startedAt = Date.now();
    // Assign this conversation an id on its first message so it persists to the sidebar.
    if (!chatIdRef.current) {
      chatIdRef.current = `chat-${Date.now()}`;
      setActiveId(chatIdRef.current);
    }
    setEntries((prev) => [
      ...prev,
      { role: "user", text: answer ?? text, image: lastImage.current ?? undefined },
      { role: "agent", pending: true, snapshot: { status: "working", text: "", media: [], conversationId: "" }, startedAt },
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
          upsertAgent(snapshot, !terminal, startedAt);
        }
      }
      if (!terminal) {
        upsertAgent(
          { status: "error", text: "", media: [], error: "The response ended unexpectedly. Please try again.", conversationId: conversationId.current ?? "" },
          false,
          startedAt,
        );
      }
    } catch {
      upsertAgent(
        { status: "error", text: "", media: [], error: "Couldn't reach the agent. Check your connection and try again.", conversationId: conversationId.current ?? "" },
        false,
        startedAt,
      );
    } finally {
      setBusy(false);
    }
  }

  const active = entries[entries.length - 1];
  const agent = active?.role === "agent" ? active : undefined;
  const waiting = agent?.snapshot.status === "needs_input";

  // Tick the elapsed-time counter while a response is in flight.
  useEffect(() => {
    if (!busy) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [busy]);

  return (
    <main className="flex h-screen bg-zinc-50 dark:bg-zinc-950">
      <aside className="flex w-56 shrink-0 flex-col border-r border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900 md:w-64">
        <div className="p-3">
          <button
            type="button"
            onClick={newChat}
            disabled={busy}
            className="w-full rounded-xl bg-zinc-900 px-3 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900"
          >
            New chat
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-2 pb-2">
          {chats.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => openChat(c.id)}
              disabled={busy}
              className={
                "block w-full truncate rounded-lg px-3 py-2 text-left text-sm hover:bg-zinc-100 disabled:opacity-50 dark:hover:bg-zinc-800 " +
                (c.id === activeId ? "bg-zinc-100 font-medium dark:bg-zinc-800" : "")
              }
            >
              {c.title || "New chat"}
            </button>
          ))}
          {chats.length === 0 && <p className="px-3 py-2 text-xs text-zinc-400 dark:text-zinc-600">No chats yet</p>}
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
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
              <div key={i} className="flex flex-col items-end gap-1 self-end">
                {entry.image && (
                  <img src={entry.image} alt="attached" className="h-32 w-32 rounded-lg object-cover" />
                )}
                <div className="rounded-2xl bg-zinc-900 px-4 py-2 text-sm text-white dark:bg-zinc-100 dark:text-zinc-900">
                  {entry.text}
                </div>
              </div>
            ) : (
              <div key={i} className="self-start w-full rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
                {entry.snapshot.text && (
                  <p className="whitespace-pre-wrap text-sm text-zinc-800 dark:text-zinc-200">{entry.snapshot.text}</p>
                )}
                {entry.pending !== false && entry.snapshot.status === "working" && (
                  <ProgressCard snapshot={entry.snapshot} startedAt={entry.startedAt ?? 0} now={now} />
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
          const image = attachedImage;
          setAttachedImage(null);
          setUploadError(null);
          void send(text, undefined, image);
        }}
      >
        <div className="mx-auto w-full max-w-2xl px-4 pt-3">
          {attachedImage && (
            <div className="relative mb-2 inline-block">
              <img src={attachedImage} alt="attachment preview" className="h-24 w-24 rounded-lg object-cover" />
              <button
                type="button"
                onClick={() => setAttachedImage(null)}
                aria-label="Remove attached image"
                className="absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full bg-zinc-700 text-xs text-white hover:bg-zinc-900 dark:bg-zinc-300 dark:text-zinc-900"
              >
                ×
              </button>
            </div>
          )}
          {uploadError && <p className="mb-2 text-xs text-red-600 dark:text-red-400">{uploadError}</p>}
        </div>
        <div className="mx-auto flex max-w-2xl items-center gap-2 px-4 py-3">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={waiting || busy}
            aria-label="Attach an image"
            title="Attach an image (JPG, PNG, WebP, max 5 MB)"
            className="rounded-xl border border-zinc-300 px-3 py-2.5 text-sm hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            Attach
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              pickFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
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
      </div>
    </main>
  );
}
