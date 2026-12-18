import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  EasedYRange,
  SessionGraphModel,
  TimeSeriesBuffer,
  pointToPixel,
  staticYRange,
} from '../../agent/lib/session-timeseries.js';
import {
  drawDualSessionGraphs,
  drawScrollingSeries,
  flushCanvas,
} from '../../agent/lib/session-graph-draw.js';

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

    const before = { min: y.min, max: y.max };
    y.update([{ t: 1, v: 100 }]);
    assert.ok(y.max < before.max + (100 - before.max));
    assert.ok(y.max > before.max);
  });

  it('prime keeps axis ready so first points ease', () => {
    const y = new EasedYRange({ minSpan: 8, padFrac: 0, ease: 0.5 });
    y.prime(20, 40);
    const before = { min: y.min, max: y.max };
    y.update([{ t: 0, v: 80 }]);
    assert.ok(y.max < 80);
    assert.ok(y.max > before.max);
  });
});

describe('SessionGraphModel', () => {
  it('maps hrBpm → bpm and rmssd → hrv series when ready', () => {
    const m = new SessionGraphModel({ visibleMs: 60_000 });
    m.ingest({ t: 1000, hrBpm: 72, rmssd: 28, hrvEstablishing: false });
    m.ingest({ t: 1000, hrBpm: 72, rmssd: 28, hrvEstablishing: false });
    m.ingest({ t: 2000, hrBpm: 74, rmssd: null, hrvEstablishing: true });
    const frame = m.frame(2000);
    assert.equal(frame.bpm.points.length, 2);
    assert.equal(frame.hrvEstablishing, true);
    assert.equal(frame.hrv.points.length, 0);
  });

  it('keeps HRV flat while establishing even if rmssd present', () => {
    const m = new SessionGraphModel();
    m.ingest({ t: 500, hrBpm: 70, rmssd: 25, hrvEstablishing: true });
    assert.equal(m.frame(500).hrv.points.length, 0);
    m.ingest({ t: 1000, hrBpm: 71, rmssd: 26, hrvEstablishing: false });
    assert.equal(m.frame(1000).hrv.points.length, 1);
    assert.equal(m.frame(1000).hrv.points[0].v, 26);
  });

  it('exportSeries spans full session', () => {
    const m = new SessionGraphModel();
    m.ingest({ t: 100, hrBpm: 70, rmssd: 20, hrvEstablishing: false });
    m.ingest({ t: 5000, hrBpm: 72, rmssd: 22, hrvEstablishing: false });
    const ex = m.exportSeries();
    assert.equal(ex.t0, 100);
    assert.equal(ex.t1, 5000);
    assert.equal(ex.bpm.length, 2);
    assert.equal(ex.hrv.length, 2);
  });
});

describe('staticYRange', () => {
  it('pads and respects min span', () => {
    const r = staticYRange([{ t: 0, v: 70 }], 8);
    assert.ok(r.max - r.min >= 8);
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

function mockCtx(ops) {
  return {
    clearRect: (...a) => ops.push(['clearRect', ...a]),
    beginPath: () => ops.push(['beginPath']),
    moveTo: (...a) => ops.push(['moveTo', ...a]),
    lineTo: (...a) => ops.push(['lineTo', ...a]),
    stroke: () => ops.push(['stroke']),
    fillText: (...a) => ops.push(['fillText', a[0]]),
    setLineDash: (d) => ops.push(['setLineDash', d]),
    setStrokeStyle: (c) => ops.push(['setStrokeStyle', c]),
    setFillStyle: (c) => ops.push(['setFillStyle', c]),
    setLineWidth: (n) => ops.push(['setLineWidth', n]),
    draw: () => ops.push(['draw']),
    flush: () => ops.push(['flush']),
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: '',
    textBaseline: '',
    lineJoin: '',
    lineCap: '',
  };
}

describe('drawScrollingSeries', () => {
  it('issues path commands without throwing', () => {
    const ops = [];
    drawScrollingSeries(mockCtx(ops), {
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

  it('draws flat placeholder while establishing', () => {
    const ops = [];
    drawScrollingSeries(mockCtx(ops), {
      width: 200,
      height: 60,
      now: 1000,
      visibleMs: 3000,
      yMin: 20,
      yMax: 40,
      label: 'HRV',
      flat: true,
      placeholder: 'establishing…',
      points: [],
    });
    assert.ok(ops.some((o) => o[0] === 'fillText' && o[1] === 'establishing…'));
  });
});

describe('drawDualSessionGraphs + flushCanvas', () => {
  it('paints both bands and commits draw+flush', () => {
    const ops = [];
    const ctx = mockCtx(ops);
    drawDualSessionGraphs(ctx, {
      width: 200,
      height: 94,
      gap: 10,
      now: 3000,
      visibleMs: 3000,
      bpm: {
        points: [
          { t: 1000, v: 70 },
          { t: 3000, v: 72 },
        ],
        y: { min: 60, max: 80 },
      },
      hrv: {
        points: [{ t: 2000, v: 30 }],
        y: { min: 20, max: 40 },
      },
    });
    flushCanvas(ctx);
    assert.ok(ops.some((o) => o[0] === 'fillText' && o[1] === 'BPM'));
    assert.ok(ops.some((o) => o[0] === 'fillText' && o[1] === 'HRV'));
    assert.ok(ops.some((o) => o[0] === 'draw'));
    assert.ok(ops.some((o) => o[0] === 'flush'));
  });
});
