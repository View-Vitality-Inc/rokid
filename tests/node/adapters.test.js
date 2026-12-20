import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createBluetoothAdapter,
  HR_SERVICE_ALIAS,
} from '../../agent/adapters/bluetooth-adapter.js';
import { createPlatform } from '../../agent/adapters/platform.js';
import { exitAgent } from '../../agent/adapters/exit-agent.js';
import {
  matchRoundsVoice,
  matchVoiceCommand,
} from '../../agent/adapters/speech-adapter.js';
import { createStorageAdapter } from '../../agent/adapters/storage-adapter.js';
import {
  createTtsAdapter,
  estimateTtsDurationMs,
} from '../../agent/adapters/tts-adapter.js';
import { BleHeartRateSource } from '../../agent/lib/ble-heart-rate-source.js';
import { ConnectionStates } from '../../agent/lib/heart-rate-source.js';

describe('createBluetoothAdapter', () => {
  it('classifies missing API', () => {
    const ble = createBluetoothAdapter({ bluetooth: null });
    assert.equal(ble.classify(), 'no_api');
    assert.equal(ble.available(), false);
  });

  it('requestDevice rejects when unavailable', async () => {
    const ble = createBluetoothAdapter({ bluetooth: null });
    await assert.rejects(() => ble.requestDevice(), (err) => err.code === 'BLE_UNAVAILABLE');
  });

  it('forwards requestDevice with AIUI name|services filters (no namePrefix/MAC)', async () => {
    const calls = [];
    const ble = createBluetoothAdapter({
      bluetooth: {
        requestDevice: async (opts) => {
          calls.push(opts);
          return { id: 'fake' };
        },
      },
    });
    assert.equal(ble.classify(), 'ready');
    const device = await ble.requestDevice();
    assert.equal(device.id, 'fake');
    assert.equal(calls[0].filters.every((f) => !f.namePrefix), true);
    assert.ok(calls[0].filters.some((f) => f.name === 'Polar H10'));
    assert.ok(calls[0].filters.some((f) => f.services?.includes(HR_SERVICE_ALIAS)));
    assert.ok(calls[0].optionalServices?.length >= 1);
    assert.equal(calls[0].filters.every((f) => !f.id && !f.address && !f.deviceId), true);
  });
});

describe('BleHeartRateSource + adapter', () => {
  it('errors cleanly without bluetooth', async () => {
    const src = new BleHeartRateSource({ bluetooth: null });
    await assert.rejects(() => src.connect());
    assert.equal(src.getState(), ConnectionStates.ERROR);
  });
});

describe('matchVoiceCommand', () => {
  it('maps phrases', () => {
    assert.equal(matchVoiceCommand('please start a reset'), 'start');
    assert.equal(matchVoiceCommand('Start session'), 'start');
    assert.equal(matchVoiceCommand('begin'), 'begin');
    assert.equal(matchVoiceCommand('Begin breathing'), 'begin');
    assert.equal(matchVoiceCommand('Begin'), 'begin');
    assert.equal(matchVoiceCommand('next'), 'next');
    assert.equal(matchVoiceCommand('Next please'), 'next');
    assert.equal(matchVoiceCommand('exit'), 'exit');
    assert.equal(matchVoiceCommand('please Exit now'), 'exit');
    assert.equal(matchVoiceCommand('Pair sensor'), 'pair');
    assert.equal(matchVoiceCommand('retry'), 'retry');
    assert.equal(matchVoiceCommand('Breathe again'), 'again');
    assert.equal(matchVoiceCommand('go home'), 'home');
    assert.equal(matchVoiceCommand('Demo signal'), 'demo');
    assert.equal(matchVoiceCommand('cycle'), 'cycle');
    assert.equal(matchVoiceCommand('4-4-4-4'), 'protocol:4-4-4-4');
    assert.equal(matchVoiceCommand('3 3 3 3'), 'protocol:3-3-3-3');
    assert.equal(matchVoiceCommand('skip'), 'skip');
    assert.equal(matchVoiceCommand('SKIP please'), 'skip');
    assert.equal(matchVoiceCommand('STOP now'), 'stop');
    assert.equal(matchVoiceCommand('too fast'), 'slower');
    assert.equal(matchVoiceCommand('go faster'), 'faster');
    assert.equal(matchVoiceCommand('two rounds'), 'rounds:2');
    assert.equal(matchVoiceCommand('Five rounds please'), 'rounds:5');
    assert.equal(matchVoiceCommand('9 rounds'), 'rounds:9');
    assert.equal(matchVoiceCommand('music drone'), 'music:ocean');
    assert.equal(matchVoiceCommand('music ocean'), 'music:ocean');
    assert.equal(matchVoiceCommand('music rain'), 'music:rain');
    assert.equal(matchVoiceCommand('music piano'), 'music:piano');
    assert.equal(matchVoiceCommand('music off'), 'music:none');
    assert.equal(matchVoiceCommand('drone'), 'music-screen:ocean');
    assert.equal(matchVoiceCommand('ocean'), 'music-screen:ocean');
    assert.equal(matchVoiceCommand('rain'), 'music-screen:rain');
    assert.equal(matchVoiceCommand('piano'), 'music-screen:piano');
    assert.equal(matchVoiceCommand('none'), 'music-screen:none');
    assert.equal(matchVoiceCommand('voice off'), 'voice:off');
    assert.equal(matchVoiceCommand('Voice on'), 'voice:on');
    assert.equal(matchVoiceCommand('eyes closed'), 'eyes:closed');
    assert.equal(matchVoiceCommand('please close your eyes'), 'eyes:closed');
    assert.equal(matchVoiceCommand('hello'), null);
  });

  it('matches number-then-rounds only', () => {
    assert.equal(matchRoundsVoice('two rounds'), 'rounds:2');
    assert.equal(matchRoundsVoice('five rounds'), 'rounds:5');
    assert.equal(matchRoundsVoice('1 rounds'), 'rounds:1');
    assert.equal(matchRoundsVoice('Seven rounds'), 'rounds:7');
    // Must not match “rounds” then number
    assert.equal(matchRoundsVoice('rounds two'), null);
    assert.equal(matchRoundsVoice('rounds 5'), null);
    assert.equal(matchRoundsVoice('rounds'), null);
    assert.equal(matchRoundsVoice('zero rounds'), null);
    assert.equal(matchRoundsVoice('ten rounds'), null);
  });
});

describe('exitAgent', () => {
  it('prefers wx.exitMiniProgram and stops speech', () => {
    const calls = [];
    const speech = { stop: () => calls.push('speech') };
    const result = exitAgent({
      speech,
      beforeExit: () => calls.push('before'),
      exitMiniProgram: (opts) => {
        calls.push('exitMini');
        opts?.success?.({ errMsg: 'exitMiniProgram:ok' });
      },
      windowClose: () => calls.push('windowClose'),
    });
    assert.equal(result.method, 'exitMiniProgram');
    assert.deepEqual(calls, ['speech', 'before', 'exitMini']);
  });

  it('falls back to window.close when exitMiniProgram fails', () => {
    const calls = [];
    const result = exitAgent({
      exitMiniProgram: (opts) => {
        calls.push('exitMini');
        opts?.fail?.({ errMsg: 'exitMiniProgram:fail' });
      },
      windowClose: () => calls.push('windowClose'),
    });
    assert.equal(result.method, 'window.close');
    assert.deepEqual(calls, ['exitMini', 'windowClose']);
  });

  it('uses window.close when exitMiniProgram is unavailable', () => {
    const result = exitAgent({
      exitMiniProgram: null,
      windowClose: () => {},
    });
    assert.equal(result.method, 'window.close');
  });
});

describe('createStorageAdapter', () => {
  it('uses memory fallback', () => {
    const s = createStorageAdapter();
    s.setItem('k', 'v');
    assert.equal(s.getItem('k'), 'v');
    s.removeItem('k');
    assert.equal(s.getItem('k'), null);
  });
});

describe('createPlatform', () => {
  it('reports adapter readiness', () => {
    const p = createPlatform({ bluetooth: null });
    const r = p.report();
    assert.equal(r.bluetooth, 'no_api');
    assert.ok(['ready', 'unavailable'].includes(r.speech));
    assert.ok(['ready', 'unavailable'].includes(r.tts));
    assert.equal(r.storage, 'ready');
  });
});

describe('createTtsAdapter settlement', () => {
  it('estimates duration from text length', () => {
    assert.equal(estimateTtsDurationMs(''), 2500);
    assert.ok(estimateTtsDurationMs('x'.repeat(120)) >= 10_000);
    assert.equal(estimateTtsDurationMs('x'.repeat(10_000)), 40_000);
  });

  it('settles via estimate when utterance onend never fires (AIUI regression)', async () => {
    const prevSynth = globalThis.speechSynthesis;
    const prevUtt = globalThis.SpeechSynthesisUtterance;
    try {
      globalThis.SpeechSynthesisUtterance = class {
        constructor(text) {
          this.text = text;
          this.onend = null;
          this.onerror = null;
        }
      };
      globalThis.speechSynthesis = {
        speaking: false,
        pending: false,
        speak() {
          /* play audio but never fire onend — mirrors AIUI */
        },
        cancel() {},
      };
      const tts = createTtsAdapter();
      assert.equal(tts.available(), true);
      const short = 'Session complete.';
      const started = Date.now();
      const result = await tts.speak(short);
      const elapsed = Date.now() - started;
      assert.equal(result.ok, true);
      assert.equal(result.reason, 'estimate');
      // Must settle near estimate (~2.5s), not hang.
      assert.ok(elapsed >= 2000 && elapsed < 8000, `elapsed=${elapsed}`);
    } finally {
      globalThis.speechSynthesis = prevSynth;
      globalThis.SpeechSynthesisUtterance = prevUtt;
    }
  });

  it('cancel settles an in-flight speak immediately', async () => {
    const prevSynth = globalThis.speechSynthesis;
    const prevUtt = globalThis.SpeechSynthesisUtterance;
    let cancelled = 0;
    try {
      globalThis.SpeechSynthesisUtterance = class {
        constructor(text) {
          this.text = text;
          this.onend = null;
          this.onerror = null;
        }
      };
      globalThis.speechSynthesis = {
        speaking: true,
        pending: false,
        speak() {},
        cancel() {
          cancelled += 1;
        },
      };
      const tts = createTtsAdapter();
      const pending = tts.speak('Spoken session summary that should be cut off.');
      tts.cancel();
      const result = await pending;
      assert.equal(cancelled, 1);
      assert.equal(result.ok, false);
      assert.equal(result.reason, 'cancelled');
    } finally {
      globalThis.speechSynthesis = prevSynth;
      globalThis.SpeechSynthesisUtterance = prevUtt;
    }
  });
});
