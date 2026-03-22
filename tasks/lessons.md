# Lessons Learned

## Lesson 1: Robust LLM Stream Polling
- **Issue**: Relying purely on a single CSS class (like `.result-streaming`) with a short timeout to detect when LLM streaming is complete is fragile. ChatGPT frequently changes its DOM structure, and short timeouts can chop off responses if the model pauses.
- **Solution**: 
  - **Positive completion signals**: Look for the appearance of "Copy" or "Regenerate" buttons on the final message block. This is a very strong indicator that the generation has successfully finalized.
  - **Negative termination signals**: Look for "Stop generating" buttons. If they are visible, NEVER stop polling prematurely (use a very long 30s fallback timeout).
  - **Safe time fallbacks**: If neither exact signal is detected, use a safe buffer (e.g., 4000ms) of zero text changes before assuming completion, instead of aggressively aborting.

## Lesson 2: UI Interaction Resilience
- **Issue**: Relying on DOM selectors (like `a[data-testid="create-new-chat-button"]`) to click buttons breaks quickly when the host application (like ChatGPT) updates their layout or obfuscates their HTML. Fallbacks to `page.goto()` slow down the entire system.
- **Solution**: Native keyboard shortcuts (e.g. `Ctrl+Shift+O`) are deeply tied to the application's core functionality and rarely change, making them an extremely robust, zero-latency method to navigate complex third-party SPAs. Always prefer native shortcuts over scraping buttons for basic navigation events.
