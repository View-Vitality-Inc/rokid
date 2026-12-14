import { ConnectionStates, Emitter } from './heart-rate-source.js';
import { parseHrMeasurement } from './parse-hr-measurement.js';
import {
  createBluetoothAdapter,
  HR_MEASUREMENT_UUID,
  HR_SERVICE_ALIAS,
  HR_SERVICE_UUID,
} from '../adapters/bluetooth-adapter.js';

export const HR_SERVICE = HR_SERVICE_ALIAS;
export const HR_MEASUREMENT = HR_MEASUREMENT_UUID;

/**
 * Polar H10 (or any HRM) over AIUI Web Bluetooth Heart Rate Service.
 * Uses `createBluetoothAdapter` so Node tests can inject fakes.
 * Full reconnect/backoff + packet replay lands in Phase 4.
 */
export class BleHeartRateSource {
  /**
   * @param {{
   *   bluetooth?: any,
   *   bleAdapter?: ReturnType<typeof createBluetoothAdapter>,
   *   now?: () => number,
   * }} [opts]
   */
  constructor(opts = {}) {
    this._ble =
      opts.bleAdapter ||
      createBluetoothAdapter({ bluetooth: opts.bluetooth });
    this.now = opts.now || (() => Date.now());
    this._emitter = new Emitter();
    this._state = ConnectionStates.IDLE;
    this._lastSample = null;
    this._device = null;
    this._server = null;
    this._characteristic = null;
    this._onValue = null;
  }

  getState() {
    return this._state;
  }

  getLastSample() {
    return this._lastSample;
  }

  onState(cb) {
    return this._emitter.on('state', cb);
  }

  onSample(cb) {
    return this._emitter.on('sample', cb);
  }

  onStatus(cb) {
    return this.onState(cb);
  }

  async connect(options = {}) {
    if (!this._ble.available()) {
      this._setState(ConnectionStates.ERROR);
      throw new Error(
        'Web Bluetooth unavailable. Use mock demo signal (Simulator / glasses synthetic).',
      );
    }

    this._setState(ConnectionStates.SCANNING);
    try {
      this._device = await this._ble.requestDevice(options);
      this._setState(ConnectionStates.CONNECTING);
      this._server = await this._device.gatt.connect();
      let service;
      try {
        service = await this._server.getPrimaryService(HR_SERVICE_ALIAS);
      } catch {
        service = await this._server.getPrimaryService(HR_SERVICE_UUID);
      }
      this._characteristic = await service.getCharacteristic(HR_MEASUREMENT_UUID);
      this._onValue = (event) => {
        try {
          const value = event.target.value;
          const parsed = parseHrMeasurement(value);
          const sample = {
            t: this.now(),
            hrBpm: parsed.hrBpm,
            rrMs: parsed.rrMs,
            contact: parsed.contact,
          };
          this._lastSample = sample;
          this._emitter.emit('sample', sample);
        } catch {
          /* ignore malformed packets */
        }
      };
      this._characteristic.addEventListener('characteristicvaluechanged', this._onValue);
      await this._characteristic.startNotifications();
      this._setState(ConnectionStates.CONNECTED);
    } catch (err) {
      this._setState(ConnectionStates.ERROR);
      throw err;
    }
  }

  async disconnect() {
    try {
      if (this._characteristic && this._onValue) {
        this._characteristic.removeEventListener(
          'characteristicvaluechanged',
          this._onValue,
        );
      }
      if (this._device?.gatt?.connected) {
        this._device.gatt.disconnect();
      }
    } finally {
      this._characteristic = null;
      this._server = null;
      this._device = null;
      this._onValue = null;
      this._setState(ConnectionStates.DISCONNECTED);
    }
  }

  start() {
    return this.connect();
  }

  stop() {
    return this.disconnect();
  }

  _setState(state) {
    this._state = state;
    this._emitter.emit('state', { state, t: this.now() });
  }
}
