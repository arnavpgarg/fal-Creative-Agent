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

const EXAMPLES = [
  "A product photo of a blue ceramic mug",
  "Make this photo look like a watercolor painting",
  "A logo for a coffee shop",
];

// Shared keyboard-focus style so every control has a visible focus ring.
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-500";

// data: URLs (attached images) have no sensible filename to download as.
const downloadName = (kind: string, url: string) =>
  url.startsWith("data:") ? kind : (url.split("/").pop() ?? kind);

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

// Shrink a data: URL to a small JPEG thumbnail; undefined if it fails, so the caller drops it.
async function shrinkToThumb(url: string): Promise<string | undefined> {
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("could not load image"));
      i.src = url;
    });
    const w = Math.min(img.naturalWidth || 200, 200);
    const h = Math.max(1, Math.round((w * (img.naturalHeight || 1)) / (img.naturalWidth || 1)));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d")!.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", 0.6);
  } catch {
    return undefined;
  }
}

async function saveChats(chats: SavedChat[]) {
  try {
    // Shrink base64 images to small JPEG thumbnails before writing (they burn the
    // 5MB quota); http(s) and /mock/ URLs persist as-is; in-memory entries stay full-size.
    const slim = await Promise.all(
      chats.map(async (c) => ({
        ...c,
        entries: await Promise.all(
          c.entries.map(async (e) => {
            if (e.role === "user") {
              if (!e.image?.startsWith("data:")) return e;
              return { ...e, image: await shrinkToThumb(e.image) };
            }
            if (!e.snapshot.media.some((m) => m.url.startsWith("data:"))) return e;
            const media = await Promise.all(
              e.snapshot.media.map(async (m) => {
                if (!m.url.startsWith("data:")) return m;
                const thumb = await shrinkToThumb(m.url);
                return thumb ? { ...m, url: thumb } : null; // thumbnail failed — drop it
              }),
            );
            return { ...e, snapshot: { ...e.snapshot, media: media.filter((m): m is (typeof e.snapshot.media)[number] => m !== null) } };
          }),
        ),
      })),
    );
    localStorage.setItem(STORAGE_KEY, JSON.stringify(slim));
  } catch (err) {
    // Usually the 5MB quota; keep going.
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
  const [chats, setChats] = useState<SavedChat[]>([]);
  const [loaded, setLoaded] = useState(false); // true once saved chats are read from localStorage
  const [mock, setMock] = useState(false); // mock-mode badge in the header
  const [activeId, setActiveId] = useState<string | null>(null);
  const [mobileNav, setMobileNav] = useState(false);
  const [view, setView] = useState<string | null>(null); // image URL enlarged
  const conversationId = useRef<string | undefined>(undefined);
  const lastPrompt = useRef("");
  const lastImage = useRef<string | null>(null);
  const imageUrlRef = useRef<string | null>(null); // URL sent to the agent (fal URL after upload)
  const chatIdRef = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const stickRef = useRef(true); // follow the bottom unless the user scrolled up

  function newChat() {
    setActiveId(null);
    setEntries([]);
    setPrompt("");
    setAttachedImage(null);
    setUploadError(null);
    conversationId.current = undefined;
    lastPrompt.current = "";
    lastImage.current = null;
    imageUrlRef.current = null;
    chatIdRef.current = null;
    setMobileNav(false);
    stickRef.current = true;
  }

  function openChat(id: string) {
    const chat = chats.find((c) => c.id === id);
    if (!chat || busy) return;
    setActiveId(id);
    setEntries(chat.entries);
    setPrompt("");
    setMobileNav(false);
    conversationId.current = chat.conversationId;
    chatIdRef.current = id;
    stickRef.current = true;
  }

  function deleteChat(id: string) {
    setChats((prev) => {
      const next = prev.filter((c) => c.id !== id);
      saveChats(next);
      return next;
    });
    if (activeId === id) newChat();
  }

  // Read saved chats from localStorage only after mount, so server and client
  // start from the same (empty) state. Flip `loaded` so saves are gated.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage exists only in the browser
    setChats(loadChats());
    setLoaded(true);
  }, []);

  // Show the "Mock mode" badge when the server runs sample results.
  useEffect(() => {
    fetch("/api/mode")
      .then((r) => r.json())
      .then((d) => setMock(Boolean(d.mock)))
      .catch(() => { });
  }, []);

  // Persist the active chat whenever its entries settle (no pending response).
  useEffect(() => {
    if (!loaded) return; // never overwrite saved chats from the empty initial state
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
  }, [entries, busy, loaded]);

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
    reader.onload = async () => {
      const dataUrl = reader.result as string;
      setAttachedImage(dataUrl);
      imageUrlRef.current = dataUrl; // until the upload route gives a fal URL
      try {
        const res = await fetch("/api/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ dataUrl }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Upload failed.");
        imageUrlRef.current = data.url;
      } catch (err) {
        // The agent call will fall back to the data URL and surface the real error.
        setUploadError(err instanceof Error ? err.message : "Couldn't upload the image.");
      }
    };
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
    // Auto-scroll to the newest message unless the user scrolled up to read.
    if (stickRef.current) listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  };

  // Follow the bottom only while the user is near it.
  const onListScroll = () => {
    const el = listRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  };

  // Grow the prompt box with the text, capped at ~5 lines; the scrollbar
  // only appears once the text genuinely overflows that cap.
  useEffect(() => {
    const el = promptRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 140) + "px"; // ~5 lines at leading-6
    el.style.overflowY = el.scrollHeight > 140 ? "auto" : "hidden";
  }, [prompt]);

  // Close the media lightbox with Escape.
  useEffect(() => {
    if (!view) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setView(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view]);

  async function send(text: string, answer?: string, image?: string | null) {
    lastPrompt.current = text;
    lastImage.current = image ?? null;
    const body: Record<string, string> = { prompt: text };
    if (answer !== undefined) body.answer = answer;
    // Carry the attached image through the question flow; forget it on a new prompt without one.
    if (answer === undefined && image === null) imageUrlRef.current = null;
    if (imageUrlRef.current) body.imageUrl = imageUrlRef.current;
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
    stickRef.current = true;
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });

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
      // Focus returns to the prompt box after sending.
      promptRef.current?.focus();
    }
  }

  // "none" + attached image: keep the original, no agent call, no progress card.
  function sendAnswer(answer: string) {
    const isNone = answer.trim().toLowerCase().replace(/\.$/, "") === "none";
    if (isNone && imageUrlRef.current) {
      const originalImage = lastImage.current ?? imageUrlRef.current;
      imageUrlRef.current = null;
      if (!chatIdRef.current) {
        chatIdRef.current = `chat-${Date.now()}`;
        setActiveId(chatIdRef.current);
      }
      const startedAt = Date.now();
      setEntries((prev) => [
        ...prev,
        { role: "user", text: answer, image: lastImage.current ?? undefined },
        {
          role: "agent",
          pending: false,
          snapshot: {
            status: "done",
            text: "Keeping your image as it is.",
            media: [{ kind: "image", url: originalImage }],
            progress: 100,
            conversationId: conversationId.current ?? "",
          },
          startedAt,
        },
      ]);
      stickRef.current = true;
      listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
      promptRef.current?.focus();
      return;
    }
    void send(lastPrompt.current, answer);
  }

  // Jump to the newest message when switching chats.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [activeId]);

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
      {/* Chat history: always visible on md+, a slide-over behind a menu button below. */}
      <div className={mobileNav ? "fixed inset-0 z-40 flex md:static" : "hidden md:flex"}>
        {mobileNav && <button type="button" aria-label="Close menu" onClick={() => setMobileNav(false)} className="absolute inset-0 bg-zinc-900/40 md:hidden" />}
        <aside className="relative z-10 flex w-56 shrink-0 flex-col border-r border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900 md:w-64">
          <div className="flex items-center justify-between p-3">
            <span className="text-base font-semibold">Chats</span>
            <button type="button" aria-label="Close menu" onClick={() => setMobileNav(false)} className={"rounded-lg p-2 md:hidden " + FOCUS}>
              ×
            </button>
          </div>
          <div className="px-3 pb-2">
            <button
              type="button"
              onClick={newChat}
              disabled={busy}
              className={"w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-zinc-900 hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-600 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300 " + FOCUS}
            >
              New chat
            </button>
          </div>
          <div className="flex-1 overflow-y-auto px-2 pb-2">
            {chats.map((c) => (
              <div
                key={c.id}
                className={
                  "group flex items-center rounded-lg " +
                  (c.id === activeId ? "bg-zinc-200 dark:bg-zinc-700" : "hover:bg-zinc-100 dark:hover:bg-zinc-800")
                }
              >
                <button
                  type="button"
                  onClick={() => openChat(c.id)}
                  disabled={busy}
                  aria-current={c.id === activeId ? "true" : undefined}
                  className={"flex-1 truncate rounded-l-lg px-3 py-2 text-left text-sm disabled:opacity-50 " + (c.id === activeId ? "font-medium" : "") + FOCUS}
                >
                  {c.title || "New chat"}
                </button>
                <button
                  type="button"
                  aria-label="Delete chat"
                  onClick={() => deleteChat(c.id)}
                  className={"rounded px-2 text-sm text-zinc-400 hover:text-red-500 dark:hover:text-red-400 " + FOCUS}
                >
                  ×
                </button>
              </div>
            ))}
            {loaded && chats.length === 0 && <p className="px-3 py-2 text-xs text-zinc-400 dark:text-zinc-600">No chats yet</p>}
          </div>
        </aside>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-zinc-200 px-4 dark:border-zinc-800">
          <button
            type="button"
            aria-label="Open chat menu"
            onClick={() => setMobileNav(true)}
            className={"rounded-lg px-2 py-1 text-lg text-zinc-600 dark:text-zinc-300 md:hidden " + FOCUS}
          >
            ☰
          </button>
          <h1 className="text-sm font-semibold">Creative Studio</h1>
          {mock && <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">Mock mode: sample results</span>}
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              await fetch("/api/logout", { method: "POST" });
              window.location.assign("/login"); // full reload: the page may be a cached prerender
            }}
            className={"ml-auto rounded-lg px-2 py-1 text-xs text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800 " + FOCUS}
          >
            Log out
          </button>
        </header>
        <div className="flex-1 overflow-y-auto px-4 py-6" ref={listRef} onScroll={onListScroll}>
          <div className="mx-auto flex max-w-2xl flex-col gap-4">
            {entries.length === 0 && (
              <div className="flex flex-col gap-4 py-12 text-center">
                <h2 className="text-xl font-semibold">Creative Studio</h2>
                <p className="mx-auto max-w-sm text-sm text-zinc-500 dark:text-zinc-400">
                  Describe what you want — an image or a short video — and the agent creates it for you.
                </p>
                <div className="mx-auto flex max-w-md flex-col gap-2">
                  {EXAMPLES.map((ex) => (
                    <button
                      key={ex}
                      type="button"
                      disabled={busy || waiting}
                      onClick={() => {
                        setPrompt(ex);
                        promptRef.current?.focus();
                      }}
                      className={"rounded-lg border border-zinc-300 bg-white px-3 py-2 text-left text-sm hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 " + FOCUS}
                    >
                      {ex}
                    </button>
                  ))}
                </div>
              </div>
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
                      {entry.snapshot.media.map((m, j) => (
                        <div key={j} className="flex flex-col gap-1">
                          {m.kind === "video" ? (
                            <video src={m.url} controls muted className="h-fit w-full rounded-lg bg-black" />
                          ) : (
                            <div
                              role="button"
                              tabIndex={0}
                              aria-label="View image larger"
                              onClick={() => setView(m.url)}
                              onKeyDown={(e) => e.key === "Enter" && setView(m.url)}
                              className={"cursor-zoom-in overflow-hidden rounded-lg " + FOCUS}
                            >
                              <img src={m.url} alt="generated media" className="h-fit w-full rounded-lg" />
                            </div>
                          )}
                          <a
                            href={m.url}
                            download={downloadName(m.kind, m.url)}
                            target={m.kind === "video" ? "_blank" : undefined}
                            rel={m.kind === "video" ? "noreferrer" : undefined}
                            className={"text-xs text-zinc-500 underline hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200 " + FOCUS}
                          >
                            Download
                          </a>
                        </div>
                      ))}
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
                            onClick={() => sendAnswer(opt)}
                            className={"rounded-full border border-zinc-300 px-3 py-1 text-sm hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800 " + FOCUS}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                      {entry.snapshot.question.kind !== "approval" && (
                        <div className="flex gap-2">
                          <input
                            value={answerDraft}
                            onChange={(e) => setAnswerDraft(e.target.value)}
                            placeholder="Or type a custom answer…"
                            disabled={busy}
                            className={"flex-1 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm outline-none focus:border-zinc-500 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 " + FOCUS}
                          />
                          <button
                            type="button"
                            disabled={busy || !answerDraft.trim()}
                            onClick={() => {
                              const a = answerDraft.trim();
                              setAnswerDraft("");
                              sendAnswer(a);
                            }}
                            className={"rounded-lg bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 " + FOCUS}
                          >
                            Send
                          </button>
                        </div>
                      )}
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
                        className={"mt-2 rounded-lg border border-red-300 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-900 " + FOCUS}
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
          ref={formRef}
          className="border-t border-zinc-200 dark:border-zinc-800"
          onSubmit={(e) => {
            e.preventDefault();
            const text = prompt.trim();
            if (!text || busy || waiting) return;
            setPrompt("");
            const image = attachedImage;
            setAttachedImage(null);
            setUploadError(null);
            stickRef.current = true;
            void send(text, undefined, image);
          }}
        >
          <div className="mx-auto w-full max-w-2xl px-4 pt-3">
            {attachedImage && (
              <div className="relative mb-2 inline-block">
                <img src={attachedImage} alt="attachment preview" className="h-24 w-24 rounded-lg object-cover" />
                <button
                  type="button"
                  onClick={() => {
                    setAttachedImage(null);
                    imageUrlRef.current = null;
                  }}
                  aria-label="Remove attached image"
                  className={"absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full bg-zinc-700 text-xs text-white hover:bg-zinc-900 dark:bg-zinc-300 dark:text-zinc-900 " + FOCUS}
                >
                  ×
                </button>
              </div>
            )}
            {uploadError && <p className="mb-2 text-xs text-red-600 dark:text-red-400">{uploadError}</p>}
          </div>
          <div className="mx-auto flex max-w-2xl items-end gap-2 px-4 py-3">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={waiting || busy}
              aria-label="Attach image"
              title="Attach an image (JPG, PNG, WebP, max 5 MB)"
              className={"flex shrink-0 items-center rounded-xl border border-zinc-300 px-3 py-2.5 text-zinc-700 hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800 " + FOCUS}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M12 5v14M5 12h14" strokeLinecap="round" />
              </svg>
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
            <textarea
              ref={promptRef}
              value={prompt}
              rows={1}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  formRef.current?.requestSubmit();
                }
              }}
              placeholder={waiting ? "Answer the question above first" : "Describe what you want to create…"}
              disabled={waiting}
              className={"h-10 flex-1 resize-none overflow-hidden rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-sm leading-6 outline-none focus:border-zinc-500 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:focus:border-zinc-500 " + FOCUS}
            />
            <button
              type="submit"
              disabled={waiting || busy || !prompt.trim()}
              className={"shrink-0 rounded-xl bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 " + FOCUS}
            >
              {busy ? "…" : "Send"}
            </button>
          </div>
        </form>
        {/* Media lightbox: click the backdrop or press Escape to close. */}
        {view && (
          <div
            role="dialog"
            aria-label="Image preview"
            className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/80 p-4"
            onClick={() => setView(null)}
          >
            <div className="max-h-full max-w-full" onClick={(e) => e.stopPropagation()}>
              <img src={view} alt="generated media, enlarged" className="max-h-[80vh] max-w-full rounded-lg" />
              <div className="mt-2 flex justify-end">
                <a
                  href={view}
                  download={downloadName("image", view)}
                  className={"text-sm text-zinc-300 underline hover:text-white " + FOCUS}
                >
                  Download
                </a>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
