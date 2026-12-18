import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createBluetoothAdapter,
  defaultH10Filters,
} from '../../agent/adapters/bluetooth-adapter.js';
import {
  createSimulatedH10List,
  formatH10Identity,
  formatH10ShortId,
  isPolarH10Candidate,
  normalizeScanEvent,
  probeDeviceRssi,
  rssiToBars,
  upsertH10ScanHit,
} from '../../agent/lib/polar-h10-pairing.js';

describe('polar-h10-pairing helpers', () => {
  it('recognizes Polar H10 names', () => {
    assert.equal(isPolarH10Candidate('Polar H10'), true);
    assert.equal(isPolarH10Candidate('polar h10 4C31'), true);
    assert.equal(isPolarH10Candidate('Apple Watch'), false);
    assert.equal(isPolarH10Candidate(''), false);
  });

  it('formats short id as 0x… + last 3–4 hex chars', () => {
    assert.equal(formatH10ShortId('a1:b2:c3:d4:4c:31'), '0x…4C31');
    assert.equal(formatH10ShortId('xyz4c31'), '0x…4C31');
    assert.equal(formatH10ShortId('abc'), '0x…ABC');
    assert.match(formatH10ShortId(''), /0x…/);
  });

  it('builds identity label for case confirmation', () => {
    assert.equal(
      formatH10Identity('Polar H10', 'aa:bb:cc:dd:4c:31'),
      'Polar H10 0x…4C31',
    );
  });

  it('normalizes scan events and optional RSSI', () => {
    const a = normalizeScanEvent({
      device: { id: 'id1', name: 'Polar H10' },
      rssi: -60,
    });
    assert.equal(a.id, 'id1');
    assert.equal(a.name, 'Polar H10');
    assert.equal(a.rssi, -60);

    const b = normalizeScanEvent({ device: { id: 'id2', name: 'Polar H10' } });
    assert.equal(b.rssi, null);
  });

  it('maps RSSI to bars', () => {
    assert.equal(rssiToBars(-50), 3);
    assert.equal(rssiToBars(-65), 2);
    assert.equal(rssiToBars(-80), 1);
    assert.equal(rssiToBars(-95), 0);
    assert.equal(rssiToBars(null), 0);
  });

  it('upserts multiple H10s by id', () => {
    let list = [];
    list = upsertH10ScanHit(list, { id: 'a', name: 'Polar H10', rssi: -70 });
    list = upsertH10ScanHit(list, { id: 'b', name: 'Polar H10', rssi: -60 });
    list = upsertH10ScanHit(list, { id: 'a', name: 'Polar H10', rssi: -55 });
    assert.equal(list.length, 2);
    assert.equal(list[0].rssi, -55);
    assert.equal(list[1].id, 'b');
    assert.match(list[0].label, /Polar H10/);
  });

  it('seeds simulated multi-H10 list for missing hardware', () => {
    const list = createSimulatedH10List();
    assert.ok(list.length >= 2);
    assert.ok(list.every((d) => d.name === 'Polar H10'));
    assert.ok(list.every((d) => /0x…/.test(d.shortId)));
  });

  it('probeDeviceRssi reports unsupported without watchAdvertisements', async () => {
    const r = await probeDeviceRssi({ id: 'x' });
    assert.equal(r.supported, false);
    assert.equal(r.rssi, null);
  });

  it('probeDeviceRssi reads advertisement rssi when available', async () => {
    const listeners = new Map();
    const device = {
      id: 'x',
      addEventListener(type, cb) {
        listeners.set(type, cb);
      },
      removeEventListener(type) {
        listeners.delete(type);
      },
      async watchAdvertisements() {
        listeners.get('advertisementreceived')?.({ rssi: -62, device });
      },
    };
    const r = await probeDeviceRssi(device, { timeoutMs: 200 });
    assert.equal(r.supported, true);
    assert.equal(r.rssi, -62);
  });
});

describe('bluetooth-adapter H10 scan surface', () => {
  it('default filters include Polar H10 name and HR services', () => {
    const filters = defaultH10Filters();
    assert.ok(filters.some((f) => f.name === 'Polar H10'));
    assert.ok(filters.some((f) => f.services?.includes('heart_rate')));
  });

  it('scanDevices uses H10 filters and canScan reflects API', async () => {
    const calls = [];
    const ble = createBluetoothAdapter({
      bluetooth: {
        requestDevice: async () => ({ id: 'x' }),
        scanDevices: async (opts) => {
          calls.push(opts);
          return {
            onDeviceFound() {},
            stop: async () => {},
          };
        },
      },
    });
    assert.equal(ble.canScan(), true);
    assert.equal(ble.rssiKnownSupported(), false);
    await ble.scanDevices();
    assert.ok(calls[0].filters.some((f) => f.name === 'Polar H10'));
    ble.markRssiSeen();
    assert.equal(ble.rssiKnownSupported(), true);
  });

  it('scanDevices rejects when API missing', async () => {
    const ble = createBluetoothAdapter({ bluetooth: null });
    assert.equal(ble.canScan(), false);
    await assert.rejects(() => ble.scanDevices(), (err) => err.code === 'BLE_SCAN_UNAVAILABLE');
  });
});
