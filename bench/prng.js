/**
 * Seeded deterministic PRNG (Mulberry32) and sampling helpers for stochastic agents.
 */

export function createRng(seed = 1) {
  let state = (Number(seed) >>> 0) || 1;
  return function nextRandom() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function deriveSeed(baseSeed, ...parts) {
  let hash = (Number(baseSeed) >>> 0) ^ 0x9e3779b9;
  for (const part of parts) {
    const str = String(part);
    for (let i = 0; i < str.length; i++) {
      hash = Math.imul(hash ^ str.charCodeAt(i), 0x85ebca6b) >>> 0;
      hash = ((hash << 13) | (hash >>> 19)) >>> 0;
    }
  }
  return hash || 1;
}

export function pickRandom(rng, items) {
  if (!items || items.length === 0) return null;
  const idx = Math.floor(rng() * items.length);
  return items[idx];
}

export function sampleSoftmax(rng, items, scores, temperature = 1) {
  if (!items || items.length === 0) return null;
  if (items.length === 1) return items[0];

  const temp = Number(temperature);
  if (!Number.isFinite(temp) || temp <= 0) {
    let bestScore = -Infinity;
    let bestItems = [];
    for (let i = 0; i < items.length; i++) {
      const s = scores[i];
      if (s > bestScore) {
        bestScore = s;
        bestItems = [items[i]];
      } else if (s === bestScore) {
        bestItems.push(items[i]);
      }
    }
    return pickRandom(rng, bestItems);
  }

  let maxScaled = -Infinity;
  const scaled = new Array(items.length);
  for (let i = 0; i < items.length; i++) {
    const val = scores[i] / temp;
    scaled[i] = val;
    if (val > maxScaled) maxScaled = val;
  }

  let sum = 0;
  const weights = new Array(items.length);
  for (let i = 0; i < items.length; i++) {
    const w = Math.exp(scaled[i] - maxScaled);
    weights[i] = w;
    sum += w;
  }

  if (!Number.isFinite(sum) || sum <= 0) {
    return pickRandom(rng, items);
  }

  let threshold = rng() * sum;
  for (let i = 0; i < items.length; i++) {
    threshold -= weights[i];
    if (threshold <= 0) return items[i];
  }
  return items[items.length - 1];
}
