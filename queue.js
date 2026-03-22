import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import os from 'os';

const JOBS_FILE = path.join(os.homedir(), '.llm-proxy', 'jobs.json');

export class PromptQueue {
  constructor() {
    this.jobs = new Map();
    this.order = []; // maintains insertion order
    this._load();
  }

  _load() {
    try {
      if (fs.existsSync(JOBS_FILE)) {
        const data = JSON.parse(fs.readFileSync(JOBS_FILE, 'utf8'));
        this.order = data.order || [];
        (data.jobs || []).forEach(j => {
          // If server crashed mid-run, revert 'running' to 'pending'
          if (j.status === 'running') j.status = 'pending';
          this.jobs.set(j.id, j);
        });
      }
    } catch (err) {
      console.error('Failed to load queue state:', err.message);
    }
  }

  _save() {
    try {
      const dir = path.dirname(JOBS_FILE);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(JOBS_FILE, JSON.stringify({
        order: this.order,
        jobs: Array.from(this.jobs.values())
      }, null, 2));
    } catch (err) {
      console.error('Failed to save queue state:', err.message);
    }
  }

  add({ prompt, newChat = true, chatUrl = null, baseHistory = [], label }) {
    const id = randomUUID().slice(0, 8);
    const job = {
      id,
      prompt,
      label: label || prompt.slice(0, 48) + (prompt.length > 48 ? '…' : ''),
      newChat,
      chatUrl,
      status: 'pending',
      response: null,
      history: baseHistory || [],
      error: null,
      createdAt: Date.now(),
      startedAt: null,
      completedAt: null,
    };
    this.jobs.set(id, job);
    this.order.push(id);
    this._save();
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
    this._save();
  }

  complete(id, { text, url, history }) {
    const job = this.jobs.get(id);
    if (!job) return;
    job.status = 'done';
    job.response = text;
    job.chatUrl = url || job.chatUrl;
    job.history = history || [];
    job.completedAt = Date.now();
    this._save();
  }

  fail(id, error) {
    const job = this.jobs.get(id);
    if (!job) return;
    job.status = 'error';
    job.error = error;
    job.completedAt = Date.now();
    this._save();
  }

  cancel(id) {
    const job = this.jobs.get(id);
    if (!job || job.status !== 'pending') return;
    job.status = 'cancelled';
    this._save();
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
    this._save();
  }
}
