/**
 * Wireless-only hardware diagnostics for glasses bring-up without adb/logcat.
 * HUD-facing lines + structured snapshots (injectable adapters for Node tests).
 *
 * Temple (no touchscreen — bindtap unusable):
 * - Connect: swipe cycles focus demo|pair|dbg; Enter activates.
 * - Session: forward swipe cycles voice|swell|music|eyes|graphs|focus; back swipe toggles DBG.
 * Never map GlobalHook or Backspace (1-finger double-tap Back → host).
 */
import {
  AIUI_RUNTIME_TARGET,
  BLUETOOTH_PERMISSION_STATUS,
  H10_MIN_FIRMWARE,
} from './constants.js';
import { createBluetoothAdapter } from '../adapters/bluetooth-adapter.js';

/** Debounce for swipe multi-fire (AIUI can emit several Arrow* per gesture). */
export const TEMPLE_SWIPE_DEBOUNCE_MS = 300;

/** Connect page temple focus targets (swipe cycles; Enter activates). */
export const CONNECT_FOCUS_TARGETS = Object.freeze(['demo', 'pair', 'dbg']);

/** Session chips a forward temple swipe can focus. Empty string means none. */
export const SESSION_CTRL_TARGETS = Object.freeze(['voice', 'swell', 'music', 'eyes', 'graphs', 'focus']);

/**
 * @param {any} event
 * @returns {string}
 */
export function extractKeyCode(event) {
  return String(event?.code || event?.key || event?.detail?.code || '');
}

/**
 * Temple forward/back swipe → direction keys (official AIUI: ArrowUp/Down;
 * some hosts also map Left/Right). Not Enter, Backspace, or GlobalHook.
 * @param {string} code
 * @returns {boolean}
 */
export function isTempleSwipeCode(code) {
  if (!code) return false;
  const c = String(code);
  if (
    c === 'ArrowUp' ||
    c === 'ArrowDown' ||
    c === 'ArrowLeft' ||
    c === 'ArrowRight'
  ) {
    return true;
  }
  return /^(arrow|swipe|slide)[-_]?(up|down|left|right)$/i.test(c);
}

/**
 * @param {string} code
 * @returns {1 | -1 | 0} next / prev / not a swipe
 */
export function templeSwipeDelta(code) {
  if (!isTempleSwipeCode(code)) return 0;
  const c = String(code).toLowerCase();
  if (/(up|left|forward|prev)/.test(c)) return -1;
  if (/(down|right|backward|back|next)/.test(c)) return 1;
  return 1;
}

/**
 * Cycle Connect focus: demo → pair → dbg → demo …
 * @param {string} current
 * @param {1 | -1} delta
 * @param {readonly string[]} [targets]
 * @returns {string}
 */
export function cycleConnectFocus(current, delta, targets = CONNECT_FOCUS_TARGETS) {
  const list = targets.length ? targets : CONNECT_FOCUS_TARGETS;
  let i = list.indexOf(current);
  if (i < 0) i = 0;
  const next = (i + delta + list.length * 10) % list.length;
  return list[next];
}

/**
 * Forward session swipe: none → voice → swell → music → eyes → graphs → focus → none.
 * Returning to none keeps temple Enter available for the two-stage stop.
 * @param {string} current
 * @param {readonly string[]} [targets]
 * @returns {string}
 */
export function cycleSessionCtrlFocus(current, targets = SESSION_CTRL_TARGETS) {
  const chips = targets.length ? targets : SESSION_CTRL_TARGETS;
  const list = ['', ...chips];
  let i = list.indexOf(current || '');
  if (i < 0) i = 0;
  return list[(i + 1) % list.length];
}

/**
 * @param {{
 *   bleAdapter?: ReturnType<typeof createBluetoothAdapter>,
 *   bluetooth?: any,
 *   permissionStatus?: string,
 *   now?: () => number,
 * }} [opts]
 */
export async function collectBleDiagnostics(opts = {}) {
  const ble =
    opts.bleAdapter ||
    createBluetoothAdapter({ bluetooth: opts.bluetooth });
  const permissionStatus = opts.permissionStatus ?? BLUETOOTH_PERMISSION_STATUS;
  const now = opts.now || (() => Date.now());

  const classify = ble.classify();
  const apiPresent = Boolean(ble.raw());
  const requestDevice =
    typeof ble.raw()?.requestDevice === 'function' || classify === 'ready';

  let availability = null;
  let availabilityError = null;
  try {
    availability = await ble.getAvailability();
  } catch (err) {
    availabilityError = String(err?.message || err);
    availability = false;
  }

  let rememberedDevices = null;
  let rememberedError = null;
  try {
    const list = await ble.getDevices();
    rememberedDevices = Array.isArray(list) ? list.length : null;
  } catch (err) {
    rememberedError = String(err?.message || err);
  }

  return {
    t: now(),
    runtimeTarget: AIUI_RUNTIME_TARGET,
    apiPresent,
    requestDevice,
    classify,
    availability,
    availabilityError,
    permissionStatus,
    rememberedDevices,
    rememberedError,
    h10MinFirmware: H10_MIN_FIRMWARE,
  };
}

/**
 * Compact HUD lines for Connect / debug overlay.
 * @param {Awaited<ReturnType<typeof collectBleDiagnostics>>} diag
 * @returns {string[]}
 */
export function formatBleDiagLines(diag) {
  // Keep lines short — 480px HUD truncates long "AIUI target …" tails.
  const lines = [
    `bt: ${diag.apiPresent ? 'present' : 'MISSING'} · ${diag.classify}`,
    `reqDev: ${diag.requestDevice ? 'yes' : 'no'} · avail: ${
      diag.availabilityError
        ? `err ${diag.availabilityError}`
        : String(diag.availability)
    }`,
    `perm: ${diag.permissionStatus}`,
    `remembered: ${
      diag.rememberedError
        ? `err ${diag.rememberedError}`
        : diag.rememberedDevices == null
          ? '—'
          : String(diag.rememberedDevices)
    }`,
    `H10≥${diag.h10MinFirmware} · AIUI ${diag.runtimeTarget}`,
  ];
  return lines;
}

/**
 * Live session counters for wireless diagnosis (no logcat).
 * @param {{
 *   mode?: string,
 *   sourceState?: string,
 *   hrBpm?: number|null,
 *   contact?: boolean|null,
 *   rrCount?: number,
 *   hrSampleCount?: number,
 *   parseErrors?: number,
 *   reconnectAttempt?: number,
 *   lastError?: string|null,
 *   lastRrMs?: number[],
 * }} snap
 * @returns {string[]}
 */
export function formatSessionDebugLines(snap = {}) {
  const rrTail = Array.isArray(snap.lastRrMs)
    ? snap.lastRrMs.slice(0, 3).map((n) => Math.round(n)).join(',')
    : '';
  return [
    `mode: ${snap.mode || '—'} · src: ${snap.sourceState || '—'}`,
    `HR ${snap.hrBpm == null ? '—' : snap.hrBpm} · samples ${snap.hrSampleCount ?? 0}`,
    `RR win ${snap.rrCount ?? 0}${rrTail ? ` · last[${rrTail}]` : ''}`,
    `contact: ${
      snap.contact === true ? 'yes' : snap.contact === false ? 'no' : '—'
    } · parseErr ${snap.parseErrors ?? 0}`,
    `reconnect#: ${snap.reconnectAttempt ?? 0}`,
    `err: ${snap.lastError || '—'}`,
  ];
}
