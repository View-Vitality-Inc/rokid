/**
 * Ring buffers + eased adaptive Y-range for session BPM / HRV graphs.
 * Pure JS — no canvas; page draws via AIUI Canvas.
 */

/** Visible X window (ms) of scrolling history. */
export const GRAPH_VISIBLE_MS = 60_000;

/** Default ease factor per render tick toward target Y range (0–1). */
export const Y_EASE = 0.12;

/** Minimum Y span so flat series still show shape. */
export const MIN_Y_SPAN_BPM = 8;
export const MIN_Y_SPAN_HRV = 6;

/**
 * @typedef {{ t: number, v: number }} SeriesPoint
 */

/**
 * Fixed-capacity time series (oldest dropped when over maxLen or outside retainMs).
 */
export class TimeSeriesBuffer {
  /**
   * @param {{ maxLen?: number, retainMs?: number }} [opts]
   */
  constructor(opts = {}) {
    this.maxLen = opts.maxLen ?? 180;
    this.retainMs = opts.retainMs ?? GRAPH_VISIBLE_MS * 2;
    /** @type {SeriesPoint[]} */
    this.points = [];
  }

  /**
   * Push a sample. Skips non-finite values (holds last drawn point by omission).
   * @param {number} t
   * @param {number|null|undefined} v
   */
  push(t, v) {
    if (!Number.isFinite(t) || !Number.isFinite(v)) return false;
    this.points.push({ t, v: Number(v) });
    this._trim(t);
    return true;
  }

  /** @param {number} now */
  _trim(now) {
    const cutoff = now - this.retainMs;
    while (this.points.length && this.points[0].t < cutoff) {
      this.points.shift();
    }
    while (this.points.length > this.maxLen) {
      this.points.shift();
    }
  }

  /**
   * Points inside [now - visibleMs, now].
   * @param {number} now
   * @param {number} [visibleMs]
   * @returns {SeriesPoint[]}
   */
  window(now, visibleMs = GRAPH_VISIBLE_MS) {
    const cutoff = now - visibleMs;
    return this.points.filter((p) => p.t >= cutoff && p.t <= now);
  }

  clear() {
    this.points = [];
  }
}

/**
 * Adaptive Y-range with exponential easing (no instant jumps).
 */
export class EasedYRange {
  /**
   * @param {{
   *   minSpan?: number,
   *   padFrac?: number,
   *   ease?: number,
   *   initialMin?: number,
   *   initialMax?: number,
   * }} [opts]
   */
  constructor(opts = {}) {
    this.minSpan = opts.minSpan ?? 8;
    this.padFrac = opts.padFrac ?? 0.15;
    this.ease = opts.ease ?? Y_EASE;
    this.min = opts.initialMin ?? 0;
    this.max = opts.initialMax ?? this.minSpan;
    this._ready = false;
  }

  /**
   * Target range from visible points, then ease current min/max toward it.
   * @param {SeriesPoint[]} pts
   * @returns {{ min: number, max: number }}
   */
  update(pts) {
    if (!pts.length) {
      return { min: this.min, max: this.max };
    }
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of pts) {
      if (p.v < lo) lo = p.v;
      if (p.v > hi) hi = p.v;
    }
    let span = hi - lo;
    if (span < this.minSpan) {
      const mid = (hi + lo) / 2;
      lo = mid - this.minSpan / 2;
      hi = mid + this.minSpan / 2;
      span = this.minSpan;
    }
    const pad = span * this.padFrac;
    const tMin = lo - pad;
    const tMax = hi + pad;

    if (!this._ready) {
      this.min = tMin;
      this.max = tMax;
      this._ready = true;
      return { min: this.min, max: this.max };
    }

    this.min += (tMin - this.min) * this.ease;
    this.max += (tMax - this.max) * this.ease;
    if (this.max - this.min < this.minSpan) {
      const mid = (this.min + this.max) / 2;
      this.min = mid - this.minSpan / 2;
      this.max = mid + this.minSpan / 2;
    }
    return { min: this.min, max: this.max };
  }

  reset(initialMin, initialMax) {
    this._ready = false;
    if (Number.isFinite(initialMin) && Number.isFinite(initialMax)) {
      this.min = initialMin;
      this.max = initialMax;
    }
  }

  /**
   * Mark range ready at a known band so the first real points ease in
   * (no snap jump when HRV leaves the establishing / flat state).
   * @param {number} min
   * @param {number} max
   */
  prime(min, max) {
    if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return;
    this.min = min;
    this.max = max;
    this._ready = true;
  }
}

/**
 * Dual BPM + HRV series state for the session page.
 */
export class SessionGraphModel {
  /**
   * @param {{
   *   visibleMs?: number,
   *   bpmMinSpan?: number,
   *   hrvMinSpan?: number,
   * }} [opts]
   */
  constructor(opts = {}) {
    this.visibleMs = opts.visibleMs ?? GRAPH_VISIBLE_MS;
    this.bpm = new TimeSeriesBuffer();
    this.hrv = new TimeSeriesBuffer();
    this.bpmY = new EasedYRange({
      minSpan: opts.bpmMinSpan ?? MIN_Y_SPAN_BPM,
      initialMin: 60,
      initialMax: 80,
    });
    this.hrvY = new EasedYRange({
      minSpan: opts.hrvMinSpan ?? MIN_Y_SPAN_HRV,
      initialMin: 20,
      initialMax: 40,
    });
    /** True until first valid RMSSD — keep HRV series flat. */
    this.hrvEstablishing = true;
    /** Debounce: last accepted sample timestamps to avoid double-push from ui tick + onSample. */
    this._lastBpmT = null;
    this._lastHrvT = null;
    // Prime HRV Y so first plotted RMSSD eases in (no axis snap).
    this.hrvY.prime(20, 40);
  }

  /**
   * While establishing, HRV stays flat (no points). Cleared when first valid RMSSD arrives.
   * @param {boolean} establishing
   */
  setHrvEstablishing(establishing) {
    const next = Boolean(establishing);
    if (next && !this.hrvEstablishing) {
      this.hrv.clear();
      this._lastHrvT = null;
      this.hrvY.prime(20, 40);
    }
    this.hrvEstablishing = next;
  }

  /**
   * Ingest orchestrator snapshot fields.
   * @param {{ t?: number, hrBpm?: number|null, rmssd?: number|null, hrvEstablishing?: boolean }} snap
   * @param {number} [now]
   */
  ingest(snap, now = Date.now()) {
    if (typeof snap?.hrvEstablishing === 'boolean') {
      this.setHrvEstablishing(snap.hrvEstablishing);
    }
    const t = Number.isFinite(snap?.t) ? snap.t : now;
    if (snap?.hrBpm != null && Number.isFinite(snap.hrBpm)) {
      if (this._lastBpmT == null || t > this._lastBpmT) {
        this.bpm.push(t, snap.hrBpm);
        this._lastBpmT = t;
      }
    }
    // HRV UI series = RMSSD under the hood — skipped while establishing baseline.
    if (
      !this.hrvEstablishing &&
      snap?.rmssd != null &&
      Number.isFinite(snap.rmssd)
    ) {
      if (this._lastHrvT == null || t > this._lastHrvT) {
        this.hrv.push(t, snap.rmssd);
        this._lastHrvT = t;
      }
    }
  }

  /**
   * @param {number} now
   */
  frame(now = Date.now()) {
    // Include latest sample time so points aren't clipped if sample.t ≥ wall clock.
    const tip = Math.max(now, this._lastBpmT || 0, this._lastHrvT || 0);
    const bpmPts = this.bpm.window(tip, this.visibleMs);
    const hrvPts = this.hrvEstablishing
      ? []
      : this.hrv.window(tip, this.visibleMs);
    return {
      now: tip,
      visibleMs: this.visibleMs,
      hrvEstablishing: this.hrvEstablishing,
      bpm: { points: bpmPts, y: this.bpmY.update(bpmPts) },
      hrv: { points: hrvPts, y: this.hrvY.update(hrvPts) },
    };
  }

  /**
   * Full-session series for summary page (absolute timestamps).
   * @returns {{ bpm: { t: number, v: number }[], hrv: { t: number, v: number }[], t0: number|null, t1: number|null }}
   */
  exportSeries() {
    const bpm = this.bpm.points.slice();
    const hrv = this.hrv.points.slice();
    let t0 = null;
    let t1 = null;
    for (const p of bpm.concat(hrv)) {
      if (t0 == null || p.t < t0) t0 = p.t;
      if (t1 == null || p.t > t1) t1 = p.t;
    }
    return { bpm, hrv, t0, t1 };
  }

  clear() {
    this.bpm.clear();
    this.hrv.clear();
    this.bpmY.reset(60, 80);
    this.hrvY.reset(20, 40);
    this.hrvY.prime(20, 40);
    this.hrvEstablishing = true;
    this._lastBpmT = null;
    this._lastHrvT = null;
  }
}

/**
 * Instant Y span for a static full-session chart (no easing).
 * @param {SeriesPoint[]} pts
 * @param {number} [minSpan]
 * @returns {{ min: number, max: number }}
 */
export function staticYRange(pts, minSpan = MIN_Y_SPAN_HRV) {
  if (!pts || !pts.length) {
    return { min: 0, max: minSpan };
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of pts) {
    if (!Number.isFinite(p.v)) continue;
    if (p.v < lo) lo = p.v;
    if (p.v > hi) hi = p.v;
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    return { min: 0, max: minSpan };
  }
  let span = hi - lo;
  if (span < minSpan) {
    const mid = (hi + lo) / 2;
    lo = mid - minSpan / 2;
    hi = mid + minSpan / 2;
    span = minSpan;
  }
  const pad = span * 0.12;
  return { min: lo - pad, max: hi + pad };
}

/**
 * Map a time/value into canvas pixel coords (origin top-left).
 * @param {SeriesPoint} p
 * @param {{ now: number, visibleMs: number, yMin: number, yMax: number, w: number, h: number, padL?: number, padR?: number, padT?: number, padB?: number }} layout
 */
export function pointToPixel(p, layout) {
  const padL = layout.padL ?? 2;
  const padR = layout.padR ?? 2;
  const padT = layout.padT ?? 2;
  const padB = layout.padB ?? 2;
  const iw = Math.max(1, layout.w - padL - padR);
  const ih = Math.max(1, layout.h - padT - padB);
  const t0 = layout.now - layout.visibleMs;
  const xNorm = (p.t - t0) / layout.visibleMs;
  const ySpan = layout.yMax - layout.yMin || 1;
  const yNorm = (p.v - layout.yMin) / ySpan;
  return {
    x: padL + xNorm * iw,
    y: padT + (1 - yNorm) * ih,
  };
}
