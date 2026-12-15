/**
 * Wireless-only hardware diagnostics for glasses bring-up without adb/logcat.
 * HUD-facing lines + structured snapshots (injectable adapters for Node tests).
 */
import {
  AIUI_RUNTIME_TARGET,
  BLUETOOTH_PERMISSION_STATUS,
  H10_MIN_FIRMWARE,
} from './constants.js';
import { createBluetoothAdapter } from '../adapters/bluetooth-adapter.js';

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
  const lines = [
    `nav.bluetooth: ${diag.apiPresent ? 'present' : 'MISSING'}`,
    `classify: ${diag.classify}`,
    `requestDevice: ${diag.requestDevice ? 'yes' : 'no'}`,
    `getAvailability: ${
      diag.availabilityError
        ? `err ${diag.availabilityError}`
        : String(diag.availability)
    }`,
    `BT permission: ${diag.permissionStatus}`,
    `remembered devices: ${
      diag.rememberedError
        ? `err ${diag.rememberedError}`
        : diag.rememberedDevices == null
          ? '—'
          : String(diag.rememberedDevices)
    }`,
    `H10 fw need ≥ ${diag.h10MinFirmware}`,
    `AIUI target ${diag.runtimeTarget}`,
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
