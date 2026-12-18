/**
 * Draw a muted-grid scrolling line chart into an AIUI Canvas 2D context.
 * Caller obtains ctx via wx.createCanvasContext(id) and must call ctx.flush().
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
 *   gridRows?: number,
 *   gridCols?: number,
 *   colors?: typeof GRAPH_COLORS,
 * }} opts
 */
export function drawScrollingSeries(ctx, opts) {
  const w = opts.width;
  const h = opts.height;
  const colors = opts.colors || GRAPH_COLORS;
  const gridRows = opts.gridRows ?? 3;
  const gridCols = opts.gridCols ?? 4;
  const padL = 28;
  const padR = 4;
  const padT = 4;
  const padB = 4;

  ctx.clearRect(0, 0, w, h);

  // Muted background grid
  ctx.strokeStyle = colors.grid;
  ctx.lineWidth = 1;
  const iw = w - padL - padR;
  const ih = h - padT - padB;
  for (let i = 0; i <= gridRows; i++) {
    const y = padT + (ih * i) / gridRows;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(w - padR, y);
    ctx.stroke();
  }
  for (let j = 0; j <= gridCols; j++) {
    const x = padL + (iw * j) / gridCols;
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, h - padB);
    ctx.stroke();
  }

  // Left axis tick labels (min / mid / max)
  ctx.fillStyle = colors.label;
  ctx.font = '9px sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  const yMin = opts.yMin;
  const yMax = opts.yMax;
  const ticks = [yMax, (yMin + yMax) / 2, yMin];
  for (let i = 0; i < ticks.length; i++) {
    const y = padT + (ih * i) / (ticks.length - 1);
    ctx.fillText(String(Math.round(ticks[i])), padL - 3, y);
  }

  if (opts.label) {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(opts.label, padL + 2, 2);
  }

  const pts = opts.points || [];
  const flat = Boolean(opts.flat) || (opts.placeholder && pts.length < 1);

  // Establishing / empty: muted flat mid-line (no series jump when data starts).
  if (flat && pts.length < 1) {
    const midY = padT + ih / 2;
    ctx.strokeStyle = colors.flat;
    ctx.lineWidth = 1;
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(padL, midY);
    ctx.lineTo(w - padR, midY);
    ctx.stroke();
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
    if (opts.placeholder) {
      ctx.fillStyle = colors.placeholder;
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

  ctx.strokeStyle = colors.line;
  ctx.lineWidth = 1.5;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const { x, y } = pointToPixel(pts[i], layout);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

/**
 * Safe flush for AIUI (flush) or web-like (draw) contexts.
 * @param {any} ctx
 */
export function flushCanvas(ctx) {
  if (!ctx) return;
  if (typeof ctx.flush === 'function') ctx.flush();
  else if (typeof ctx.draw === 'function') ctx.draw();
}
