## Goal
Harden the existing ChatGPT Playwright proxy into a reliable, standalone, generic microservice API that can securely and robustly serve external clients without brittle dependencies.

## Constraints
- Must maintain the existing `queue.js` and `browser.js` Playwright automation for actual generation.
- The API must accept generic HTTP POST requests and cleanly return streams.
- Port 3000 should be configurable.
- Changes must not break the existing static HTML UI while offering improved paradigms for new clients.

## Known context
- Currently, `index.js` tightly couples Socket.IO, static file serving, and route definitions.
- Missing standardized error codes or structured JSON responses.
- Streaming responses currently forces clients to use Socket.IO (`job:chunk` events).
- `index.js` already has basic endpoints (`/api/prompt`, `/api/batch`, `/api/jobs`).

## Risks
- **Socket.IO Coupling:** Modifying how chunks are emitted might break the existing `index.html` frontend if not careful.
- **Zombie Browsers:** If a job hangs permanently, the queue stalls forever.
- **CORS limitations:** New clients (like extensions) will be blocked trying to hit `localhost:3000` from different origins.

## Options (2–4)
1. **Server-Sent Events (SSE) + CORS + Timeouts:** Decouple streaming from Socket.IO by adding an SSE endpoint (`/api/stream/:id`), allowing native `fetch` support. Add global CORS. Implement a `Promise.race()` timeout to prevent queue stalling. 
2. **Full REST Polling Architecture:** Completely remove all streaming (Socket.IO and SSE). Clients just POST a job and poll `/api/jobs/:id` every 500ms for updates. Safest but highest latency.
3. **GraphQL API Rewrite:** Strip the Express REST routes entirely and replace them with a GraphQL server + Subscriptions for streaming.

## Recommendation
**Option 1 (SSE + CORS + Timeouts)** is the most robust and pragmatic choice. Building a dedicated SSE endpoint allows us to keep the Socket.IO server running for backwards compatibility with the existing web UI, while giving new clients (extensions, bash scripts) a dependency-free way to stream tokens. Adding basic timeouts keeps the queue healthy.

## Acceptance criteria
- [ ] SSE endpoint `/api/stream/:id` successfully streams chunks to a plain `curl` request.
- [ ] Cross-Origin Resource Sharing (cors) is enabled for all origins.
- [ ] Queue processing includes a fallback timeout if `browser.sendPrompt` stalls.
- [ ] Configuration is extracted to a `.env` file (e.g. `PORT`, `ALLOWED_ORIGINS`).
