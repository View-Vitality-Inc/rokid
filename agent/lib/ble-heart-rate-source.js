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

/** Default reconnect schedule (ms). Dual-BLE assumption: firmware ≥4.0.4. */
export const DEFAULT_RECONNECT_BACKOFF_MS = Object.freeze([500, 1000, 2000, 4000, 8000]);

function normalizeBleUuid(uuid) {
  return String(uuid || '')
    .trim()
    .toLowerCase()
    .replace(/[^0-9a-f]/g, '');
}

/** Match full 128-bit, 16-bit 180d, or alias. */
export function uuidLooksLikeHrService(uuid) {
  const n = normalizeBleUuid(uuid);
  if (!n) return false;
  if (n === 'heartrate' || n === HR_SERVICE_ALIAS) return true;
  if (n === '180d' || n.endsWith('180d')) return true;
  return n === normalizeBleUuid(HR_SERVICE_UUID);
}

/** Permanent grant/lookup failures — do not backoff-reconnect. */
export function isPermanentGattServiceError(err) {
  if (!err) return false;
  if (err.code === 'HR_SERVICE_MISSING') return true;
  const name = String(err.name || '');
  if (name === 'NotFoundError' || name === 'SecurityError') return true;
  const msg = String(err.message || err);
  return /HR service 0x180D|NotFoundError|SecurityError|optionalServices|not found\/granted/i.test(
    msg,
  );
}

/**
 * Polar H10 (or any HRM) over AIUI Web Bluetooth Heart Rate Service.
 * Injectable bluetooth adapter; reconnect with exponential backoff.
 */
export class BleHeartRateSource {
  /**
   * @param {{
   *   bluetooth?: any,
   *   bleAdapter?: ReturnType<typeof createBluetoothAdapter>,
   *   now?: () => number,
   *   schedule?: (fn: Function, ms: number) => any,
   *   clearSchedule?: (id: any) => void,
   *   reconnectBackoffMs?: number[],
   *   maxReconnectAttempts?: number,
   *   device?: any,
   *   allowPicker?: boolean,
   *   postConnectSettleMs?: number,
   * }} [opts]
   */
  constructor(opts = {}) {
    this._ble =
      opts.bleAdapter ||
      createBluetoothAdapter({ bluetooth: opts.bluetooth });
    this.now = opts.now || (() => Date.now());
    this.schedule = opts.schedule || ((fn, ms) => setTimeout(fn, ms));
    this.clearSchedule = opts.clearSchedule || ((id) => clearTimeout(id));
    this.reconnectBackoffMs = opts.reconnectBackoffMs || [...DEFAULT_RECONNECT_BACKOFF_MS];
    this.maxReconnectAttempts =
      opts.maxReconnectAttempts ?? this.reconnectBackoffMs.length;
    /** Brief pause after gatt.connect before primary-service lookup (AIUI race). */
    this._postConnectSettleMs = opts.postConnectSettleMs ?? 100;
    this._emitter = new Emitter();
    this._state = ConnectionStates.IDLE;
    this._lastSample = null;
    this._device = opts.device || null;
    /** Session path sets false — requestDevice must run under Connect user gesture. */
    this._allowPicker = opts.allowPicker ?? !this._device;
    this._server = null;
    this._characteristic = null;
    this._onValue = null;
    this._onDisconnected = null;
    this._wantConnected = false;
    this._reconnectAttempt = 0;
    this._reconnectTimer = null;
    this._connectOptions = {};
    this._parseErrors = 0;
    this._lastError = null;
    this._sampleCount = 0;
    if (this._device) this._bindDisconnect(this._device);
  }

  getState() {
    return this._state;
  }

  getLastSample() {
    return this._lastSample;
  }

  getParseErrorCount() {
    return this._parseErrors;
  }

  /** Wireless bring-up: counters visible on HUD without logcat. */
  getDebugSnapshot() {
    return {
      state: this._state,
      parseErrors: this._parseErrors,
      reconnectAttempt: this._reconnectAttempt,
      wantConnected: this._wantConnected,
      hasDevice: Boolean(this._device),
      sampleCount: this._sampleCount,
      lastError: this._lastError,
      bleClassify: this._ble.classify(),
    };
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

  /**
   * Feed a raw 0x2A37 buffer (tests / recorded streams) without GATT.
   * @param {ArrayBuffer|Uint8Array|DataView} buffer
   */
  ingestMeasurement(buffer) {
    try {
      const parsed = parseHrMeasurement(buffer);
      const sample = {
        t: this.now(),
        hrBpm: parsed.hrBpm,
        rrMs: parsed.rrMs,
        contact: parsed.contact,
        energyExpended: parsed.energyExpended,
      };
      this._lastSample = sample;
      this._sampleCount += 1;
      this._emitter.emit('sample', sample);
      if (parsed.contact === false) {
        this._emitter.emit('state', {
          state: this._state,
          t: this.now(),
          contactLost: true,
        });
      }
      return sample;
    } catch (err) {
      this._parseErrors += 1;
      this._lastError = String(err?.message || err);
      this._emitter.emit('parse_error', { t: this.now(), error: this._lastError });
      return null;
    }
  }

  async connect(options = {}) {
    this._connectOptions = options;
    this._wantConnected = true;
    this._reconnectAttempt = 0;
    this._clearReconnectTimer();
    return this._connectOnce();
  }

  async _connectOnce() {
    if (!this._ble.available()) {
      this._lastError =
        'Web Bluetooth unavailable. Use mock demo signal (Simulator / glasses synthetic).';
      this._setState(ConnectionStates.ERROR);
      throw new Error(this._lastError);
    }

    const scanning =
      this._state === ConnectionStates.RECONNECTING
        ? ConnectionStates.RECONNECTING
        : ConnectionStates.SCANNING;
    this._setState(scanning);

    try {
      if (!this._device) {
        if (!this._allowPicker) {
          this._lastError =
            'No BLE device. Connect: swipe to PAIR, Enter while HUD bright.';
          this._setState(ConnectionStates.ERROR);
          throw new Error(this._lastError);
        }
        // requestDevice requires a fresh user gesture — do this on Connect, not here.
        this._device = await this._ble.requestDevice(this._connectOptions);
        this._bindDisconnect(this._device);
      }

      this._setState(ConnectionStates.CONNECTING);
      this._server = await this._device.gatt.connect();
      if (this._postConnectSettleMs > 0) {
        await this._delay(this._postConnectSettleMs);
      }
      const service = await this._resolveHrService(this._server);
      this._characteristic = await service.getCharacteristic(HR_MEASUREMENT_UUID);
      this._onValue = (event) => {
        const value = event?.target?.value;
        if (value) this.ingestMeasurement(value);
      };
      this._characteristic.addEventListener('characteristicvaluechanged', this._onValue);
      await this._characteristic.startNotifications();
      this._reconnectAttempt = 0;
      this._lastError = null;
      this._setState(ConnectionStates.CONNECTED);
    } catch (err) {
      this._lastError = String(err?.message || err);
      // Reconnect only after a device was picked (GATT drop / transient).
      // Never loop requestDevice without a user gesture (QuickJS "unknown error" on glasses).
      // Never retry permanent service NotFound/Security (nRF sees 0x180D; fix filters/grants).
      if (
        this._wantConnected &&
        this._device &&
        !isPermanentGattServiceError(err) &&
        this._reconnectAttempt < this.maxReconnectAttempts
      ) {
        this._scheduleReconnect();
        return;
      }
      this._setState(ConnectionStates.ERROR);
      throw err;
    }
  }

  _delay(ms) {
    return new Promise((resolve) => {
      this.schedule(resolve, ms);
    });
  }

  /**
   * AIUI samples use full 0x180D UUID first. Fall back to alias, then enumerate
   * (nRF-style) so UUID normalization / discovery races still resolve.
   * @param {BluetoothRemoteGATTServer} server
   */
  async _resolveHrService(server) {
    const attempts = [];
    for (const id of [HR_SERVICE_UUID, HR_SERVICE_ALIAS]) {
      try {
        return await server.getPrimaryService(id);
      } catch (err) {
        attempts.push(`${id}: ${err?.name || ''} ${err?.message || err}`);
      }
    }

    if (typeof server.getPrimaryServices === 'function') {
      try {
        const all = await server.getPrimaryServices();
        const found = (all || []).find((svc) => uuidLooksLikeHrService(svc?.uuid));
        if (found) return found;
        const listed = (all || [])
          .map((s) => String(s?.uuid || '?'))
          .join(', ');
        attempts.push(`getPrimaryServices: [${listed || 'none'}]`);
      } catch (err) {
        attempts.push(`getPrimaryServices: ${err?.name || ''} ${err?.message || err}`);
      }
    }

    const err = Object.assign(
      new Error(
        'HR service 0x180D not found/granted (nRF sees Heart Rate — check AIUI filters/optionalServices). ' +
          attempts.join(' | '),
      ),
      { name: 'NotFoundError', code: 'HR_SERVICE_MISSING' },
    );
    throw err;
  }

  _bindDisconnect(device) {
    if (this._onDisconnected) {
      try {
        device.removeEventListener?.('gattserverdisconnected', this._onDisconnected);
      } catch {
        /* ignore */
      }
    }
    this._onDisconnected = () => {
      this._teardownGatt(false);
      if (this._wantConnected) {
        this._scheduleReconnect();
      } else {
        this._setState(ConnectionStates.DISCONNECTED);
      }
    };
    device.addEventListener?.('gattserverdisconnected', this._onDisconnected);
  }

  _scheduleReconnect() {
    if (!this._wantConnected) return;
    if (this._reconnectAttempt >= this.maxReconnectAttempts) {
      this._setState(ConnectionStates.ERROR);
      this._emitter.emit('reconnect_exhausted', {
        t: this.now(),
        attempts: this._reconnectAttempt,
      });
      return;
    }
    const delay =
      this.reconnectBackoffMs[
        Math.min(this._reconnectAttempt, this.reconnectBackoffMs.length - 1)
      ];
    this._reconnectAttempt += 1;
    this._setState(ConnectionStates.RECONNECTING);
    this._clearReconnectTimer();
    this._reconnectTimer = this.schedule(() => {
      this._reconnectTimer = null;
      return this._connectOnce().catch(() => {
        /* next backoff scheduled inside _connectOnce or exhausted */
      });
    }, delay);
  }

  _clearReconnectTimer() {
    if (this._reconnectTimer != null) {
      this.clearSchedule(this._reconnectTimer);
      this._reconnectTimer = null;
    }
  }

  _teardownGatt(clearDevice) {
    try {
      if (this._characteristic && this._onValue) {
        this._characteristic.removeEventListener(
          'characteristicvaluechanged',
          this._onValue,
        );
      }
    } catch {
      /* ignore */
    }
    this._characteristic = null;
    this._server = null;
    this._onValue = null;
    if (clearDevice) {
      try {
        if (this._device && this._onDisconnected) {
          this._device.removeEventListener?.(
            'gattserverdisconnected',
            this._onDisconnected,
          );
        }
      } catch {
        /* ignore */
      }
      this._device = null;
      this._onDisconnected = null;
    }
  }

  async disconnect() {
    this._wantConnected = false;
    this._clearReconnectTimer();
    try {
      if (this._device?.gatt?.connected) {
        this._device.gatt.disconnect();
      }
    } catch {
      /* ignore */
    } finally {
      this._teardownGatt(true);
      this._setState(ConnectionStates.DISCONNECTED);
    }
  }

  start() {
    return this.connect();
  }

  stop() {
    return this.disconnect();
  }

  /** Test helper: simulate GATT drop while wanting connection. */
  simulateDisconnect() {
    if (this._onDisconnected) this._onDisconnected();
    else {
      this._teardownGatt(false);
      if (this._wantConnected) this._scheduleReconnect();
    }
  }

  _setState(state) {
    this._state = state;
    this._emitter.emit('state', { state, t: this.now() });
  }
}
