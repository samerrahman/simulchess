// Asks the bot worker for a move. Falls back to the main thread if workers are unavailable.
import { chooseBotMove } from './botEngine.js';

let worker = null;
let nextId = 0;
const pending = new Map();

function getWorker() {
  if (worker || typeof Worker === 'undefined') return worker;
  try {
    worker = new Worker(new URL('./botWorker.js', import.meta.url), { type: 'module' });
  } catch {
    worker = null;
    return null;
  }
  worker.onmessage = (e) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.error) p.reject(new Error(e.data.error));
    else p.resolve(e.data.move);
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(e);
    pending.clear();
    worker = null;
  };
  return worker;
}

export function requestBotMove(args) {
  const w = getWorker();
  if (!w) return Promise.resolve().then(() => chooseBotMove(args));
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    w.postMessage({ id, ...args });
  });
}
