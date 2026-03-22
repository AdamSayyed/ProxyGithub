import express from 'express';

export default function createApiRouter({ browser, queue, io, jobEvents, worker }) {
  const router = express.Router();

  // API Key Authentication Middleware
  router.use((req, res, next) => {
    const key = process.env.API_KEY;
    if (!key) return next(); // Skip if no key configured in .env

    const auth = req.headers.authorization;
    if (!auth || auth !== `Bearer ${key}`) {
      return res.status(401).json({ error: 'Unauthorized: Invalid API Key. Pass "Authorization: Bearer <API_KEY>"' });
    }
    next();
  });

  router.get('/stream/:id', (req, res) => {
    const { id } = req.params;
    const job = queue.getJob(id);
    if (!job) return res.status(404).json({ error: 'not found' });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    if (job.status === 'done') {
      res.write(`data: ${JSON.stringify({ type: 'done', text: job.response })}\n\n`);
      return res.end();
    } else if (job.status === 'error') {
      res.write(`data: ${JSON.stringify({ type: 'error', error: job.error })}\n\n`);
      return res.end();
    }

    const onChunk = (chunk) => res.write(`data: ${JSON.stringify({ type: 'chunk', text: chunk })}\n\n`);
    const onDone = (text) => {
      res.write(`data: ${JSON.stringify({ type: 'done', text })}\n\n`);
      res.end();
    };
    const onError = (error) => {
      res.write(`data: ${JSON.stringify({ type: 'error', error })}\n\n`);
      res.end();
    };

    jobEvents.on(`chunk:${id}`, onChunk);
    jobEvents.on(`done:${id}`, onDone);
    jobEvents.on(`error:${id}`, onError);

    req.on('close', () => {
      jobEvents.off(`chunk:${id}`, onChunk);
      jobEvents.off(`done:${id}`, onDone);
      jobEvents.off(`error:${id}`, onError);
    });
  });

  router.post('/prompt', (req, res) => {
    if (!browser.isReady()) return res.status(503).json({ error: 'API is offline. Start it via Admin Dashboard.' });
    const { prompt, newChat = true, chatUrl = null, baseHistory = [], label } = req.body;
    if (!prompt?.trim()) return res.status(400).json({ error: 'prompt required' });

    const job = queue.add({ prompt, newChat, chatUrl, baseHistory, label });
    io.emit('job:added', job);
    res.json(job);
    worker.processQueue();
  });

  router.post('/batch', (req, res) => {
    if (!browser.isReady()) return res.status(503).json({ error: 'API is offline. Start it via Admin Dashboard.' });
    const { prompts, newChatPerPrompt = true, chatUrl = null, baseHistory = [] } = req.body;
    if (!Array.isArray(prompts) || prompts.length === 0) {
      return res.status(400).json({ error: 'prompts array required' });
    }

    const jobs = prompts.map((p, i) => {
      const prompt = typeof p === 'string' ? p : p.prompt;
      const label = typeof p === 'object' ? p.label : undefined;
      return queue.add({ 
        prompt, 
        newChat: newChatPerPrompt, 
        chatUrl: i === 0 ? chatUrl : null, 
        baseHistory: i === 0 ? baseHistory : [],
        label 
      });
    });

    jobs.forEach(j => io.emit('job:added', j));
    res.json(jobs);
    worker.processQueue();
  });

  router.get('/jobs', (req, res) => {
    res.json(queue.all());
  });

  router.get('/jobs/:id', (req, res) => {
    const job = queue.getJob(req.params.id);
    if (!job) return res.status(404).json({ error: 'not found' });
    res.json(job);
  });

  router.delete('/jobs/completed', (req, res) => {
    queue.clearCompleted();
    io.emit('queue:refresh', queue.all());
    res.json({ ok: true });
  });

  router.delete('/jobs/:id', (req, res) => {
    queue.cancel(req.params.id);
    io.emit('job:update', queue.getJob(req.params.id));
    res.json({ ok: true });
  });

  router.get('/status', async (req, res) => {
    res.json({
      browserReady: browser.isReady(),
      queueSize: queue.pendingCount(),
      totalJobs: queue.all().length,
      isProcessing: worker.isProcessing(),
    });
  });

  router.get('/selectors', (req, res) => {
    res.json(browser.getSelectorCache());
  });

  router.delete('/selectors', (req, res) => {
    browser.clearSelectorCache();
    res.json({ ok: true, msg: 'Selector cache cleared' });
  });

  return router;
}
