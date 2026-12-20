import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { matchVoiceCommand } from '../../agent/adapters/speech-adapter.js';
import { createStorageAdapter } from '../../agent/adapters/storage-adapter.js';
import { AudioEngine } from '../../agent/lib/audio-engine.js';
import {
  LAST_MUSIC_BED_KEY,
  SWELL_STORAGE_KEY,
  VOICE_STORAGE_KEY,
  VOLUMES_STORAGE_KEY,
  ensureSessionPrefs,
  glyphForBreathPhase,
  loadSessionPrefs,
  saveSessionMusicChoice,
  saveSwellOn,
  saveVoiceOn,
  saveVolumes,
} from '../../agent/lib/session-prefs.js';
import { MUSIC_STORAGE_KEY } from '../../agent/lib/music-catalog.js';
import {
  SYNC_TARGET_MS,
  SyncReadout,
  formatSyncDebugLines,
  startSkewMs,
} from '../../agent/lib/sync-readout.js';

function memoryStorage() {
  const map = new Map();
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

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
  start() {}
  stop() {}
}

class FakeOscillator extends FakeNode {
  constructor() {
    super();
    this.type = 'sine';
    this.frequency = new FakeParam(440);
    this.started = null;
    this.stopped = null;
  }
  start(when) {
    this.started = when;
  }
  stop(when) {
    this.stopped = when;
  }
}

class FakeAudioContext {
  constructor() {
    this.state = 'suspended';
    this.currentTime = 0;
    this.sampleRate = 22050;
    this.destination = new FakeNode();
    this.lastOsc = null;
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
    return new FakeBufferSource();
  }
  createOscillator() {
    this.lastOsc = new FakeOscillator();
    return this.lastOsc;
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

describe('session voice phrases', () => {
  it('matches the Milestone E commands and keeps existing fallbacks', () => {
    assert.equal(matchVoiceCommand('voice off'), 'voice:off');
    assert.equal(matchVoiceCommand('voice on'), 'voice:on');
    assert.equal(matchVoiceCommand('swell off'), 'swell:off');
    assert.equal(matchVoiceCommand('swell on'), 'swell:on');
    assert.equal(matchVoiceCommand('music off'), 'music:none');
    assert.equal(matchVoiceCommand('eyes closed'), 'eyes:closed');
    assert.equal(matchVoiceCommand('skip'), 'skip');
    assert.equal(matchVoiceCommand('stop'), 'stop');
    assert.equal(matchVoiceCommand('slower'), 'slower');
    assert.equal(matchVoiceCommand('faster'), 'faster');
    assert.equal(matchVoiceCommand('next'), 'next');
    assert.equal(matchVoiceCommand('begin'), 'begin');
    assert.equal(matchVoiceCommand('exit'), 'exit');
  });
});

describe('session prefs', () => {
  it('persists voice, music, and volumes in local storage', () => {
    const storage = memoryStorage();
    const defaults = ensureSessionPrefs(storage);
    assert.equal(defaults.voiceOn, true);
    assert.equal(defaults.swellOn, true);
    assert.equal(storage.getItem(VOICE_STORAGE_KEY), '1');
    assert.equal(storage.getItem(SWELL_STORAGE_KEY), '1');
    assert.ok(storage.getItem(VOLUMES_STORAGE_KEY));
    assert.equal(storage.getItem(MUSIC_STORAGE_KEY), 'none');

    saveVoiceOn(false, storage);
    saveSwellOn(false, storage);
    saveVolumes({ swell: 0.5, voice: 0.8, music: 0.4 }, storage);
    saveSessionMusicChoice('rain', storage);
    const loaded = loadSessionPrefs(storage);
    assert.equal(loaded.voiceOn, false);
    assert.equal(loaded.swellOn, false);
    assert.equal(loaded.musicChoice, 'rain');
    assert.equal(loaded.lastMusicBed, 'rain');
    assert.equal(storage.getItem(LAST_MUSIC_BED_KEY), 'rain');
    assert.deepEqual(loaded.volumes, { swell: 0.5, voice: 0.8, music: 0.4 });

    saveSessionMusicChoice('none', storage);
    const muted = loadSessionPrefs(storage);
    assert.equal(muted.musicChoice, 'none');
    assert.equal(muted.lastMusicBed, 'rain');
  });

  it('uses the storage adapter memory fallback in Node', () => {
    const storage = createStorageAdapter();
    saveVoiceOn(false, storage);
    assert.equal(loadSessionPrefs(storage).voiceOn, false);
  });
});

describe('eyes-closed glyph', () => {
  it('maps timeline phases to one small glyph', () => {
    assert.equal(glyphForBreathPhase('INHALE'), '\u2191');
    assert.equal(glyphForBreathPhase('EXHALE'), '\u2193');
    assert.equal(glyphForBreathPhase('HOLD_IN'), '\u00B7');
    assert.equal(glyphForBreathPhase('HOLD_OUT'), '\u00B7');
    assert.equal(glyphForBreathPhase(''), '\u25CB');
  });
});

describe('sync readout', () => {
  it('computes rolling mean and max start skew from scheduled play vs actual start', () => {
    const readout = new SyncReadout({ window: 4 });
    readout.noteScheduled({
      key: 'a',
      cueId: 'breathe-in',
      text: 'Breathe in',
      boundaryMs: 1000,
      playAtMs: 800,
    });
    readout.noteActualStart('a', 812, 'audio-clock');
    readout.noteScheduled({
      key: 'b',
      cueId: 'breathe-out',
      text: 'Breathe out',
      boundaryMs: 5000,
      playAtMs: 4800,
    });
    readout.noteActualStart('b', 4788, 'onset');
    const stats = readout.stats();
    assert.equal(stats.count, 2);
    assert.equal(stats.meanMs, 0);
    assert.equal(stats.maxMs, 12);
    assert.equal(startSkewMs(812, 800), 12);
    const lines = formatSyncDebugLines(readout).join('\n');
    assert.match(lines, /mean/);
    assert.match(lines, /max/);
    assert.match(lines, /bound 5000/);
    assert.match(lines, /start 4788/);
    assert.match(lines, /UNVERIFIED/);
    assert.match(lines, new RegExp(String(SYNC_TARGET_MS)));
    assert.doesNotMatch(lines, /measured skew/i);
  });
});

describe('confirm tick and voice mute', () => {
  it('plays a confirm tick on the master bus and mutes only the voice bus', async () => {
    const engine = makeEngine();
    await engine.start();
    assert.equal(engine.getVoiceEnabled(), true);
    assert.equal(engine.playConfirmTick(), true);
    assert.ok(engine.scheduled.some((s) => s.kind === 'confirm-tick'));
    engine.setVoiceEnabled(false);
    assert.equal(engine.voiceBus.gain.value, 0);
    assert.equal(engine.swellBus.gain.value, 1);
    engine.setBusVolumes({ swell: 0.6, voice: 0.7, music: 0.5 });
    engine.setVoiceEnabled(true);
    assert.equal(engine.voiceBus.gain.value, 0.7);
    assert.equal(engine.swellBus.gain.value, 0.6);
  });

  it('mutes only the swell bus and keeps the stored swell volume', async () => {
    const engine = makeEngine();
    await engine.start();
    engine.setBusVolumes({ swell: 0.6, voice: 0.7, music: 0.5 });
    engine.setSwellEnabled(false);
    assert.equal(engine.getSwellEnabled(), false);
    assert.equal(engine.swellBus.gain.value, 0);
    assert.equal(engine.voiceBus.gain.value, 0.7);
    engine.setBusVolumes({ swell: 0.4, voice: 0.7, music: 0.5 });
    assert.equal(engine.swellBus.gain.value, 0);
    engine.setSwellEnabled(true);
    assert.equal(engine.swellBus.gain.value, 0.4);
  });
});
