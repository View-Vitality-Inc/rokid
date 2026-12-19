import {
  ADAPT_MAX_BPM,
  ADAPT_MIN_BPM,
  ADAPT_STEP_BPM,
  DEFAULT_INHALE_FRACTION,
  DEFAULT_RATE_BPM,
  NON_RISING_TICKS_BEFORE_SLOW,
} from './constants.js';

/**
 * Deterministic adaptive pacer with explainable reason codes.
 */
export class AdaptivePacer {
  /**
   * @param {{
   *   rateBpm?: number,
   *   inhaleFraction?: number,
   *   minBpm?: number,
   *   maxBpm?: number,
   *   stepBpm?: number,
   *   nonRisingTicksBeforeSlow?: number,
   * }} [opts]
   */
  constructor(opts = {}) {
    this.rateBpm = opts.rateBpm ?? DEFAULT_RATE_BPM;
    this.inhaleFraction = opts.inhaleFraction ?? DEFAULT_INHALE_FRACTION;
    this.minBpm = opts.minBpm ?? ADAPT_MIN_BPM;
    this.maxBpm = opts.maxBpm ?? ADAPT_MAX_BPM;
    this.stepBpm = opts.stepBpm ?? ADAPT_STEP_BPM;
    this.nonRisingTicksBeforeSlow =
      opts.nonRisingTicksBeforeSlow ?? NON_RISING_TICKS_BEFORE_SLOW;

    this.phase = 0;
    this.lastReason = 'HOLD';
    /** @type {{ t: number, from: number, to: number, reason: string, hr: number|null, rmssd: number|null }[]} */
    this.log = [];
    this._nonRisingStreak = 0;
    this._lastRmssd = null;
  }

  reset(rateBpm = DEFAULT_RATE_BPM) {
    this.rateBpm = clampRate(rateBpm, this.minBpm, this.maxBpm, this.stepBpm);
    this.phase = 0;
    this.lastReason = 'HOLD';
    this.log = [];
    this._nonRisingStreak = 0;
    this._lastRmssd = null;
  }

  /** Cycle length in seconds for current rate. */
  cycleSeconds() {
    return 60 / this.rateBpm;
  }

  inhaleSeconds() {
    return this.cycleSeconds() * this.inhaleFraction;
  }

  exhaleSeconds() {
    return this.cycleSeconds() * (1 - this.inhaleFraction);
  }

  /**
   * Advance phase by dt seconds. Returns phase in [0,1) and breath label.
   * @param {number} dtSec
   */
  tick(dtSec) {
    if (!(dtSec > 0) || !Number.isFinite(dtSec)) {
      return this.snapshot();
    }
    const period = this.cycleSeconds();
    this.phase = (this.phase + dtSec / period) % 1;
    return this.snapshot();
  }

  snapshot() {
    const inhaling = this.phase < this.inhaleFraction;
    return {
      phase: this.phase,
      rateBpm: this.rateBpm,
      label: inhaling ? 'INHALE' : 'EXHALE',
      inhaling,
      inhaleS: this.inhaleSeconds(),
      exhaleS: this.exhaleSeconds(),
      lastReason: this.lastReason,
    };
  }

  /**
   * Cycle length in seconds at an arbitrary rate (timeline generation).
   * @param {number} [rateBpm]
   */
  cycleSecondsAt(rateBpm = this.rateBpm) {
    const rate = rateBpm > 0 ? rateBpm : this.rateBpm;
    return 60 / rate;
  }

  /**
   * Absolute-time segments for one adaptive cycle: INHALE then EXHALE.
   * Adaptive cadence has no holds; HOLD_* phases are omitted (zero length).
   * @param {number} startMs
   * @param {number} cycleIndex
   * @param {number} [rateBpm]
   * @returns {{ phase: string, start: number, end: number, cycleIndex: number, rateBpm: number }[]}
   */
  generateCycle(startMs, cycleIndex, rateBpm = this.rateBpm) {
    const rate = rateBpm > 0 ? rateBpm : this.rateBpm;
    const cycleMs = this.cycleSecondsAt(rate) * 1000;
    const inhaleMs = cycleMs * this.inhaleFraction;
    const inhaleEnd = startMs + inhaleMs;
    const cycleEnd = startMs + cycleMs;
    return [
      {
        phase: 'INHALE',
        start: startMs,
        end: inhaleEnd,
        cycleIndex,
        rateBpm: rate,
      },
      {
        phase: 'EXHALE',
        start: inhaleEnd,
        end: cycleEnd,
        cycleIndex,
        rateBpm: rate,
      },
    ];
  }

  /**
   * Apply adaptation rules on a fixed tick.
   * @param {{
   *   t: number,
   *   hrBpm: number|null,
   *   baselineHr: number|null,
   *   rmssd: number|null,
   *   baselineRmssd: number|null,
   *   userIntent?: 'slower'|'faster'|null,
   * }} metrics
   */
  adapt(metrics) {
    const from = this.rateBpm;
    let reason = 'HOLD';
    let delta = 0;

    if (metrics.userIntent === 'slower') {
      delta = -this.stepBpm;
      reason = 'USER_SLOWER';
    } else if (metrics.userIntent === 'faster') {
      delta = this.stepBpm;
      reason = 'USER_FASTER';
    } else {
      const hr = metrics.hrBpm;
      const baseHr = metrics.baselineHr;
      const rmssd = metrics.rmssd;
      const baseRmssd = metrics.baselineRmssd;

      const hrUp =
        hr != null && baseHr != null && hr - baseHr > 4;
      const hrvDown =
        rmssd != null &&
        baseRmssd != null &&
        rmssd < baseRmssd - 1;
      const hrvUp =
        rmssd != null &&
        baseRmssd != null &&
        rmssd > baseRmssd + 1;
      const hrStableOrDown =
        hr == null || baseHr == null || hr - baseHr <= 2;

      if (hrUp && hrvDown) {
        delta = -this.stepBpm;
        reason = 'HR_UP_HRV_DOWN';
      } else if (hrvUp && hrStableOrDown) {
        if (this.rateBpm > DEFAULT_RATE_BPM) {
          delta = -this.stepBpm;
          reason = 'HRV_IMPROVING';
        } else {
          reason = 'HRV_IMPROVING';
        }
      } else if (rmssd != null && this._lastRmssd != null) {
        // Approved rule: RMSSD not rising after N cycles → slow by 0.5
        if (rmssd <= this._lastRmssd + 0.5) {
          this._nonRisingStreak += 1;
        } else {
          this._nonRisingStreak = 0;
        }
        if (this._nonRisingStreak >= this.nonRisingTicksBeforeSlow) {
          delta = -this.stepBpm;
          reason = 'RMSSD_NOT_RISING';
          this._nonRisingStreak = 0;
        }
      }
    }

    if (metrics.rmssd != null) {
      this._lastRmssd = metrics.rmssd;
    }

    const to = clampRate(from + delta, this.minBpm, this.maxBpm, this.stepBpm);
    this.rateBpm = to;
    this.lastReason = reason;
    const entry = {
      t: metrics.t,
      from,
      to,
      reason,
      hr: metrics.hrBpm,
      rmssd: metrics.rmssd,
    };
    this.log.push(entry);
    return entry;
  }
}

/**
 * Fixed-cadence box-breathing pacer with four phases:
 * inhale → hold-in → exhale → hold-out.
 *
 * Unlike AdaptivePacer, the cadence does not change during the session —
 * box breathing is a fixed ratio by design, so adapt() is a no-op.
 * The phase field is a [0,1) position within one full cycle; the four
 * segment boundaries are computed from the per-phase durations.
 */
export class BoxPacer {
  /**
   * @param {{
   *   inhaleS: number,
   *   holdInS: number,
   *   exhaleS: number,
   *   holdOutS: number,
   * }} opts
   */
  constructor(opts) {
    this.inhaleS = opts.inhaleS;
    this.holdInS = opts.holdInS;
    this.exhaleS = opts.exhaleS;
    this.holdOutS = opts.holdOutS;
    /** @type {string|null} */
    this.id = opts.id ?? null;
    /** @type {number|null} */
    this.rounds = opts.rounds ?? null;

    this.phase = 0;
    this.lastReason = 'BOX';
    this.log = [];
  }

  reset() {
    this.phase = 0;
    this.lastReason = 'BOX';
    this.log = [];
  }

  /** Total cycle length in seconds. */
  cycleSeconds() {
    return this.inhaleS + this.holdInS + this.exhaleS + this.holdOutS;
  }

  /**
   * Guided breaths per minute for this fixed cycle (coach cadence).
   * Example: 4-4-4-4 → cycle 16s → 3.75 bpm. This is not a measured user
   * breath rate — the app has no breath sensor.
   * Exposed as a property so SessionOrchestrator can read `pacer.rateBpm`
   * the same way it does for AdaptivePacer (BoxPacer previously had none —
   * summary TTS crashed on `.toFixed` of undefined).
   */
  get rateBpm() {
    const cycle = this.cycleSeconds();
    return cycle > 0 ? 60 / cycle : 0;
  }

  inhaleSeconds() {
    return this.inhaleS;
  }

  exhaleSeconds() {
    return this.exhaleS;
  }

  /**
   * Advance phase by dt seconds.
   * @param {number} dtSec
   */
  tick(dtSec) {
    if (!(dtSec > 0) || !Number.isFinite(dtSec)) {
      return this.snapshot();
    }
    const period = this.cycleSeconds();
    if (period <= 0) return this.snapshot();
    this.phase = (this.phase + dtSec / period) % 1;
    return this.snapshot();
  }

  /**
   * Box cycle length is fixed; rate argument is ignored.
   * @param {number} [_rateBpm]
   */
  cycleSecondsAt(_rateBpm) {
    return this.cycleSeconds();
  }

  /**
   * Absolute-time segments for one box cycle.
   * Zero-length holds are omitted so the schedule stays contiguous.
   * @param {number} startMs
   * @param {number} cycleIndex
   * @param {number} [_rateBpm]
   * @returns {{ phase: string, start: number, end: number, cycleIndex: number, rateBpm: number }[]}
   */
  generateCycle(startMs, cycleIndex, _rateBpm) {
    const rate = this.rateBpm;
    const parts = [
      ['INHALE', this.inhaleS],
      ['HOLD_IN', this.holdInS],
      ['EXHALE', this.exhaleS],
      ['HOLD_OUT', this.holdOutS],
    ];
    const segs = [];
    let t = startMs;
    for (const [phase, durS] of parts) {
      if (!(durS > 0) || !Number.isFinite(durS)) continue;
      const end = t + durS * 1000;
      segs.push({
        phase,
        start: t,
        end,
        cycleIndex,
        rateBpm: rate,
      });
      t = end;
    }
    return segs;
  }

  snapshot() {
    const cycle = this.cycleSeconds();
    const b1 = this.inhaleS / cycle;
    const b2 = b1 + this.holdInS / cycle;
    const b3 = b2 + this.exhaleS / cycle;

    const p = this.phase;
    let label = 'HOLD';
    let inhaling = false;
    let holdingIn = false;
    let exhaling = false;
    let holdingOut = false;

    if (p < b1) {
      inhaling = true;
      label = 'INHALE';
    } else if (p < b2) {
      holdingIn = true;
      label = 'HOLD';
    } else if (p < b3) {
      exhaling = true;
      label = 'EXHALE';
    } else {
      holdingOut = true;
      label = 'HOLD';
    }

    return {
      phase: this.phase,
      rateBpm: 60 / cycle,
      label,
      inhaling,
      holdingIn,
      exhaling,
      holdingOut,
      inhaleS: this.inhaleS,
      exhaleS: this.exhaleS,
      holdInS: this.holdInS,
      holdOutS: this.holdOutS,
      lastReason: this.lastReason,
    };
  }

  /** No-op: box breathing is fixed cadence. */
  adapt() {
    return { reason: 'BOX_FIXED' };
  }
}

/**
 * @param {number} rate
 * @param {number} min
 * @param {number} max
 * @param {number} step
 */
export function clampRate(rate, min, max, step) {
  const clamped = Math.min(max, Math.max(min, rate));
  // Snap to step grid relative to min
  const steps = Math.round((clamped - min) / step);
  return Number((min + steps * step).toFixed(1));
}
