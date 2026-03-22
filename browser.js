import { chromium } from 'playwright';
import { spawn } from 'child_process';
import http from 'http';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import os from 'os';

const CDP_PORT = 9222;

// Find the system Chrome executable on Windows
function findChrome() {
  const paths = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    (process.env.LOCALAPPDATA || '') + '\\Google\\Chrome\\Application\\chrome.exe',
  ];
  return paths.find(p => fs.existsSync(p)) || null;
}

// Check if CDP endpoint is up
function checkCDP() {
  return new Promise(resolve => {
    http.get(`http://localhost:${CDP_PORT}/json/version`, res => {
      resolve(res.statusCode === 200);
    }).on('error', () => resolve(false));
  });
}

// Poll until CDP is ready
async function waitForCDP(timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await checkCDP()) return true;
    await new Promise(r => setTimeout(r, 400));
  }
  return false;
}

const __dirname = dirname(fileURLToPath(import.meta.url));

const USER_DATA_DIR = join(os.homedir(), '.llm-proxy', 'chrome-profile');
const SELECTORS_CACHE_PATH = join(os.homedir(), '.llm-proxy', 'selectors.json');
const CHATGPT_URL = 'https://chat.openai.com';

// ---------------------------------------------------------------------------
// Selector candidates — ordered from most to least specific.
// The system tries them in order and caches whichever one works.
// To force re-detection, delete ~/.llm-proxy/selectors.json
// ---------------------------------------------------------------------------
const SELECTOR_CANDIDATES = {
  promptInput: [
    '#prompt-textarea p',
    '#prompt-textarea',
    '.ProseMirror',
    'div[contenteditable="true"][data-id]',
    'textarea[placeholder]',
    '[data-placeholder*="Ask anything"]',
    '[data-placeholder*="Message"]',
    'div[contenteditable="true"]',
    'form textarea',
  ],
  sendButton: [
    'button[data-testid="send-button"]',
    'button[aria-label="Send prompt"]',
    'form button[type="submit"]',
    'button[aria-label*="Send"]',
    'button:has(svg):not([aria-label*="stop"]):not([aria-label*="mic"])',
  ],
  stopButton: [
    'button[data-testid="stop-button"]',
    'button[aria-label="Stop generating"]',
    'button[aria-label*="Stop"]',
  ],
  newChatButton: [
    'a[data-testid="create-new-chat-button"]',
    'nav a[href="/"]',
    'button[aria-label="New chat"]',
    'div[data-testid="sidebar-new-chat-button"]',
    '[data-testid="new-chat-button"]',
  ],
  assistantMessage: [
    '[data-message-author-role="assistant"]',
    '[data-testid*="conversation-turn"]:has(.markdown)',
    'div[class*="agent-turn"]',
  ],
};

// ---------------------------------------------------------------------------
// Selector cache — persisted to disk between runs
// ---------------------------------------------------------------------------
class SelectorCache {
  constructor() {
    this.cache = {};
    this._load();
  }

  _load() {
    try {
      if (fs.existsSync(SELECTORS_CACHE_PATH)) {
        this.cache = JSON.parse(fs.readFileSync(SELECTORS_CACHE_PATH, 'utf8'));
        console.log('📋 Loaded cached selectors');
      }
    } catch {
      this.cache = {};
    }
  }

  save() {
    try {
      fs.mkdirSync(dirname(SELECTORS_CACHE_PATH), { recursive: true });
      fs.writeFileSync(SELECTORS_CACHE_PATH, JSON.stringify(this.cache, null, 2));
    } catch (e) {
      console.warn('Could not save selector cache:', e.message);
    }
  }

  get(key) { return this.cache[key] || null; }
  set(key, value) { this.cache[key] = value; }
  clear() { this.cache = {}; this.save(); }
}

// ---------------------------------------------------------------------------
// Selector resolver — tries candidates + heuristic DOM scan
// ---------------------------------------------------------------------------
class SelectorResolver {
  constructor(page, cache) {
    this.page = page;
    this.cache = cache;
    this.resolved = {}; // in-session resolved selectors
  }

  async resolve(key, { timeout = 5000, required = false } = {}) {
    // 1. Already resolved this session
    if (this.resolved[key]) return this.resolved[key];

    // 2. Try cached selector (fast path)
    const cached = this.cache.get(key);
    if (cached) {
      try {
        await this.page.waitForSelector(cached, { timeout: 3000 });
        this.resolved[key] = cached;
        return cached;
      } catch {
        console.log(`⚠️  Cached selector for "${key}" broke: ${cached} — re-detecting...`);
        this.cache.set(key, null);
      }
    }

    // 3. Try each candidate in order
    const candidates = SELECTOR_CANDIDATES[key] || [];
    for (const sel of candidates) {
      try {
        await this.page.waitForSelector(sel, { timeout: Math.min(timeout, 2000) });
        console.log(`✅ Auto-detected "${key}": ${sel}`);
        this.resolved[key] = sel;
        this.cache.set(key, sel);
        this.cache.save();
        return sel;
      } catch {
        // not found, try next
      }
    }

    // 4. Last resort — heuristic DOM scan
    const heuristic = await this._heuristicFind(key);
    if (heuristic) {
      console.log(`🔍 Heuristic found "${key}": ${heuristic}`);
      this.resolved[key] = heuristic;
      this.cache.set(key, heuristic);
      this.cache.save();
      return heuristic;
    }

    if (required) {
      throw new Error(
        `Could not find selector for "${key}". ChatGPT UI may have changed.\n` +
        `Run with headless:false to inspect, then update SELECTOR_CANDIDATES in browser.js.\n` +
        `Or delete ${SELECTORS_CACHE_PATH} to force full re-detection.`
      );
    }
    return null;
  }

  async _heuristicFind(key) {
    return this.page.evaluate((key) => {
      const heuristics = {
        promptInput: () => {
          // First check for known new classes
          const pm = document.querySelector('.ProseMirror, #prompt-textarea');
          if (pm) return pm.id ? '#' + pm.id : '.' + [...pm.classList].join('.');
          const inputs = [...document.querySelectorAll('textarea, [contenteditable="true"], [data-placeholder]')];
          const bottom = window.innerHeight;
          const candidates = inputs.filter(el => {
            const r = el.getBoundingClientRect();
            return r.width > 200 && r.bottom > bottom * 0.4;
          });
          if (!candidates.length) return null;
          candidates.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom);
          const el = candidates[0];
          if (el.id) return '#' + el.id;
          if (el.getAttribute('data-testid')) return `[data-testid="${el.getAttribute('data-testid')}"]`;
          if (el.classList.contains('ProseMirror')) return '.ProseMirror';
          return el.tagName.toLowerCase() + (el.getAttribute('placeholder') ? '[placeholder]' : '');
        },
        sendButton: () => {
          const btns = [...document.querySelectorAll('button')];
          const bottom = window.innerHeight;
          const near = btns.filter(el => {
            const r = el.getBoundingClientRect();
            return r.bottom > bottom * 0.5 && r.width < 100;
          });
          const found = near.find(b => {
            const label = (b.getAttribute('aria-label') || '').toLowerCase();
            return b.querySelector('svg') && !label.includes('stop') && !label.includes('mic');
          });
          if (!found) return null;
          const dt = found.getAttribute('data-testid');
          if (dt) return `button[data-testid="${dt}"]`;
          const label = found.getAttribute('aria-label');
          if (label) return `button[aria-label="${label}"]`;
          return null;
        },
        stopButton: () => {
          const found = [...document.querySelectorAll('button')].find(b => {
            const label = (b.getAttribute('aria-label') || b.textContent || '').toLowerCase();
            return label.includes('stop');
          });
          if (!found) return null;
          const dt = found.getAttribute('data-testid');
          if (dt) return `button[data-testid="${dt}"]`;
          const label = found.getAttribute('aria-label');
          if (label) return `button[aria-label="${label}"]`;
          return null;
        },
        assistantMessage: () => {
          if (document.querySelector('[data-message-author-role="assistant"]'))
            return '[data-message-author-role="assistant"]';
          const md = document.querySelector('.markdown, .prose');
          if (md) return '.' + [...md.classList][0];
          return null;
        },
        newChatButton: () => {
          if (document.querySelector('a[href="/"]')) return 'a[href="/"]';
          const found = [...document.querySelectorAll('button')].find(b =>
            (b.getAttribute('aria-label') || b.textContent || '').toLowerCase().includes('new')
          );
          if (!found) return null;
          const dt = found.getAttribute('data-testid');
          return dt ? `button[data-testid="${dt}"]` : null;
        },
      };
      const fn = heuristics[key];
      return fn ? fn() : null;
    }, key);
  }

  // Call after navigation so session-resolved selectors are re-validated
  reset() {
    this.resolved = {};
  }
}

// ---------------------------------------------------------------------------
// Main browser class
// ---------------------------------------------------------------------------
export class ChatGPTBrowser {
  constructor(opts = {}) {
    this.headless = opts.headless ?? false;
    this.context = null;
    this.page = null;
    this._ready = false;
    this._cache = new SelectorCache();
    this._resolver = null;
  }

  isReady() { return this._ready; }

  getSelectorCache() { return this._cache.cache; }

  clearSelectorCache() {
    this._cache.clear();
    if (this._resolver) this._resolver.reset();
    console.log('🗑  Selector cache cleared — will re-detect on next use');
  }

  async launch() {
    fs.mkdirSync(USER_DATA_DIR, { recursive: true });

    const chromePath = findChrome();
    if (!chromePath) throw new Error('Google Chrome not found. Please install Chrome.');

    // Launch Chrome WITHOUT Playwright automation flags — no bot detection
    console.log('🌐 Launching Chrome (no automation flags) via CDP...');
    this._chromeProc = spawn(chromePath, [
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${USER_DATA_DIR}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--start-maximized',
    ], { stdio: 'ignore', detached: false });

    this._chromeProc.on('exit', code => {
      if (this._ready) console.log(`\nChrome exited (code ${code})`);
    });

    const ready = await waitForCDP(15000);
    if (!ready) throw new Error('Chrome CDP did not start. Is something already on port 9222?');

    // Connect via CDP — this is just a remote connection, NO automation flags injected
    this._browser = await chromium.connectOverCDP(`http://localhost:${CDP_PORT}`);
    const contexts = this._browser.contexts();
    this.context = contexts[0] || await this._browser.newContext();
    this.page = this.context.pages()[0] || await this.context.newPage();
    this._resolver = new SelectorResolver(this.page, this._cache);

    // Navigate to ChatGPT
    await this.page.goto(CHATGPT_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });

    // Wait for Cloudflare if needed
    try {
      await this.page.waitForFunction(
        () => document.title !== 'Just a moment...',
        { timeout: 20000 }
      );
      console.log('✅ Cloudflare cleared');
    } catch {
      console.log('⚠️  Cloudflare wait timed out — continuing anyway');
    }

    // Wait for prompt input — with login fallback
    try {
      await this._resolver.resolve('promptInput', { timeout: 20000, required: true });
      this._ready = true;
      console.log('✅ ChatGPT ready');
    } catch {
      console.log('\n⚠️  Please log in to ChatGPT in the browser window, then press Enter here...');
      await new Promise(r => process.stdin.once('data', r));
      this._resolver.reset();
      await this._resolver.resolve('promptInput', { timeout: 60000, required: true });
      this._ready = true;
      console.log('✅ Logged in and ready');
    }
  }

  async sendPrompt(prompt, opts = {}) {
    const { newChat = true, chatUrl = null, onChunk } = opts;
    if (!this._ready) throw new Error('Browser not ready');

    if (chatUrl) {
      console.log(`Navigating to existing chat: ${chatUrl}`);
      await this.page.goto(chatUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await this._waitForCloudflare();
    } else if (newChat) {
      await this._startNewChat();
    }

    const inputSel = await this._resolver.resolve('promptInput', { timeout: 10000, required: true });
    const input = await this.page.waitForSelector(inputSel, { timeout: 10000 });
    await input.click();

    // Clear existing text
    await this.page.keyboard.press('Control+a');
    await this.page.keyboard.press('Meta+a');
    await this.page.keyboard.press('Backspace');

    await input.fill(prompt);
    await sleep(200);

    const sendSel = await this._resolver.resolve('sendButton', { timeout: 5000, required: true });
    await this.page.waitForSelector(sendSel, { timeout: 5000 });
    await this.page.click(sendSel);

    // Start polling immediately!
    const responseText = await this._pollResponse('', onChunk);
    
    // Once finished, scrape the full history and url
    const url = this.page.url();
    const history = await this._extractFullChat();
    
    return { text: responseText, url, history };
  }

  async _pollResponse(stopSelIgnored, onChunk) {
    let lastText = '';
    let unchangingMs = 0;
    const POLL_INTERVAL = 200;

    while (true) {
      const currentText = await this._extractLatestResponse();

      if (currentText && currentText !== lastText) {
        if (onChunk) {
          const chunk = currentText.slice(lastText.length);
          if (chunk) onChunk(chunk);
        }
        lastText = currentText;
        unchangingMs = 0; // reset
      } else if (lastText) {
        unchangingMs += POLL_INTERVAL;
      }

      // Detect generation state using robust DOM assertions
      const state = await this.page.evaluate(() => {
        const isGenerating = !!(
          document.querySelector('.result-streaming') ||
          document.querySelector('button[aria-label*="Stop generating"]') ||
          document.querySelector('button[data-testid="stop-button"]') ||
          document.querySelector('button[aria-label*="Stop"]') ||
          document.querySelector('.blinking-cursor, .typing-indicator')
        );

        let isDone = false;
        const msgs = document.querySelectorAll('[data-message-author-role="assistant"], [data-message-author-role="model"]');
        if (msgs.length) {
          const lastMsg = msgs[msgs.length - 1];
          // ChatGPT adds action buttons to finished messages (Copy, Regenerate, Good response, Bad response)
          const doneBtns = lastMsg.querySelectorAll('button[aria-label*="Copy"], button[data-testid*="copy"], button[aria-label*="Regenerate"], button[aria-label*="Good response"]');
          if (doneBtns.length > 0 && !isGenerating) isDone = true;
        }

        return { isGenerating, isDone };
      }).catch(() => ({ isGenerating: false, isDone: false }));

      // Complete if:
      // 1. We confidently see action buttons (done state) and no text changes for 800ms buffer
      const confidentDone = state.isDone && unchangingMs >= 800;
      // 2. We don't see generating OR done, but text hasn't changed for a safe 4000ms buffer
      const safeFallback = !state.isGenerating && !state.isDone && unchangingMs >= 4000;
      // 3. We think it's generating, but text hasn't changed for 25s (catastrophic fallback to prevent hanging)
      const stuckTimeout = state.isGenerating && unchangingMs >= 25000;

      if (lastText && (confidentDone || safeFallback || stuckTimeout)) {
        await sleep(500); // final tick just in case
        const finalText = await this._extractLatestResponse();
        if (finalText !== lastText && onChunk) {
          onChunk(finalText.slice(lastText.length));
        }
        return finalText || lastText;
      }

      await sleep(POLL_INTERVAL);
    }
  }

  async _extractFullChat() {
    try {
      return await this.page.evaluate(() => {
        const history = [];
        const turns = document.querySelectorAll('[data-message-author-role]');
        
        for (const el of turns) {
          const role = el.getAttribute('data-message-author-role');
          const isAssistant = role === 'assistant' || role === 'model';
          const isUser = role === 'user';
          
          if (!isAssistant && !isUser) continue;
          
          let text = '';
          if (isAssistant) {
            const md = el.querySelector('.markdown, .prose, [class*="markdown"]');
            text = (md || el).innerText?.trim() || '';
          } else {
            text = el.innerText?.trim() || '';
          }
          
          if (text) {
            history.push({ role: isUser ? 'user' : 'assistant', text });
          }
        }
        return history;
      });
    } catch {
      return [];
    }
  }

  async _extractLatestResponse() {
    try {
      return await this.page.evaluate(() => {
        // Try to find the last .markdown or .prose block which contains the actual response text
        const mdBlocks = [...document.querySelectorAll('.markdown, .prose, [class*="markdown"]')];
        if (mdBlocks.length) {
          const lastMd = mdBlocks[mdBlocks.length - 1];
          // ChatGPT adds a "result-streaming" class natively during generation
          return lastMd.innerText?.trim() || '';
        }

        // Fallback: look for the assistant role wrapper
        const byRole = document.querySelectorAll('[data-message-author-role="assistant"], [data-message-author-role="model"]');
        if (byRole.length) {
          const last = byRole[byRole.length - 1];
          return last.innerText?.trim() || '';
        }

        // Absolute fallback: last large text block not containing an input
        const blocks = [...document.querySelectorAll('div, article')]
          .filter(el => {
            const text = el.innerText || '';
            const r = el.getBoundingClientRect();
            // Not a tiny element, and not the input area
            return text.length > 30 && r.width > 200 && !el.querySelector('textarea, [contenteditable], .ProseMirror');
          });
        return blocks.length ? blocks[blocks.length - 1].innerText?.trim() || '' : '';
      });
    } catch {
      return '';
    }
  }

  async _startNewChat() {
    this._resolver.reset();
    try {
      console.log('⌨️  Sending Ctrl+Shift+O for new chat...');
      await this.page.keyboard.press('Escape'); // Clear focus just in case
      await this.page.keyboard.press('Control+Shift+O');
      await this.page.keyboard.press('Meta+Shift+O'); // For macOS compatibility if moved
      await sleep(1000); // Wait for the SPA to transition
      
      await this._resolver.resolve('promptInput', { timeout: 15000, required: true });
    } catch {
      console.log('⚠️  Fallback new chat navigation...');
      await this.page.goto(CHATGPT_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await this._waitForCloudflare();
      this._resolver.reset();
      await this._resolver.resolve('promptInput', { timeout: 15000, required: true });
    }
  }

  async _waitForCloudflare() {
    try {
      await this.page.waitForFunction(
        () => document.title !== 'Just a moment...',
        { timeout: 15000 }
      );
    } catch {}
  }

  async _stealth() {
    await this.page.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
      window.chrome = { runtime: {} };
      Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3] });
      Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
    });
  }

  async close() {
    this._ready = false;
    try { await this._browser?.close(); } catch {}
    try { this._chromeProc?.kill(); } catch {}
  }
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}
