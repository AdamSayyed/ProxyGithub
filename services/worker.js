export function createWorker({ browser, queue, io, jobEvents }) {
  let isRunning = false;

  function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
  }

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
        
        const timeoutMs = 5 * 60 * 1000;
        const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('Job timed out after 5 minutes')), timeoutMs));

        const responsePayload = await Promise.race([
          browser.sendPrompt(job.prompt, {
            newChat: job.newChat,
            chatUrl: job.chatUrl,
            onChunk: (chunk) => {
              io.emit('job:chunk', { id: job.id, chunk });
              jobEvents.emit(`chunk:${job.id}`, chunk);
            }
          }),
          timeoutPromise
        ]);

        queue.complete(job.id, responsePayload);
        io.emit('job:update', queue.getJob(job.id));
        io.emit('job:done', { id: job.id, response: responsePayload.text });
        jobEvents.emit(`done:${job.id}`, responsePayload.text);

      } catch (err) {
        console.error(`Job ${job.id} failed:`, err.message);
        queue.fail(job.id, err.message);
        io.emit('job:update', queue.getJob(job.id));
        io.emit('job:error', { id: job.id, error: err.message });
        jobEvents.emit(`error:${job.id}`, err.message);
      }

      if (queue.hasPending()) {
        await sleep(2000);
      }
    }

    isRunning = false;
  }

  return { processQueue, isProcessing: () => isRunning };
}
