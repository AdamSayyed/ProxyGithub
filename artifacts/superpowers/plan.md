## Goal
Transform the ChatGPT Playwright Proxy from a monolithic script with a Chat UI into a robust, modular microservice managed by a local Admin Dashboard. The backend will start passively, and the dashboard will provide toggles to turn the heavy Playwright browser On/Off.

## Assumptions
- The internal mechanics of `browser.js` and `queue.js` remain intact.
- The web interface (`index.html`) will be relocated to `public/` and completely redesigned into an admin control panel (Start/Stop controls, Connection Info, Queue Stats).
- Future generic applications will talk to this microservice via HTTP and SSE, authenticating with an API Key.

## Plan

**Step 1: Implement Server Passive Start & API Toggles**
- **Files:** `index.js`, `browser.js`
- **Change:** Remove the automatic `await browser.launch()` on server boot. Add new unauthenticated endpoints `POST /api/admin/start` (launches browser) and `POST /api/admin/stop` (closes browser). Default the API to an "Off" state. Modify `/api/prompt` to reject requests with `503 Service Unavailable` when the browser is Off.
- **Verify:** Target `node index.js`. Verify Chrome does not spawn automatically. Target a POST to `/api/prompt` and verify a `503` error is returned.

**Step 2: Rebuild UI as Admin Dashboard**
- **Files:** `public/index.html` (moved from root), `index.js`
- **Change:** Update Express to serve from `public/`. Strip out the old chat interface in `index.html`. Build a new Admin Dashboard displaying API Status, Connection Details (Port, URL, API Key guidance), and big Start/Stop buttons that hit `/api/admin/*` endpoints.
- **Verify:** Open `http://localhost:3000`. Click "Start API" and verify Chrome opens. Click "Stop API" and verify Chrome closes.

**Step 3: Extract Routing Layer**
- **Files:** `routes/api.js`, `index.js`
- **Change:** Create an Express Router in `routes/api.js`. Move AI endpoints (`/api/prompt`, `/api/batch`, `/api/stream`, `/api/jobs`) into this module. Protect these generic endpoints with an `API_KEY` Express middleware checking the `Authorization` header against `process.env.API_KEY`.
- **Verify:** Target `/api/prompt` via curl without a key -> expect `401 Unauthorized`. Call it with the key -> expect `200` job ID.

**Step 4: Extract Worker Service**
- **Files:** `services/worker.js`, `index.js`
- **Change:** Relocate the `processQueue()` while-loop logic out of `index.js` into `services/worker.js` to separate the HTTP listener from the async Playwright processing engine.
- **Verify:** Run a full end-to-end prompt test via `curl` to ensure the isolated worker seamlessly consumes the queue and streams responses via SSE.

## Risks & mitigations
- **Moving HTML breaks socket listening:** The frontend relies on Socket.IO for queue metric updates. Mitigation: The new admin dashboard will explicitly import the Socket.IO client strictly to listen for `browser:status` and `queue:refresh` events.
- **Authentication blocks default local testing:** Mitigation: We will allow the API Key verification to be bypassed locally if `API_KEY` is completely unset in `.env`, ensuring backward compatibility for local-only setups while supporting strict environments.

## Rollback plan
- Run git revert on `index.js` and move `index.html` back to the root directory to restore the monolithic chat proxy app.
