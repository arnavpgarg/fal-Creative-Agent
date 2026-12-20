**fal Creative Agent**
A chat web app where you describe what you want and an AI agent, built on the fal Agent SDK, creates or edits images and videos. Built for the GoStudio.ai Product Engineering Intern assignment.
Repository: [REPO URL]
Demo video: [DEMO VIDEO LINK, or remove this line]
Live link: [LIVE LINK, or remove this line]
---
**Version 1 and Version 2**
Version 1: what ships now
A user opens the app, types a request, watches the agent work, and gets an image or video back in the chat thread.
Chat thread with streaming replies. The agent's replies appear as they arrive, like ChatGPT.
Image cards and a video player. Results show inline in the thread, with a larger view and a download link.
Live progress card. While the agent works, a card shows the current stage, a progress bar and elapsed time, so the user is never staring at a blank screen.
Agent questions. When the agent needs input, it asks inside the chat with option buttons or a typed answer, then continues.
Graceful errors. Failed runs, lost connections, empty prompts and missing credit show a plain-language message with a Retry button, never a blank screen or a raw error.
Image upload. Attach your own photo for the agent to reference or edit, with a preview and size and type checks.
Conversation history. A sidebar lists past conversations; reopen one with its images and videos, start a new one, or delete one.
First-time-user polish. Empty state with example prompts, Enter to send.
**Version 2: what I would pick up next (in priority order)**
Attach videos and URLs as references. The brief's product vision includes photos, videos and URLs; Version 1 covers photos only, and this completes the picture.
Model selection for image and video. Users have different needs for quality, speed and cost, and want control over which model runs.
Saved skills (one-click recipes). People repeat the same kinds of requests, and a saved recipe saves them retyping it each time.
User login with cloud-synced history. Chats would follow a user across devices. This needs a hosted database, so it was not worth the risk in a one-day build. History is stored in the browser for now.
OpenUI forms for the agent's questions and approvals. Richer forms would make long, multi-part questions easier to answer than plain buttons.
Audio and 3D generation. Widens what people can make, but it is the least central to the core image and video flow.
---
**Quick start**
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
Then run the app:
```bash
npm run dev
```
Open http://localhost:3000.
**Environment variables**
Set these in `.env.local`. Never commit this file.
Variable	Required	Purpose
`FAL_KEY`	For real mode	Your fal API key. It is read on the server only and never sent to the browser.
`USE_MOCK`	No	`true` runs the built-in mock agent, with no key and no credit. `false` calls the real fal Agent SDK. If `FAL_KEY` is missing, the app falls back to mock mode.
**Getting a fal key**
Create an API key at https://fal.ai/dashboard/keys.
Give it the permissions the Agent SDK needs. I used the API preset plus Agent > Grants > Create. The dashboard's preset names may differ from fal's docs, which mention an Agent preset.
Add credit under your fal billing page. Media generation is charged, and generation fails with a zero balance.
Put the key in `.env.local` as `FAL_KEY=...` and set `USE_MOCK=false`.
---

**Mock mode**
Mock mode lets anyone run and explore the whole app without a fal key or credit. It is a development and review convenience, not the product: the real generation only happens in real mode.
Set `USE_MOCK=true` and type these prompts to exercise each state:
Prompt contains	What the mock does
anything else	Progress card for roughly 8 to 10 seconds, then a sample image
`video`	Longer progress (roughly 20 to 25 seconds), then a sample video
`ask`	A question with option buttons, then an image after you answer
`fail`	Fails partway through, to show the error card and Retry
(with an attached image)	Returns the attached image as the "edited" result
Sample media lives in `public/mock/`. The delays are constants at the top of the mock file and are only for demonstration. In real mode the wait is however long fal takes.
---
**How it works**
```
Browser (chat UI)  <--newline-delimited JSON-->  /api/agent (Next.js route)
                                                       |
                                          lib/agent: runAgent()
                                           /                    \
                                     mockAgent              falAgent
                                                         (fal Agent SDK)
```
One adapter, two implementations. `lib/agent` exposes a single `runAgent()` that returns a stream of snapshots. `mockAgent` and `falAgent` both implement it, and `USE_MOCK` picks one.
Own UI type. The UI only ever sees `AgentSnapshot`: status (`working`, `needs_input`, `done` or `error`), text, media, an optional question, an optional error, and a conversation ID. It never reads fal's response directly.
One mapper. `mapFalResponse` is the only place that converts fal's response (status, output text, artifacts, pending inputs, error) into an `AgentSnapshot`. The fal Agent SDK is in alpha, so if its response shape changes, this is the one function to update.
Streaming. The route streams one snapshot per line as newline-delimited JSON. Each snapshot is complete, so the UI replaces the displayed text on every update instead of appending.
Server-side key. All fal calls run in the Next.js route. The API key never reaches the browser.
History. Conversations and messages are stored in the browser's `localStorage`. Each saved chat keeps its fal conversation ID, so follow-up messages continue the same conversation.
Uploads. In real mode, an attached image is uploaded to fal storage through a server route, so the agent gets a URL it can reach. In mock mode the upload stays local.
**Error handling**
The fal adapter turns real failures into friendly `error` snapshots: missing key, no credit, network problems, timeouts and agent errors. The UI also shows a clear message if the connection drops or the stream ends without a final result. Empty prompts are blocked, and the Send button is disabled while a response is streaming.
---
**Testing the API route**
With the dev server running, send a request from a second terminal. On Windows PowerShell, put the JSON in a file to avoid quoting problems:
```powershell
'{"prompt":"make a cat"}' | Out-File -Encoding ascii body.json
curl.exe -i -N -X POST http://localhost:3000/api/agent -H "Content-Type: application/json" --data-binary "@body.json"
```
On macOS or Linux:
```bash
curl -N -X POST http://localhost:3000/api/agent \
  -H "Content-Type: application/json" \
  -d '{"prompt":"make a cat"}'
```
You should see one JSON snapshot per line, ending with `"status":"done"` and a media URL.
---
**Status and known limitations**
Real-mode status: [UPDATE AFTER YOUR REAL RUN: for example "Tested with a real fal key on <date>: image, image edit and video all worked." Or state clearly what was and wasn't tested.]
fal Agent SDK is alpha. This project uses `@fal-ai/client@1.11.0-alpha.4`. Method names and response shapes may change.
History is per browser. It is stored in `localStorage`, so it doesn't follow you across browsers or devices (see Version 2, item 4).
Image uploads only. Video and URL attachments are in Version 2.
No login. Deliberately left out: it adds friction for a first-time user, and without a hosted database it would not add real value.
---
**Tech stack**
Next.js (App Router) and TypeScript
Tailwind CSS
`@fal-ai/client@1.11.0-alpha.4` (fal Agent SDK)
Node.js 22.22 or later
**Notes on AI-assisted development**
This project was built with AI coding tools (Claude Code and Antigravity). I reviewed the code and can explain each part.