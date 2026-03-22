# LLM Proxy — Internal Tool

Browser automation proxy for ChatGPT. Runs a local Express server with a web dashboard.
Submits prompts via Playwright, streams responses back in real time.

---

## Setup

```bash
cd llm-proxy
npm install
npx playwright install chromium
node index.js
```

Open http://localhost:3000

---

## First run

On first launch, a Chrome window will open to chat.openai.com.  
**Log in manually** — your session is saved to `~/.llm-proxy/chrome-profile` so you only do this once.  
After login, press Enter in the terminal to proceed.

---

## Usage

### Single prompt
Type in the web UI and hit Send (or Enter).

### Batch
Click "Batch ↗" and paste one prompt per line. All jobs queue and run in order.

### API (use from scripts)
```bash
# Single prompt
curl -X POST http://localhost:3000/api/prompt \
  -H 'Content-Type: application/json' \
  -d '{"prompt": "Summarize quantum computing in 3 bullets", "newChat": true}'

# Batch
curl -X POST http://localhost:3000/api/batch \
  -H 'Content-Type: application/json' \
  -d '{"prompts": ["First prompt", "Second prompt"], "newChatPerPrompt": true}'

# Get all jobs
curl http://localhost:3000/api/jobs

# Status
curl http://localhost:3000/api/status
```

---

## If selectors break (ChatGPT UI changes)

Update `SELECTORS` in `browser.js`:
```js
const SELECTORS = {
  promptInput: '#prompt-textarea',       // The text input
  sendButton: 'button[data-testid="send-button"]',
  stopButton: 'button[data-testid="stop-button"]',
  newChatButton: 'a[data-testid="create-new-chat-button"]',
};
```

To find the right selector: open ChatGPT in Chrome, right-click the element → Inspect, look for `data-testid` attributes.

---

## Options

In `index.js`, pass options to `ChatGPTBrowser`:
```js
const browser = new ChatGPTBrowser({
  headless: true,  // Run without visible window (after login is set up)
});
```

---

## Files

```
llm-proxy/
├── index.js       — Express server + queue processor
├── browser.js     — Playwright ChatGPT controller
├── queue.js       — Job queue manager
├── ui/
│   └── index.html — Web dashboard
└── package.json
```
