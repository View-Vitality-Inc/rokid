#!/usr/bin/env node
/**
 * Replay recorded 0x2A37 packets through BleHeartRateSource.ingestMeasurement.
 *
 *   node sim/ble-packet-replay.js
 *   npm run ble:replay
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BleHeartRateSource } from '../agent/lib/ble-heart-rate-source.js';
import { hexToBytes, parseHrMeasurement } from '../agent/lib/parse-hr-measurement.js';
import { DISCLAIMER } from '../agent/lib/constants.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixturePath = join(__dirname, 'ble-fixtures', 'packets.json');

function main() {
  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
  const src = new BleHeartRateSource({ bluetooth: null });
  let ok = 0;
  let fail = 0;

  for (const pkt of fixture.packets) {
    const bytes = hexToBytes(pkt.hex);
    if (pkt.expectError) {
      let threw = false;
      try {
        parseHrMeasurement(bytes);
      } catch {
        threw = true;
      }
      if (threw) {
        ok += 1;
        console.log(`[ok] ${pkt.id} (expected parse error)`);
      } else {
        fail += 1;
        console.error(`[fail] ${pkt.id} expected parse error`);
      }
      continue;
    }

    const sample = src.ingestMeasurement(bytes);
    const exp = pkt.expect || {};
    let pass = sample != null;
    if (pass && exp.hrBpm != null && sample.hrBpm !== exp.hrBpm) pass = false;
    if (pass && exp.rrCount != null && sample.rrMs.length !== exp.rrCount) pass = false;
    if (pass && exp.contact !== undefined && sample.contact !== exp.contact) pass = false;
    if (pass && exp.energyExpended != null && sample.energyExpended !== exp.energyExpended) {
      pass = false;
    }
    if (pass && exp.rr0ApproxMs != null) {
      if (Math.abs(sample.rrMs[0] - exp.rr0ApproxMs) > 1) pass = false;
    }

    if (pass) {
      ok += 1;
      console.log(
        `[ok] ${pkt.id} HR=${sample.hrBpm} RR×${sample.rrMs.length} contact=${sample.contact}`,
      );
    } else {
      fail += 1;
      console.error(`[fail] ${pkt.id}`, sample);
    }
  }

  console.log(`--- ${ok} ok / ${fail} fail ---`);
  console.log(DISCLAIMER);
  if (fail) process.exitCode = 1;
}

main();
