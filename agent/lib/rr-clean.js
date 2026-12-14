import { RR_JUMP_FRAC, RR_MAX_MS, RR_MIN_MS } from './constants.js';

/**
 * Clean a batch of RR intervals (ms).
 * @param {number[]} rrMs
 * @param {{ prevClean?: number|null, minMs?: number, maxMs?: number, jumpFrac?: number }} [opts]
 * @returns {{ cleaned: number[], dropped: { value: number, reason: string }[] }}
 */
export function cleanRrIntervals(rrMs, opts = {}) {
  const minMs = opts.minMs ?? RR_MIN_MS;
  const maxMs = opts.maxMs ?? RR_MAX_MS;
  const jumpFrac = opts.jumpFrac ?? RR_JUMP_FRAC;
  let prev = opts.prevClean ?? null;

  const cleaned = [];
  const dropped = [];

  for (const raw of rrMs) {
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) {
      dropped.push({ value, reason: 'non_positive' });
      continue;
    }
    if (value < minMs || value > maxMs) {
      dropped.push({ value, reason: 'out_of_range' });
      continue;
    }
    if (prev != null && jumpFrac > 0) {
      const jump = Math.abs(value - prev) / prev;
      if (jump > jumpFrac) {
        dropped.push({ value, reason: 'jump' });
        continue;
      }
    }
    cleaned.push(value);
    prev = value;
  }

  return { cleaned, dropped };
}

/**
 * Ring buffer of cleaned RR with optional time stamps for windowing.
 */
export class RrBuffer {
  /**
   * @param {{ windowMs?: number, maxLen?: number }} [opts]
   */
  constructor(opts = {}) {
    this.windowMs = opts.windowMs ?? 45_000;
    this.maxLen = opts.maxLen ?? 64;
    /** @type {{ t: number, rrMs: number }[]} */
    this.items = [];
    this.lastClean = null;
  }

  /**
   * @param {number} t
   * @param {number[]} rrMs
   * @param {object} [cleanOpts]
   */
  push(t, rrMs, cleanOpts = {}) {
    const { cleaned, dropped } = cleanRrIntervals(rrMs, {
      ...cleanOpts,
      prevClean: this.lastClean,
    });
    for (const rr of cleaned) {
      this.items.push({ t, rrMs: rr });
      this.lastClean = rr;
    }
    this._trim(t);
    return { cleaned, dropped };
  }

  _trim(now) {
    const cutoff = now - this.windowMs;
    while (this.items.length && this.items[0].t < cutoff) {
      this.items.shift();
    }
    while (this.items.length > this.maxLen) {
      this.items.shift();
    }
  }

  /** @returns {number[]} */
  values() {
    return this.items.map((i) => i.rrMs);
  }

  clear() {
    this.items = [];
    this.lastClean = null;
  }
}
