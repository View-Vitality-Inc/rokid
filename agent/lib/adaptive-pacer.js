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
