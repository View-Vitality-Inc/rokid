import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BleHeartRateSource,
  isPermanentGattServiceError,
  uuidLooksLikeHrService,
} from '../../agent/lib/ble-heart-rate-source.js';
import { ConnectionStates } from '../../agent/lib/heart-rate-source.js';
import {
  HR_SERVICE_UUID,
} from '../../agent/adapters/bluetooth-adapter.js';
import {
  encodeHrMeasurement,
  hexToBytes,
  parseHrMeasurement,
} from '../../agent/lib/parse-hr-measurement.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
  readFileSync(join(__dirname, '../../sim/ble-fixtures/packets.json'), 'utf8'),
);

describe('0x2A37 fixture packets', () => {
  for (const pkt of fixture.packets) {
    it(pkt.id, () => {
      const bytes = hexToBytes(pkt.hex);
      if (pkt.expectError) {
        assert.throws(() => parseHrMeasurement(bytes));
        return;
      }
      const r = parseHrMeasurement(bytes);
      if (pkt.expect.hrBpm != null) assert.equal(r.hrBpm, pkt.expect.hrBpm);
      if (pkt.expect.rrCount != null) assert.equal(r.rrMs.length, pkt.expect.rrCount);
      if (pkt.expect.contact !== undefined) assert.equal(r.contact, pkt.expect.contact);
      if (pkt.expect.energyExpended != null) {
        assert.equal(r.energyExpended, pkt.expect.energyExpended);
      }
    });
  }

  it('encodes 16-bit HR + energy + RR', () => {
    const bytes = encodeHrMeasurement({
      hrBpm: 300,
      hr16: true,
      energyExpended: 42,
      rrMs: [800],
      contact: false,
    });
    const r = parseHrMeasurement(bytes);
    assert.equal(r.hrBpm, 300);
    assert.equal(r.energyExpended, 42);
    assert.equal(r.contact, false);
    assert.equal(r.rrMs.length, 1);
  });
});

describe('BleHeartRateSource ingest + reconnect', () => {
  it('ingests packets and counts parse errors', () => {
    const src = new BleHeartRateSource({ bluetooth: null });
    const samples = [];
    src.onSample((s) => samples.push(s));
    assert.ok(src.ingestMeasurement(hexToBytes('10 3c 00 04')));
    assert.equal(samples.length, 1);
    assert.equal(src.ingestMeasurement(hexToBytes('01')), null);
    assert.equal(src.getParseErrorCount(), 1);
  });

  it('reconnects with backoff after simulated drop', async () => {
    const timers = [];
    let now = 0;
    const characteristic = {
      listeners: new Set(),
      addEventListener(_e, cb) {
        this.listeners.add(cb);
      },
      removeEventListener(_e, cb) {
        this.listeners.delete(cb);
      },
      async startNotifications() {},
    };
    const service = {
      getCharacteristic: async () => characteristic,
    };
    const gatt = {
      connected: true,
      connect: async () => gatt,
      disconnect() {
        this.connected = false;
        device.emitDisconnect();
      },
      getPrimaryService: async () => service,
    };
    const device = {
      gatt,
      listeners: new Set(),
      addEventListener(type, cb) {
        if (type === 'gattserverdisconnected') this.listeners.add(cb);
      },
      removeEventListener(type, cb) {
        if (type === 'gattserverdisconnected') this.listeners.delete(cb);
      },
      emitDisconnect() {
        for (const cb of [...this.listeners]) cb();
      },
    };

    let requestCount = 0;
    const bluetooth = {
      requestDevice: async () => {
        requestCount += 1;
        return device;
      },
    };

    const src = new BleHeartRateSource({
      bluetooth,
      now: () => now,
      postConnectSettleMs: 0,
      schedule: (fn, ms) => {
        const id = { fn, due: now + ms };
        timers.push(id);
        return id;
      },
      clearSchedule: (id) => {
        const i = timers.indexOf(id);
        if (i >= 0) timers.splice(i, 1);
      },
      reconnectBackoffMs: [100, 200],
      maxReconnectAttempts: 3,
    });

    const states = [];
    src.onState((s) => states.push(s.state));

    await src.connect();
    assert.equal(src.getState(), ConnectionStates.CONNECTED);
    assert.equal(requestCount, 1);

    // Drop link
    gatt.connected = false;
    device.emitDisconnect();
    assert.equal(src.getState(), ConnectionStates.RECONNECTING);
    assert.equal(timers.length, 1);

    // Fire backoff
    now = timers[0].due;
    const t0 = timers.shift();
    gatt.connected = true;
    await t0.fn();
    assert.equal(src.getState(), ConnectionStates.CONNECTED);
    // Same remembered device — no second requestDevice
    assert.equal(requestCount, 1);

    await src.disconnect();
    assert.equal(src.getState(), ConnectionStates.DISCONNECTED);
  });

  it('exhausts reconnect attempts', async () => {
    const timers = [];
    let now = 0;
    let connectFails = 0;
    const device = {
      gatt: {
        connected: false,
        connect: async () => {
          connectFails += 1;
          throw new Error('link down');
        },
      },
      addEventListener() {},
      removeEventListener() {},
    };
    const bluetooth = {
      requestDevice: async () => device,
    };
    const src = new BleHeartRateSource({
      bluetooth,
      now: () => now,
      postConnectSettleMs: 0,
      schedule: (fn, ms) => {
        const id = { fn, due: now + ms };
        timers.push(id);
        return id;
      },
      clearSchedule: (id) => {
        const i = timers.indexOf(id);
        if (i >= 0) timers.splice(i, 1);
      },
      reconnectBackoffMs: [10, 10],
      maxReconnectAttempts: 2,
    });

    // First connect fails → schedules reconnect
    await src.connect();
    assert.equal(src.getState(), ConnectionStates.RECONNECTING);

    while (timers.length) {
      now = timers[0].due;
      const t = timers.shift();
      await t.fn();
    }
    assert.equal(src.getState(), ConnectionStates.ERROR);
    assert.ok(connectFails >= 2);
  });

  it('does not reconnect-loop when requestDevice fails (no device / no gesture)', async () => {
    let requestCount = 0;
    const timers = [];
    const bluetooth = {
      requestDevice: async () => {
        requestCount += 1;
        throw new Error('unknown error');
      },
    };
    const src = new BleHeartRateSource({
      bluetooth,
      schedule: (fn, ms) => {
        const id = { fn, due: ms };
        timers.push(id);
        return id;
      },
      clearSchedule: (id) => {
        const i = timers.indexOf(id);
        if (i >= 0) timers.splice(i, 1);
      },
      reconnectBackoffMs: [10, 10, 10, 10, 10],
      maxReconnectAttempts: 5,
    });
    await assert.rejects(() => src.connect(), /unknown error/);
    assert.equal(src.getState(), ConnectionStates.ERROR);
    assert.equal(requestCount, 1);
    assert.equal(timers.length, 0);
    assert.equal(src.getDebugSnapshot().reconnectAttempt, 0);
  });

  it('uses pre-picked device without requestDevice (Connect gesture path)', async () => {
    let requestCount = 0;
    const characteristic = {
      listeners: new Set(),
      addEventListener(_e, cb) {
        this.listeners.add(cb);
      },
      removeEventListener(_e, cb) {
        this.listeners.delete(cb);
      },
      async startNotifications() {},
    };
    const service = { getCharacteristic: async () => characteristic };
    const gatt = {
      connected: true,
      connect: async () => gatt,
      getPrimaryService: async () => service,
    };
    const device = {
      gatt,
      addEventListener() {},
      removeEventListener() {},
    };
    const bluetooth = {
      requestDevice: async () => {
        requestCount += 1;
        return device;
      },
    };
    const src = new BleHeartRateSource({
      bluetooth,
      device,
      allowPicker: false,
      postConnectSettleMs: 0,
    });
    await src.connect();
    assert.equal(src.getState(), ConnectionStates.CONNECTED);
    assert.equal(requestCount, 0);
  });

  it('resolves HR via getPrimaryServices when getPrimaryService fails', async () => {
    const characteristic = {
      listeners: new Set(),
      addEventListener(_e, cb) {
        this.listeners.add(cb);
      },
      removeEventListener(_e, cb) {
        this.listeners.delete(cb);
      },
      async startNotifications() {},
    };
    const hrService = {
      uuid: HR_SERVICE_UUID,
      getCharacteristic: async () => characteristic,
    };
    const gatt = {
      connected: true,
      connect: async () => gatt,
      getPrimaryService: async () => {
        throw Object.assign(new Error('not found'), { name: 'NotFoundError' });
      },
      getPrimaryServices: async () => [hrService],
    };
    const device = {
      gatt,
      addEventListener() {},
      removeEventListener() {},
    };
    const src = new BleHeartRateSource({
      bluetooth: { requestDevice: async () => device },
      device,
      allowPicker: false,
      postConnectSettleMs: 0,
    });
    await src.connect();
    assert.equal(src.getState(), ConnectionStates.CONNECTED);
  });

  it('does not reconnect on permanent HR service NotFound', async () => {
    const timers = [];
    const gatt = {
      connected: true,
      connect: async () => gatt,
      getPrimaryService: async () => {
        throw Object.assign(new Error('GATT Error: NotFoundError'), {
          name: 'NotFoundError',
        });
      },
      getPrimaryServices: async () => [],
    };
    const device = {
      gatt,
      addEventListener() {},
      removeEventListener() {},
    };
    const src = new BleHeartRateSource({
      bluetooth: { requestDevice: async () => device },
      device,
      allowPicker: false,
      postConnectSettleMs: 0,
      schedule: (fn, ms) => {
        const id = { fn, due: ms };
        timers.push(id);
        return id;
      },
      clearSchedule: (id) => {
        const i = timers.indexOf(id);
        if (i >= 0) timers.splice(i, 1);
      },
      reconnectBackoffMs: [10, 10, 10, 10, 10],
      maxReconnectAttempts: 5,
    });
    await assert.rejects(() => src.connect(), /0x180D/);
    assert.equal(src.getState(), ConnectionStates.ERROR);
    assert.equal(timers.length, 0);
    assert.equal(src.getDebugSnapshot().reconnectAttempt, 0);
    assert.ok(isPermanentGattServiceError({ code: 'HR_SERVICE_MISSING' }));
  });
});

describe('HR UUID helpers', () => {
  it('recognizes 180d forms', () => {
    assert.equal(uuidLooksLikeHrService(HR_SERVICE_UUID), true);
    assert.equal(uuidLooksLikeHrService('180d'), true);
    assert.equal(uuidLooksLikeHrService('0000180D-0000-1000-8000-00805F9B34FB'), true);
    assert.equal(uuidLooksLikeHrService('battery_service'), false);
  });
});
