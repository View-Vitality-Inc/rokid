import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  encodeHrMeasurement,
  parseHrMeasurement,
} from '../../agent/lib/parse-hr-measurement.js';

describe('parseHrMeasurement', () => {
  it('parses 8-bit HR only', () => {
    const buf = Uint8Array.of(0x00, 72);
    const r = parseHrMeasurement(buf);
    assert.equal(r.hrBpm, 72);
    assert.deepEqual(r.rrMs, []);
    assert.equal(r.contact, null);
  });

  it('parses 16-bit HR', () => {
    const buf = Uint8Array.of(0x01, 0x2c, 0x01); // 300 bpm
    const r = parseHrMeasurement(buf);
    assert.equal(r.hrBpm, 300);
  });

  it('parses HR + RR intervals', () => {
    // flags RR; HR=60; RR=1024 units = 1000ms
    const buf = Uint8Array.of(0x10, 60, 0x00, 0x04);
    const r = parseHrMeasurement(buf);
    assert.equal(r.hrBpm, 60);
    assert.equal(r.rrMs.length, 1);
    assert.ok(Math.abs(r.rrMs[0] - 1000) < 0.01);
  });

  it('parses number[] length-4 HR+RR packet (AIUI notify Array)', () => {
    // Live HUD: typeof=object ctor=Array len=4 — plain Array, not TypedArray.
    const payload = [0x10, 60, 0x00, 0x04];
    assert.equal(payload.constructor.name, 'Array');
    assert.equal(payload.length, 4);
    assert.equal(ArrayBuffer.isView(payload), false);
    const r = parseHrMeasurement(payload);
    assert.equal(r.hrBpm, 60);
    assert.equal(r.rrMs.length, 1);
    assert.ok(Math.abs(r.rrMs[0] - 1000) < 0.01);
  });

  it('parses HR + energy + RR', () => {
    const buf = Uint8Array.of(
      0x18, // energy + RR
      70,
      0x10,
      0x00, // energy 16
      0x00,
      0x04, // RR 1000ms
    );
    const r = parseHrMeasurement(buf);
    assert.equal(r.hrBpm, 70);
    assert.equal(r.energyExpended, 16);
    assert.equal(r.rrMs.length, 1);
  });

  it('reads contact flags when supported', () => {
    const buf = Uint8Array.of(0x06, 65); // contact supported + detected
    const r = parseHrMeasurement(buf);
    assert.equal(r.contact, true);
  });

  it('throws on truncated buffer', () => {
    assert.throws(() => parseHrMeasurement(Uint8Array.of(0x01)), /truncated/);
  });

  it('round-trips through encode → parse', () => {
    const encoded = encodeHrMeasurement({
      hrBpm: 68,
      rrMs: [850, 900],
      contact: true,
    });
    const parsed = parseHrMeasurement(encoded);
    assert.equal(parsed.hrBpm, 68);
    assert.equal(parsed.contact, true);
    assert.equal(parsed.rrMs.length, 2);
    assert.ok(Math.abs(parsed.rrMs[0] - 850) < 1);
  });
});
