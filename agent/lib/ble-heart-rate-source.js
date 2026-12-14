import { ConnectionStates, Emitter } from './heart-rate-source.js';
import { parseHrMeasurement } from './parse-hr-measurement.js';

export const HR_SERVICE = 'heart_rate';
export const HR_MEASUREMENT = '00002a37-0000-1000-8000-00805f9b34fb';

/**
 * Phase 4 scaffold: real Polar H10 over Web Bluetooth Heart Rate Service.
 * Phase 1 delivers mock path; this stays interface-ready and throws if used
 * without a bluetooth adapter / navigator.bluetooth.
 */
export class BleHeartRateSource {
  /**
   * @param {{
   *   bluetooth?: { requestDevice: Function, scanDevices?: Function },
   *   now?: () => number,
   * }} [opts]
   */
  constructor(opts = {}) {
    this.bluetooth = opts.bluetooth || (typeof navigator !== 'undefined' ? navigator.bluetooth : null);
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
    if (!this.bluetooth || typeof this.bluetooth.requestDevice !== 'function') {
      this._setState(ConnectionStates.ERROR);
      throw new Error(
        'Web Bluetooth unavailable. Use mock demo signal for Phase 1 / Simulator.',
      );
    }

    this._setState(ConnectionStates.SCANNING);
    try {
      this._device = await this.bluetooth.requestDevice({
        filters: options.filters || [{ services: [HR_SERVICE] }],
        optionalServices: options.optionalServices || [HR_SERVICE],
      });
      this._setState(ConnectionStates.CONNECTING);
      this._server = await this._device.gatt.connect();
      const service = await this._server.getPrimaryService(HR_SERVICE);
      this._characteristic = await service.getCharacteristic(HR_MEASUREMENT);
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
