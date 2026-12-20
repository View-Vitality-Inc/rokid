import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AdaptivePacer, BoxPacer } from '../../agent/lib/adaptive-pacer.js';
import {
  AudioEngine,
  LOOKAHEAD_MS,
  configureSessionAudioSession,
  detectWebAudioFeatures,
  fillOceanNoise,
  formatAudioDebugLines,
  GAIN_HOLD_IN,
  GAIN_HOLD_OUT,
  HOLD_IN_DROP_MS,
  planSwellRamps,
  probeLiveAudioContext,
  sealNoiseLoop,
  swellShapeForPhase,
} from '../../agent/lib/audio-engine.js';
import { BreathPhase, BreathTimeline, createBreathClock } from '../../agent/lib/breath-timeline.js';

class FakeParam {
  constructor(value = 0) {
    this.value = value;
    this.events = [];
  }
  setValueAtTime(value, time) {
    this.value = value;
    this.events.push({ type: 'set', value, time });
    return this;
  }
  linearRampToValueAtTime(value, time) {
    this.value = value;
    this.events.push({ type: 'ramp', value, time });
    return this;
  }
  cancelScheduledValues(time) {
    this.events.push({ type: 'cancel', time });
    return this;
  }
}

class FakeNode {
  constructor() {
    this.connections = [];
  }
  connect(dest) {
    this.connections.push(dest);
    return dest;
  }
  disconnect() {}
}

class FakeGain extends FakeNode {
  constructor() {
    super();
    this.gain = new FakeParam(1);
  }
}

class FakeFilter extends FakeNode {
  constructor() {
    super();
    this.type = 'lowpass';
    this.frequency = new FakeParam(350);
    this.Q = new FakeParam(1);
  }
}

class FakeBuffer {
  constructor(channels, length, sampleRate) {
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = sampleRate;
    this._data = new Float32Array(length);
  }
  getChannelData() {
    return this._data;
  }
  copyToChannel(src) {
    this._data.set(src);
  }
}

class FakeBufferSource extends FakeNode {
  constructor() {
    super();
    this.buffer = null;
    this.loop = false;
    this.started = null;
  }
  start(when) {
    this.started = when == null ? 0 : when;
  }
  stop() {}
}

class FakeOscillator extends FakeNode {
  constructor() {
    super();
    this.type = 'sine';
    this.frequency = new FakeParam(440);
  }
  start() {}
  stop() {}
}

class FakeAudioContext {
  constructor() {
    this.state = 'suspended';
    this.currentTime = 0;
    this.sampleRate = 22050;
    this.destination = new FakeNode();
    this._gains = [];
  }
  createGain() {
    const g = new FakeGain();
    this._gains.push(g);
    return g;
  }
  createBiquadFilter() {
    this.filter = new FakeFilter();
    return this.filter;
  }
  createBuffer(channels, length, sampleRate) {
    return new FakeBuffer(channels, length, sampleRate);
  }
  createBufferSource() {
    this.lastSource = new FakeBufferSource();
    return this.lastSource;
  }
  createOscillator() {
    return new FakeOscillator();
  }
  decodeAudioData(buf) {
    return Promise.resolve(new FakeBuffer(1, buf?.byteLength || 1, this.sampleRate));
  }
  async resume() {
    this.state = 'running';
  }
  async close() {
    this.state = 'closed';
  }
}

FakeAudioContext.prototype.decodeAudioData = FakeAudioContext.prototype.decodeAudioData;
FakeAudioContext.prototype.createBuffer = FakeAudioContext.prototype.createBuffer;
FakeAudioContext.prototype.createBiquadFilter = FakeAudioContext.prototype.createBiquadFilter;
FakeAudioContext.prototype.createBufferSource = FakeAudioContext.prototype.createBufferSource;

class FakeSourceProto {
  start() {}
}

function makeEngine(overrides = {}) {
  const timers = [];
  const engine = new AudioEngine({
    AudioContext: FakeAudioContext,
    global: { AudioContext: FakeAudioContext, AudioBufferSourceNode: FakeSourceProto },
    schedule: (fn, ms) => {
      const id = { fn, ms };
      timers.push(id);
      return id;
    },
    clearSchedule: () => {},
    ...overrides,
  });
  engine._testTimers = timers;
  return engine;
}

describe('detectWebAudioFeatures', () => {
  it('reports missing APIs when the global has no AudioContext', () => {
    const features = detectWebAudioFeatures({});
    assert.equal(features.AudioContext, false);
    assert.equal(features.decodeAudioData, false);
    assert.equal(features.startWhen, false);
    assert.equal(features.swellReady, false);
    assert.ok(features.missing.includes('AudioContext'));
  });

  it('detects AudioContext, decodeAudioData, and start on a complete fake', () => {
    const features = detectWebAudioFeatures({
      AudioContext: FakeAudioContext,
      AudioBufferSourceNode: FakeSourceProto,
    });
    assert.equal(features.AudioContext, true);
    assert.equal(features.decodeAudioData, true);
    assert.equal(features.startWhen, true);
    assert.equal(features.swellReady, true);
    assert.deepEqual(features.missing, []);
  });

  it('flags decodeAudioData when the constructor lacks it', () => {
    class NoDecode {
      createBuffer() {}
      createBiquadFilter() {}
      createBufferSource() {
        return { start() {} };
      }
    }
    const features = detectWebAudioFeatures({ AudioContext: NoDecode });
    assert.equal(features.AudioContext, true);
    assert.equal(features.decodeAudioData, false);
    assert.ok(features.missing.includes('decodeAudioData'));
    assert.equal(features.swellReady, true);
  });
});

describe('probeLiveAudioContext', () => {
  it('sees start(when) and decodeAudioData on a live fake', () => {
    const ctx = new FakeAudioContext();
    const live = probeLiveAudioContext(ctx);
    assert.equal(live.decodeAudioData, true);
    assert.equal(live.startWhen, true);
  });

  it('reports missing start when createBufferSource has no start', () => {
    const live = probeLiveAudioContext({
      decodeAudioData() {},
      createBufferSource() {
        return {};
      },
    });
    assert.equal(live.startWhen, false);
    assert.ok(live.missing.includes('AudioBufferSourceNode.start'));
  });
});

describe('planSwellRamps', () => {
  it('raises on inhale, drops on the inhale hold, falls on exhale, and whooshes on the exhale hold', () => {
    const inhale = swellShapeForPhase(BreathPhase.INHALE);
    const hold = swellShapeForPhase(BreathPhase.HOLD_IN);
    const exhale = swellShapeForPhase(BreathPhase.EXHALE);
    const holdOut = swellShapeForPhase(BreathPhase.HOLD_OUT);
    assert.ok(inhale.gain1 > inhale.gain0);
    assert.ok(inhale.cutoff1 > inhale.cutoff0);
    assert.equal(hold.gain0, hold.gain1);
    assert.equal(hold.gain0, GAIN_HOLD_IN);
    assert.ok(hold.gain0 < inhale.gain1);
    assert.equal(hold.cutoff0, hold.cutoff1);
    assert.ok(exhale.gain1 < exhale.gain0);
    assert.ok(exhale.cutoff1 < exhale.cutoff0);
    assert.equal(holdOut.gain0, holdOut.gain1);
    assert.equal(holdOut.gain0, GAIN_HOLD_OUT);
    assert.ok(holdOut.gain0 > inhale.gain0);
    assert.ok(holdOut.gain0 < hold.gain0);

    const segs = [
      { phase: 'INHALE', start: 0, end: 4000, rateBpm: 6 },
      { phase: 'HOLD_IN', start: 4000, end: 8000, rateBpm: 6 },
      { phase: 'EXHALE', start: 8000, end: 12000, rateBpm: 6 },
      { phase: 'HOLD_OUT', start: 12000, end: 16000, rateBpm: 6 },
    ];
    const plan = planSwellRamps(segs, 0, 1500);
    assert.equal(plan.length, 1);
    assert.equal(plan[0].phase, 'INHALE');
    assert.ok(plan[0].gainTo > plan[0].gainFrom);
    assert.ok(plan[0].cutoffTo > plan[0].cutoffFrom);

    const dropPlan = planSwellRamps(segs, 4000, 4000 + HOLD_IN_DROP_MS);
    assert.equal(dropPlan[0].phase, 'HOLD_IN');
    assert.ok(dropPlan[0].gainFrom > dropPlan[0].gainTo);
    assert.equal(dropPlan[0].gainTo, GAIN_HOLD_IN);

    const holdPlan = planSwellRamps(segs, 5000, 6500);
    assert.equal(holdPlan[0].phase, 'HOLD_IN');
    assert.equal(holdPlan[0].gainFrom, holdPlan[0].gainTo);
    assert.equal(holdPlan[0].gainFrom, GAIN_HOLD_IN);
    assert.equal(holdPlan[0].cutoffFrom, holdPlan[0].cutoffTo);

    const exPlan = planSwellRamps(segs, 8000, 9500);
    assert.equal(exPlan[0].phase, 'EXHALE');
    assert.equal(exPlan[0].gainFrom, GAIN_HOLD_IN);
    assert.ok(exPlan[0].gainTo < exPlan[0].gainFrom);
    assert.ok(exPlan[0].cutoffTo < exPlan[0].cutoffFrom);

    const holdOutPlan = planSwellRamps(segs, 12500, 14000);
    assert.equal(holdOutPlan[0].phase, 'HOLD_OUT');
    assert.equal(holdOutPlan[0].gainFrom, GAIN_HOLD_OUT);
    assert.equal(holdOutPlan[0].gainTo, GAIN_HOLD_OUT);
    assert.ok(holdOutPlan[0].gainFrom < GAIN_HOLD_IN);
  });

  it('only includes segments inside the lookahead window', () => {
    const pacer = new AdaptivePacer();
    const tl = new BreathTimeline({ generator: pacer, rateBpm: 6 });
    tl.start(0);
    const plan = planSwellRamps(tl.segments, 0, LOOKAHEAD_MS);
    assert.ok(plan.length >= 1);
    for (const step of plan) {
      assert.ok(step.startMs < LOOKAHEAD_MS);
      assert.ok(step.endMs > 0);
    }
    const later = planSwellRamps(tl.segments, 50_000, 50_000 + LOOKAHEAD_MS);
    assert.ok(later.every((s) => s.endMs > 50_000 && s.startMs < 50_000 + LOOKAHEAD_MS));
  });

  it('interpolates when the window opens mid-phase', () => {
    const segs = [{ phase: 'INHALE', start: 0, end: 4000, rateBpm: 6 }];
    const mid = planSwellRamps(segs, 2000, 3500)[0];
    const shape = swellShapeForPhase('INHALE');
    assert.ok(mid.gainFrom > shape.gain0);
    assert.ok(mid.gainFrom < shape.gain1);
    assert.equal(mid.rampFromMs, 2000);
  });
});

describe('fillOceanNoise', () => {
  it('writes a non-silent, non-constant buffer', () => {
    const buf = new Float32Array(2048);
    fillOceanNoise(buf, () => 0.3);
    let min = Infinity;
    let max = -Infinity;
    let energy = 0;
    for (const s of buf) {
      if (s < min) min = s;
      if (s > max) max = s;
      energy += s * s;
    }
    assert.ok(energy > 0);
    assert.ok(max - min > 1e-6);
  });

  it('seals the looping swell buffer so the seam matches', () => {
    const buf = new Float32Array(2048);
    fillOceanNoise(buf);
    assert.ok(Math.abs(buf[0] - buf[buf.length - 1]) < 1e-6);
    const copy = Float32Array.from(buf);
    copy[0] = 0.4;
    copy[copy.length - 1] = -0.4;
    sealNoiseLoop(copy);
    assert.equal(copy[0], copy[copy.length - 1]);
  });
});

describe('AudioEngine', () => {
  it('sets play-and-record on navigator.audioSession when the API exists', () => {
    const session = { type: 'auto' };
    assert.equal(
      configureSessionAudioSession({ navigator: { audioSession: session } }),
      'play-and-record',
    );
    assert.equal(session.type, 'play-and-record');
    assert.equal(configureSessionAudioSession({}), null);
  });

  it('degrades when AudioContext is missing', async () => {
    const engine = new AudioEngine({ global: {} });
    const status = await engine.start();
    assert.equal(status.mode, 'unavailable');
    assert.ok(status.warning);
    assert.match(status.warning, /visuals only/i);
    const lines = formatAudioDebugLines(status);
    assert.ok(lines.some((l) => /WARN/.test(l)));
    assert.equal(engine.getRunningContext(), null);
  });

  it('builds master, swell, voice, and music buses and starts noise with start(when)', async () => {
    const engine = makeEngine();
    const status = await engine.start();
    assert.equal(status.mode, 'running');
    assert.ok(engine.master);
    assert.ok(engine.swellBus);
    assert.ok(engine.voiceBus);
    assert.ok(engine.musicBus);
    assert.equal(engine.ctx.lastSource.started, engine.ctx.currentTime);
    assert.equal(engine.ctx.lastSource.loop, true);
    assert.ok(engine.getRunningContext());
  });

  it('schedules swell ramps from timeline segment times on the audio clock', async () => {
    const engine = makeEngine();
    await engine.start();
    const pacer = new AdaptivePacer();
    const tl = new BreathTimeline({ generator: pacer, rateBpm: 6 });
    tl.start(0);
    let nowMs = 0;
    engine.followSession({ phase: 'PACED', timeline: tl }, () => nowMs);

    const gainEvents = engine._swellGain.gain.events.filter((e) => e.type === 'ramp' || e.type === 'set');
    assert.ok(gainEvents.length >= 2);
    const inhaleEnd = tl.segments[0].end;
    const mapped = engine.audioTimeForClockMs(inhaleEnd);
    assert.ok(
      engine._swellGain.gain.events.some(
        (e) => e.type === 'ramp' && Math.abs(e.time - mapped) < 1e-6,
      ),
    );
    assert.ok(engine.scheduled.some((s) => s.phase === 'INHALE'));
    assert.ok(engine._filter.frequency.events.some((e) => e.type === 'ramp'));
  });

  it('does not cancel the running swell ramp when the lookahead window grows', async () => {
    const engine = makeEngine();
    await engine.start();
    const pacer = new AdaptivePacer();
    const tl = new BreathTimeline({ generator: pacer, rateBpm: 6 });
    tl.start(0);
    let nowMs = 0;
    engine.followSession({ phase: 'PACED', timeline: tl }, () => nowMs);
    const cancelsAfterStart = engine._swellGain.gain.events.filter((e) => e.type === 'cancel').length;
    nowMs = 2600;
    engine.ctx.currentTime = 2.6;
    engine.tick();
    const cancelsAfterLookahead = engine._swellGain.gain.events.filter((e) => e.type === 'cancel').length;
    assert.equal(cancelsAfterLookahead, cancelsAfterStart);
    assert.ok(engine.scheduled.some((s) => s.phase === 'INHALE'));
  });


  it('reschedules future ramps after a rate change at the next inhale', async () => {
    const engine = makeEngine();
    await engine.start();
    const pacer = new AdaptivePacer();
    const tl = new BreathTimeline({ generator: pacer, rateBpm: 6 });
    tl.start(0);
    let nowMs = 7000;
    engine.ctx.currentTime = 7;
    engine.followSession({ phase: 'PACED', timeline: tl }, () => nowMs);
    const before = engine.scheduled.length;
    tl.queueRate(5.5, 7000);
    nowMs = 9000;
    engine.ctx.currentTime = 9;
    engine.tick();
    assert.ok(engine.scheduled.length > before);
    const nextInhale = tl.segments.find((s) => s.phase === 'INHALE' && s.start >= 7000);
    assert.equal(nextInhale.rateBpm, 5.5);
    assert.ok(engine.scheduled.some((s) => s.startMs === nextInhale.start));
  });

  it('wires the breath clock to AudioContext time while the engine is running', async () => {
    const engine = makeEngine();
    await engine.start();
    const clock = createBreathClock({ getAudioContext: () => engine.getRunningContext() });
    const t0 = clock.now();
    engine.ctx.currentTime = 0.25;
    const t1 = clock.now();
    assert.equal(clock.source(), 'audio');
    assert.ok(Math.abs(t1 - t0 - 250) < 1e-6);
  });

  it('keeps a box hold steady in the swell plan', () => {
    const box = new BoxPacer({
      id: '4-4-4-4',
      inhaleS: 4,
      holdInS: 4,
      exhaleS: 4,
      holdOutS: 4,
      rounds: 1,
    });
    const tl = new BreathTimeline({ generator: box, rateBpm: box.rateBpm });
    tl.start(0);
    const plan = planSwellRamps(tl.segments, 4500, 6000);
    assert.equal(plan[0].phase, 'HOLD_IN');
    assert.equal(plan[0].gainFrom, plan[0].gainTo);
    assert.equal(plan[0].gainFrom, GAIN_HOLD_IN);
    const holdOut = planSwellRamps(tl.segments, 12500, 14000);
    assert.equal(holdOut[0].phase, 'HOLD_OUT');
    assert.equal(holdOut[0].gainFrom, GAIN_HOLD_OUT);
  });
});
