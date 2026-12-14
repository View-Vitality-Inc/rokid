import { RMSSD_MIN_PAIRS } from './constants.js';

/**
 * Compute RMSSD from cleaned RR intervals (ms).
 * @param {number[]} rrMs
 * @param {{ minPairs?: number }} [opts]
 * @returns {{ rmssd: number|null, lnRmssd: number|null, pairs: number }}
 */
export function computeRmssd(rrMs, opts = {}) {
  const minPairs = opts.minPairs ?? RMSSD_MIN_PAIRS;
  if (!Array.isArray(rrMs) || rrMs.length < 2) {
    return { rmssd: null, lnRmssd: null, pairs: 0 };
  }

  let sumSq = 0;
  let pairs = 0;
  for (let i = 1; i < rrMs.length; i++) {
    const a = rrMs[i - 1];
    const b = rrMs[i];
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const d = b - a;
    sumSq += d * d;
    pairs += 1;
  }

  if (pairs < minPairs) {
    return { rmssd: null, lnRmssd: null, pairs };
  }

  const rmssd = Math.sqrt(sumSq / pairs);
  const lnRmssd = rmssd > 0 ? Math.log(rmssd) : null;
  return { rmssd, lnRmssd, pairs };
}

/**
 * Simple trend vs baseline mean with deadband.
 * @param {number|null} current
 * @param {number|null} baseline
 * @param {number} [deadband]
 * @returns {'up'|'down'|'flat'|'unknown'}
 */
export function rmssdTrend(current, baseline, deadband = 1.0) {
  if (current == null || baseline == null || !Number.isFinite(current) || !Number.isFinite(baseline)) {
    return 'unknown';
  }
  const delta = current - baseline;
  if (delta > deadband) return 'up';
  if (delta < -deadband) return 'down';
  return 'flat';
}
