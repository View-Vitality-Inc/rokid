# ADR 006 — H10 BLE parse, reconnect, and bring-up doc

**Status:** Accepted  
**Date:** 2026-12-14 (America/Los_Angeles)

## Context

Phase 4 must surface driver/integration risks before hardware arrives. AIUI 0.20.1 documents Web Bluetooth with a Heart Rate Service example. Polar H10 uses standard `0x2A37` (not Polar SDK). Simulator has no Bluetooth; cloud VM has no glasses/H10/`adb`.

## Decision

1. Parse `0x2A37` flags: 8/16-bit HR, energy expended, multiple RR in **1/1024 s**, contact bits — shared by mock encode→parse and live ingest.
2. `BleHeartRateSource` uses `bluetooth-adapter`, supports `ingestMeasurement` for fixtures, and reconnects on `gattserverdisconnected` with backoff `[500,1000,2000,4000,8000]` ms (configurable).
3. Ship `sim/ble-fixtures/packets.json` + `npm run ble:replay` for malformed / multi-RR / contact-lost.
4. Ship `npm run e2e:timing` virtual-clock full session (baseline→paced→summary) for tick/drift checks without wall-clock 5 minutes in CI.
5. Document day-one mock→real steps, log capture, and unverified assumptions in `docs/HARDWARE-BRINGUP.md`.

## Consequences

- CI proves parser + reconnect logic without hardware.
- Nate still owns glasses/H10 proof and permission string discovery.
- Dual-BLE / Polar-app exclusivity remain **UNVERIFIED** until strap tests.
