/**
 * Isolates AIUI / Web Bluetooth access so BleHeartRateSource and pages stay mockable.
 *
 * Official AIUI 0.20.1 / 0.21.x docs (`navigator.bluetooth`):
 * - getAvailability()
 * - getDevices()
 * - requestDevice(options?)
 * - scanDevices(options?) → BluetoothScan with onDeviceFound({ device })
 *
 * Heart Rate Service example uses filters on `0000180d-…` / alias `heart_rate`
 * and measurement characteristic `00002a37-…`. Official samples surface
 * `device.id` + `device.name` only — **no RSSI field is documented**.
 *
 * RSSI limitations (audit):
 * - AIUI docs/samples do not mention `rssi` on scan or device objects.
 * - Standard Web Bluetooth exposes RSSI on `BluetoothAdvertisingEvent`
 *   (`watchAdvertisements` / experimental LE scan), not on GATT connect.
 * - Adapter probes `event.rssi` / `device.rssi` / `watchAdvertisements` and
 *   reports capability; UI must hide the signal meter unless a number arrives.
 *
 * UNVERIFIED until glasses + H10:
 * - Exact permission string in Studio Permission Dependencies (UI was empty)
 * - Whether loaner firmware exposes BLE central to agents
 * - requestDevice gesture / display-dim interaction on glasses
 * - Whether AIUI scanDevices ever fills RSSI on host firmware
 */

export const HR_SERVICE_UUID = '0000180d-0000-1000-8000-00805f9b34fb';
export const HR_SERVICE_ALIAS = 'heart_rate';
export const HR_MEASUREMENT_UUID = '00002a37-0000-1000-8000-00805f9b34fb';
export const BATTERY_SERVICE_UUID = '0000180f-0000-1000-8000-00805f9b34fb';

/** Default discovery filters for Polar H10 / HR monitors (AIUI: name | services). */
export function defaultH10Filters() {
  return [
    { services: [HR_SERVICE_UUID] },
    { services: [HR_SERVICE_ALIAS] },
    { name: 'Polar H10' },
  ];
}

export function defaultOptionalServices() {
  return [HR_SERVICE_UUID, HR_SERVICE_ALIAS, BATTERY_SERVICE_UUID];
}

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

    /** True when host exposes continuous scan (preferred for multi-H10 list). */
    canScan() {
      return Boolean(bluetooth && typeof bluetooth.scanDevices === 'function');
    },

    /**
     * Whether this stack is known to expose RSSI to apps.
     * AIUI docs do not; returns false unless a prior probe set `_rssiSeen`.
     */
    rssiKnownSupported() {
      return Boolean(this._rssiSeen);
    },

    markRssiSeen() {
      this._rssiSeen = true;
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
     * Default filters (AIUI schema: name | services — no namePrefix).
     * No MAC/address/ID filter. H10 often omits 0x180D from ads when bonded /
     * dual-BLE; services-only then yields an empty chooser. Keep exact
     * `name: 'Polar H10'` as an OR branch so the device still appears.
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
        filters: options.filters || defaultH10Filters(),
        optionalServices: options.optionalServices || defaultOptionalServices(),
      });
    },

    /**
     * Continuous scan. Prefer this over requestDevice when listing multiple H10s.
     * @param {object} [options]
     * @returns {Promise<any>} BluetoothScan-like { onDeviceFound, stop }
     */
    scanDevices(options = {}) {
      if (!bluetooth || typeof bluetooth.scanDevices !== 'function') {
        return Promise.reject(
          Object.assign(new Error('scanDevices unavailable'), {
            code: 'BLE_SCAN_UNAVAILABLE',
          }),
        );
      }
      return bluetooth.scanDevices({
        filters: options.filters || defaultH10Filters(),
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
