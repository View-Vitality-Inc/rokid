import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AudioEngine,
  OCEAN_DRONE_HZ,
  OCEAN_GAIN,
  OCEAN_HIGHPASS_HZ,
} from '../../agent/lib/audio-engine.js';
import {
  DEFAULT_MUSIC_CHOICE,
  MUSIC_BUS_LEVEL,
  MUSIC_FADE_IN_MS,
  MUSIC_STORAGE_KEY,
  MusicChoice,
  loadMusicChoice,
  matchMusicVoice,
  musicChoiceMeta,
  normalizeMusicChoice,
  planMusicEnvelope,
  saveMusicChoice,
} from '../../agent/lib/music-catalog.js';
import { matchVoiceCommand } from '../../agent/adapters/speech-adapter.js';
import { COOLDOWN_MS } from '../../agent/lib/constants.js';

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
    this.detune = new FakeParam(0);
    this.started = null;
  }
  start(when) {
    this.started = when == null ? 0 : when;
  }
  stop() {}
}

class FakeAudioContext {
  constructor() {
    this.state = 'suspended';
    this.currentTime = 0;
    this.sampleRate = 22050;
    this.destination = new FakeNode();
    this.sources = [];
    this.oscillators = [];
  }
  createGain() {
    return new FakeGain();
  }
  createBiquadFilter() {
    return new FakeFilter();
  }
  createBuffer(channels, length, sampleRate) {
    return new FakeBuffer(channels, length, sampleRate);
  }
  createBufferSource() {
    const src = new FakeBufferSource();
    this.sources.push(src);
    this.lastSource = src;
    return src;
  }
  createOscillator() {
    const osc = new FakeOscillator();
    this.oscillators.push(osc);
    return osc;
  }
  decodeAudioData(buf) {
    return Promise.resolve(new FakeBuffer(1, buf?.byteLength || 8, this.sampleRate));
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

function memoryStorage(init = {}) {
  const map = new Map(Object.entries(init));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
  };
}

function makeEngine(overrides = {}) {
  return new AudioEngine({
    AudioContext: FakeAudioContext,
    global: {
      AudioContext: FakeAudioContext,
      AudioBufferSourceNode: { prototype: { start() {} } },
    },
    schedule: () => 1,
    clearSchedule: () => {},
    ...overrides,
  });
}

describe('music catalog choice', () => {
  it('normalizes the four catalog ids and defaults to none', () => {
    assert.equal(normalizeMusicChoice('ocean'), MusicChoice.OCEAN);
    assert.equal(normalizeMusicChoice('drone'), MusicChoice.OCEAN);
    assert.equal(musicChoiceMeta('ocean').label, 'Drone');
    assert.equal(musicChoiceMeta('ocean').shortLabel, 'DRONE');
    assert.equal(normalizeMusicChoice('RAIN'), MusicChoice.RAIN);
    assert.equal(normalizeMusicChoice('piano'), MusicChoice.PIANO);
    assert.equal(normalizeMusicChoice('off'), MusicChoice.NONE);
    assert.equal(normalizeMusicChoice('nope'), DEFAULT_MUSIC_CHOICE);
  });

  it('remembers the last choice in storage', () => {
    const storage = memoryStorage();
    assert.equal(loadMusicChoice(storage), MusicChoice.NONE);
    saveMusicChoice('rain', storage);
    assert.equal(storage.getItem(MUSIC_STORAGE_KEY), 'rain');
    assert.equal(loadMusicChoice(storage), MusicChoice.RAIN);
    saveMusicChoice('music-off-invalid', storage);
    assert.equal(loadMusicChoice(storage), MusicChoice.NONE);
  });
});

describe('music voice phrases', () => {
  it('matches the four spoken catalog commands', () => {
    assert.equal(matchMusicVoice('music drone'), 'music:ocean');
    assert.equal(matchMusicVoice('music ocean'), 'music:ocean');
    assert.equal(matchMusicVoice('please music rain'), 'music:rain');
    assert.equal(matchMusicVoice('Music Piano'), 'music:piano');
    assert.equal(matchMusicVoice('music off'), 'music:none');
    assert.equal(matchVoiceCommand('music drone'), 'music:ocean');
    assert.equal(matchVoiceCommand('music ocean'), 'music:ocean');
    assert.equal(matchVoiceCommand('music rain'), 'music:rain');
    assert.equal(matchVoiceCommand('music piano'), 'music:piano');
    assert.equal(matchVoiceCommand('music off'), 'music:none');
  });

  it('does not steal existing tap and voice fallbacks', () => {
    assert.equal(matchVoiceCommand('skip'), 'skip');
    assert.equal(matchVoiceCommand('stop'), 'stop');
    assert.equal(matchVoiceCommand('slower'), 'slower');
    assert.equal(matchVoiceCommand('faster'), 'faster');
    assert.equal(matchVoiceCommand('next'), 'next');
    assert.equal(matchVoiceCommand('begin'), 'begin');
    assert.equal(matchVoiceCommand('exit'), 'exit');
  });
});

describe('planMusicEnvelope', () => {
  it('fades in during baseline and holds through paced', () => {
    const start = planMusicEnvelope({
      choice: 'ocean',
      phase: 'BASELINE',
      nowMs: 0,
      phaseStartedAt: 0,
    });
    assert.equal(start.playing, true);
    assert.equal(start.fade, 'in');
    assert.equal(start.targetGain, MUSIC_BUS_LEVEL);
    assert.equal(start.fadeMs, MUSIC_FADE_IN_MS);

    const held = planMusicEnvelope({
      choice: 'ocean',
      phase: 'PACED',
      nowMs: 70_000,
      phaseStartedAt: 60_000,
    });
    assert.equal(held.fade, 'hold');
    assert.equal(held.targetGain, MUSIC_BUS_LEVEL);
  });

  it('fades out over cooldown and stays silent for none', () => {
    const out = planMusicEnvelope({
      choice: 'piano',
      phase: 'COOLDOWN',
      nowMs: 1000,
      phaseStartedAt: 0,
      cooldownMs: COOLDOWN_MS,
    });
    assert.equal(out.fade, 'out');
    assert.equal(out.targetGain, 0);
    assert.equal(out.fadeMs, COOLDOWN_MS - 1000);

    const none = planMusicEnvelope({ choice: 'none', phase: 'PACED' });
    assert.equal(none.playing, false);
    assert.equal(none.targetGain, 0);
  });
});

describe('AudioEngine music bus', () => {
  it('generates Ocean Drift and fades the music bus in during baseline', async () => {
    const engine = makeEngine({ musicChoice: 'ocean' });
    await engine.start();
    let nowMs = 0;
    engine.followSession({ phase: 'BASELINE', phaseStartedAt: 0, cooldownMs: COOLDOWN_MS }, () => nowMs);
    assert.ok(engine.ctx.oscillators.length >= 3);
    assert.ok(engine.ctx.oscillators.every((osc) => osc.type === 'sine'));
    assert.ok(engine.ctx.oscillators.every((osc) => osc.frequency.value >= OCEAN_DRONE_HZ));
    assert.equal(engine._oceanHighpass.type, 'highpass');
    assert.equal(engine._oceanHighpass.frequency.value, OCEAN_HIGHPASS_HZ);
    assert.ok(
      engine._oceanGain.gain.events.some(
        (e) => e.type === 'ramp' && Math.abs(e.value - OCEAN_GAIN) < 1e-9,
      ),
    );
    assert.equal(
      engine._oceanFilter.frequency.events.some((e) => e.type === 'cancel'),
      false,
    );
    assert.ok(engine.scheduled.some((s) => s.kind === 'music-fade' && s.fade === 'in'));
    const fade = engine.musicBus.gain.events.filter((e) => e.type === 'ramp');
    assert.ok(fade.some((e) => Math.abs(e.value - MUSIC_BUS_LEVEL) < 1e-9));
    assert.equal(engine.status().musicChoice, 'ocean');
  });

  it('loops a decoded rain sample onto the music bus', async () => {
    const engine = makeEngine({
      musicChoice: 'rain',
      loadMusicBytes: async () => new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer,
    });
    await engine.start();
    engine.followSession({ phase: 'BASELINE', phaseStartedAt: 0 }, () => 0);
    await new Promise((r) => setTimeout(r, 20));
    const loop = engine.ctx.sources.find((s) => s.loop && s.connections.includes(engine.musicBus));
    assert.ok(loop);
    assert.equal(loop.started, engine.ctx.currentTime);
    assert.ok(loop.buffer);
  });

  it('still ducks the music envelope while a catalog bed is selected', async () => {
    const engine = makeEngine({ musicChoice: 'ocean' });
    await engine.start();
    engine.followSession({ phase: 'PACED', phaseStartedAt: 0, timeline: { segments: [], ensureLookahead() {} } }, () => 0);
    engine.musicBus.gain.value = MUSIC_BUS_LEVEL;
    engine.scheduleMusicDuck({ playAtMs: 400, durationMs: 600, clockNow: () => 0 });
    assert.ok(engine.musicDuck.gain.events.some((e) => e.type === 'ramp' && e.value < 1));
    assert.equal(engine.musicBus.gain.value, MUSIC_BUS_LEVEL);
  });

  it('keeps music silent when the choice is none', async () => {
    const engine = makeEngine({ musicChoice: 'none' });
    await engine.start();
    engine.followSession({ phase: 'BASELINE', phaseStartedAt: 0 }, () => 0);
    assert.equal(engine.musicBus.gain.value, 0);
    assert.equal(engine.status().musicPlaying, false);
    assert.equal(engine.ctx.oscillators.length, 0);
  });
});
