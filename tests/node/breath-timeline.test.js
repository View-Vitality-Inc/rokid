import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AdaptivePacer, BoxPacer } from '../../agent/lib/adaptive-pacer.js';
import {
  BreathPhase,
  BreathTimeline,
  cosineEase,
  createBreathClock,
  formatBoxPhaseSeconds,
  labelForBreathPhase,
} from '../../agent/lib/breath-timeline.js';
import { createClock } from '../../agent/lib/clock.js';
import { MockHeartRateSource } from '../../agent/lib/mock-heart-rate-source.js';
import { SessionOrchestrator, SessionPhase } from '../../agent/lib/session-orchestrator.js';

const TEN_MIN_MS = 10 * 60 * 1000;

/**
 * Independent walk of the same apply-at-next-inhale rule.
 * A decision at time d takes effect on the first inhale start >= d.
 */
function expectedAdaptiveBreaths(durationMs, startRate, decisions) {
  const sorted = decisions.slice().sort((a, b) => a.t - b.t);
  let t = 0;
  let rate = startRate;
  let i = 0;
  let breaths = 0;
  while (t < durationMs) {
    while (i < sorted.length && sorted[i].t <= t) {
      rate = sorted[i].rate;
      i += 1;
    }
    breaths += 1;
    t += (60 / rate) * 1000;
  }
  return breaths;
}

function assertContiguous(segments) {
  assert.ok(segments.length > 0);
  for (let i = 1; i < segments.length; i++) {
    assert.equal(
      segments[i].start,
      segments[i - 1].end,
      `gap or overlap between segment ${i - 1} and ${i}`,
    );
    assert.ok(segments[i].end > segments[i].start);
  }
}

describe('createBreathClock', () => {
  it('uses performance.now when no audio context is running', () => {
    const clock = createBreathClock();
    const a = clock.now();
    const b = clock.now();
    assert.equal(clock.source(), 'performance');
    assert.ok(Number.isFinite(a));
    assert.ok(b >= a);
  });

  it('uses the AudioContext clock while audio is running', () => {
    const audio = { state: 'running', currentTime: 1.25 };
    const clock = createBreathClock({ getAudioContext: () => audio });
    const t0 = clock.now();
    audio.currentTime = 1.5;
    const t1 = clock.now();
    assert.equal(clock.source(), 'audio');
    assert.ok(Math.abs(t1 - t0 - 250) < 1e-6);
  });

  it('falls back when AudioContext is missing or not running', () => {
    const clock = createBreathClock({
      getAudioContext: () => ({ state: 'suspended', currentTime: 9 }),
    });
    assert.equal(clock.source(), 'performance');
    assert.ok(Number.isFinite(clock.now()));
  });
});

describe('BreathTimeline.at', () => {
  it('returns phase, progress, secondsLeft, cycleIndex, rateBpm', () => {
    const pacer = new AdaptivePacer();
    const tl = new BreathTimeline({ generator: pacer, rateBpm: 6 });
    tl.start(0);
    const midInhale = tl.at(2000);
    assert.equal(midInhale.phase, BreathPhase.INHALE);
    assert.ok(Math.abs(midInhale.progress - 0.5) < 1e-9);
    assert.ok(Math.abs(midInhale.secondsLeft - 2) < 1e-9);
    assert.equal(midInhale.cycleIndex, 0);
    assert.equal(midInhale.rateBpm, 6);

    const midExhale = tl.at(7000);
    assert.equal(midExhale.phase, BreathPhase.EXHALE);
    assert.equal(midExhale.cycleIndex, 0);
    assert.ok(midExhale.progress > 0 && midExhale.progress < 1);

    const next = tl.at(10000);
    assert.equal(next.phase, BreathPhase.INHALE);
    assert.equal(next.cycleIndex, 1);
    assert.equal(next.progress, 0);
  });

  it('keeps at least 2 cycles of lookahead', () => {
    const pacer = new AdaptivePacer();
    const tl = new BreathTimeline({ generator: pacer, rateBpm: 6 });
    tl.start(0);
    const last = tl.segments[tl.segments.length - 1];
    assert.ok(last.end >= 2 * 10_000);
    tl.at(60_000);
    const later = tl.segments[tl.segments.length - 1];
    assert.ok(later.end >= 60_000 + 2 * 10_000);
  });
});

describe('rate changes land on the next inhale', () => {
  it('does not change the in-progress breath', () => {
    const pacer = new AdaptivePacer();
    const tl = new BreathTimeline({ generator: pacer, rateBpm: 6 });
    tl.start(0);
    const before = tl.at(7000);
    assert.equal(before.phase, BreathPhase.EXHALE);
    assert.equal(before.rateBpm, 6);
    const cycleEndBefore = tl.segments.find((s) => s.cycleIndex === 0 && s.phase === 'EXHALE').end;

    tl.queueRate(5.5, 7000);

    const still = tl.at(7000);
    assert.equal(still.rateBpm, 6);
    assert.equal(still.phase, BreathPhase.EXHALE);
    const cycleEndAfter = tl.segments.find((s) => s.cycleIndex === 0 && s.phase === 'EXHALE').end;
    assert.equal(cycleEndAfter, cycleEndBefore);

    const atNext = tl.at(cycleEndBefore);
    assert.equal(atNext.phase, BreathPhase.INHALE);
    assert.equal(atNext.cycleIndex, 1);
    assert.equal(atNext.rateBpm, 5.5);

    // A later decision before that inhale can still replace the queued rate.
    tl.queueRate(6, 8000);
    assert.equal(tl.at(7000).rateBpm, 6);
    assert.equal(tl.at(cycleEndBefore).rateBpm, 6);
  });
});

describe('10-minute schedule', () => {
  it('stays contiguous, changes only on inhale starts, and matches breath count', () => {
    const pacer = new AdaptivePacer();
    const tl = new BreathTimeline({ generator: pacer, rateBpm: 6 });
    tl.start(0);

    const decisions = [
      { t: 15_000, rate: 5.5 },
      { t: 47_000, rate: 5.0 },
      { t: 92_500, rate: 6.0 },
      { t: 180_000, rate: 6.5 },
      { t: 301_000, rate: 4.5 },
      { t: 480_250, rate: 7.0 },
    ];

    let di = 0;
    for (let t = 0; t <= TEN_MIN_MS; t += 250) {
      while (di < decisions.length && t >= decisions[di].t) {
        tl.queueRate(decisions[di].rate, decisions[di].t);
        di += 1;
      }
      tl.ensureLookahead(t);
      const state = tl.at(t);
      assert.ok(state.phase);
      assert.ok(state.progress >= 0 && state.progress <= 1);
      assert.ok(state.secondsLeft >= 0);
    }

    tl.ensureLookahead(TEN_MIN_MS);
    assertContiguous(tl.segments);

    for (let i = 1; i < tl.segments.length; i++) {
      if (tl.segments[i].rateBpm !== tl.segments[i - 1].rateBpm) {
        assert.equal(tl.segments[i].phase, BreathPhase.INHALE);
        assert.equal(tl.segments[i].start, tl.segments[i - 1].end);
      }
    }

    const breaths = tl.segments.filter(
      (s) => s.phase === BreathPhase.INHALE && s.start < TEN_MIN_MS,
    ).length;
    const expected = expectedAdaptiveBreaths(TEN_MIN_MS, 6, decisions);
    assert.equal(breaths, expected);

    // Decision at 15s is mid-cycle at 6 bpm (cycles start at 0 and 10s).
    // 5.5 bpm must begin at the inhale at 20s, not at 15s.
    assert.equal(tl.at(15_000).rateBpm, 6);
    assert.equal(tl.at(19_999).rateBpm, 6);
    assert.equal(tl.at(20_000).rateBpm, 5.5);
    assert.equal(tl.at(20_000).phase, BreathPhase.INHALE);
  });

  it('builds a contiguous 10-minute box schedule', () => {
    const box = new BoxPacer({
      id: '4-4-4-4',
      inhaleS: 4,
      holdInS: 4,
      exhaleS: 4,
      holdOutS: 4,
      rounds: 3,
    });
    const tl = new BreathTimeline({ generator: box, rateBpm: box.rateBpm });
    tl.start(0);
    tl.ensureLookahead(TEN_MIN_MS);
    assertContiguous(tl.segments);

    const phases = new Set(tl.segments.map((s) => s.phase));
    assert.deepEqual(
      [...phases].sort(),
      ['EXHALE', 'HOLD_IN', 'HOLD_OUT', 'INHALE'],
    );

    const breaths = tl.segments.filter(
      (s) => s.phase === BreathPhase.INHALE && s.start < TEN_MIN_MS,
    ).length;
    assert.equal(breaths, Math.ceil(TEN_MIN_MS / 16_000));

    const hold = tl.at(5000);
    assert.equal(hold.phase, BreathPhase.HOLD_IN);
    assert.equal(cosineEase(0), 0);
    assert.equal(cosineEase(1), 1);
    assert.equal(labelForBreathPhase(hold.phase), 'HOLD');
  });

  it('keeps box HUD phase seconds as integers on a float session clock', () => {
    const box = new BoxPacer({
      id: '4-4-4-4',
      inhaleS: 4,
      holdInS: 4,
      exhaleS: 4,
      holdOutS: 4,
      rounds: 3,
    });
    const start = 107.327917;
    const tl = new BreathTimeline({ generator: box, rateBpm: box.rateBpm });
    tl.start(start);
    tl.ensureLookahead(start + 16_000 * 8);
    for (let cycle = 0; cycle < 8; cycle++) {
      const timing = tl.cycleTiming(start + cycle * 16_000 + 50);
      for (const seconds of [timing.inhaleS, timing.holdInS, timing.exhaleS, timing.holdOutS]) {
        assert.equal(seconds, 4);
        assert.equal(formatBoxPhaseSeconds(seconds), '4');
        assert.equal(String(seconds), '4');
      }
    }
    assert.equal(formatBoxPhaseSeconds(3.999999999999999), '4');
    assert.equal(formatBoxPhaseSeconds(4.0000000000000036), '4');
    assert.equal(formatBoxPhaseSeconds(null), '0');
  });
});

describe('SessionOrchestrator breath timeline', () => {
  it('reads phase from the clock instead of adding dt', async () => {
    const clock = createClock(0);
    const src = new MockHeartRateSource({
      scenario: 'responder',
      manual: true,
      now: () => clock.now(),
    });
    const orch = new SessionOrchestrator({
      source: src,
      now: () => clock.now(),
      baselineMs: 1000,
      pacedMs: 30_000,
      cooldownMs: 1000,
    });
    await orch.start();
    clock.advance(1000);
    orch.advance(1000);
    assert.equal(orch.phase, SessionPhase.PACED);
    assert.ok(orch.timeline);

    clock.advance(2000);
    // Late/short logic tick must not be what moves the breath.
    orch.pulse();
    const at = orch.timeline.at(clock.now());
    assert.equal(at.phase, BreathPhase.INHALE);
    assert.ok(Math.abs(at.progress - 0.5) < 1e-9);
    assert.equal(orch.snapshot().pacer.label, 'INHALE');
  });

  it('applies slower at the next inhale, not mid-breath', async () => {
    const clock = createClock(0);
    const src = new MockHeartRateSource({
      scenario: 'responder',
      manual: true,
      now: () => clock.now(),
    });
    const orch = new SessionOrchestrator({
      source: src,
      now: () => clock.now(),
      baselineMs: 1000,
      pacedMs: 60_000,
      adaptTickMs: 1000,
      cooldownMs: 1000,
    });
    await orch.start();
    clock.advance(1000);
    orch.advance(1000);
    assert.equal(orch.phase, SessionPhase.PACED);
    const pacedAt = clock.now();

    // 2s into the first 10s cycle (still inhale), request slower.
    clock.advance(2000);
    orch.requestSlower();
    orch.advance(2000);
    assert.equal(orch.snapshot().pacer.rateBpm, 6);
    assert.equal(orch.timeline.at(clock.now()).rateBpm, 6);
    // Freeze further 15 s decisions so this check stays about inhale alignment.
    orch.adaptTickMs = 1e12;

    // Finish the current cycle. Rate still 6 until the next inhale.
    const remain = 10_000 - (clock.now() - pacedAt);
    clock.advance(remain - 1);
    orch.advance(remain - 1);
    assert.equal(orch.timeline.at(clock.now()).rateBpm, 6);

    clock.advance(1);
    orch.advance(1);
    assert.equal(clock.now() - pacedAt, 10_000);
    assert.equal(orch.timeline.at(clock.now()).phase, BreathPhase.INHALE);
    assert.equal(orch.timeline.at(clock.now()).rateBpm, 5.5);
    assert.equal(orch.snapshot().pacer.rateBpm, 5.5);
  });
});
