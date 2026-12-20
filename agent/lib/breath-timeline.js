/**
 * Breath timeline: phase state is a pure function of clock time.
 *
 * Segments are absolute timestamps for INHALE / HOLD_IN / EXHALE / HOLD_OUT.
 * Rate changes queue until the next inhale start — never mid-breath.
 *
 * Wellness and guided breathing only. Not a medical device.
 */

export const BreathPhase = Object.freeze({
  INHALE: 'INHALE',
  HOLD_IN: 'HOLD_IN',
  EXHALE: 'EXHALE',
  HOLD_OUT: 'HOLD_OUT',
});

/** Minimum future coverage, in cycles, from the query time. */
export const LOOKAHEAD_CYCLES = 2;

const TIME_EPS_MS = 1e-6;

/**
 * Session clock in milliseconds.
 *
 * Uses AudioContext.currentTime while a context is running, mapped onto the
 * performance.now() origin so a later audio start does not jump the schedule.
 * Otherwise uses performance.now(). Never accumulates dt.
 *
 * Inject `now` in tests / headless replay.
 *
 * @param {{
 *   now?: () => number,
 *   audioContext?: { state?: string, currentTime?: number } | null,
 *   getAudioContext?: () => { state?: string, currentTime?: number } | null,
 * }} [opts]
 */
export function createBreathClock(opts = {}) {
  if (typeof opts.now === 'function') {
    return {
      now: opts.now,
      source: () => 'injected',
    };
  }

  /** @type {{ perfMs: number, audioSec: number } | null} */
  let audioOrigin = null;

  function readContext() {
    try {
      if (typeof opts.getAudioContext === 'function') {
        return opts.getAudioContext();
      }
      return opts.audioContext || null;
    } catch {
      return null;
    }
  }

  function perfNow() {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }

  function audioRunning(ctx) {
    try {
      return Boolean(
        ctx &&
          ctx.state === 'running' &&
          typeof ctx.currentTime === 'number' &&
          Number.isFinite(ctx.currentTime),
      );
    } catch {
      return false;
    }
  }

  return {
    now() {
      const ctx = readContext();
      if (audioRunning(ctx)) {
        const perf = perfNow();
        if (!audioOrigin) {
          audioOrigin = { perfMs: perf, audioSec: ctx.currentTime };
        }
        return audioOrigin.perfMs + (ctx.currentTime - audioOrigin.audioSec) * 1000;
      }
      audioOrigin = null;
      return perfNow();
    },
    source() {
      return audioRunning(readContext()) ? 'audio' : 'performance';
    },
  };
}

/**
 * Cosine ease in [0,1] → [0,1]. Radius uses this inside each phase so holds
 * stay still and inhale/exhale finish at the phase boundary.
 * @param {number} progress
 */
export function cosineEase(progress) {
  const p = Math.min(1, Math.max(0, Number(progress) || 0));
  return 0.5 * (1 - Math.cos(p * Math.PI));
}

/**
 * HUD label for a timeline phase. Box holds both display as HOLD.
 * @param {string} phase
 */
export function labelForBreathPhase(phase) {
  if (phase === BreathPhase.HOLD_IN || phase === BreathPhase.HOLD_OUT) {
    return 'HOLD';
  }
  return phase || '';
}

/**
 * Box HUD phase length as a whole-second string. Timeline subtraction on a
 * float session clock can yield 3.999999999999999 for a 4 s phase.
 * @param {unknown} value
 * @returns {string}
 */
export function formatBoxPhaseSeconds(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0';
  return String(Math.round(n));
}

/**
 * @typedef {{
 *   phase: string,
 *   start: number,
 *   end: number,
 *   cycleIndex: number,
 *   rateBpm: number,
 * }} BreathSegment
 */

/**
 * Absolute-timestamp breath schedule with lookahead.
 *
 * `generator` is an AdaptivePacer or BoxPacer that implements generateCycle()
 * and cycleSecondsAt().
 */
export class BreathTimeline {
  /**
   * @param {{
   *   generator: {
   *     generateCycle: (startMs: number, cycleIndex: number, rateBpm: number) => BreathSegment[],
   *     cycleSecondsAt?: (rateBpm?: number) => number,
   *     cycleSeconds?: () => number,
   *   },
   *   rateBpm: number,
   *   lookaheadCycles?: number,
   * }} opts
   */
  constructor(opts) {
    this.generator = opts.generator;
    this.rateBpm = opts.rateBpm;
    this.lookaheadCycles = Math.max(LOOKAHEAD_CYCLES, opts.lookaheadCycles ?? LOOKAHEAD_CYCLES);
    /** @type {BreathSegment[]} */
    this.segments = [];
    this.startMs = null;
    this.pendingRateBpm = null;
    this._nextCycleStart = null;
    this._nextCycleIndex = 0;
  }

  /**
   * Begin the schedule at absolute time `t0` (same units as the session clock).
   * @param {number} t0
   */
  start(t0) {
    this.startMs = t0;
    this.segments = [];
    this.pendingRateBpm = null;
    this._nextCycleStart = t0;
    this._nextCycleIndex = 0;
    this.ensureLookahead(t0);
  }

  /**
   * Queue a cadence change. It applies at the next inhale start at or after
   * `decidedAt`. The current breath keeps its length and rate.
   * @param {number} rateBpm
   * @param {number} decidedAt
   */
  queueRate(rateBpm, decidedAt) {
    if (!Number.isFinite(rateBpm) || rateBpm <= 0) return;
    if (this.startMs == null) {
      this.rateBpm = rateBpm;
      return;
    }
    this.ensureLookahead(decidedAt);
    const applyAt = this._nextInhaleStartAtOrAfter(decidedAt);
    const scheduled = this.at(applyAt).rateBpm;
    if (rateBpm === scheduled) return;
    this.pendingRateBpm = rateBpm;
    this._rebuildFromNextInhale(decidedAt);
  }

  /**
   * Extend the schedule so it covers at least `lookaheadCycles` past `t`.
   * @param {number} t
   */
  ensureLookahead(t) {
    if (this.startMs == null) return;
    const target = Number.isFinite(t) ? Math.max(t, this.startMs) : this.startMs;
    const horizon = target + this.lookaheadCycles * this._cycleMs(this.rateBpm);
    let guard = 0;
    while (this._coverageEnd() < horizon - TIME_EPS_MS && guard < 20000) {
      this._appendCycle();
      guard += 1;
    }
  }

  /**
   * Breath state at absolute time `t`.
   * @param {number} t
   * @returns {{
   *   phase: string,
   *   progress: number,
   *   secondsLeft: number,
   *   cycleIndex: number,
   *   rateBpm: number,
   * }}
   */
  at(t) {
    if (this.startMs == null) {
      return {
        phase: BreathPhase.INHALE,
        progress: 0,
        secondsLeft: 0,
        cycleIndex: 0,
        rateBpm: this.rateBpm,
      };
    }
    const queryT = Number.isFinite(t) ? t : this.startMs;
    const clamped = queryT < this.startMs ? this.startMs : queryT;
    this.ensureLookahead(clamped);
    const seg = this._findSegment(clamped);
    const dur = Math.max(TIME_EPS_MS, seg.end - seg.start);
    const elapsed = Math.min(dur, Math.max(0, clamped - seg.start));
    return {
      phase: seg.phase,
      progress: elapsed / dur,
      secondsLeft: Math.max(0, (seg.end - clamped) / 1000),
      cycleIndex: seg.cycleIndex,
      rateBpm: seg.rateBpm,
    };
  }

  /**
   * Position in [0,1) within the cycle that contains `t`.
   * Used by the mock RSA source, which still reads a cycle fraction.
   * @param {number} t
   */
  phaseFraction(t) {
    const state = this.at(t);
    const cycle = this._cycleBounds(state.cycleIndex);
    if (!cycle) return 0;
    const span = Math.max(TIME_EPS_MS, cycle.end - cycle.start);
    const queryT = Number.isFinite(t) ? t : cycle.start;
    const frac = (Math.max(cycle.start, queryT) - cycle.start) / span;
    return Math.min(0.999999999, Math.max(0, frac));
  }

  /**
   * Durations of the cycle that contains `t`, in seconds.
   * @param {number} t
   */
  cycleTiming(t) {
    const state = this.at(t);
    const segs = this.segments.filter((s) => s.cycleIndex === state.cycleIndex);
    const dur = (phase) => {
      const seg = segs.find((s) => s.phase === phase);
      // Round to the nearest millisecond so a 4000 ms box phase stays 4, not
      // 3.999999999999999 from float clock subtraction.
      return seg ? Math.round(seg.end - seg.start) / 1000 : 0;
    };
    return {
      inhaleS: dur(BreathPhase.INHALE),
      holdInS: dur(BreathPhase.HOLD_IN),
      exhaleS: dur(BreathPhase.EXHALE),
      holdOutS: dur(BreathPhase.HOLD_OUT),
      rateBpm: state.rateBpm,
      cycleIndex: state.cycleIndex,
    };
  }

  _cycleMs(rateBpm) {
    if (typeof this.generator.cycleSecondsAt === 'function') {
      const sec = this.generator.cycleSecondsAt(rateBpm);
      if (sec > 0 && Number.isFinite(sec)) return sec * 1000;
    }
    if (typeof this.generator.cycleSeconds === 'function') {
      const sec = this.generator.cycleSeconds();
      if (sec > 0 && Number.isFinite(sec)) return sec * 1000;
    }
    const rate = rateBpm > 0 ? rateBpm : 6;
    return (60 / rate) * 1000;
  }

  _coverageEnd() {
    if (!this.segments.length) return this.startMs ?? 0;
    return this.segments[this.segments.length - 1].end;
  }

  _appendCycle() {
    const segs = this.generator.generateCycle(
      this._nextCycleStart,
      this._nextCycleIndex,
      this.rateBpm,
    );
    if (!segs || !segs.length) {
      throw new Error('breath timeline generator produced an empty cycle');
    }
    for (const seg of segs) {
      this.segments.push(seg);
    }
    this._nextCycleStart = segs[segs.length - 1].end;
    this._nextCycleIndex += 1;
  }

  /**
   * Next inhale start at or after `t`. Generates lookahead if needed.
   * @param {number} t
   */
  _nextInhaleStartAtOrAfter(t) {
    this.ensureLookahead(t);
    for (const seg of this.segments) {
      if (seg.phase === BreathPhase.INHALE && seg.start >= t - TIME_EPS_MS) {
        return seg.start;
      }
    }
    let guard = 0;
    while (guard < 20000) {
      this._appendCycle();
      const lastInhale = [...this.segments]
        .reverse()
        .find((s) => s.phase === BreathPhase.INHALE);
      if (lastInhale && lastInhale.start >= t - TIME_EPS_MS) {
        return lastInhale.start;
      }
      guard += 1;
    }
    return this._nextCycleStart;
  }

  /**
   * Drop segments from the next inhale and regenerate at the pending rate.
   * The in-progress breath is left untouched.
   * @param {number} decidedAt
   */
  _rebuildFromNextInhale(decidedAt) {
    if (this.pendingRateBpm == null) return;
    const applyAt = this._nextInhaleStartAtOrAfter(decidedAt);
    this.segments = this.segments.filter((s) => s.start < applyAt - TIME_EPS_MS);
    if (this.segments.length) {
      const last = this.segments[this.segments.length - 1];
      this._nextCycleStart = last.end;
      this._nextCycleIndex = last.cycleIndex + 1;
    } else {
      this._nextCycleStart = this.startMs;
      this._nextCycleIndex = 0;
    }
    this.rateBpm = this.pendingRateBpm;
    this.pendingRateBpm = null;
    this.ensureLookahead(decidedAt);
  }

  /**
   * @param {number} t
   * @returns {BreathSegment}
   */
  _findSegment(t) {
    const segs = this.segments;
    if (!segs.length) {
      this.ensureLookahead(t);
    }
    // Half-open [start, end): a boundary belongs to the next phase.
    let lo = 0;
    let hi = segs.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const seg = segs[mid];
      if (t < seg.start) hi = mid - 1;
      else if (t >= seg.end) lo = mid + 1;
      else return seg;
    }
    if (t < segs[0].start) return segs[0];
    // Past the last generated end: extend, then take the new last-or-covering segment.
    this.ensureLookahead(t + this._cycleMs(this.rateBpm));
    for (const seg of this.segments) {
      if (t >= seg.start && t < seg.end) return seg;
    }
    return this.segments[this.segments.length - 1];
  }

  /**
   * @param {number} cycleIndex
   * @returns {{ start: number, end: number } | null}
   */
  _cycleBounds(cycleIndex) {
    let start = null;
    let end = null;
    for (const seg of this.segments) {
      if (seg.cycleIndex !== cycleIndex) continue;
      if (start == null) start = seg.start;
      end = seg.end;
    }
    if (start == null || end == null) return null;
    return { start, end };
  }
}
