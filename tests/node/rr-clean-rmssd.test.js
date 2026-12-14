import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cleanRrIntervals, RrBuffer } from '../../agent/lib/rr-clean.js';
import { computeRmssd, rmssdTrend } from '../../agent/lib/hrv-rmssd.js';

describe('cleanRrIntervals', () => {
  it('drops non-positive and out-of-range', () => {
    const { cleaned, dropped } = cleanRrIntervals([0, -1, NaN, 250, 2100, 800]);
    assert.deepEqual(cleaned, [800]);
    assert.ok(dropped.length >= 4);
  });

  it('drops implausible jumps vs previous', () => {
    const { cleaned, dropped } = cleanRrIntervals([800, 1600], { jumpFrac: 0.2 });
    assert.deepEqual(cleaned, [800]);
    assert.equal(dropped[0].reason, 'jump');
  });
});

describe('RrBuffer', () => {
  it('windows by time', () => {
    const buf = new RrBuffer({ windowMs: 1000, maxLen: 50 });
    buf.push(0, [800, 810]);
    buf.push(2000, [820]);
    assert.deepEqual(buf.values(), [820]);
  });
});

describe('computeRmssd', () => {
  it('returns null below min pairs', () => {
    const r = computeRmssd([800, 810, 820], { minPairs: 10 });
    assert.equal(r.rmssd, null);
    assert.equal(r.pairs, 2);
  });

  it('computes known series', () => {
    // diffs of 10 → RMSSD = 10
    const series = [];
    for (let i = 0; i < 12; i++) series.push(800 + i * 10);
    const r = computeRmssd(series, { minPairs: 10 });
    assert.ok(r.rmssd != null);
    assert.ok(Math.abs(r.rmssd - 10) < 1e-9);
    assert.ok(r.lnRmssd != null);
  });
});

describe('rmssdTrend', () => {
  it('classifies up/down/flat', () => {
    assert.equal(rmssdTrend(40, 30), 'up');
    assert.equal(rmssdTrend(20, 30), 'down');
    assert.equal(rmssdTrend(30.5, 30), 'flat');
    assert.equal(rmssdTrend(null, 30), 'unknown');
  });
});
