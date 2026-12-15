import { encodeHrMeasurement, parseHrMeasurement } from './parse-hr-measurement.js';
import { ConnectionStates, Emitter } from './heart-rate-source.js';

/**
 * Seeded PRNG (mulberry32) for deterministic scenarios.
 * @param {number} seed
 */
export function createRng(seed) {
  let t = seed >>> 0;
  return function rng() {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Scenario presets for MockHeartRateSource / replay CLI.
 */
export const SCENARIOS = {
  responder: {
    seed: 42,
    baseHr: 72,
    noiseMs: 8,
    ectopicChance: 0.01,
    rsaBaseAmp: 18,
    rsaGrowthPerSec: 0.08,
    matchGain: 1.0,
    contactLossAtMs: null,
    disconnectAtMs: null,
    description: 'RSA amplitude grows when matching ~6/min — RMSSD rises',
  },
  'non-responder': {
    seed: 7,
    baseHr: 74,
    noiseMs: 10,
    ectopicChance: 0.02,
    rsaBaseAmp: 12,
    rsaGrowthPerSec: 0,
    matchGain: 0.15,
    contactLossAtMs: null,
    disconnectAtMs: null,
    description: 'Flat RSA — RMSSD does not rise; pacer should slow',
  },
  noisy: {
    seed: 99,
    baseHr: 76,
    noiseMs: 35,
    ectopicChance: 0.08,
    rsaBaseAmp: 14,
    rsaGrowthPerSec: 0.04,
    matchGain: 0.6,
    contactLossAtMs: null,
    disconnectAtMs: null,
    description: 'High noise + ectopics — cleaning drops outliers',
  },
  disconnect: {
    seed: 13,
    baseHr: 70,
    noiseMs: 8,
    ectopicChance: 0.01,
    rsaBaseAmp: 16,
    rsaGrowthPerSec: 0.05,
    matchGain: 0.8,
    contactLossAtMs: 45_000,
    disconnectAtMs: 90_000,
    description: 'Contact loss then disconnect mid-session',
  },
};

/**
 * Synthetic Polar-like HR source with RSA modulation.
 * Emits samples through encode→parse so mock shares the BLE parser path.
 */
export class MockHeartRateSource {
  /**
   * @param {{
   *   scenario?: string,
   *   sampleHz?: number,
   *   getPacerPhase?: () => { phase: number, rateBpm: number, inhaling: boolean } | null,
   *   now?: () => number,
   *   schedule?: (fn: Function, ms: number) => any,
   *   clearSchedule?: (id: any) => void,
   *   manual?: boolean,
   * }} [opts]
   */
  constructor(opts = {}) {
    const name = opts.scenario || 'responder';
    const preset = SCENARIOS[name] || SCENARIOS.responder;
    this.scenarioName = SCENARIOS[name] ? name : 'responder';
    this.cfg = { ...preset };
    this.sampleHz = opts.sampleHz ?? 1;
    this.getPacerPhase = opts.getPacerPhase || (() => null);
    this.now = opts.now || (() => Date.now());
    this.schedule = opts.schedule || ((fn, ms) => setTimeout(fn, ms));
    this.clearSchedule = opts.clearSchedule || ((id) => clearTimeout(id));
    /** When true, connect does not arm wall timers — caller uses step(). */
    this.manual = Boolean(opts.manual);

    this._rng = createRng(this.cfg.seed);
    this._emitter = new Emitter();
    this._state = ConnectionStates.IDLE;
    this._lastSample = null;
    this._timer = null;
    this._startedAt = null;
    this._elapsedSimMs = 0;
    this._rrCarry = 0;
    this._amp = this.cfg.rsaBaseAmp;
  }

  getState() {
    return this._state;
  }

  getLastSample() {
    return this._lastSample;
  }

  /** Wireless bring-up parity with BleHeartRateSource.getDebugSnapshot(). */
  getDebugSnapshot() {
    return {
      state: this._state,
      parseErrors: 0,
      reconnectAttempt: 0,
      wantConnected: this._state === ConnectionStates.CONNECTED,
      hasDevice: false,
      sampleCount: 0,
      lastError: null,
      bleClassify: 'mock',
    };
  }

  onState(cb) {
    return this._emitter.on('state', cb);
  }

  onSample(cb) {
    return this._emitter.on('sample', cb);
  }

  /**
   * Also expose status channel name used in brief (onStatus).
   */
  onStatus(cb) {
    return this.onState(cb);
  }

  async connect() {
    this._setState(ConnectionStates.CONNECTING);
    this._startedAt = this.now();
    this._elapsedSimMs = 0;
    this._amp = this.cfg.rsaBaseAmp;
    this._rrCarry = 0;
    this._setState(ConnectionStates.CONNECTED);
    if (!this.manual) this._arm();
  }

  async disconnect() {
    this._disarm();
    this._setState(ConnectionStates.DISCONNECTED);
  }

  start() {
    return this.connect();
  }

  stop() {
    return this.disconnect();
  }

  /**
   * Advance simulation by one sample (for headless replay without timers).
   * @param {number} [dtMs]
   */
  step(dtMs = 1000) {
    if (this._state !== ConnectionStates.CONNECTED) return null;
    this._elapsedSimMs += dtMs;
    return this._emitSample(this._startedAt + this._elapsedSimMs);
  }

  _arm() {
    this._disarm();
    const period = 1000 / this.sampleHz;
    const tick = () => {
      if (this._state !== ConnectionStates.CONNECTED) return;
      this._elapsedSimMs += period;
      this._emitSample(this.now());
      this._timer = this.schedule(tick, period);
    };
    this._timer = this.schedule(tick, period);
  }

  _disarm() {
    if (this._timer != null) {
      this.clearSchedule(this._timer);
      this._timer = null;
    }
  }

  _setState(state) {
    this._state = state;
    this._emitter.emit('state', { state, t: this.now(), scenario: this.scenarioName });
  }

  _emitSample(t) {
    const elapsed = this._elapsedSimMs;

    if (
      this.cfg.disconnectAtMs != null &&
      elapsed >= this.cfg.disconnectAtMs
    ) {
      this._disarm();
      this._setState(ConnectionStates.DISCONNECTED);
      return null;
    }

    let contact = true;
    if (
      this.cfg.contactLossAtMs != null &&
      elapsed >= this.cfg.contactLossAtMs
    ) {
      contact = false;
    }

    const pacer = this.getPacerPhase();
    const phase = pacer?.phase ?? (elapsed / 10000) % 1;
    const rate = pacer?.rateBpm ?? 6;
    // Match quality: closer to 6 bpm → stronger RSA growth
    const match = Math.max(0, 1 - Math.abs(rate - 6) / 3) * this.cfg.matchGain;

    if (pacer && pacer.rateBpm) {
      this._amp += this.cfg.rsaGrowthPerSec * match * (elapsed > 60_000 ? 1 : 0.25);
    }

    // Longer RR near end-exhale (phase near 1), shorter near end-inhale (~0.4)
    const rsa = Math.sin((phase - 0.2) * Math.PI * 2) * this._amp * (0.4 + 0.6 * match);
    const noise = (this._rng() - 0.5) * 2 * this.cfg.noiseMs;
    let meanRr = 60000 / this.cfg.baseHr;
    let rr = meanRr + rsa + noise;

    if (this._rng() < this.cfg.ectopicChance) {
      rr *= this._rng() < 0.5 ? 0.55 : 1.55;
    }

    // Produce ~HR worth of RR intervals for this 1 Hz notification
    const rrList = [];
    this._rrCarry += 1000;
    while (this._rrCarry >= rr && rrList.length < 4) {
      rrList.push(rr);
      this._rrCarry -= rr;
      // slight variation for subsequent beats in same packet
      rr = meanRr + rsa + (this._rng() - 0.5) * 2 * this.cfg.noiseMs;
    }
    if (rrList.length === 0) {
      rrList.push(Math.max(300, meanRr + rsa + noise));
    }

    const hrBpm = Math.round(60000 / (rrList.reduce((a, b) => a + b, 0) / rrList.length));
    const encoded = encodeHrMeasurement({ hrBpm, rrMs: rrList, contact });
    const parsed = parseHrMeasurement(encoded);
    const sample = {
      t,
      hrBpm: parsed.hrBpm,
      rrMs: parsed.rrMs,
      contact: parsed.contact,
      raw: encoded,
      scenario: this.scenarioName,
    };
    this._lastSample = sample;
    this._emitter.emit('sample', sample);
    return sample;
  }
}

export function listScenarios() {
  return Object.keys(SCENARIOS);
}
