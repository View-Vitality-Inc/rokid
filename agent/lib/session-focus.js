/**
 * Focus-mode Flower of Life scale for the session HUD.
 * Expanded diameter is the smaller of screen width and height.
 * Contracted diameter is one pixel. Scale is uniform.
 *
 * Wellness and guided breathing only. Not a medical device.
 */

import { cosineEase } from './breath-timeline.js';

/** Session page size in the AIUI layout. */
export const SESSION_SCREEN_W = 480;
export const SESSION_SCREEN_H = 352;

/** Contracted Flower of Life bounding diameter, in pixels. */
export const FOCUS_CONTRACTED_DIAMETER_PX = 1;

/**
 * Flower of Life reaches 3r from center: outer circles sit at 2r and have radius r.
 * Bounding diameter is therefore 6r.
 */
export const FLOWER_DIAMETER_PER_RADIUS = 6;

/**
 * @param {number} [width]
 * @param {number} [height]
 * @returns {number}
 */
export function focusFitDiameter(width = SESSION_SCREEN_W, height = SESSION_SCREEN_H) {
  const w = Number(width);
  const h = Number(height);
  const safeW = Number.isFinite(w) && w > 0 ? w : SESSION_SCREEN_W;
  const safeH = Number.isFinite(h) && h > 0 ? h : SESSION_SCREEN_H;
  return Math.min(safeW, safeH);
}

/**
 * @param {number} diameter
 * @returns {number}
 */
export function focusFlowerRadiusFromDiameter(diameter) {
  const d = Number(diameter);
  if (!Number.isFinite(d) || d <= 0) return FOCUS_CONTRACTED_DIAMETER_PX / FLOWER_DIAMETER_PER_RADIUS;
  return d / FLOWER_DIAMETER_PER_RADIUS;
}

/**
 * Breath-cadence radius for focus mode. Holds stay still.
 * @param {string} phase
 * @param {number} progress
 * @param {{ width?: number, height?: number }} [screen]
 * @returns {number}
 */
export function focusFlowerRadius(phase, progress, screen = {}) {
  const maxR = focusFlowerRadiusFromDiameter(focusFitDiameter(screen.width, screen.height));
  const minR = focusFlowerRadiusFromDiameter(FOCUS_CONTRACTED_DIAMETER_PX);
  const p = Math.min(1, Math.max(0, Number(progress) || 0));
  if (phase === 'HOLD_IN') return maxR;
  if (phase === 'INHALE') {
    if (p <= 0) return minR;
    if (p >= 1) return maxR;
    return minR + (maxR - minR) * cosineEase(p);
  }
  if (phase === 'EXHALE') {
    if (p <= 0) return maxR;
    if (p >= 1) return minR;
    return maxR - (maxR - minR) * cosineEase(p);
  }
  return minR;
}
