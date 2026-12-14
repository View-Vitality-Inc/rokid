# ADR 001 — Phase 1 pacing numbers and mock-first path

**Status:** Accepted (Nate-approved §9 + Studio constraints 2026-12-14)  
**Date:** 2026-12-14 (America/Los_Angeles)

## Context

HRV Breathing Coach needs deterministic session timing for Simulator demos and headless replay before loaner glasses / H10 are available.

## Decision

| Parameter | Value |
| --- | --- |
| Baseline | **60s UNPACED** (not soft 6/min) |
| Paced default | **240s** |
| Default breath | **4s inhale / 6s exhale** at **6.0/min** (I:E 2:3) |
| Adapt range | **4.5–7.0 bpm**, step **0.5** |
| Adapt tick | **15s** |
| Non-rising rule | RMSSD not rising after **N=3** adapt ticks → slow **0.5/min** (`RMSSD_NOT_RISING`) |
| Replay scenarios | `responder`, `non-responder`, `noisy`, `disconnect` |
| Studio import root | `agent/` (self-contained; contains `app.json`) |
| Primary runtime | **AIUI v0.20.1** (only version listed in Global Studio v1.4.0); keep 0.20.x flexible — do not hard-pin forever |
| Simulator BLE | **None** → mock H10 path is required |
| Bluetooth permission | Studio Permission Dependencies empty → **UNVERIFIED** |
| Agent packaging | Name **Breath Coach**, version **1.0.0**, category **Life** |
| Disclaimer | “Wellness and guided breathing only. Not a medical device. Not for diagnosis or treatment.” |
| H10 firmware | Document check **≥ 4.0.4** (dual BLE); **no reset without Nate** |
| Stretch | Web Audio → LLM one-liner → Chinese (stub/document if MVP time-box) |

## Consequences

- Pure JS core under `agent/lib` is unit-tested in Node; AIUI pages inject adapters.
- Live `BleHeartRateSource` is scaffolded but Phase 1 ships mock.
- Device proof and BLE permission string remain Nate-only until glasses arrive.
