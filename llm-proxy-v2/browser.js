import { chromium } from 'playwright';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import os from 'os';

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
    '#prompt-textarea',
    'div[contenteditable="true"][data-id]',
    'textarea[placeholder]',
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
    'a[href="/"][aria-label*="new"]',
    'button[aria-label*="New chat"]',
    'button[aria-label*="new chat"]',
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
          const inputs = [...document.querySelectorAll('textarea, [contenteditable="true"]')];
          const bottom = window.innerHeight;
          const candidates = inputs.filter(el => {
            const r = el.getBoundingClientRect();
            return r.width > 200 && r.bottom > bottom * 0.5;
          });
          if (!candidates.length) return null;
          candidates.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom);
          const el = candidates[0];
          if (el.id) return '#' + el.id;
          if (el.getAttribute('data-testid')) return `[data-testid="${el.getAttribute('data-testid')}"]`;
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

    this.context = await chromium.launchPersistentContext(USER_DATA_DIR, {
      headless: this.headless,
      channel: 'chrome',
      args: [
        '--no-sandbox',
        '--disable-blink-features=AutomationControlled',
        '--disable-infobars',
        '--start-maximized',
      ],
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      viewport: null,
      locale: 'en-US',
      timezoneId: 'America/New_York',
    });

    this.page = this.context.pages()[0] || await this.context.newPage();
    this._resolver = new SelectorResolver(this.page, this._cache);

    await this._stealth();
    await this.page.goto(CHATGPT_URL, { waitUntil: 'domcontentloaded' });

    // Wait for prompt input — with login fallback
    try {
      await this._resolver.resolve('promptInput', { timeout: 30000, required: true });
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
    const { newChat = true, onChunk } = opts;
    if (!this._ready) throw new Error('Browser not ready');

    if (newChat) await this._startNewChat();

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

    // Wait for generation to start
    const stopSel = await this._resolver.resolve('stopButton', { timeout: 15000 });
    if (stopSel) {
      await this.page.waitForSelector(stopSel, { timeout: 15000 }).catch(() => {});
    } else {
      await sleep(1500);
    }

    return await this._pollResponse(stopSel, onChunk);
  }

  async _pollResponse(stopSel, onChunk) {
    let lastText = '';

    while (true) {
      const currentText = await this._extractLatestResponse();

      if (currentText && currentText !== lastText) {
        if (onChunk) {
          const chunk = currentText.slice(lastText.length);
          if (chunk) onChunk(chunk);
        }
        lastText = currentText;
      }

      const stillRunning = stopSel
        ? await this.page.$(stopSel).then(Boolean).catch(() => false)
        : false;

      if (!stillRunning && lastText) {
        await sleep(500);
        const finalText = await this._extractLatestResponse();
        if (finalText !== lastText && onChunk) {
          onChunk(finalText.slice(lastText.length));
        }
        return finalText || lastText;
      }

      await sleep(200);
    }
  }

  async _extractLatestResponse() {
    try {
      return await this.page.evaluate(() => {
        // Primary: data-attribute (most stable)
        const byRole = document.querySelectorAll('[data-message-author-role="assistant"]');
        if (byRole.length) {
          const last = byRole[byRole.length - 1];
          const md = last.querySelector('.markdown, .prose, [class*="markdown"]');
          return (md || last).innerText?.trim() || '';
        }
        // Fallback: last large text block not containing an input
        const blocks = [...document.querySelectorAll('div, article')]
          .filter(el => {
            const text = el.innerText || '';
            const r = el.getBoundingClientRect();
            return text.length > 80 && r.width > 300 && !el.querySelector('textarea, [contenteditable]');
          });
        if (!blocks.length) return '';
        return blocks[blocks.length - 1].innerText?.trim() || '';
      });
    } catch {
      return '';
    }
  }

  async _startNewChat() {
    try {
      this._resolver.reset();
      const sel = await this._resolver.resolve('newChatButton', { timeout: 3000 });
      if (sel) {
        await this.page.click(sel);
        await sleep(800);
      } else {
        await this.page.goto(CHATGPT_URL, { waitUntil: 'domcontentloaded' });
      }
      await this._resolver.resolve('promptInput', { timeout: 10000, required: true });
    } catch {
      await this.page.goto(CHATGPT_URL, { waitUntil: 'domcontentloaded' });
      this._resolver.reset();
      await this._resolver.resolve('promptInput', { timeout: 10000, required: true });
    }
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
    await this.context?.close();
  }
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}
