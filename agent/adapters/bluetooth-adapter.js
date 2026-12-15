/**
 * Isolates AIUI / Web Bluetooth access so BleHeartRateSource and pages stay mockable.
 *
 * Official AIUI 0.20.1 docs (`navigator.bluetooth`):
 * - getAvailability()
 * - getDevices()
 * - requestDevice(options?)
 * - scanDevices(options?)
 *
 * Heart Rate Service example uses filters on `0000180d-…` / alias `heart_rate`
 * and measurement characteristic `00002a37-…`.
 *
 * UNVERIFIED until glasses + H10:
 * - Exact permission string in Studio Permission Dependencies (UI was empty)
 * - Whether loaner firmware exposes BLE central to agents
 * - requestDevice gesture / display-dim interaction on glasses
 */

export const HR_SERVICE_UUID = '0000180d-0000-1000-8000-00805f9b34fb';
export const HR_SERVICE_ALIAS = 'heart_rate';
export const HR_MEASUREMENT_UUID = '00002a37-0000-1000-8000-00805f9b34fb';
export const BATTERY_SERVICE_UUID = '0000180f-0000-1000-8000-00805f9b34fb';

/**
 * @param {{ bluetooth?: any }} [opts]
 */
export function createBluetoothAdapter(opts = {}) {
  const bluetooth =
    opts.bluetooth !== undefined
      ? opts.bluetooth
      : typeof navigator !== 'undefined'
        ? navigator.bluetooth
        : null;

  return {
    /**
     * @returns {'ready'|'unavailable'|'no_api'}
     */
    classify() {
      if (!bluetooth) return 'no_api';
      if (typeof bluetooth.requestDevice !== 'function') return 'no_api';
      return 'ready';
    },

    available() {
      return this.classify() === 'ready';
    },

    async getAvailability() {
      if (!bluetooth?.getAvailability) {
        return this.available();
      }
      try {
        return Boolean(await bluetooth.getAvailability());
      } catch {
        return false;
      }
    },

    /**
     * Default filters: Polar namePrefix OR HR service in advertisement.
     * No MAC/address/ID filter. namePrefix is required in practice — H10 often
     * omits 0x180D from ads when already bonded / dual-BLE; services-only then
     * yields an empty chooser → requestDevice reject ("Pair failed").
     * HR/Battery must be in optionalServices when matching by name only (MDN).
     * @param {object} [options]
     */
    requestDevice(options = {}) {
      if (!this.available()) {
        return Promise.reject(
          Object.assign(new Error('Bluetooth API unavailable'), {
            code: 'BLE_UNAVAILABLE',
          }),
        );
      }
      return bluetooth.requestDevice({
        filters: options.filters || [
          { namePrefix: 'Polar' },
          { services: [HR_SERVICE_ALIAS] },
          { services: [HR_SERVICE_UUID] },
        ],
        optionalServices:
          options.optionalServices || [
            HR_SERVICE_UUID,
            HR_SERVICE_ALIAS,
            BATTERY_SERVICE_UUID,
          ],
      });
    },

    scanDevices(options = {}) {
      if (!bluetooth || typeof bluetooth.scanDevices !== 'function') {
        return Promise.reject(
          Object.assign(new Error('scanDevices unavailable'), {
            code: 'BLE_SCAN_UNAVAILABLE',
          }),
        );
      }
      return bluetooth.scanDevices({
        filters: options.filters || [{ services: [HR_SERVICE_ALIAS] }],
      });
    },

    getDevices() {
      if (!bluetooth?.getDevices) return Promise.resolve([]);
      return bluetooth.getDevices();
    },

    /** Underlying object — inject a fake in Node tests. */
    raw() {
      return bluetooth;
    },
  };
}
