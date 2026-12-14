# ADR 005 — Glasses synthetic: isolated adapters + packaging

**Status:** Accepted  
**Date:** 2026-12-14 (America/Los_Angeles)

## Context

Phase 3 prepares on-device synthetic (mock HR) bring-up before Polar H10. Official AIUI **0.20.1** Bluetooth docs confirm `navigator.bluetooth` (`requestDevice`, `scanDevices`, `getAvailability`, `getDevices`) with a Heart Rate Service example. Studio Permission Dependencies still empty for BLE → permission string **UNVERIFIED**. Display-dim vs pairing gesture remains an open hardware risk.

## Decision

1. Isolate all hardware-facing calls behind `agent/adapters/*` (`bluetooth-adapter`, speech, TTS, storage) plus `platform.js` facade.
2. Keep `BleHeartRateSource` dependent on the Bluetooth adapter (injectable), not raw `navigator` from pages.
3. Document lifecycle/dim assumptions in `docs/lifecycle-dim-assumptions.md`; treat glasses cells as **UNVERIFIED** until Nate fills the matrix.
4. Packaging metadata stays in `agent/aiui-package.json` (Breath Coach / 1.0.0 / Life); Device Debug fields mirrored in AGENTS.md + TESTING.md.
5. Prefer Studio wireless package → Hi Rokid “Update glasses resource”; keep `aix install` + adb/scrcpy as secondary capture path.

## Consequences

- Cloud agents can unit-test adapters without glasses.
- Phase 4 deepens reconnect/parser against the same adapter boundary.
- Nate still owns physical deploy and matrix fill-in.
