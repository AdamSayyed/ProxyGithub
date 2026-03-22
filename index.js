import dotenv from 'dotenv';
dotenv.config();
import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { EventEmitter } from 'events';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { ChatGPTBrowser } from './browser.js';
import { PromptQueue } from './queue.js';
import { createWorker } from './services/worker.js';
import createApiRouter from './routes/api.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer);
const jobEvents = new EventEmitter();

app.use(helmet());
app.use(morgan('dev'));
app.use(cors({ origin: process.env.ALLOWED_ORIGINS || '*' }));
app.use(express.json());
app.use(express.static(join(__dirname, 'public')));

// --- State ---
const browser = new ChatGPTBrowser({ headless: process.env.HEADLESS === 'true' });
const queue = new PromptQueue();
const worker = createWorker({ browser, queue, io, jobEvents });

// --- Admin API Routes (Unprotected Local) ---
app.get('/api/admin/status', (req, res) => {
  res.json({
    browserReady: browser.isReady(),
    queueSize: queue.pendingCount(),
    totalJobs: queue.all().length,
    port: process.env.PORT || 3000,
    apiKey: process.env.API_KEY || 'Not set (Update .env)'
  });
});

app.post('/api/admin/start', async (req, res) => {
  if (browser.isReady()) return res.json({ ok: true, msg: 'Already running' });
  try {
    await browser.launch();
    io.emit('browser:status', { ready: true });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/stop', async (req, res) => {
  await browser.close();
  io.emit('browser:status', { ready: false });
  res.json({ ok: true });
});

// Mount protected generic API routes
app.use('/api', createApiRouter({ browser, queue, io, jobEvents, worker }));

// Socket events
io.on('connection', (socket) => {
  console.log('UI connected');
  socket.emit('queue:refresh', queue.all());
  socket.emit('browser:status', { ready: browser.isReady() });
});

// --- Start ---
const PORT = process.env.PORT || 3000;

httpServer.listen(PORT, '127.0.0.1', () => {
  console.log(`\n🚀 LLM Proxy running passively at http://127.0.0.1:${PORT}`);
  console.log('Use POST /api/admin/start or Web UI to launch the browser.\n');
});
