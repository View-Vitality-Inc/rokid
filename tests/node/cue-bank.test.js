import assert from 'node:assert/strict';
import { describe, it, beforeEach } from 'node:test';
import { AdaptivePacer, BoxPacer } from '../../agent/lib/adaptive-pacer.js';
import { AudioEngine, duckGainFromDb, DUCK_DEPTH_DB } from '../../agent/lib/audio-engine.js';
import { BreathPhase, BreathTimeline } from '../../agent/lib/breath-timeline.js';
import {
  ALL_CUE_IDS,
  CHANGES_ONLY_AFTER_CYCLES,
  CUE_TEXTS,
  CueBank,
  CueId,
  PLACEHOLDER_CUE_LEAD_MS,
  cadenceCueForPhase,
  cycleSpeaksCadence,
  detectCueFeatures,
  getCueLeadMs,
  isCueLeadMeasured,
  isPlayableCueBuffer,
  isPcmCueFormat,
  pcmBytesToAudioBuffer,
  planCueEvents,
  resetCueLeadToPlaceholder,
  resetSpeechPlayerLatencyToPlaceholder,
  selectCuePlaybackPath,
  setMeasuredCueLeadMs,
  setStartWhenReliable,
  startLiveSpeechCue,
  synthesizeCueBytes,
  thinningStage,
} from '../../agent/lib/cue-bank.js';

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
    this.duration = length / sampleRate;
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
  }
  createGain() {
    return new FakeGain();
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
  decodeAudioData() {
    return Promise.resolve(new FakeBuffer(1, 2205, this.sampleRate));
  }
  async resume() {
    this.state = 'running';
  }
  async close() {
    this.state = 'closed';
  }
}

class FakeSourceProto {
  start() {}
}

function makeEngine() {
  return new AudioEngine({
    AudioContext: FakeAudioContext,
    global: { AudioContext: FakeAudioContext, AudioBufferSourceNode: FakeSourceProto },
    schedule: () => 1,
    clearSchedule: () => {},
  });
}

function adaptiveTimeline(rateBpm = 6) {
  const pacer = new AdaptivePacer();
  const tl = new BreathTimeline({ generator: pacer, rateBpm, lookaheadCycles: 16 });
  tl.start(0);
  tl.ensureLookahead(CHANGES_ONLY_AFTER_CYCLES * (60 / rateBpm) * 1000 + 20_000);
  return tl;
}

function boxTimeline(rounds = 4) {
  const box = new BoxPacer({
    id: '4-4-4-4',
    inhaleS: 4,
    holdInS: 4,
    exhaleS: 4,
    holdOutS: 4,
    rounds,
  });
  const tl = new BreathTimeline({ generator: box, rateBpm: box.rateBpm, lookaheadCycles: 8 });
  tl.start(0);
  tl.ensureLookahead(rounds * 16_000);
  return tl;
}

beforeEach(() => {
  resetCueLeadToPlaceholder();
  resetSpeechPlayerLatencyToPlaceholder();
  setStartWhenReliable(null);
});

describe('thinning', () => {
  it('counts cycles off the timeline: full for 1–3, every 3rd, then changes only', () => {
    assert.equal(thinningStage(0), 'full');
    assert.equal(thinningStage(1), 'full');
    assert.equal(thinningStage(2), 'full');
    assert.equal(cycleSpeaksCadence(0), true);
    assert.equal(cycleSpeaksCadence(2), true);
    assert.equal(cycleSpeaksCadence(3), false);
    assert.equal(cycleSpeaksCadence(4), false);
    assert.equal(cycleSpeaksCadence(5), true);
    assert.equal(thinningStage(5), 'periodic');
    assert.equal(cycleSpeaksCadence(11), true);
    assert.equal(thinningStage(12), 'changes-only');
    assert.equal(cycleSpeaksCadence(12), false);
  });

  it('plans every boundary in cycles 1–3 and thins later adaptive cycles', () => {
    const tl = adaptiveTimeline(6);
    const lead = 0;
    const first = planCueEvents({
      segments: tl.segments,
      fromMs: 0,
      untilMs: 70_000,
      leadMs: lead,
      sessionPhase: 'PACED',
    });
    const cadence = first.filter((e) => e.kind === 'cadence');
    const cycles012 = cadence.filter((e) => e.cycleIndex <= 2);
    assert.ok(cycles012.some((e) => e.cueId === CueId.BREATHE_IN && e.cycleIndex === 0));
    assert.ok(cycles012.some((e) => e.cueId === CueId.BREATHE_OUT && e.cycleIndex === 0));
    assert.equal(
      cycles012.filter((e) => e.cycleIndex === 0).length,
      2,
    );
    assert.equal(cadence.filter((e) => e.cycleIndex === 3).length, 0);
    assert.equal(cadence.filter((e) => e.cycleIndex === 4).length, 0);
    assert.ok(cadence.some((e) => e.cycleIndex === 5 && e.cueId === CueId.BREATHE_IN));
  });

  it('speaks Hold on box holds in the early cycles', () => {
    const tl = boxTimeline(4);
    assert.equal(cadenceCueForPhase(BreathPhase.HOLD_IN), CueId.HOLD);
    assert.equal(cadenceCueForPhase(BreathPhase.HOLD_OUT), CueId.HOLD);
    const plan = planCueEvents({
      segments: tl.segments,
      fromMs: 0,
      untilMs: 16_000,
      leadMs: 0,
      sessionPhase: 'PACED',
      protocolRounds: 4,
    });
    const c0 = plan.filter((e) => e.cycleIndex === 0 && e.kind === 'cadence');
    assert.deepEqual(
      c0.map((e) => e.cueId),
      [CueId.BREATHE_IN, CueId.HOLD, CueId.BREATHE_OUT, CueId.HOLD],
    );
  });

  it('emits last-round, slower, and cooldown change cues from timeline state', () => {
    const tl = adaptiveTimeline(6);
    tl.queueRate(5.5, 1000);
    tl.ensureLookahead(40_000);
    const slowerAt = tl.segments.find((s) => s.phase === 'INHALE' && s.rateBpm === 5.5);
    assert.ok(slowerAt);
    const plan = planCueEvents({
      segments: tl.segments,
      fromMs: 0,
      untilMs: slowerAt.start + 50,
      leadMs: 0,
      sessionPhase: 'PACED',
    });
    assert.ok(plan.some((e) => e.cueId === CueId.SLOWER && e.kind === 'change'));

    const box = boxTimeline(3);
    const last = planCueEvents({
      segments: box.segments,
      fromMs: 0,
      untilMs: 3 * 16_000,
      leadMs: 0,
      sessionPhase: 'PACED',
      protocolRounds: 3,
    });
    assert.ok(last.some((e) => e.cueId === CueId.LAST_ROUND && e.cycleIndex === 2));

    const cool = planCueEvents({
      segments: tl.segments,
      fromMs: 0,
      untilMs: 500,
      leadMs: 0,
      sessionPhase: 'COOLDOWN',
      cooldownStartedAt: 100,
    });
    assert.ok(cool.some((e) => e.cueId === CueId.SETTLE));
  });
});

describe('scheduling decisions', () => {
  it('places play time at boundary minus lead, using the placeholder until measured', () => {
    assert.equal(getCueLeadMs(), PLACEHOLDER_CUE_LEAD_MS);
    assert.equal(isCueLeadMeasured(), false);
    const tl = adaptiveTimeline(6);
    const inhale = tl.segments.find((s) => s.phase === 'INHALE' && s.cycleIndex === 0);
    const plan = planCueEvents({
      segments: tl.segments,
      fromMs: -1000,
      untilMs: 2000,
      sessionPhase: 'PACED',
    });
    const cue = plan.find((e) => e.cueId === CueId.BREATHE_IN && e.cycleIndex === 0);
    assert.ok(cue);
    assert.equal(cue.boundaryMs, inhale.start);
    assert.equal(cue.playAtMs, inhale.start - PLACEHOLDER_CUE_LEAD_MS);

    setMeasuredCueLeadMs(140);
    assert.equal(isCueLeadMeasured(), true);
    const measured = planCueEvents({
      segments: tl.segments,
      fromMs: -1000,
      untilMs: 2000,
      sessionPhase: 'PACED',
    });
    const cue2 = measured.find((e) => e.cueId === CueId.BREATHE_IN && e.cycleIndex === 0);
    assert.equal(cue2.playAtMs, inhale.start - 140);
  });

  it('only returns cues whose play time sits inside the lookahead window', () => {
    const tl = adaptiveTimeline(6);
    const plan = planCueEvents({
      segments: tl.segments,
      fromMs: 0,
      untilMs: 1500,
      leadMs: 200,
      sessionPhase: 'PACED',
    });
    for (const ev of plan) {
      assert.ok(ev.boundaryMs >= 0);
      assert.ok(ev.boundaryMs < 1500);
      assert.equal(ev.playAtMs, ev.boundaryMs - 200);
    }
  });
});

describe('fallback selection', () => {
  it('uses SpeechAudioPlayer until start(when) is measured reliable', () => {
    const features = detectCueFeatures({
      speechSynthesis: { synthesize() {}, speak() {} },
      SpeechSynthesisUtterance: function Utterance() {},
      SpeechAudioPlayer: function Player() {},
      AudioContext: FakeAudioContext,
      AudioBufferSourceNode: FakeSourceProto,
    });
    assert.equal(features.synthesize, true);
    assert.equal(features.startWhen, true);
    assert.equal(selectCuePlaybackPath(features), 'speech-player');
    setStartWhenReliable(true);
    assert.equal(selectCuePlaybackPath(features), 'webaudio');
  });

  it('falls back to SpeechAudioPlayer when start(when) is unreliable', () => {
    const features = {
      synthesize: true,
      SpeechAudioPlayer: true,
      SpeechSynthesisUtterance: true,
      startWhen: true,
      decodeAudioData: true,
      AudioContext: true,
    };
    assert.equal(
      selectCuePlaybackPath(features, { startWhenReliable: false }),
      'speech-player',
    );
    assert.equal(
      selectCuePlaybackPath({ ...features, startWhen: false }),
      'speech-player',
    );
  });

  it('plays no voice when synthesize is missing, even if speak exists', () => {
    const features = detectCueFeatures({
      speechSynthesis: { speak() {} },
      SpeechSynthesisUtterance: function Utterance() {},
      AudioContext: FakeAudioContext,
    });
    assert.equal(features.synthesize, false);
    assert.equal(features.speak, true);
    assert.equal(selectCuePlaybackPath(features), 'none');
  });

  it('can use cached audio on the webaudio path without synthesize', () => {
    const features = {
      synthesize: false,
      SpeechAudioPlayer: false,
      SpeechSynthesisUtterance: false,
      startWhen: true,
      decodeAudioData: true,
      AudioContext: true,
    };
    assert.equal(selectCuePlaybackPath(features, { hasCachedAudio: true }), 'webaudio');
    assert.equal(selectCuePlaybackPath(features, { hasCachedAudio: false }), 'none');
  });

  it('rejects empty decoded buffers as unplayable', () => {
    assert.equal(isPlayableCueBuffer(null), false);
    assert.equal(isPlayableCueBuffer({ duration: 0, length: 0 }), false);
    assert.equal(isPlayableCueBuffer({ duration: 0.4, length: 100 }), true);
  });
});

describe('ducking', () => {
  it('ramps the music duck envelope even when no music track is loaded', async () => {
    const engine = makeEngine();
    await engine.start();
    assert.equal(engine.musicBus.gain.value, 0);
    engine.scheduleMusicDuck({ playAtMs: 400, durationMs: 600, clockNow: () => 0 });
    const events = engine.musicDuck.gain.events;
    assert.ok(events.some((e) => e.type === 'ramp' && e.value < 1));
    const ducked = duckGainFromDb(DUCK_DEPTH_DB);
    assert.ok(ducked < 0.4 && ducked > 0.2);
    assert.ok(events.some((e) => e.type === 'ramp' && Math.abs(e.value - ducked) < 1e-9));
    assert.ok(events.some((e) => e.type === 'ramp' && e.value === 1));
    assert.ok(engine.scheduled.some((s) => s.kind === 'duck'));
  });
});

describe('CueBank prepare', () => {
  it('never calls speak() and degrades to none without synthesize', async () => {
    let speakCalls = 0;
    const bank = new CueBank({
      global: {
        speechSynthesis: {
          speak() {
            speakCalls += 1;
          },
        },
      },
      storage: {
        getItem: () => null,
        setItem() {},
      },
    });
    const status = await bank.prepare();
    assert.equal(status.path, 'none');
    assert.equal(speakCalls, 0);
    assert.match(status.warning, /Swell and visuals continue/);
  });

  it('synthesizes, caches, and schedules start(when) on the webaudio path', async () => {
    const stored = new Map();
    let speakCalls = 0;
    let synthCalls = 0;
    class Utterance {
      constructor(text) {
        this.text = text;
        this.voice = null;
      }
    }
    const globalObj = {
      AudioContext: FakeAudioContext,
      AudioBufferSourceNode: FakeSourceProto,
      SpeechSynthesisUtterance: Utterance,
      SpeechAudioPlayer: class {
        play() {}
        destroy() {}
      },
      speechSynthesis: {
        speak() {
          speakCalls += 1;
        },
        async synthesize() {
          synthCalls += 1;
          const listeners = {};
          const task = {
            audioConfig: { format: 'mp3' },
            finished: Promise.resolve({ duration: 0.4 }),
            addEventListener(type, fn) {
              listeners[type] = fn;
              if (type === 'chunk') fn({ audio: new Uint8Array([9, 8, 7, 6]) });
            },
          };
          return task;
        },
      },
    };
    setStartWhenReliable(true);
    const engine = makeEngine();
    await engine.start();
    const bank = new CueBank({
      engine,
      global: globalObj,
      storage: {
        getItem: (k) => (stored.has(k) ? stored.get(k) : null),
        setItem: (k, v) => stored.set(k, v),
      },
      schedule: (fn) => {
        fn();
        return 1;
      },
      clearSchedule: () => {},
    });
    const status = await bank.prepare();
    assert.equal(speakCalls, 0);
    assert.equal(synthCalls, ALL_CUE_IDS.length);
    assert.equal(status.path, 'webaudio');
    assert.ok(stored.size >= ALL_CUE_IDS.length);

    const tl = adaptiveTimeline(6);
    let nowMs = 0;
    bank.followSession({ phase: 'PACED', timeline: tl, phaseStartedAt: 0 }, () => nowMs);
    assert.ok(bank.scheduled.some((e) => e.cueId === CueId.BREATHE_IN));
    assert.ok(engine.scheduled.some((s) => s.kind === 'duck'));
    assert.equal(CUE_TEXTS[CueId.BREATHE_IN], 'Breathe in');
  });

  it('captures chunks that fire as soon as the synthesize task is delivered', async () => {
    class Utterance {
      constructor(text) {
        this.text = text;
      }
    }
    const audio = new Uint8Array([4, 5, 6, 7]);
    const globalObj = {
      SpeechSynthesisUtterance: Utterance,
      speechSynthesis: {
        synthesize() {
          const listeners = [];
          const task = {
            audioConfig: { format: 'mp3' },
            finished: Promise.resolve({ duration: 0.2 }),
            addEventListener(type, fn) {
              listeners.push([type, fn]);
            },
          };
          // Thenable delivers the task, then emits chunks on the next microtask.
          // Attaching only after `await synthesize()` misses that turn.
          return {
            then(onFulfilled) {
              queueMicrotask(() => {
                for (const [type, fn] of listeners) {
                  if (type === 'chunk') fn({ audio });
                  if (type === 'end') fn({});
                }
              });
              onFulfilled(task);
            },
          };
        },
      },
    };
    const rendered = await synthesizeCueBytes(globalObj, 'Hold');
    assert.equal(rendered.bytes.byteLength, audio.byteLength);
    assert.deepEqual(Array.from(rendered.bytes), Array.from(audio));
  });

  it('logs and marks prepare incomplete when the session stops waiting', () => {
    const bank = new CueBank({
      storage: { getItem: () => null, setItem() {} },
    });
    const status = bank.notePrepareIncomplete('session start wait elapsed');
    assert.equal(status.ready, false);
    assert.match(status.warning, /did not complete/);
  });

  it('builds a playable buffer from PCM cue bytes instead of decodeAudioData', async () => {
    assert.equal(isPcmCueFormat('pcm'), true);
    assert.equal(isPcmCueFormat('mp3'), false);
    const pcm = new Uint8Array(8);
    const view = new DataView(pcm.buffer);
    view.setInt16(0, 0, true);
    view.setInt16(2, 16384, true);
    view.setInt16(4, -16384, true);
    view.setInt16(6, 0, true);

    let decodeCalls = 0;
    class PcmAudioContext extends FakeAudioContext {
      decodeAudioData() {
        decodeCalls += 1;
        return Promise.reject(new Error('decodeAudioData wants encoded audio'));
      }
    }
    class Utterance {
      constructor(text) {
        this.text = text;
      }
    }
    const globalObj = {
      AudioContext: PcmAudioContext,
      AudioBufferSourceNode: FakeSourceProto,
      SpeechSynthesisUtterance: Utterance,
      SpeechAudioPlayer: class {
        play() {}
      },
      speechSynthesis: {
        speak() {},
        async synthesize() {
          return {
            audioConfig: { format: 'pcm', sampleRate: 16000, channels: 1, sampleFormat: 's16' },
            finished: Promise.resolve({ duration: 0.1 }),
            addEventListener(type, fn) {
              if (type === 'chunk') fn({ audio: pcm });
            },
          };
        },
      },
    };
    const engine = new AudioEngine({
      AudioContext: PcmAudioContext,
      global: { AudioContext: PcmAudioContext, AudioBufferSourceNode: FakeSourceProto },
      schedule: () => 1,
      clearSchedule: () => {},
    });
    await engine.start();
    setStartWhenReliable(true);
    const bank = new CueBank({
      engine,
      global: globalObj,
      storage: { getItem: () => null, setItem() {} },
      schedule: (fn) => {
        fn();
        return 1;
      },
      clearSchedule: () => {},
    });
    const status = await bank.prepare();
    assert.equal(status.path, 'webaudio');
    assert.equal(decodeCalls, 0);
    const clip = bank.clips.get(CueId.BREATHE_IN);
    assert.ok(clip?.buffer);
    assert.equal(clip.buffer.sampleRate, 16000);
    const built = pcmBytesToAudioBuffer(engine.ctx, pcm, {
      format: 'pcm',
      sampleRate: 16000,
      channels: 1,
      sampleFormat: 's16',
    });
    assert.ok(built);
    assert.ok(Math.abs(built.getChannelData()[1] - 0.5) < 1e-6);
  });

  it('falls back to SpeechAudioPlayer when a webaudio cue has no decoded buffer', async () => {
    let playCalls = 0;
    class Utterance {
      constructor(text) {
        this.text = text;
      }
    }
    const globalObj = {
      AudioContext: FakeAudioContext,
      AudioBufferSourceNode: FakeSourceProto,
      SpeechSynthesisUtterance: Utterance,
      SpeechAudioPlayer: class {
        play() {
          playCalls += 1;
        }
      },
      speechSynthesis: {
        speak() {},
        async synthesize() {
          return {
            audioConfig: { format: 'mp3' },
            finished: Promise.resolve({ duration: 0.2 }),
            addEventListener(type, fn) {
              if (type === 'chunk') fn({ audio: new Uint8Array([1, 2, 3, 4]) });
            },
          };
        },
      },
    };
    setStartWhenReliable(true);
    const engine = makeEngine();
    await engine.start();
    const bank = new CueBank({
      engine,
      global: globalObj,
      storage: { getItem: () => null, setItem() {} },
      schedule: (fn) => {
        fn();
        return 1;
      },
      clearSchedule: () => {},
    });
    await bank.prepare();
    assert.equal(bank.path, 'webaudio');
    for (const clip of bank.clips.values()) clip.buffer = null;
    const tl = adaptiveTimeline(6);
    bank.followSession({ phase: 'PACED', timeline: tl, phaseStartedAt: 0 }, () => 0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(playCalls >= 1);
  });

  it('plays cues through SpeechAudioPlayer when start(when) is unmeasured', async () => {
    let playCalls = 0;
    let volumeSet = null;
    class Utterance {
      constructor(text) {
        this.text = text;
      }
    }
    const globalObj = {
      AudioContext: FakeAudioContext,
      AudioBufferSourceNode: FakeSourceProto,
      SpeechSynthesisUtterance: Utterance,
      SpeechAudioPlayer: class {
        constructor() {
          this.audioPlayer = { volume: 0.2 };
        }
        play() {
          playCalls += 1;
          volumeSet = this.audioPlayer.volume;
        }
      },
      speechSynthesis: {
        speak() {},
        async synthesize() {
          return {
            audioConfig: { format: 'mp3' },
            finished: Promise.resolve({ duration: 0.2 }),
            addEventListener(type, fn) {
              if (type === 'chunk') fn({ audio: new Uint8Array([1, 2, 3, 4]) });
            },
          };
        },
      },
    };
    const engine = makeEngine();
    await engine.start();
    const bank = new CueBank({
      engine,
      global: globalObj,
      storage: { getItem: () => null, setItem() {} },
      schedule: (fn) => {
        fn();
        return 1;
      },
      clearSchedule: () => {},
    });
    const status = await bank.prepare();
    assert.equal(status.path, 'speech-player');
    const tl = adaptiveTimeline(6);
    bank.followSession({ phase: 'PACED', timeline: tl, phaseStartedAt: 0 }, () => 0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(playCalls >= 1);
    assert.equal(volumeSet, 1);
  });

  it('plays SpeechAudioPlayer on a live task before synthesize finished', async () => {
    let playCalls = 0;
    let playedBeforeFinished = false;
    let playTask = null;
    const prepareTasks = [];
    class Utterance {
      constructor(text) {
        this.text = text;
      }
    }
    const globalObj = {
      AudioContext: FakeAudioContext,
      AudioBufferSourceNode: FakeSourceProto,
      SpeechSynthesisUtterance: Utterance,
      SpeechAudioPlayer: class {
        constructor(task) {
          this.task = task;
          this.audioPlayer = { volume: 0.2 };
        }
        play() {
          playCalls += 1;
          playTask = this.task;
          playedBeforeFinished = this.task?.state !== 'completed';
        }
      },
      speechSynthesis: {
        speak() {},
        async synthesize() {
          let resolveFinished;
          const task = {
            state: 'running',
            audioConfig: { format: 'mp3' },
            finished: new Promise((resolve) => {
              resolveFinished = resolve;
            }),
            addEventListener(type, fn) {
              if (type === 'chunk') fn({ audio: new Uint8Array([1, 2, 3, 4]) });
            },
          };
          const finish = () => {
            task.state = 'completed';
            resolveFinished({ duration: 0.2 });
          };
          if (prepareTasks.length < ALL_CUE_IDS.length) {
            prepareTasks.push(task);
            queueMicrotask(finish);
          } else {
            setTimeout(finish, 40);
          }
          return task;
        },
      },
    };
    const engine = makeEngine();
    await engine.start();
    const bank = new CueBank({
      engine,
      global: globalObj,
      storage: { getItem: () => null, setItem() {} },
      schedule: (fn) => {
        fn();
        return 1;
      },
      clearSchedule: () => {},
    });
    const status = await bank.prepare();
    assert.equal(status.path, 'speech-player');
    assert.equal(prepareTasks.length, ALL_CUE_IDS.length);
    assert.ok(prepareTasks.every((task) => task.state === 'completed'));
    const tl = adaptiveTimeline(6);
    bank.followSession({ phase: 'PACED', timeline: tl, phaseStartedAt: 0 }, () => 0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(playCalls >= 1);
    assert.equal(playedBeforeFinished, true);
    assert.equal(prepareTasks.includes(playTask), false);
    const live = await startLiveSpeechCue(globalObj, 'Hold');
    assert.ok(live?.player);
    assert.equal(live.task.state, 'running');
  });
});
