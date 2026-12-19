/**
 * Connect-screen demo-signal fallback when no Polar H10 is listed.
 * Wellness and guided breathing only. Not a medical device.
 *
 * The "No sensors listed yet" empty state is the trigger. After a short wait
 * with zero H10 hits, Connect offers "use demo signal" without changing the
 * real pairing path when a Polar H10 is present.
 */

export const DEMO_FALLBACK_WAIT_MS = 4000;

/**
 * True when Connect is on the pair screen with no Polar H10 listed.
 * @param {{
 *   selectPhase?: string,
 *   connState?: string,
 *   h10Count?: number,
 * }} [state]
 * @returns {boolean}
 */
export function isNoSensorsListed(state = {}) {
  if (state.selectPhase && state.selectPhase !== 'none') return false;
  if (state.connState === 'connected' || state.connState === 'searching') {
    return false;
  }
  return !(Number(state.h10Count) > 0);
}

/**
 * Show the demo CTA only after the empty-scan wait, and only while no H10
 * is listed. A later H10 hit must hide the fallback and restore pairing.
 * @param {{
 *   selectPhase?: string,
 *   connState?: string,
 *   h10Count?: number,
 *   elapsedMs?: number,
 *   waitMs?: number,
 * }} [state]
 * @returns {boolean}
 */
export function shouldShowDemoFallback(state = {}) {
  if (!isNoSensorsListed(state)) return false;
  const waitMs =
    state.waitMs == null ? DEMO_FALLBACK_WAIT_MS : Number(state.waitMs);
  const elapsed = Number(state.elapsedMs);
  return Number.isFinite(elapsed) && Number.isFinite(waitMs) && elapsed >= waitMs;
}

/**
 * Voice "use demo signal" is accepted on the empty Connect pair screen, and
 * also while the hidden developer overlay is open (existing demo shortcut).
 * @param {{
 *   selectPhase?: string,
 *   connState?: string,
 *   h10Count?: number,
 *   devOverlay?: boolean,
 * }} [state]
 * @returns {boolean}
 */
export function canActivateDemoSignal(state = {}) {
  if (state.devOverlay) return true;
  return isNoSensorsListed(state);
}

/**
 * Temple Enter on the pair screen.
 * Demo only when the fallback CTA is visible and focused. A listed H10
 * keeps the existing pair action.
 * @param {{
 *   showDemoFallback?: boolean,
 *   ctaFocus?: string,
 *   h10Count?: number,
 * }} [state]
 * @returns {'demo' | 'pair'}
 */
export function connectTempleEnterAction(state = {}) {
  if (state.showDemoFallback && state.ctaFocus === 'demo') return 'demo';
  return 'pair';
}

/**
 * Swipe between demo and pair while the fallback CTA is visible.
 * @param {string} current
 * @param {1 | -1 | number} delta
 * @param {boolean} showDemoFallback
 * @returns {'demo' | 'pair'}
 */
export function nextConnectCtaFocus(current, delta, showDemoFallback) {
  if (!showDemoFallback) return 'pair';
  const targets = ['demo', 'pair'];
  let i = targets.indexOf(current);
  if (i < 0) i = 0;
  const step = delta < 0 ? -1 : 1;
  const next = (i + step + targets.length * 10) % targets.length;
  return targets[next];
}
