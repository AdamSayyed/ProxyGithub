## Goal
Create a click-to-run desktop experience for the LLM Proxy and display API usage instructions directly on its dashboard interface.

## Constraints
- Must avoid manual terminal `npm start` commands.
- The user must be able to launch the app via a desktop icon (Windows).
- API instructions must be visible within the application's graphical UI.

## Known context
- The application is a Node.js Express server running on `localhost:3000`.
- It currently serves an Admin Dashboard from the `public/` directory.
- The user is operating on a Windows machine.

## Risks
- Port collisions (e.g., clicking the shortcut twice might try to start the server twice on port 3000).
- Node.js PATH issues when executing from a raw desktop shortcut instead of a configured developer terminal.
- A fully hidden backend console might make it harder to spot terminal-level browser errors.

## Options (2–4)
1. **Batch Script Shortcut + Web UI Update:** Create a simple Windows `.vbs` or `.bat` script that starts `node index.js` in the background and automatically opens the user's default web browser to `http://localhost:3000`. We update `public/index.html` to clearly display the API endpoints and JSON examples.
2. **Electron GUI Wrapper:** Bundle the local Express server inside an Electron desktop app. This provides a native `.exe` with a dedicated window instead of a web browser tab. Needs extra build steps.
3. **Vercel pkg / Node Executable CLI:** Compile the Node app into a standalone `.exe` using a package like `pkg`. The executable would still just launch a terminal and open a browser tab, but avoids needing `node` globally exposed in the shortcut.

## Recommendation
**Option 1 (Batch Script Shortcut + Web UI Update)** is the most robust, lightweight approach without adding major architectural overhead. We can write a script that launches the proxy and opens the UI in one click. Modifying the existing `public/index.html` admin dashboard to include API documentation handles the UI requirement perfectly.

## Acceptance criteria
- A clickable desktop shortcut that cleanly starts the background proxy server and opens the UI.
- The web UI (`index.html`) prominently features API instructions (how to call `/admin/start`, `/api/prompt`, etc.).
- Simple, reliable startup without needing the user to use a terminal.
