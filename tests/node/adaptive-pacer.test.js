import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AdaptivePacer, BoxPacer, clampRate } from '../../agent/lib/adaptive-pacer.js';

describe('clampRate', () => {
  it('clamps and snaps to 0.5 steps', () => {
    assert.equal(clampRate(3, 4.5, 7, 0.5), 4.5);
    assert.equal(clampRate(8, 4.5, 7, 0.5), 7);
    assert.equal(clampRate(5.7, 4.5, 7, 0.5), 5.5);
  });
});

describe('AdaptivePacer', () => {
  it('starts at 6.0 with 4/6 timing fraction', () => {
    const p = new AdaptivePacer();
    assert.equal(p.rateBpm, 6);
    assert.equal(p.inhaleFraction, 0.4);
    assert.ok(Math.abs(p.inhaleSeconds() - 4) < 1e-9);
    assert.ok(Math.abs(p.exhaleSeconds() - 6) < 1e-9);
  });

  it('advances phase and labels inhale/exhale', () => {
    const p = new AdaptivePacer();
    const a = p.tick(2); // 2s into 10s cycle → inhale
    assert.equal(a.label, 'INHALE');
    const b = p.tick(3); // total 5s → exhale
    assert.equal(b.label, 'EXHALE');
  });

  it('USER_SLOWER reduces rate by 0.5', () => {
    const p = new AdaptivePacer();
    const e = p.adapt({
      t: 0,
      hrBpm: 70,
      baselineHr: 70,
      rmssd: 30,
      baselineRmssd: 30,
      userIntent: 'slower',
    });
    assert.equal(e.to, 5.5);
    assert.equal(e.reason, 'USER_SLOWER');
  });

  it('RMSSD_NOT_RISING after N ticks slows pace', () => {
    const p = new AdaptivePacer({ nonRisingTicksBeforeSlow: 3 });
    let last = null;
    for (let i = 0; i < 4; i++) {
      last = p.adapt({
        t: i * 15_000,
        hrBpm: 72,
        baselineHr: 70,
        rmssd: 25,
        baselineRmssd: 30,
        userIntent: null,
      });
    }
    assert.equal(last.reason, 'RMSSD_NOT_RISING');
    assert.equal(last.to, 5.5);
  });

  it('HR_UP_HRV_DOWN slows', () => {
    const p = new AdaptivePacer();
    const e = p.adapt({
      t: 0,
      hrBpm: 80,
      baselineHr: 70,
      rmssd: 20,
      baselineRmssd: 30,
    });
    assert.equal(e.reason, 'HR_UP_HRV_DOWN');
    assert.equal(e.to, 5.5);
  });
});

describe('BoxPacer', () => {
  it('exposes rateBpm matching snapshot (summary TTS contract)', () => {
    const p = new BoxPacer({
      id: '4-4-4-4',
      inhaleS: 4,
      holdInS: 4,
      exhaleS: 4,
      holdOutS: 4,
      rounds: 3,
    });
    assert.equal(p.rateBpm, 60 / 16);
    assert.equal(p.snapshot().rateBpm, p.rateBpm);
    assert.equal(p.id, '4-4-4-4');
  });
});
