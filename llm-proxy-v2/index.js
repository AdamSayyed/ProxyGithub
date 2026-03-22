import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { ChatGPTBrowser } from './browser.js';
import { PromptQueue } from './queue.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer);

app.use(express.json());
app.use(express.static(join(__dirname, 'ui')));

// --- State ---
const browser = new ChatGPTBrowser({ headless: false });
const queue = new PromptQueue();
let isRunning = false;

// --- Queue processor ---
async function processQueue() {
  if (isRunning) return;
  isRunning = true;

  while (queue.hasPending()) {
    const job = queue.next();
    if (!job) break;

    queue.setStatus(job.id, 'running');
    io.emit('job:update', queue.getJob(job.id));

    try {
      io.emit('job:log', { id: job.id, msg: 'Sending prompt...' });
      const response = await browser.sendPrompt(job.prompt, {
        newChat: job.newChat,
        onChunk: (chunk) => {
          io.emit('job:chunk', { id: job.id, chunk });
        }
      });

      queue.complete(job.id, response);
      io.emit('job:update', queue.getJob(job.id));
      io.emit('job:done', { id: job.id, response });

    } catch (err) {
      console.error(`Job ${job.id} failed:`, err.message);
      queue.fail(job.id, err.message);
      io.emit('job:update', queue.getJob(job.id));
      io.emit('job:error', { id: job.id, error: err.message });
    }

    // Small delay between jobs to avoid rate limiting
    if (queue.hasPending()) {
      await sleep(2000);
    }
  }

  isRunning = false;
}

// --- API Routes ---

// Submit a single prompt
app.post('/api/prompt', (req, res) => {
  const { prompt, newChat = true, label } = req.body;
  if (!prompt?.trim()) return res.status(400).json({ error: 'prompt required' });

  const job = queue.add({ prompt, newChat, label });
  io.emit('job:added', job);
  res.json(job);
  processQueue();
});

// Submit a batch of prompts
app.post('/api/batch', (req, res) => {
  const { prompts, newChatPerPrompt = true } = req.body;
  if (!Array.isArray(prompts) || prompts.length === 0) {
    return res.status(400).json({ error: 'prompts array required' });
  }

  const jobs = prompts.map((p, i) => {
    const prompt = typeof p === 'string' ? p : p.prompt;
    const label = typeof p === 'object' ? p.label : undefined;
    return queue.add({ prompt, newChat: newChatPerPrompt, label });
  });

  jobs.forEach(j => io.emit('job:added', j));
  res.json(jobs);
  processQueue();
});

// Get all jobs
app.get('/api/jobs', (req, res) => {
  res.json(queue.all());
});

// Get a single job
app.get('/api/jobs/:id', (req, res) => {
  const job = queue.getJob(req.params.id);
  if (!job) return res.status(404).json({ error: 'not found' });
  res.json(job);
});

// Clear completed jobs
app.delete('/api/jobs/completed', (req, res) => {
  queue.clearCompleted();
  io.emit('queue:refresh', queue.all());
  res.json({ ok: true });
});

// Cancel a pending job
app.delete('/api/jobs/:id', (req, res) => {
  queue.cancel(req.params.id);
  io.emit('job:update', queue.getJob(req.params.id));
  res.json({ ok: true });
});

// Browser status
app.get('/api/status', async (req, res) => {
  res.json({
    browserReady: browser.isReady(),
    queueSize: queue.pendingCount(),
    totalJobs: queue.all().length,
    isProcessing: isRunning,
  });
});

// Get current resolved selectors
app.get('/api/selectors', (req, res) => {
  res.json(browser.getSelectorCache());
});

// Clear selector cache — forces re-detection on next prompt
app.delete('/api/selectors', (req, res) => {
  browser.clearSelectorCache();
  res.json({ ok: true, msg: 'Selector cache cleared' });
});

// Manually launch browser (if not auto-started)
app.post('/api/browser/launch', async (req, res) => {
  try {
    await browser.launch();
    io.emit('browser:ready');
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Socket events
io.on('connection', (socket) => {
  console.log('UI connected');
  socket.emit('queue:refresh', queue.all());
  socket.emit('browser:status', { ready: browser.isReady() });
});

// --- Start ---
const PORT = process.env.PORT || 3000;

httpServer.listen(PORT, async () => {
  console.log(`\n🚀 LLM Proxy running at http://localhost:${PORT}\n`);

  console.log('Launching browser...');
  try {
    await browser.launch();
    io.emit('browser:ready');
    console.log('✅ Browser ready\n');
  } catch (err) {
    console.error('❌ Browser launch failed:', err.message);
  }
});

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}
