import { randomUUID } from 'crypto';

export class PromptQueue {
  constructor() {
    this.jobs = new Map();
    this.order = []; // maintains insertion order
  }

  add({ prompt, newChat = true, label }) {
    const id = randomUUID().slice(0, 8);
    const job = {
      id,
      prompt,
      label: label || prompt.slice(0, 48) + (prompt.length > 48 ? '…' : ''),
      newChat,
      status: 'pending',
      response: null,
      error: null,
      createdAt: Date.now(),
      startedAt: null,
      completedAt: null,
    };
    this.jobs.set(id, job);
    this.order.push(id);
    return job;
  }

  getJob(id) {
    return this.jobs.get(id) || null;
  }

  next() {
    const id = this.order.find(id => this.jobs.get(id)?.status === 'pending');
    return id ? this.jobs.get(id) : null;
  }

  setStatus(id, status) {
    const job = this.jobs.get(id);
    if (!job) return;
    job.status = status;
    if (status === 'running') job.startedAt = Date.now();
  }

  complete(id, response) {
    const job = this.jobs.get(id);
    if (!job) return;
    job.status = 'done';
    job.response = response;
    job.completedAt = Date.now();
  }

  fail(id, error) {
    const job = this.jobs.get(id);
    if (!job) return;
    job.status = 'error';
    job.error = error;
    job.completedAt = Date.now();
  }

  cancel(id) {
    const job = this.jobs.get(id);
    if (!job || job.status !== 'pending') return;
    job.status = 'cancelled';
  }

  hasPending() {
    return this.order.some(id => this.jobs.get(id)?.status === 'pending');
  }

  pendingCount() {
    return this.order.filter(id => this.jobs.get(id)?.status === 'pending').length;
  }

  all() {
    return this.order.map(id => this.jobs.get(id)).filter(Boolean);
  }

  clearCompleted() {
    const toRemove = this.order.filter(id => {
      const s = this.jobs.get(id)?.status;
      return s === 'done' || s === 'cancelled';
    });
    toRemove.forEach(id => {
      this.jobs.delete(id);
      this.order = this.order.filter(i => i !== id);
    });
  }
}
