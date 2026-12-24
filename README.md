# fal Creative Studio Agent

---

A chat web app where you describe what you want and an AI agent, built on the fal Agent SDK, creates or edits images. Built for the GoStudio.ai Product Engineering Intern assignment.

- Live link: https://fal-creative-agent-alpha.vercel.app/
(Use username: user@example.com
 Use password: crimson-sword-1112)
- Demo video: https://youtu.be/HJIAxFe5PF8?si=kvByh3Ch1s5HybLK 

---

## Version 1 and Version 2

### Version 1: what ships now

A user logs in, types a request, watches the agent work, and gets an image back in the chat thread. Version 1 is image-only: the fal key provided for this assignment has no video models.

- **Chat thread with streaming replies.** The agent's replies appear as they arrive, like ChatGPT.
- **Image cards.** Results show inline in the thread, with a larger view and a download link.
- **Live progress card.** While the agent works, a card shows the current stage, a progress bar and elapsed time, so the user is never staring at a blank screen.
- **Agent questions.** When the agent needs input (for example, which style to apply), it asks inside the chat with option buttons or a typed answer, then continues.
- **Graceful errors.** Failed runs, lost connections, empty prompts, bad uploads, wrong passwords and used-up request limits show a plain-language message, with a Retry button where retrying helps. Never a blank screen or a raw error.
- **Video requests handled up front.** Asking for a video gets an instant, friendly "not available in this version" reply. No credit is spent.
- **Image upload.** Attach your own photo for the agent to reference or edit, with a preview and size and type checks.
- **Conversation history.** A sidebar lists past conversations; reopen one with its images, start a new one, or delete one.
- **Login and a request limit.** One shared login protects the hosted app, and each session is limited to 30 agent requests so the limited fal credit cannot be drained.
- **First-time-user polish.** Empty state with example prompts, Enter to send, a "Mock mode" badge whenever sample results are shown.

### Version 2: what I would pick up next (in priority order)

1. **Video generation, and videos and URLs as references.** The brief's product vision includes photos, videos and URLs. Version 1 covers photos only because the provided key has no video models.
2. **Model selection.** Users have different needs for quality, speed and cost, and want control over which model runs.
3. **Saved skills (one-click recipes).** People repeat the same kinds of requests, and a saved recipe saves them retyping it each time.
4. **Per-user accounts with cloud-synced history.** Chats would follow a user across devices, and the request limit would be enforced per account on the server. This needs a hosted database, so it was not worth the risk in a one-day build. Version 1 uses one shared login, and history is stored in the browser.
5. **OpenUI forms for the agent's questions and approvals.** Richer forms would make long, multi-part questions easier to answer than plain buttons.
6. **Audio and 3D generation.** Widens what people can make, but it is the least central to the core image flow.

---

## Quick start

Requirements: Node.js 22.22 or later (needed by the fal Agent SDK) and npm.

```bash
git clone [REPO URL]
cd fal-creative-agent
npm install
```

Create your environment file by copying the example:

```bash
# macOS / Linux
cp .env.example .env.local

# Windows (cmd)
copy .env.example .env.local
```

Fill in `.env.local` (see below), then run the app:

```bash
npm run dev
```

Open http://localhost:3000. You will be sent to the login page.

### Environment variables

Set these in `.env.local`. Never commit this file.

| Variable | Required | Purpose |
| --- | --- | --- |
| `FAL_KEY` | For real mode | Your fal API key. Read on the server only; never sent to the browser. |
| `USE_MOCK` | No | `true` runs the built-in mock agent with no key and no credit. `false` calls the real fal Agent SDK. If `FAL_KEY` is missing, the app falls back to mock mode. |
| `APP_USER` | Yes | The login ID you choose. |
| `APP_PASSWORD` | Yes | The login password you choose. |
| `APP_SECRET` | Yes | A long random string used to sign the login cookie. Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. |

On a host such as Vercel, set the same variables in the project's environment settings, with `USE_MOCK=false` for real generation.

### Getting a fal key

GoStudio provided a personal fal key for this assignment. It is valid until 29 December 2026 and has limited credit. To use your own, create one at https://fal.ai/dashboard/keys with the permissions the Agent SDK needs (I used the API preset plus Agent > Grants > Create), add credit in fal billing, put it in `.env.local` as `FAL_KEY=...` and set `USE_MOCK=false`.

---

## Mock mode

Mock mode lets anyone run the whole app without a fal key or credit. It is a development and review convenience, not the product: real generation only happens in real mode. A "Mock mode: sample results" badge shows in the header whenever it is active.

Set `USE_MOCK=true` and type these prompts to exercise each state:

| Prompt | What the mock does |
| --- | --- |
| anything else | Progress card for roughly 8 to 10 seconds, then a sample image |
| contains `style` | A short wait, then a question with option buttons, then an image after you answer |
| contains `fail` | Fails partway through, to show the error card and Retry |
| a word matching a file in `public/mock/` (for example `bike`) | Returns that file |
| with an attached image | Returns the attached image as the "edited" result |

Video requests ("make a video of...") are declined before they reach either agent, in mock and real mode alike.

Sample media lives in `public/mock/`. The delays are constants at the top of `lib/agent/mock.ts` and are only for demonstration. In real mode the wait is however long fal takes.

---

## How it works

```
Browser (chat UI)  <--newline-delimited JSON-->  /api/agent (Next.js route)
        |                                              |
   proxy.ts: login + request limit              lib/agent: runAgent()
                                                 |  video guard (declines video)
                                                /  \
                                        mockAgent   falAgent (fal Agent SDK)
```

- **One adapter, two implementations.** `lib/agent` exposes a single `runAgent()` that returns a stream of snapshots. `mockAgent` and `falAgent` both implement it, and `USE_MOCK` picks one.
- **Own UI type.** The UI only ever sees `AgentSnapshot`: status (`working`, `needs_input`, `done` or `error`), text, media, an optional question, an optional error, and a conversation ID. It never reads fal's response directly.
- **One mapper.** `mapFalResponse` is the only place that converts fal's response into an `AgentSnapshot`. The Agent SDK is in alpha, so if its response shape changes, this is the one function to update.
- **Streaming.** The route streams one snapshot per line as newline-delimited JSON. Each snapshot is complete, so the UI replaces the displayed text on every update instead of appending.
- **Server-side key.** All fal calls run in the Next.js routes. The API key never reaches the browser.
- **Login.** `proxy.ts` checks a signed, HTTP-only session cookie on every page and API request, and counts agent requests per session (limit: 30). `/api/agent` checks the limit again as a second guard.
- **Models.** The agent is told in its prompt to use only the six models the provided key allows. The SDK has no model allowlist, so this is guidance, not enforcement; the key itself is the real limit.
- **History.** Conversations are stored in the browser's `localStorage`, and attached images are shrunk or dropped before saving so the browser's storage limit is not reached. Each saved chat keeps its fal conversation ID, so follow-ups continue the same conversation.
- **Uploads.** In real mode, an attached image is uploaded to fal storage through a server route, so the agent gets a URL it can reach. In mock mode the upload stays local.

### Error handling

The fal adapter turns real failures into friendly `error` snapshots: missing or invalid key, no credit, rate limits, network problems, timeouts and agent errors. The UI also shows a clear message if the connection drops or the stream ends without a final result. Empty prompts are blocked, the Send button is disabled while a response is streaming, uploads are checked for type and size, a wrong password shows a clear message, and reaching the request limit shows a message instead of failing silently.

---

## Testing the API route

The route needs a login cookie. With the dev server running, log in once from a second terminal, then send a request. On Windows PowerShell, put the JSON in files to avoid quoting problems:

```powershell
'{"id":"YOUR_APP_USER","password":"YOUR_APP_PASSWORD"}' | Out-File -Encoding ascii login.json
'{"prompt":"make a cat"}' | Out-File -Encoding ascii body.json
curl.exe -c cookies.txt -X POST http://localhost:3000/api/login -H "Content-Type: application/json" --data-binary "@login.json"
curl.exe -b cookies.txt -i -N -X POST http://localhost:3000/api/agent -H "Content-Type: application/json" --data-binary "@body.json"
```

On macOS or Linux:

```bash
curl -c cookies.txt -X POST http://localhost:3000/api/login \
  -H "Content-Type: application/json" \
  -d '{"id":"YOUR_APP_USER","password":"YOUR_APP_PASSWORD"}'
curl -b cookies.txt -N -X POST http://localhost:3000/api/agent \
  -H "Content-Type: application/json" \
  -d '{"prompt":"make a cat"}'
```

You should see one JSON snapshot per line, ending with `"status":"done"` and a media URL.

---

## Status and known limitations

- **Real-mode status:** Tested with the GoStudio-provided fal key on [DATE]: [LIST ONLY WHAT YOU RAN, for example "text-to-image worked; image edit worked; the style question was / was not asked by the agent"]. Anything not listed here has not been tested against the live service.
- **fal Agent SDK is alpha.** This project uses `@fal-ai/client@1.11.0-alpha.4`. Method names and response shapes may change.
- **The provided key expires on 29 December 2026.** After that the hosted app cannot generate images. Mock mode still runs the full interface.
- **Image-only.** The provided key has no video models, so video generation and video or URL attachments are in Version 2.
- **The agent may choose instead of asking.** When a request is vague, the real agent sometimes picks a style itself rather than asking. The question flow is fully built and shown in mock mode.
- **Approval steps are not supported.** If the agent asks for an approval, the app shows a message instead of an approve button.
- **Only the first question is shown** if the agent asks several at once.
- **Shared login, soft request limit.** One login is shared by all reviewers. The 30-request limit is stored in the session cookie, so logging out and back in resets it. It slows accidental overuse; it is not strong abuse protection.
- **History is per browser.** It is stored in `localStorage`, so it does not follow you across browsers or devices.
- **fal image links can expire.** Old chats may show a broken image after fal's links expire.

---

## Version 1- Final Status

The agent works smoothly. The users' can login with the given ID and password. On prompting the agent, it generates the image asked for, can edit them as well by asking follow-up questions, then changing there style accordingly. The agent does not work for video generation in this version. That is kept on hold for Version 2 of the project. Also, the agent works in real-time streaming, and the images kept in `public/mock/` folder are only for mock mode. 

---

## Tech stack

- Next.js 16 (App Router) and TypeScript
- Tailwind CSS
- `@fal-ai/client@1.11.0-alpha.4` (fal Agent SDK)
- Node.js 22.22 or later

## Notes on AI-assisted development

This project was built with AI coding tools (Claude Code and Antigravity). I reviewed the code and can explain each part.
