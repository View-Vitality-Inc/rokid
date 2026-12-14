# Breath Coach

Standalone Polar H10–driven guided breathing coach for Rokid Glasses (AIUI).

**Display name:** Breath Coach  
**Version:** 1.0.0  
**Category (Studio AIX / Device Debug):** Life  
**Wake / open:** “Hi Rokid, open Breath Coach” — **UNVERIFIED** whether this name is free in Studio; confirm before marketing lock.

## Boundaries

- Wellness and guided breathing only. Not a medical device. Not for diagnosis or treatment.
- **Primary runtime target: AIUI v0.20.1** (only version listed in Studio Global v1.4.0 as of 2026-12-14). Keep engine range flexible for nearby 0.20.x; do not assume 0.19-only APIs.
- Phase 1: MockHeartRateSource path — **required** for Studio Simulator (Simulator has no Bluetooth).
- Phase 4: BleHeartRateSource over Heart Rate Service `0x180D` / `0x2A37` (scaffolded). Bluetooth permission in Studio Permission Dependencies rendered **empty** → BLE permission string **UNVERIFIED**.
- No Rokid store upload from agents (store needs 3–5 preview media later; out of Phase 1).

## Studio import

Import **this directory** (`agent/`) — the folder that contains `app.json`.

| Field | Value |
| --- | --- |
| Repository | `https://github.com/View-Vitality-Inc/rokid` |
| Ref | branch or `main` after merge |
| AIUI project directory | `agent` |

Studio paths: Create with AIUI Coding · Import from local folder · Import from GitHub (Remote, subdirectory).

## AIX packaging draft (Device Debug)

See `aiui-package.json`:

- Agent Name: Breath Coach
- Version: 1.0.0
- App Category: Life
- Intent Description: ≤500 chars wellness coach blurb (in file)
