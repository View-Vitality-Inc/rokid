import {
  ADAPT_TICK_MS,
  BASELINE_MS,
  BASELINE_PACED,
  COOLDOWN_MS,
  DEFAULT_RATE_BPM,
  PACED_DEFAULT_MS,
  RR_WINDOW_MS,
} from './constants.js';
import { AdaptivePacer, BoxPacer } from './adaptive-pacer.js';
import { RrBuffer } from './rr-clean.js';
import { computeRmssd, rmssdTrend } from './hrv-rmssd.js';

export const SessionPhase = Object.freeze({
  IDLE: 'IDLE',
  CONNECTING: 'CONNECTING',
  BASELINE: 'BASELINE',
  PACED: 'PACED',
  COOLDOWN: 'COOLDOWN',
  SUMMARY: 'SUMMARY',
  ERROR: 'ERROR',
});

/**
 * Drives baseline → paced → summary with adaptation.
 * Pure timing: inject now/schedule for tests and CLI replay.
 */
export class SessionOrchestrator {
  /**
   * @param {{
   *   source: import('./mock-heart-rate-source.js').MockHeartRateSource,
   *   baselineMs?: number,
   *   pacedMs?: number,
   *   adaptTickMs?: number,
   *   cooldownMs?: number,
   *   now?: () => number,
   *   onUpdate?: (snapshot: object) => void,
   * }} opts
   */
  constructor(opts) {
    this.source = opts.source;
    this.baselineMs = opts.baselineMs ?? BASELINE_MS;
    this.adaptTickMs = opts.adaptTickMs ?? ADAPT_TICK_MS;
    this.cooldownMs = opts.cooldownMs ?? COOLDOWN_MS;
    this.now = opts.now || (() => Date.now());
    this.onUpdate = opts.onUpdate || (() => {});

    // Box-breathing protocol path: when a protocol is supplied, use a fixed
    // 4-phase BoxPacer and derive pacedMs from rounds × cycleSeconds.
    // Otherwise fall back to the existing adaptive pacer with default 240s.
    this.protocol = opts.protocol ?? null;
    if (this.protocol) {
      this.pacer = new BoxPacer(this.protocol);
      this.pacedMs = opts.pacedMs ?? (this.protocol.rounds
        ? this.protocol.rounds * this.pacer.cycleSeconds() * 1000
        : PACED_DEFAULT_MS);
    } else {
      this.pacer = new AdaptivePacer();
      this.pacedMs = opts.pacedMs ?? PACED_DEFAULT_MS;
    }
    this.rrBuffer = new RrBuffer({ windowMs: RR_WINDOW_MS });
    this.phase = SessionPhase.IDLE;
    this.phaseStartedAt = null;
    this.sessionStartedAt = null;
    this.lastSample = null;
    this.baselineHr = null;
    this.baselineRmssd = null;
    this._hrSum = 0;
    this._hrCount = 0;
    this._hrSampleCount = 0;
    this._baselineRmssdSamples = [];
    this._lastAdaptAt = null;
    this._lastTickAt = null;
    this._userIntent = null;
    this._unsubSample = null;
    this._unsubState = null;
    this._ended = false;
    this.summary = null;
  }

  async start() {
    this._resetMetrics();
    this.phase = SessionPhase.CONNECTING;
    this.sessionStartedAt = this.now();
    this.phaseStartedAt = this.sessionStartedAt;
    this._emit();

    this._unsubSample = this.source.onSample((s) => this._onSample(s));
    this._unsubState = this.source.onState((st) => {
      if (st.state === 'disconnected' || st.state === 'error') {
        if (this.phase !== SessionPhase.SUMMARY && this.phase !== SessionPhase.IDLE) {
          this._finish('sensor_disconnect');
        }
      }
    });

    await this.source.connect();
    this.phase = SessionPhase.BASELINE;
    this.phaseStartedAt = this.now();
    this._lastTickAt = this.phaseStartedAt;
    this._emit();
  }

  async stop(reason = 'user_stop') {
    this._finish(reason);
  }

  /**
   * End without SUMMARY (no summary page / TTS). Use for display-off, Back, unload.
   * @param {string} [reason]
   */
  abort(reason = 'display_off') {
    if (this._ended) return;
    this._ended = true;
    this.summary = {
      reason,
      aborted: true,
      endedAt: this.now(),
      durationMs:
        this.sessionStartedAt != null ? this.now() - this.sessionStartedAt : 0,
      hrBefore: this.baselineHr,
      hrAfter: this.lastSample?.hrBpm ?? null,
      rmssdBefore: this.baselineRmssd,
      rmssdAfter: null,
      endRateBpm: this._endRateBpm(),
      protocolId: this.protocol?.id ?? null,
      rounds: this.protocol?.rounds ?? null,
      adaptLog: this.pacer.log.slice(),
      pacedMs: this.pacedMs,
    };
    this.phase = SessionPhase.IDLE;
    try {
      this.source.disconnect();
    } catch {
      /* ignore */
    }
    if (this._unsubSample) this._unsubSample();
    if (this._unsubState) this._unsubState();
    this._unsubSample = null;
    this._unsubState = null;
    this._emit();
  }

  /**
   * Headless clock advance for CLI / tests (no wall timers).
   * Caller must advance the shared `now()` clock by `dtMs` before or via clock.advance.
   * This method advances pacer phase, steps the source, then evaluates phase/adapt using `now()`.
   * @param {number} dtMs
   */
  advance(dtMs) {
    if (this._ended) return this.snapshot();
    this._tickPacer(dtMs / 1000);
    if (typeof this.source.step === 'function') {
      this.source.step(dtMs);
    }
    const t = this.now();
    this._maybeAdvancePhase(t);
    this._maybeAdapt(t);
    this._emit();
    return this.snapshot();
  }

  requestSlower() {
    this._userIntent = 'slower';
  }

  requestFaster() {
    this._userIntent = 'faster';
  }

  snapshot() {
    const t = this.now();
    const phaseElapsed = this.phaseStartedAt != null ? t - this.phaseStartedAt : 0;
    const pacedLeft =
      this.phase === SessionPhase.PACED
        ? Math.max(0, this.pacedMs - phaseElapsed)
        : this.phase === SessionPhase.BASELINE
          ? null
          : 0;

    const rr = this.rrBuffer.values();
    const { rmssd, lnRmssd } = computeRmssd(rr);
    const pacerSnap =
      this.phase === SessionPhase.PACED || this.phase === SessionPhase.COOLDOWN
        ? this.pacer.snapshot()
        : {
            phase: 0,
            rateBpm: DEFAULT_RATE_BPM,
            label: BASELINE_PACED ? 'INHALE' : 'UNPACED',
            inhaling: false,
            inhaleS: 4,
            exhaleS: 6,
            lastReason: this.pacer.lastReason,
          };

    const sourceDebug =
      typeof this.source.getDebugSnapshot === 'function'
        ? this.source.getDebugSnapshot()
        : null;

    return {
      phase: this.phase,
      phaseElapsedMs: phaseElapsed,
      pacedLeftMs: pacedLeft,
      hrBpm: this.lastSample?.hrBpm ?? null,
      contact: this.lastSample?.contact ?? null,
      lastRrMs: this.lastSample?.rrMs ?? [],
      rrCount: rr.length,
      hrSampleCount: this._hrSampleCount,
      rmssd,
      lnRmssd,
      rmssdTrend: rmssdTrend(rmssd, this.baselineRmssd),
      baselineHr: this.baselineHr,
      baselineRmssd: this.baselineRmssd,
      pacer: pacerSnap,
      adaptLog: this.pacer.log.slice(),
      summary: this.summary,
      sourceState: this.source.getState(),
      sourceDebug,
    };
  }

  _resetMetrics() {
    this.rrBuffer.clear();
    if (this.protocol) {
      this.pacer.reset();
    } else {
      this.pacer.reset(DEFAULT_RATE_BPM);
    }
    this.lastSample = null;
    this.baselineHr = null;
    this.baselineRmssd = null;
    this._hrSum = 0;
    this._hrCount = 0;
    this._hrSampleCount = 0;
    this._baselineRmssdSamples = [];
    this._lastAdaptAt = null;
    this._lastTickAt = null;
    this._userIntent = null;
    this._ended = false;
    this.summary = null;
  }

  _onSample(sample) {
    if (this._ended) return;
    this.lastSample = sample;
    this._hrSampleCount += 1;
    const t = sample.t ?? this.now();
    this.rrBuffer.push(t, sample.rrMs || []);

    if (this.phase === SessionPhase.BASELINE && sample.hrBpm != null) {
      this._hrSum += sample.hrBpm;
      this._hrCount += 1;
      const { rmssd } = computeRmssd(this.rrBuffer.values());
      if (rmssd != null) this._baselineRmssdSamples.push(rmssd);
    }

    this._maybeAdvancePhase(t);
    this._emit();
  }

  _tickPacer(dtSec) {
    if (this.phase === SessionPhase.PACED || this.phase === SessionPhase.COOLDOWN) {
      this.pacer.tick(dtSec);
    }
  }

  /**
   * End baseline immediately and enter PACED (same transition as timer expiry).
   * @returns {boolean} true if baseline was skipped
   */
  skipBaseline() {
    if (this._ended || this.phase !== SessionPhase.BASELINE) return false;
    this._enterPacedFromBaseline(this.now());
    this._emit();
    return true;
  }

  _enterPacedFromBaseline(t) {
    this.baselineHr =
      this._hrCount > 0 ? this._hrSum / this._hrCount : this.lastSample?.hrBpm ?? null;
    if (this._baselineRmssdSamples.length) {
      const s = this._baselineRmssdSamples;
      this.baselineRmssd = s.reduce((a, b) => a + b, 0) / s.length;
    } else {
      this.baselineRmssd = computeRmssd(this.rrBuffer.values()).rmssd;
    }
    this.phase = SessionPhase.PACED;
    this.phaseStartedAt = t;
    this._lastAdaptAt = t;
    if (this.protocol) {
      this.pacer.reset();
    } else {
      this.pacer.reset(DEFAULT_RATE_BPM);
    }
    // Wire mock RSA to live pacer phase when source supports it
    if ('getPacerPhase' in this.source) {
      this.source.getPacerPhase = () =>
        this.phase === SessionPhase.PACED || this.phase === SessionPhase.COOLDOWN
          ? this.pacer.snapshot()
          : null;
    }
  }

  _maybeAdvancePhase(t) {
    if (this.phase === SessionPhase.BASELINE) {
      if (t - this.phaseStartedAt >= this.baselineMs) {
        this._enterPacedFromBaseline(t);
      }
    } else if (this.phase === SessionPhase.PACED) {
      if (t - this.phaseStartedAt >= this.pacedMs) {
        this.phase = SessionPhase.COOLDOWN;
        this.phaseStartedAt = t;
      } else {
        this._maybeAdapt(t);
      }
    } else if (this.phase === SessionPhase.COOLDOWN) {
      if (t - this.phaseStartedAt >= this.cooldownMs) {
        this._finish('complete');
      }
    }
  }

  _maybeAdapt(t) {
    if (this.phase !== SessionPhase.PACED) return;
    // Box breathing is fixed-cadence — no adaptation.
    if (this.protocol) return;
    if (this._lastAdaptAt == null) {
      this._lastAdaptAt = t;
      return;
    }
    if (t - this._lastAdaptAt < this.adaptTickMs) return;
    this._lastAdaptAt = t;
    const { rmssd } = computeRmssd(this.rrBuffer.values());
    this.pacer.adapt({
      t,
      hrBpm: this.lastSample?.hrBpm ?? null,
      baselineHr: this.baselineHr,
      rmssd,
      baselineRmssd: this.baselineRmssd,
      userIntent: this._userIntent,
    });
    this._userIntent = null;
  }

  /**
   * Guided pacer cadence in breaths/min (coach target), not measured user
   * breath rate — there is no breath sensor. Box 4-4-4-4 → 60/16 = 3.75.
   * Prefer instance rateBpm; fall back to snapshot for pacers that only
   * expose rate in snapshot() (historical BoxPacer bug).
   * @returns {number|null}
   */
  _endRateBpm() {
    const direct = this.pacer?.rateBpm;
    if (direct != null && Number.isFinite(direct)) return direct;
    const snap =
      typeof this.pacer?.snapshot === 'function' ? this.pacer.snapshot() : null;
    const fromSnap = snap?.rateBpm;
    return fromSnap != null && Number.isFinite(fromSnap) ? fromSnap : null;
  }

  _finish(reason) {
    if (this._ended) return;
    this._ended = true;
    const { rmssd } = computeRmssd(this.rrBuffer.values());
    this.summary = {
      reason,
      endedAt: this.now(),
      durationMs: this.sessionStartedAt != null ? this.now() - this.sessionStartedAt : 0,
      hrBefore: this.baselineHr,
      hrAfter: this.lastSample?.hrBpm ?? null,
      rmssdBefore: this.baselineRmssd,
      rmssdAfter: rmssd,
      endRateBpm: this._endRateBpm(),
      protocolId: this.protocol?.id ?? null,
      rounds: this.protocol?.rounds ?? null,
      adaptLog: this.pacer.log.slice(),
      pacedMs: this.pacedMs,
    };
    this.phase = SessionPhase.SUMMARY;
    try {
      this.source.disconnect();
    } catch {
      /* ignore */
    }
    if (this._unsubSample) this._unsubSample();
    if (this._unsubState) this._unsubState();
    this._emit();
  }

  _emit() {
    this.onUpdate(this.snapshot());
  }
}
