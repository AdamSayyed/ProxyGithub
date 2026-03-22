## Goal
Create a Windows desktop shortcut that launches the Node.js API server and automatically opens its web interface. Update the web dashboard to include API instructions.

## Plan

**Step 1: Create Windows Start Script**
- **Files:** `StartProxy.bat` (NEW)
- **Change:** Create a simple batch script at the project root. It will first open the default web browser to the proxy's URL (`start http://localhost:3000`), and then execute `npm start` to run the proxy server in that console window.
- **Verify:** Run the script manually. Ensure it opens a browser tab to port 3000 and successfully starts the Node server in the terminal.

**Step 2: Update Web UI with API Instructions**
- **Files:** `public/index.html`
- **Change:** Add an "API Instructions" section (perhaps below the Connection Info). It should provide code blocks or snippets showing exactly how to `POST /api/prompt` and what the required JSON payload looks like, as well as mentioning the streaming endpoint.
- **Verify:** Start the server, navigate to the Web UI, and verify the UI looks good and clearly explains the API usage.
