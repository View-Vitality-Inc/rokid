/**
 * Web Audio engine for Breath Coach: master bus, swell / voice / music gains,
 * generated ocean swell, music-bus ducking, and a lookahead scheduler on the
 * audio clock.
 *
 * Milestone C adds ducking ramps on the music bus even when no track is loaded.
 * Music catalog and eyes-closed controls are later milestones.
 * Wellness and guided breathing only. Not a medical device.
 */

import { BreathPhase } from './breath-timeline.js';

/** How often the lookahead scheduler wakes, in ms. */
export const SCHEDULER_TICK_MS = 100;

/** How far ahead of the audio clock to place ramps, in ms (1–2 s window). */
export const LOOKAHEAD_MS = 1500;

/** Generated noise loop length. Swell shape comes from gain/filter ramps, not the loop. */
export const NOISE_LOOP_SECONDS = 2;

const GAIN_QUIET = 0.035;
const GAIN_FULL = 0.2;
/** Post-inhale hold. Lower than the inhale peak so the hold is not stuck loud. */
export const GAIN_HOLD_IN = 0.09;
/** Post-exhale hold whoosh. Audible, and slightly quieter than the inhale hold. */
export const GAIN_HOLD_OUT = 0.058;
/** How long the post-inhale hold takes to drop off the inhale peak. */
export const HOLD_IN_DROP_MS = 400;
const CUTOFF_DARK_HZ = 280;
const CUTOFF_BRIGHT_HZ = 1500;
const CUTOFF_HOLD_IN_HZ = 820;
const CUTOFF_HOLD_OUT_HZ = 500;
const TONE_HZ = 174;
const TONE_GAIN = 0.012;
const TIME_EPS_MS = 1e-3;
/** Crossfade at the looping noise seam so the 2 s swell buffer does not click. */
const NOISE_LOOP_FADE_SAMPLES_RATIO = 0.02;

/** Mid of the brief's 9–12 dB duck. Linear gain = 10^(-dB/20). */
export const DUCK_DEPTH_DB = 10.5;
export const DUCK_ATTACK_S = 0.08;
export const DUCK_RELEASE_S = 0.12;

/**
 * Convert a positive dB duck into a linear gain multiplier.
 * @param {number} db
 */
export function duckGainFromDb(db) {
  const depth = Number.isFinite(db) ? db : DUCK_DEPTH_DB;
  return Math.pow(10, -Math.abs(depth) / 20);
}

/**
 * Session both plays guidance and listens for voice commands.
 * AIUI asks apps to set navigator.audioSession.type before play or record.
 * Missing API is ignored.
 *
 * @param {any} [globalObj]
 * @returns {string | null} the type after the attempt, or null if unavailable
 */
export function configureSessionAudioSession(globalObj = globalThis) {
  try {
    const session = globalObj?.navigator?.audioSession;
    if (!session || !('type' in session)) return null;
    session.type = 'play-and-record';
    return session.type || 'play-and-record';
  } catch {
    return null;
  }
}

/**
 * Feature-detect the Web Audio pieces Milestone B (and later C) need.
 * Does not construct a context and does not prove on-device accuracy.
 *
 * @param {any} [globalObj]
 * @returns {{
 *   AudioContext: boolean,
 *   decodeAudioData: boolean,
 *   startWhen: boolean,
 *   createBuffer: boolean,
 *   createBiquadFilter: boolean,
 *   swellReady: boolean,
 *   missing: string[],
 *   ctor: (new (opts?: object) => any) | null,
 * }}
 */
export function detectWebAudioFeatures(globalObj = globalThis) {
  const missing = [];
  const g = globalObj || {};
  const Ctor = g.AudioContext || g.webkitAudioContext || null;
  const hasCtor = typeof Ctor === 'function';
  if (!hasCtor) missing.push('AudioContext');

  let decodeAudioData = false;
  let startWhen = false;
  let createBuffer = false;
  let createBiquadFilter = false;

  if (hasCtor) {
    const proto = Ctor.prototype || {};
    decodeAudioData = typeof proto.decodeAudioData === 'function';
    createBuffer = typeof proto.createBuffer === 'function';
    createBiquadFilter = typeof proto.createBiquadFilter === 'function';
    const sourceProto =
      (g.AudioBufferSourceNode && g.AudioBufferSourceNode.prototype) || {};
    startWhen =
      typeof sourceProto.start === 'function' ||
      typeof proto.createBufferSource === 'function';
  }

  if (!decodeAudioData) missing.push('decodeAudioData');
  if (!startWhen) missing.push('AudioBufferSourceNode.start');
  if (hasCtor && !createBuffer) missing.push('createBuffer');
  if (hasCtor && !createBiquadFilter) missing.push('createBiquadFilter');

  const swellReady = hasCtor && startWhen && createBuffer && createBiquadFilter;

  return {
    AudioContext: hasCtor,
    decodeAudioData,
    startWhen,
    createBuffer,
    createBiquadFilter,
    swellReady,
    missing,
    ctor: hasCtor ? Ctor : null,
  };
}

/**
 * Probe a live context: decodeAudioData and start(when) must be callable.
 * Accuracy of start(when) is still UNVERIFIED without a device measurement.
 *
 * @param {any} ctx
 * @returns {{ decodeAudioData: boolean, startWhen: boolean, missing: string[] }}
 */
export function probeLiveAudioContext(ctx) {
  const missing = [];
  let decodeAudioData = false;
  let startWhen = false;
  try {
    decodeAudioData = typeof ctx?.decodeAudioData === 'function';
  } catch {
    decodeAudioData = false;
  }
  try {
    if (typeof ctx?.createBufferSource === 'function') {
      const src = ctx.createBufferSource();
      startWhen = typeof src?.start === 'function';
    }
  } catch {
    startWhen = false;
  }
  if (!decodeAudioData) missing.push('decodeAudioData');
  if (!startWhen) missing.push('AudioBufferSourceNode.start');
  return { decodeAudioData, startWhen, missing };
}

/**
 * Target gain and low-pass cutoff at the start and end of a breath phase.
 * Inhale rises and brightens. The post-inhale hold drops off the peak and
 * stays lower. Exhale falls and darkens. The post-exhale hold keeps a low
 * whoosh, slightly quieter than the inhale hold.
 *
 * Neighbor phases can change the start/end so a hold does not jump.
 *
 * @param {string} phase
 * @param {{ prevPhase?: string | null, nextPhase?: string | null }} [neighbors]
 * @returns {{ gain0: number, gain1: number, cutoff0: number, cutoff1: number }}
 */
export function swellShapeForPhase(phase, neighbors = {}) {
  const prevPhase = neighbors?.prevPhase || null;
  const nextPhase = neighbors?.nextPhase || null;
  if (phase === BreathPhase.INHALE) {
    const fromHoldOut = prevPhase === BreathPhase.HOLD_OUT;
    return {
      gain0: fromHoldOut ? GAIN_HOLD_OUT : GAIN_QUIET,
      gain1: GAIN_FULL,
      cutoff0: fromHoldOut ? CUTOFF_HOLD_OUT_HZ : CUTOFF_DARK_HZ,
      cutoff1: CUTOFF_BRIGHT_HZ,
    };
  }
  if (phase === BreathPhase.HOLD_IN) {
    return {
      gain0: GAIN_HOLD_IN,
      gain1: GAIN_HOLD_IN,
      cutoff0: CUTOFF_HOLD_IN_HZ,
      cutoff1: CUTOFF_HOLD_IN_HZ,
    };
  }
  if (phase === BreathPhase.EXHALE) {
    const fromHoldIn = prevPhase === BreathPhase.HOLD_IN;
    const toHoldOut = nextPhase === BreathPhase.HOLD_OUT;
    return {
      gain0: fromHoldIn ? GAIN_HOLD_IN : GAIN_FULL,
      gain1: toHoldOut ? GAIN_HOLD_OUT : GAIN_QUIET,
      cutoff0: fromHoldIn ? CUTOFF_HOLD_IN_HZ : CUTOFF_BRIGHT_HZ,
      cutoff1: toHoldOut ? CUTOFF_HOLD_OUT_HZ : CUTOFF_DARK_HZ,
    };
  }
  return {
    gain0: GAIN_HOLD_OUT,
    gain1: GAIN_HOLD_OUT,
    cutoff0: CUTOFF_HOLD_OUT_HZ,
    cutoff1: CUTOFF_HOLD_OUT_HZ,
  };
}

/**
 * HOLD_IN drop window. Short holds still fall, then the rest stays at the hold level.
 * @param {{ start: number, end: number }} seg
 */
function holdInDropEndMs(seg) {
  const dur = seg.end - seg.start;
  const dropMs = Math.min(HOLD_IN_DROP_MS, Math.max(40, dur * 0.35));
  return Math.min(seg.end, seg.start + dropMs);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp01(x) {
  if (!(x > 0)) return 0;
  if (x > 1) return 1;
  return x;
}

/**
 * Plan gain / filter ramps for timeline segments that overlap [fromMs, untilMs].
 * Pure: Node tests can run this without Web Audio.
 *
 * @param {{ phase: string, start: number, end: number, cycleIndex?: number, rateBpm?: number }[]} segments
 * @param {number} fromMs
 * @param {number} untilMs
 * @returns {{
 *   key: string,
 *   phase: string,
 *   startMs: number,
 *   endMs: number,
 *   rampFromMs: number,
 *   gainFrom: number,
 *   gainTo: number,
 *   cutoffFrom: number,
 *   cutoffTo: number,
 * }[]}
 */
export function planSwellRamps(segments, fromMs, untilMs) {
  const out = [];
  if (!Array.isArray(segments) || !Number.isFinite(fromMs) || !Number.isFinite(untilMs)) {
    return out;
  }
  const pushStep = (seg, startMs, endMs, shape, keySuffix) => {
    if (!(endMs > startMs)) return;
    if (endMs <= fromMs + TIME_EPS_MS) return;
    if (startMs >= untilMs - TIME_EPS_MS) return;
    const dur = endMs - startMs;
    const rampFromMs = Math.max(fromMs, startMs);
    const progress = clamp01((rampFromMs - startMs) / dur);
    out.push({
      key: `${startMs}:${endMs}:${seg.phase}:${seg.rateBpm ?? ''}${keySuffix || ''}`,
      phase: seg.phase,
      startMs,
      endMs,
      rampFromMs,
      gainFrom: lerp(shape.gain0, shape.gain1, progress),
      gainTo: shape.gain1,
      cutoffFrom: lerp(shape.cutoff0, shape.cutoff1, progress),
      cutoffTo: shape.cutoff1,
    });
  };

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!seg || !(seg.end > seg.start)) continue;
    const prevPhase = i > 0 ? segments[i - 1]?.phase : null;
    const nextPhase = i + 1 < segments.length ? segments[i + 1]?.phase : null;
    if (seg.phase === BreathPhase.HOLD_IN) {
      const dropEnd = holdInDropEndMs(seg);
      pushStep(
        seg,
        seg.start,
        dropEnd,
        {
          gain0: GAIN_FULL,
          gain1: GAIN_HOLD_IN,
          cutoff0: CUTOFF_BRIGHT_HZ,
          cutoff1: CUTOFF_HOLD_IN_HZ,
        },
        ':drop',
      );
      pushStep(
        seg,
        dropEnd,
        seg.end,
        swellShapeForPhase(BreathPhase.HOLD_IN),
        ':hold',
      );
      continue;
    }
    pushStep(
      seg,
      seg.start,
      seg.end,
      swellShapeForPhase(seg.phase, { prevPhase, nextPhase }),
    );
  }
  return out;
}

/**
 * Crossfade the tail of a looping buffer into its head so the seam does not click.
 * @param {Float32Array} channel
 */
export function sealNoiseLoop(channel) {
  if (!channel || channel.length < 8) return channel;
  const fade = Math.max(4, Math.min(Math.floor(channel.length * NOISE_LOOP_FADE_SAMPLES_RATIO), Math.floor(channel.length / 4)));
  const n = channel.length;
  for (let i = 0; i < fade; i++) {
    const t = i / fade;
    const tail = n - fade + i;
    channel[tail] = channel[tail] * (1 - t) + channel[i] * t;
  }
  channel[n - 1] = channel[0];
  return channel;
}

/**
 * Fill a mono channel with pink noise (Paul Kellet economy). Darker than white hiss.
 * @param {Float32Array} channel
 * @param {() => number} [rand]
 */
export function fillOceanNoise(channel, rand = Math.random) {
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < channel.length; i++) {
    const white = rand() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    const pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
    b6 = white * 0.115926;
    channel[i] = pink * 0.11;
  }
  sealNoiseLoop(channel);
}

/**
 * Compact overlay lines. Missing Web Audio always includes a warning.
 * @param {ReturnType<AudioEngine['status']> | null | undefined} status
 * @returns {string[]}
 */
export function formatAudioDebugLines(status) {
  if (!status) {
    return ['audio: idle'];
  }
  const lines = [
    `audio: ${status.mode} · clock ${status.clockHint || '—'}`,
    `AC ${status.features?.AudioContext ? 'yes' : 'NO'} · decode ${
      status.features?.decodeAudioData ? 'yes' : 'NO'
    } · start(when) ${status.features?.startWhen ? 'yes' : 'NO'}`,
  ];
  if (status.warning) {
    lines.push(`WARN ${status.warning}`);
  }
  return lines;
}

function makeGain(ctx, value) {
  const node = ctx.createGain();
  try {
    node.gain.value = value;
  } catch {
    /* ignore */
  }
  return node;
}

function paramSet(param, value, time) {
  if (!param) return;
  try {
    if (typeof param.cancelScheduledValues === 'function') {
      param.cancelScheduledValues(time);
    }
    if (typeof param.setValueAtTime === 'function') {
      param.setValueAtTime(value, time);
    } else {
      param.value = value;
    }
  } catch {
    try {
      param.value = value;
    } catch {
      /* ignore */
    }
  }
}

/** Set a value without cancelling automation that is already running. */
function paramAnchor(param, value, time) {
  if (!param) return;
  try {
    if (typeof param.setValueAtTime === 'function') {
      param.setValueAtTime(value, time);
    } else {
      param.value = value;
    }
  } catch {
    try {
      param.value = value;
    } catch {
      /* ignore */
    }
  }
}

function paramRamp(param, value, time) {
  if (!param) return;
  try {
    if (typeof param.linearRampToValueAtTime === 'function') {
      param.linearRampToValueAtTime(value, time);
    } else if (typeof param.setValueAtTime === 'function') {
      param.setValueAtTime(value, time);
    } else {
      param.value = value;
    }
  } catch {
    /* ignore */
  }
}

/**
 * @typedef {{
 *   mode: 'unavailable' | 'idle' | 'running' | 'error',
 *   warning: string | null,
 *   features: ReturnType<typeof detectWebAudioFeatures> | null,
 *   clockHint: string,
 *   swellOn: boolean,
 *   toneOn: boolean,
 * }} AudioEngineStatus
 */

export class AudioEngine {
  /**
   * @param {{
   *   global?: any,
   *   AudioContext?: new (opts?: object) => any,
   *   now?: () => number,
   *   schedule?: (fn: () => void, ms: number) => any,
   *   clearSchedule?: (id: any) => void,
   *   lookaheadMs?: number,
   *   tickMs?: number,
   * }} [opts]
   */
  constructor(opts = {}) {
    this._global = opts.global || globalThis;
    this._CtorOverride = opts.AudioContext || null;
    this._schedule = opts.schedule || ((fn, ms) => setTimeout(fn, ms));
    this._clearSchedule = opts.clearSchedule || ((id) => clearTimeout(id));
    this.lookaheadMs = opts.lookaheadMs ?? LOOKAHEAD_MS;
    this.tickMs = opts.tickMs ?? SCHEDULER_TICK_MS;

    this.features = detectWebAudioFeatures(
      this._CtorOverride
        ? { AudioContext: this._CtorOverride, AudioBufferSourceNode: this._global?.AudioBufferSourceNode }
        : this._global,
    );

    /** @type {any} */
    this.ctx = null;
    this.master = null;
    this.swellBus = null;
    this.voiceBus = null;
    this.musicBus = null;
    /** Envelope under the music bus. Duck ramps land here even with no track. */
    this.musicDuck = null;
    this._cueBank = null;
    this._duckKeys = new Set();
    this._swellGain = null;
    this._filter = null;
    this._noiseSource = null;
    this._tone = null;
    this._toneGain = null;
    this._timer = null;
    this._closed = false;
    this._mode = this.features.swellReady ? 'idle' : 'unavailable';
    this._warning = this.features.swellReady
      ? null
      : this._missingWarning(this.features.missing);
    this._timeline = null;
    this._clockNow = typeof opts.now === 'function' ? opts.now : null;
    this._scheduledKeys = new Set();
    this._windowKey = '';
    this._toneOn = false;
    this._swellOn = false;
    /** Events recorded for tests / overlay. */
    this.scheduled = [];
  }

  _missingWarning(missing) {
    const list = missing && missing.length ? missing.join(', ') : 'Web Audio';
    return `Web Audio missing (${list}); visuals only. Simulator is not proof of sync.`;
  }

  /**
   * Live context only while running — used by createBreathClock.
   * @returns {any}
   */
  getRunningContext() {
    try {
      if (this.ctx && this.ctx.state === 'running') return this.ctx;
    } catch {
      /* ignore */
    }
    return null;
  }

  status() {
    return {
      mode: this._mode,
      warning: this._warning,
      features: this.features,
      clockHint: this.getRunningContext() ? 'audio' : 'performance',
      swellOn: this._swellOn,
      toneOn: this._toneOn,
    };
  }

  /**
   * Construct, resume, and build buses. Failures degrade to visuals.
   * @returns {Promise<AudioEngineStatus>}
   */
  async start() {
    if (this._closed) return this.status();
    configureSessionAudioSession(this._global);
    if (!this.features.swellReady) {
      this._mode = 'unavailable';
      this._warning = this._missingWarning(this.features.missing);
      return this.status();
    }
    try {
      if (!this.ctx) {
        const Ctor = this._CtorOverride || this.features.ctor;
        this.ctx = new Ctor();
        const live = probeLiveAudioContext(this.ctx);
        this.features = {
          ...this.features,
          decodeAudioData: live.decodeAudioData,
          startWhen: live.startWhen,
          missing: [
            ...(!this.features.AudioContext ? ['AudioContext'] : []),
            ...live.missing,
          ],
        };
        if (!live.startWhen) {
          this._mode = 'unavailable';
          this._warning = this._missingWarning(['AudioBufferSourceNode.start']);
          await this._safeCloseContext();
          return this.status();
        }
        if (!live.decodeAudioData) {
          this._warning =
            'decodeAudioData missing; swell can still run. Cue/music decode UNVERIFIED.';
        }
        this._buildGraph();
      }
      await this.resumeFromGesture();
      if (this.ctx && this.ctx.state === 'running') {
        this._mode = 'running';
        if (this.features.decodeAudioData) {
          this._warning = null;
        }
        this._ensureNoisePlaying();
        this._armScheduler();
      } else {
        this._mode = 'idle';
        this._warning =
          this._warning ||
          'AudioContext did not start (needs a tap, or Web Audio failed). Visuals continue.';
      }
    } catch (err) {
      this._mode = 'error';
      this._warning = `Web Audio failed (${String(err?.message || err)}); visuals only. Simulator is not proof of sync.`;
      await this._safeCloseContext();
    }
    return this.status();
  }

  /**
   * Call from tap / key / skip so a suspended context can resume.
   * @returns {Promise<void>}
   */
  async resumeFromGesture() {
    if (!this.ctx || this._closed) return;
    try {
      if (this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
        await this.ctx.resume();
      }
    } catch (err) {
      this._warning = `AudioContext.resume failed (${String(err?.message || err)}); visuals only.`;
    }
    if (this.ctx && this.ctx.state === 'running') {
      this._mode = 'running';
      this._ensureNoisePlaying();
      this._armScheduler();
    }
  }

  _buildGraph() {
    const ctx = this.ctx;
    this.master = makeGain(ctx, 0.9);
    this.swellBus = makeGain(ctx, 1);
    this.voiceBus = makeGain(ctx, 1);
    this.musicBus = makeGain(ctx, 0);
    this.swellBus.connect(this.master);
    this.voiceBus.connect(this.master);
    // musicBus holds catalog level (0 until a track is loaded). musicDuck is
    // the envelope that dips under each voice cue — ramps still schedule at 0.
    this.musicDuck = makeGain(ctx, 1);
    this.musicBus.connect(this.musicDuck);
    this.musicDuck.connect(this.master);
    this.master.connect(ctx.destination);

    this._filter = ctx.createBiquadFilter();
    this._filter.type = 'lowpass';
    try {
      this._filter.frequency.value = CUTOFF_DARK_HZ;
      if (this._filter.Q) this._filter.Q.value = 0.7;
    } catch {
      /* ignore */
    }
    this._swellGain = makeGain(ctx, 0);
    this._filter.connect(this._swellGain);
    this._swellGain.connect(this.swellBus);

    this._toneGain = makeGain(ctx, 0);
    this._toneGain.connect(this.swellBus);
  }

  _ensureNoisePlaying() {
    if (!this.ctx || this._noiseSource || this._closed) return;
    const ctx = this.ctx;
    const sr = ctx.sampleRate || 22050;
    const length = Math.max(1, Math.floor(sr * NOISE_LOOP_SECONDS));
    const buffer = ctx.createBuffer(1, length, sr);
    const channel =
      typeof buffer.getChannelData === 'function'
        ? buffer.getChannelData(0)
        : new Float32Array(length);
    fillOceanNoise(channel);
    if (typeof buffer.copyToChannel === 'function' && channel !== buffer.getChannelData?.(0)) {
      try {
        buffer.copyToChannel(channel, 0);
      } catch {
        /* ignore */
      }
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.connect(this._filter);
    const when = ctx.currentTime;
    src.start(when);
    this._noiseSource = src;
  }

  /**
   * Optional very soft tone on the swell bus. Off by default.
   * @param {boolean} on
   */
  setSwellTone(on) {
    this._toneOn = Boolean(on);
    if (!this.ctx || !this._toneGain) return;
    const now = this.ctx.currentTime;
    if (this._toneOn) {
      if (!this._tone && typeof this.ctx.createOscillator === 'function') {
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        try {
          osc.frequency.value = TONE_HZ;
        } catch {
          /* ignore */
        }
        osc.connect(this._toneGain);
        osc.start(now);
        this._tone = osc;
      }
      paramSet(this._toneGain.gain, TONE_GAIN, now);
    } else {
      paramSet(this._toneGain.gain, 0, now);
    }
  }

  /**
   * Optional cue bank driven from the same lookahead tick as the swell.
   * @param {any} bank
   */
  attachCueBank(bank) {
    this._cueBank = bank || null;
  }

  /**
   * Follow the session: swell while a timeline is pacing.
   * @param {{ phase?: string, timeline?: any } | null} orch
   * @param {() => number} clockNow
   */
  followSession(orch, clockNow) {
    if (typeof clockNow === 'function') this._clockNow = clockNow;
    const phase = orch?.phase;
    const timeline = orch?.timeline || null;
    if ((phase === 'PACED' || phase === 'COOLDOWN') && timeline) {
      this._timeline = timeline;
      this._swellOn = true;
      this.tick();
    } else {
      this._timeline = null;
      this._swellOn = false;
      this._quietSwell();
    }
    this._cueBank?.followSession?.(orch, clockNow);
  }

  _quietSwell() {
    if (!this.ctx || !this._swellGain) return;
    const now = this.ctx.currentTime;
    paramSet(this._swellGain.gain, 0, now);
    if (this._filter?.frequency) paramSet(this._filter.frequency, CUTOFF_DARK_HZ, now);
  }

  _armScheduler() {
    if (this._timer != null || this._closed) return;
    const loop = () => {
      this._timer = null;
      if (this._closed) return;
      this.tick();
      this._timer = this._schedule(loop, this.tickMs);
    };
    this._timer = this._schedule(loop, this.tickMs);
  }

  /**
   * Convert a session-clock millisecond timestamp to AudioContext seconds.
   * @param {number} ms
   */
  audioTimeForClockMs(ms) {
    const ctx = this.ctx;
    const nowMs = this._clockNow ? this._clockNow() : 0;
    const audioNow = ctx ? ctx.currentTime : 0;
    return audioNow + (ms - nowMs) / 1000;
  }

  /**
   * Lookahead: place ramps for segments in the next 1–2 s on the audio clock.
   */
  tick() {
    if (this._closed || !this.ctx || this.ctx.state !== 'running') return;
    if (!this._timeline || !this._clockNow || !this._swellGain) return;

    const nowMs = this._clockNow();
    this._timeline.ensureLookahead?.(nowMs + this.lookaheadMs);
    const segments = this._timeline.segments || [];
    const plan = planSwellRamps(segments, nowMs, nowMs + this.lookaheadMs);
    const windowKey = plan.map((p) => p.key).join('|');
    const planKeys = new Set(plan.map((p) => p.key));

    // A lookahead window change is normal as the next phase comes into view.
    // Cancelling the running gain/filter ramp on every such change clicks.
    // Only rewrite automation when a still-live scheduled step disappeared,
    // which is what a rate change does to future segments.
    let rewritten = false;
    for (const key of this._scheduledKeys) {
      if (planKeys.has(key)) continue;
      const prev = this.scheduled.find((s) => s.key === key);
      if (prev && Number.isFinite(prev.endMs) && prev.endMs > nowMs + TIME_EPS_MS) {
        rewritten = true;
        break;
      }
    }

    if (rewritten) {
      const audioNow = this.ctx.currentTime;
      const gainNow = this._valueAtPlan(plan, nowMs, 'gain');
      const cutoffNow = this._valueAtPlan(plan, nowMs, 'cutoff');
      paramSet(this._swellGain.gain, gainNow, audioNow);
      if (this._filter?.frequency) paramSet(this._filter.frequency, cutoffNow, audioNow);
      this._scheduledKeys = new Set();
    }
    this._windowKey = windowKey;

    for (const step of plan) {
      if (this._scheduledKeys.has(step.key)) continue;
      this._applyRamp(step);
      this._scheduledKeys.add(step.key);
    }

    this._cueBank?.tick?.();
  }

  /**
   * Duck the music bus with scheduled gain ramps (not timers).
   * Runs even when musicBus is 0 / no track is loaded, so later catalog
   * playback inherits the envelope.
   *
   * @param {{
   *   playAtMs: number,
   *   durationMs: number,
   *   clockNow?: () => number,
   *   depthDb?: number,
   * }} opts
   */
  scheduleMusicDuck(opts) {
    if (!this.ctx || !this.musicDuck?.gain) return;
    if (typeof opts?.clockNow === 'function') this._clockNow = opts.clockNow;
    const playAtMs = opts.playAtMs;
    const durationMs = Math.max(200, opts.durationMs || 800);
    const depthDb = opts.depthDb ?? DUCK_DEPTH_DB;
    const key = `${playAtMs}:${durationMs}`;
    if (this._duckKeys.has(key)) return;
    this._duckKeys.add(key);

    const ducked = duckGainFromDb(depthDb);
    const playAt = this.audioTimeForClockMs(playAtMs);
    const attackStart = playAt - DUCK_ATTACK_S;
    const holdEnd = playAt + durationMs / 1000;
    const releaseEnd = holdEnd + DUCK_RELEASE_S;
    const now = this.ctx.currentTime;
    const gain = this.musicDuck.gain;

    const tAttack = Math.max(now, attackStart);
    const tDown = Math.max(tAttack + 0.001, playAt);
    const tHold = Math.max(tDown + 0.001, holdEnd);
    const tUp = Math.max(tHold + 0.001, releaseEnd);

    try {
      if (typeof gain.setValueAtTime === 'function') {
        gain.setValueAtTime(1, tAttack);
      }
    } catch {
      /* ignore */
    }
    paramRamp(gain, ducked, tDown);
    try {
      if (typeof gain.setValueAtTime === 'function') {
        gain.setValueAtTime(ducked, tHold);
      }
    } catch {
      /* ignore */
    }
    paramRamp(gain, 1, tUp);

    this.scheduled.push({
      kind: 'duck',
      playAtMs,
      durationMs,
      depthDb,
      duckedGain: ducked,
      audioAttack: tAttack,
      audioDown: tDown,
      audioHold: tHold,
      audioRelease: tUp,
    });
  }

  /**
   * Drop duck keys for cues that have not started; future window will reschedule.
   * @param {number} nowMs
   */
  cancelFutureDucks(nowMs) {
    const keep = new Set();
    for (const key of this._duckKeys) {
      const playAtMs = Number(String(key).split(':')[0]);
      if (Number.isFinite(playAtMs) && playAtMs < nowMs) keep.add(key);
    }
    this._duckKeys = keep;
    if (this.musicDuck?.gain && this.ctx) {
      const now = this.ctx.currentTime;
      try {
        this.musicDuck.gain.cancelScheduledValues?.(now);
        this.musicDuck.gain.setValueAtTime?.(this.musicDuck.gain.value ?? 1, now);
      } catch {
        /* ignore */
      }
    }
  }

  _valueAtPlan(plan, nowMs, kind) {
    if (!plan.length) return kind === 'gain' ? 0 : CUTOFF_DARK_HZ;
    const step = plan[0];
    if (nowMs <= step.rampFromMs) {
      return kind === 'gain' ? step.gainFrom : step.cutoffFrom;
    }
    const span = Math.max(TIME_EPS_MS, step.endMs - step.rampFromMs);
    const t = clamp01((nowMs - step.rampFromMs) / span);
    if (kind === 'gain') return lerp(step.gainFrom, step.gainTo, t);
    return lerp(step.cutoffFrom, step.cutoffTo, t);
  }

  _applyRamp(step) {
    const t0 = Math.max(this.ctx.currentTime, this.audioTimeForClockMs(step.rampFromMs));
    const t1 = Math.max(t0 + 0.001, this.audioTimeForClockMs(step.endMs));
    // Anchor the step without cancelScheduledValues. Cancelling at the phase
    // boundary cuts the ramp that is still arriving there and clicks.
    paramAnchor(this._swellGain.gain, step.gainFrom, t0);
    paramRamp(this._swellGain.gain, step.gainTo, t1);
    if (this._filter?.frequency) {
      paramAnchor(this._filter.frequency, step.cutoffFrom, t0);
      paramRamp(this._filter.frequency, step.cutoffTo, t1);
    }
    this.scheduled.push({
      key: step.key,
      phase: step.phase,
      startMs: step.startMs,
      endMs: step.endMs,
      audioStart: t0,
      audioEnd: t1,
      gainTo: step.gainTo,
      cutoffTo: step.cutoffTo,
    });
  }

  async _safeCloseContext() {
    const ctx = this.ctx;
    this.ctx = null;
    if (!ctx) return;
    try {
      if (typeof ctx.close === 'function') await ctx.close();
    } catch {
      /* ignore */
    }
  }

  /**
   * Stop sources, timers, and the context.
   */
  async close() {
    this._closed = true;
    if (this._timer != null) {
      this._clearSchedule(this._timer);
      this._timer = null;
    }
    try {
      this._noiseSource?.stop?.();
    } catch {
      /* ignore */
    }
    try {
      this._tone?.stop?.();
    } catch {
      /* ignore */
    }
    this._noiseSource = null;
    this._tone = null;
    this._timeline = null;
    this._swellOn = false;
    this._cueBank = null;
    this._duckKeys = new Set();
    await this._safeCloseContext();
    this._mode = 'idle';
  }
}

/**
 * @param {ConstructorParameters<typeof AudioEngine>[0]} [opts]
 */
export function createAudioEngine(opts = {}) {
  return new AudioEngine(opts);
}
