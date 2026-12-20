import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createBluetoothAdapter } from '../../agent/adapters/bluetooth-adapter.js';
import {
  collectBleDiagnostics,
  cycleConnectFocus,
  cycleSessionCtrlFocus,
  extractKeyCode,
  formatBleDiagLines,
  formatSessionDebugLines,
  isTempleSwipeCode,
  templeSwipeDelta,
} from '../../agent/lib/hardware-debug.js';
import { BleHeartRateSource } from '../../agent/lib/ble-heart-rate-source.js';
import { MockHeartRateSource } from '../../agent/lib/mock-heart-rate-source.js';
import { encodeHrMeasurement } from '../../agent/lib/parse-hr-measurement.js';
import { createClock } from '../../agent/lib/clock.js';
import { SessionOrchestrator } from '../../agent/lib/session-orchestrator.js';

describe('hardware-debug diagnostics', () => {
  it('reports missing navigator.bluetooth', async () => {
    const diag = await collectBleDiagnostics({
      bluetooth: null,
      permissionStatus: 'UNVERIFIED',
      now: () => 1,
    });
    assert.equal(diag.apiPresent, false);
    assert.equal(diag.classify, 'no_api');
    assert.equal(diag.requestDevice, false);
    assert.equal(diag.availability, false);
    const lines = formatBleDiagLines(diag);
    assert.ok(lines.some((l) => /MISSING/.test(l)));
    assert.ok(lines.some((l) => /perm:/i.test(l)));
    assert.ok(lines.some((l) => /AIUI/.test(l)));
  });

  it('reports ready API + availability + remembered devices', async () => {
    const ble = createBluetoothAdapter({
      bluetooth: {
        requestDevice: async () => ({ id: 'h10' }),
        getAvailability: async () => true,
        getDevices: async () => [{ id: 'a' }, { id: 'b' }],
      },
    });
    const diag = await collectBleDiagnostics({
      bleAdapter: ble,
      permissionStatus: 'declared?',
    });
    assert.equal(diag.apiPresent, true);
    assert.equal(diag.classify, 'ready');
    assert.equal(diag.availability, true);
    assert.equal(diag.rememberedDevices, 2);
    assert.ok(formatBleDiagLines(diag).join('\n').includes('present'));
  });

  it('recognizes temple swipe codes for DBG toggle (not Back/Enter/GlobalHook)', () => {
    assert.equal(isTempleSwipeCode('ArrowUp'), true);
    assert.equal(isTempleSwipeCode('ArrowDown'), true);
    assert.equal(isTempleSwipeCode('ArrowLeft'), true);
    assert.equal(isTempleSwipeCode('swipe-up'), true);
    assert.equal(isTempleSwipeCode('Enter'), false);
    assert.equal(isTempleSwipeCode('Backspace'), false);
    assert.equal(isTempleSwipeCode('GlobalHook'), false);
    assert.equal(extractKeyCode({ code: 'ArrowDown' }), 'ArrowDown');
    assert.equal(extractKeyCode({ detail: { code: 'Enter' } }), 'Enter');
  });

  it('cycles Connect focus demo|pair|dbg and swipe deltas', () => {
    assert.equal(cycleConnectFocus('demo', 1), 'pair');
    assert.equal(cycleConnectFocus('pair', 1), 'dbg');
    assert.equal(cycleConnectFocus('dbg', 1), 'demo');
    assert.equal(cycleConnectFocus('demo', -1), 'dbg');
    assert.equal(templeSwipeDelta('ArrowDown'), 1);
    assert.equal(templeSwipeDelta('ArrowUp'), -1);
    assert.equal(templeSwipeDelta('Enter'), 0);
  });

  it('cycles session chip focus and returns to none for stop', () => {
    assert.equal(cycleSessionCtrlFocus(''), 'voice');
    assert.equal(cycleSessionCtrlFocus('voice'), 'swell');
    assert.equal(cycleSessionCtrlFocus('swell'), 'music');
    assert.equal(cycleSessionCtrlFocus('music'), 'eyes');
    assert.equal(cycleSessionCtrlFocus('eyes'), 'graphs');
    assert.equal(cycleSessionCtrlFocus('graphs'), 'focus');
    assert.equal(cycleSessionCtrlFocus('focus'), '');
  });

  it('formats session debug counters', () => {
    const text = formatSessionDebugLines({
      mode: 'ble',
      sourceState: 'reconnecting',
      hrBpm: 72,
      contact: true,
      rrCount: 12,
      hrSampleCount: 40,
      parseErrors: 1,
      reconnectAttempt: 2,
      lastError: 'gatt disconnect',
      lastRrMs: [800, 810],
    }).join('\n');
    assert.match(text, /mode: ble/);
    assert.match(text, /reconnecting/);
    assert.match(text, /samples 40/);
    assert.match(text, /RR win 12/);
    assert.match(text, /parseErr 1/);
    assert.match(text, /gatt disconnect/);
  });
});

describe('source debug snapshots', () => {
  it('BleHeartRateSource tracks parse errors and sample count', () => {
    const src = new BleHeartRateSource({ bluetooth: null });
    const ok = encodeHrMeasurement({ hrBpm: 60, rrMs: [1000] });
    src.ingestMeasurement(ok);
    src.ingestMeasurement(new Uint8Array([0x01])); // truncated 16-bit HR
    const d = src.getDebugSnapshot();
    assert.equal(d.sampleCount, 1);
    assert.equal(d.parseErrors, 1);
    assert.ok(d.lastError);
  });

  it('SessionOrchestrator exposes rrCount and hrSampleCount', async () => {
    const clock = createClock(0);
    const source = new MockHeartRateSource({
      scenario: 'responder',
      now: () => clock.now(),
      schedule: () => 0,
      clearSchedule: () => {},
      manual: true,
    });
    const orch = new SessionOrchestrator({
      source,
      baselineMs: 2000,
      pacedMs: 2000,
      now: () => clock.now(),
    });
    await orch.start();
    clock.advance(1000);
    source.step(1000);
    const snap = orch.snapshot();
    assert.ok(snap.hrSampleCount >= 1);
    assert.ok(typeof snap.rrCount === 'number');
    assert.ok(snap.sourceDebug);
    assert.equal(snap.sourceDebug.bleClassify, 'mock');
  });
});
