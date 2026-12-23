// Runs the bot off the main thread: the hard bot can take a second or more per move.
import { chooseBotMove } from './botEngine.js';

self.onmessage = (e) => {
  const { id, ...args } = e.data;
  try {
    self.postMessage({ id, move: chooseBotMove(args) });
  } catch (err) {
    self.postMessage({ id, error: String(err?.message || err) });
  }
};
