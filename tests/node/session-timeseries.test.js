import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  EasedYRange,
  SessionGraphModel,
  TimeSeriesBuffer,
  pointToPixel,
} from '../../agent/lib/session-timeseries.js';
import { drawScrollingSeries } from '../../agent/lib/session-graph-draw.js';

describe('TimeSeriesBuffer', () => {
  it('drops non-finite and trims by retainMs', () => {
    const buf = new TimeSeriesBuffer({ retainMs: 1000, maxLen: 50 });
    assert.equal(buf.push(0, null), false);
    assert.equal(buf.push(0, 70), true);
    buf.push(500, 72);
    buf.push(2000, 74);
    assert.deepEqual(
      buf.points.map((p) => p.v),
      [74],
    );
  });

  it('window filters visible span', () => {
    const buf = new TimeSeriesBuffer({ retainMs: 10_000 });
    buf.push(0, 60);
    buf.push(1000, 62);
    buf.push(5000, 64);
    assert.equal(buf.window(5000, 2000).length, 1);
    assert.equal(buf.window(5000, 2000)[0].v, 64);
  });
});

describe('EasedYRange', () => {
  it('snaps on first update then eases', () => {
    const y = new EasedYRange({ minSpan: 8, padFrac: 0, ease: 0.5 });
    const first = y.update([{ t: 0, v: 70 }]);
    assert.ok(first.max - first.min >= 8);
    const mid = (first.min + first.max) / 2;
    assert.ok(Math.abs(mid - 70) < 0.01);

    // Jump target high — should not jump fully in one step
    const before = { min: y.min, max: y.max };
    y.update([{ t: 1, v: 100 }]);
    assert.ok(y.max < before.max + (100 - before.max));
    assert.ok(y.max > before.max);
  });
});

describe('SessionGraphModel', () => {
  it('maps hrBpm → bpm and rmssd → hrv series', () => {
    const m = new SessionGraphModel({ visibleMs: 60_000 });
    m.ingest({ t: 1000, hrBpm: 72, rmssd: 28 });
    m.ingest({ t: 1000, hrBpm: 72, rmssd: 28 }); // duplicate t ignored
    m.ingest({ t: 2000, hrBpm: 74, rmssd: null }); // null hrv skipped
    const frame = m.frame(2000);
    assert.equal(frame.bpm.points.length, 2);
    assert.equal(frame.hrv.points.length, 1);
    assert.equal(frame.hrv.points[0].v, 28);
  });
});

describe('pointToPixel', () => {
  it('maps newest point to right edge', () => {
    const p = pointToPixel(
      { t: 1000, v: 50 },
      {
        now: 1000,
        visibleMs: 1000,
        yMin: 0,
        yMax: 100,
        w: 100,
        h: 100,
        padL: 0,
        padR: 0,
        padT: 0,
        padB: 0,
      },
    );
    assert.equal(p.x, 100);
    assert.equal(p.y, 50);
  });
});

describe('drawScrollingSeries', () => {
  it('issues path commands without throwing', () => {
    const ops = [];
    const ctx = {
      clearRect: (...a) => ops.push(['clearRect', ...a]),
      beginPath: () => ops.push(['beginPath']),
      moveTo: (...a) => ops.push(['moveTo', ...a]),
      lineTo: (...a) => ops.push(['lineTo', ...a]),
      stroke: () => ops.push(['stroke']),
      fillText: (...a) => ops.push(['fillText', a[0]]),
      strokeStyle: '',
      fillStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: '',
      textBaseline: '',
      lineJoin: '',
      lineCap: '',
    };
    drawScrollingSeries(ctx, {
      width: 200,
      height: 60,
      now: 3000,
      visibleMs: 3000,
      yMin: 60,
      yMax: 80,
      label: 'BPM',
      points: [
        { t: 1000, v: 70 },
        { t: 2000, v: 72 },
        { t: 3000, v: 71 },
      ],
    });
    assert.ok(ops.some((o) => o[0] === 'clearRect'));
    assert.ok(ops.some((o) => o[0] === 'lineTo'));
    assert.ok(ops.some((o) => o[0] === 'fillText' && o[1] === 'BPM'));
  });
});
