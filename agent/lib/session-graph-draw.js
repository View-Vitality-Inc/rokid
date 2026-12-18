/**
 * Draw muted-grid session charts into an AIUI Canvas 2D context.
 *
 * AIUI docs disagree on commit API (`ctx.flush()` vs `ctx.draw()`). Working
 * Breath Coach canvases historically omitted both; queued commands then never
 * reached the glass for our graph tick. Always commit via flushCanvas().
 */

import { pointToPixel } from './session-timeseries.js';

export const GRAPH_COLORS = Object.freeze({
  line: 'rgba(64, 255, 94, 0.9)',
  grid: 'rgba(64, 255, 94, 0.12)',
  axis: 'rgba(64, 255, 94, 0.22)',
  label: 'rgba(64, 255, 94, 0.45)',
  placeholder: 'rgba(64, 255, 94, 0.35)',
  flat: 'rgba(64, 255, 94, 0.28)',
  bg: 'rgba(0, 0, 0, 0)',
});

/** Vertical gap between BPM (top) and HRV (bottom) bands — keeps Y labels readable. */
export const DUAL_GRAPH_GAP = 10;

function setStroke(ctx, color, width) {
  ctx.strokeStyle = color;
  if (typeof ctx.setStrokeStyle === 'function') ctx.setStrokeStyle(color);
  if (width != null) {
    ctx.lineWidth = width;
    if (typeof ctx.setLineWidth === 'function') ctx.setLineWidth(width);
  }
}

function setFill(ctx, color) {
  ctx.fillStyle = color;
  if (typeof ctx.setFillStyle === 'function') ctx.setFillStyle(color);
}

function setDash(ctx, pattern) {
  try {
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash(pattern || []);
  } catch {
    /* AIUI may lack dash support */
  }
}

/**
 * @param {any} ctx — CanvasRenderingContext2D (AIUI)
 * @param {{
 *   width: number,
 *   height: number,
 *   now: number,
 *   visibleMs: number,
 *   points: { t: number, v: number }[],
 *   yMin: number,
 *   yMax: number,
 *   label?: string,
 *   placeholder?: string|null,
 *   flat?: boolean,
 *   offsetY?: number,
 *   skipClear?: boolean,
 *   gridRows?: number,
 *   gridCols?: number,
 *   colors?: typeof GRAPH_COLORS,
 * }} opts
 */
export function drawScrollingSeries(ctx, opts) {
  const w = opts.width;
  const h = opts.height;
  const offsetY = opts.offsetY || 0;
  const colors = opts.colors || GRAPH_COLORS;
  const gridRows = opts.gridRows ?? 3;
  const gridCols = opts.gridCols ?? 4;
  const padL = 28;
  const padR = 4;
  const padT = 4;
  const padB = 4;

  if (!opts.skipClear) {
    ctx.clearRect(0, offsetY, w, h);
  } else {
    ctx.clearRect(0, offsetY, w, h);
  }

  const top = offsetY;
  const iw = w - padL - padR;
  const ih = h - padT - padB;

  setStroke(ctx, colors.grid, 1);
  for (let i = 0; i <= gridRows; i++) {
    const y = top + padT + (ih * i) / gridRows;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(w - padR, y);
    ctx.stroke();
  }
  for (let j = 0; j <= gridCols; j++) {
    const x = padL + (iw * j) / gridCols;
    ctx.beginPath();
    ctx.moveTo(x, top + padT);
    ctx.lineTo(x, top + h - padB);
    ctx.stroke();
  }

  setFill(ctx, colors.label);
  ctx.font = '9px sans-serif';
  if (typeof ctx.setFontSize === 'function') ctx.setFontSize(9);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  const yMin = opts.yMin;
  const yMax = opts.yMax;
  const ticks = [yMax, (yMin + yMax) / 2, yMin];
  for (let i = 0; i < ticks.length; i++) {
    const y = top + padT + (ih * i) / (ticks.length - 1);
    ctx.fillText(String(Math.round(ticks[i])), padL - 3, y);
  }

  if (opts.label) {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(opts.label, padL + 2, top + 2);
  }

  const pts = opts.points || [];
  const flat = Boolean(opts.flat) || (opts.placeholder && pts.length < 1);

  if (flat && pts.length < 1) {
    const midY = top + padT + ih / 2;
    setStroke(ctx, colors.flat, 1);
    setDash(ctx, [3, 3]);
    ctx.beginPath();
    ctx.moveTo(padL, midY);
    ctx.lineTo(w - padR, midY);
    ctx.stroke();
    setDash(ctx, []);
    if (opts.placeholder) {
      setFill(ctx, colors.placeholder);
      ctx.font = '9px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(String(opts.placeholder), padL + iw / 2, midY - 3);
    }
    return;
  }

  if (pts.length < 1) return;

  const layout = {
    now: opts.now,
    visibleMs: opts.visibleMs,
    yMin,
    yMax,
    w,
    h,
    padL,
    padR,
    padT,
    padB,
  };

  setStroke(ctx, colors.line, 1.5);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const { x, y } = pointToPixel(pts[i], layout);
    const yy = y + offsetY;
    if (i === 0) ctx.moveTo(x, yy);
    else ctx.lineTo(x, yy);
  }
  ctx.stroke();
}

/**
 * BPM (top) + HRV (bottom) in one canvas — avoids multi-canvas AIUI lookup misses
 * beside the breath-ring canvas on the session page.
 * @param {any} ctx
 * @param {{
 *   width: number,
 *   height: number,
 *   gap?: number,
 *   now: number,
 *   visibleMs: number,
 *   bpm: { points: any[], y: { min: number, max: number } },
 *   hrv: { points: any[], y: { min: number, max: number } },
 *   hrvEstablishing?: boolean,
 *   hrvPlaceholder?: string|null,
 * }} opts
 */
export function drawDualSessionGraphs(ctx, opts) {
  const w = opts.width;
  const h = opts.height;
  const gap = opts.gap ?? DUAL_GRAPH_GAP;
  const half = Math.floor((h - gap) / 2);
  const hrvFlat = Boolean(opts.hrvEstablishing) || !(opts.hrv.points && opts.hrv.points.length);
  const hrvPlaceholder =
    opts.hrvPlaceholder != null
      ? opts.hrvPlaceholder
      : opts.hrvEstablishing
        ? 'establishing…'
        : null;

  ctx.clearRect(0, 0, w, h);

  drawScrollingSeries(ctx, {
    width: w,
    height: half,
    offsetY: 0,
    skipClear: true,
    now: opts.now,
    visibleMs: opts.visibleMs,
    points: opts.bpm.points,
    yMin: opts.bpm.y.min,
    yMax: opts.bpm.y.max,
    label: 'BPM',
  });

  drawScrollingSeries(ctx, {
    width: w,
    height: half,
    offsetY: half + gap,
    skipClear: true,
    now: opts.now,
    visibleMs: opts.visibleMs,
    points: opts.hrv.points,
    yMin: opts.hrv.y.min,
    yMax: opts.hrv.y.max,
    label: 'HRV',
    flat: hrvFlat,
    placeholder: hrvPlaceholder,
  });
}

/**
 * Commit queued AIUI canvas commands. Prefer both draw() and flush() because
 * Studio/docs versions disagree; never no-op when either exists.
 * @param {any} ctx
 */
export function flushCanvas(ctx) {
  if (!ctx) return;
  try {
    if (typeof ctx.draw === 'function') ctx.draw();
  } catch {
    /* ignore */
  }
  try {
    if (typeof ctx.flush === 'function') ctx.flush();
  } catch {
    /* ignore */
  }
}

/**
 * Resolve page canvas context. Pass page `this` when available (AIUI/WeChat).
 * @param {string} canvasId
 * @param {any} [page]
 */
export function getCanvasContext(canvasId, page) {
  if (typeof wx === 'undefined' || typeof wx.createCanvasContext !== 'function') {
    return null;
  }
  try {
    if (page != null) return wx.createCanvasContext(canvasId, page);
  } catch {
    /* fall through */
  }
  try {
    return wx.createCanvasContext(canvasId);
  } catch {
    return null;
  }
}
