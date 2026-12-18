import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createClock } from '../../agent/lib/clock.js';
import {
  listScenarios,
  MockHeartRateSource,
  SCENARIOS,
} from '../../agent/lib/mock-heart-rate-source.js';
import { SessionOrchestrator, SessionPhase } from '../../agent/lib/session-orchestrator.js';
import {
  createMemoryStorage,
  HistoryStore,
} from '../../agent/lib/history-store.js';
import { matchVoiceCommand } from '../../agent/adapters/speech-adapter.js';
import { buildSummarySpeech } from '../../agent/adapters/tts-adapter.js';

describe('scenarios', () => {
  it('exposes four deterministic scenarios', () => {
    assert.deepEqual(listScenarios().sort(), [
      'disconnect',
      'noisy',
      'non-responder',
      'responder',
    ]);
    for (const name of listScenarios()) {
      assert.ok(SCENARIOS[name].seed != null);
    }
  });
});

describe('MockHeartRateSource', () => {
  it('emits parsed samples through encode→parse path', async () => {
    const clock = createClock(0);
    const src = new MockHeartRateSource({
      scenario: 'responder',
      manual: true,
      now: () => clock.now(),
    });
    const samples = [];
    src.onSample((s) => samples.push(s));
    await src.connect();
    clock.advance(1000);
    const s = src.step(1000);
    assert.ok(s.hrBpm > 0);
    assert.ok(s.rrMs.length >= 1);
    assert.ok(s.raw instanceof Uint8Array);
    assert.equal(samples.length, 1);
  });

  it('is deterministic for a seed', async () => {
    async function run() {
      const clock = createClock(0);
      const src = new MockHeartRateSource({
        scenario: 'noisy',
        manual: true,
        now: () => clock.now(),
      });
      await src.connect();
      const hrs = [];
      for (let i = 0; i < 5; i++) {
        clock.advance(1000);
        hrs.push(src.step(1000).hrBpm);
      }
      return hrs;
    }
    assert.deepEqual(await run(), await run());
  });
});

describe('SessionOrchestrator', () => {
  it('runs baseline → paced → summary on shortened clock', async () => {
    const clock = createClock(0);
    const src = new MockHeartRateSource({
      scenario: 'responder',
      manual: true,
      now: () => clock.now(),
    });
    const orch = new SessionOrchestrator({
      source: src,
      now: () => clock.now(),
      baselineMs: 5_000,
      pacedMs: 20_000,
      adaptTickMs: 5_000,
      cooldownMs: 2_000,
    });
    await orch.start();
    assert.equal(orch.phase, SessionPhase.BASELINE);

    for (let i = 0; i < 6; i++) {
      clock.advance(1000);
      orch.advance(1000);
    }
    assert.equal(orch.phase, SessionPhase.PACED);

    while (!orch._ended && clock.now() < 60_000) {
      clock.advance(1000);
      orch.advance(1000);
    }
    assert.equal(orch.phase, SessionPhase.SUMMARY);
    assert.ok(orch.summary);
    assert.ok(orch.summary.endRateBpm >= 4.5);
  });

  it('skipBaseline ends baseline immediately', async () => {
    const clock = createClock(0);
    const src = new MockHeartRateSource({
      scenario: 'responder',
      manual: true,
      now: () => clock.now(),
    });
    const orch = new SessionOrchestrator({
      source: src,
      now: () => clock.now(),
      baselineMs: 60_000,
      pacedMs: 20_000,
    });
    await orch.start();
    assert.equal(orch.phase, SessionPhase.BASELINE);
    clock.advance(1000);
    orch.advance(1000);
    assert.equal(orch.skipBaseline(), true);
    assert.equal(orch.phase, SessionPhase.PACED);
    assert.equal(orch.skipBaseline(), false);
  });

  it('abort ends without SUMMARY (display-off / Back path)', async () => {
    const clock = createClock(0);
    const src = new MockHeartRateSource({
      scenario: 'responder',
      manual: true,
      now: () => clock.now(),
    });
    const orch = new SessionOrchestrator({
      source: src,
      now: () => clock.now(),
      baselineMs: 5_000,
      pacedMs: 20_000,
    });
    await orch.start();
    clock.advance(1000);
    orch.advance(1000);
    orch.abort('display_off');
    assert.equal(orch._ended, true);
    assert.equal(orch.phase, SessionPhase.IDLE);
    assert.equal(orch.summary?.aborted, true);
    assert.equal(orch.summary?.reason, 'display_off');
    clock.advance(30_000);
    orch.advance(30_000);
    assert.equal(orch.phase, SessionPhase.IDLE);
  });
});

describe('HistoryStore', () => {
  it('keeps last N sessions', () => {
    const store = new HistoryStore(createMemoryStorage(), { max: 3 });
    store.push({ id: 1 });
    store.push({ id: 2 });
    store.push({ id: 3 });
    store.push({ id: 4 });
    assert.deepEqual(
      store.list().map((r) => r.id),
      [4, 3, 2],
    );
  });
});

describe('voice + TTS helpers', () => {
  it('matches start a reset / stop / pace intents', () => {
    assert.equal(matchVoiceCommand('please start a reset'), 'start');
    assert.equal(matchVoiceCommand('stop now'), 'stop');
    assert.equal(matchVoiceCommand('too fast'), 'slower');
    assert.equal(matchVoiceCommand('faster please'), 'faster');
    assert.equal(matchVoiceCommand('hello'), null);
  });

  it('builds disclaimer-bearing summary speech', () => {
    const text = buildSummarySpeech({
      hrBefore: 74,
      hrAfter: 68,
      rmssdBefore: 28,
      rmssdAfter: 41,
      endRateBpm: 5.5,
    });
    assert.match(text, /not a medical device/i);
    assert.match(text, /68/);
  });
});
