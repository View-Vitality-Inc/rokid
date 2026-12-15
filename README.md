# Rokid — HRV Breathing Coach

**Team:** View Vitality — Nate Bietz and Adam  
**Event:** Rokid Glasses Hackathon (CES 2027 showcase track) — 1 of 15 teams  
**Agent:** Breath Coach · Category Life · AIUI **v0.20.1** primary target

A standalone, heart-rate-driven guided breathing coach for Rokid Glasses (AIUI). A Polar H10 chest strap streams heart rate and beat-to-beat (R-R) intervals directly to the glasses over BLE with no phone in the middle. The lens shows live HR and HRV (RMSSD) next to a breathing pacer that adapts, using a deterministic and explainable rule engine, to the wearer's real-time heart-rate variability. It includes a baseline, a paced session and a before/after summary spoken with TTS. A synthetic-data mode lets everything run in the AIUI Simulator and on glasses without a strap.

**Wellness and guided breathing only. Not a medical device. Not for diagnosis or treatment.**

Built on prior View Vitality work where relevant (e.g. Polar H10 BLE experience from `polar-h10-noble`-style tooling) — this agent uses the standard Heart Rate Service (`0x180D` / `0x2A37`) inside AIUI rather than the native Polar SDK.

## Key dates (America/Los_Angeles)

| Milestone | When |
| --- | --- |
| Midpoint check-in | Thu Dec 17, 2026, 7:00 PM PT |
| Final submission | Sun Dec 20, 2026, 8:59 PM PT |
| CES rehearsal / showcase | Jan 4 / Jan 5, 2027 |

## Status

| Phase | Focus | State |
| --- | --- | --- |
| **1** | Mock HR + Simulator agent + replay CLI + tests | On `main` (`84cc18d`) |
| **2** | Midpoint WIP (docs, Simulator demo path, TESTING) | PR stack base |
| **3** | Glasses synthetic adapters + packaging + device TESTING | PR stack |
| **4** | H10 BLE + packet replay + HARDWARE-BRINGUP | PR stack |
| **5** | Submission prep (shot list, pitch stubs, checklists — **no upload**) | This branch / open PR |

Simulator has **no Bluetooth** — use **Use demo signal** on the Sensor page.  
Midpoint checklist: [docs/midpoint-wip.md](docs/midpoint-wip.md) · Deadline **Thu Dec 17, 2026, 7:00 PM PT**.

## Quick start (headless)

```bash
npm install
npm test
npm run replay:all
npm run ble:replay
npm run e2e:timing
npm run aix:check
```

## Studio import

| Field | Value |
| --- | --- |
| Repository | https://github.com/View-Vitality-Inc/rokid |
| AIUI project directory | **`agent`** (contains `app.json`) |
| Runtime | AIUI **0.20.1** (Studio Global v1.4.0) |

Full Nate steps: [TESTING.md](TESTING.md)

## Repo layout

```text
agent/                 # AIUI Studio import root
  app.json app.js …
  pages/ home|connect|session|summary
  lib/                 # pure JS: parser, RR, RMSSD, pacer, mock, orchestrator
  adapters/            # speech / TTS / storage
sim/                   # Node replay CLI
tests/node/            # node:test
docs/                  # plan, digest, decisions/
.cursor/               # environment.json (+ optional Dockerfile)
```

## Docs

- [TESTING.md](TESTING.md) — Studio, Simulator, glasses, adb/scrcpy, H10 firmware, midpoint
- [docs/midpoint-wip.md](docs/midpoint-wip.md) — Dec 17 check-in notes (Nate submits form)
- [docs/lifecycle-dim-assumptions.md](docs/lifecycle-dim-assumptions.md) — glasses lifecycle / dim (UNVERIFIED)
- [docs/HARDWARE-BRINGUP.md](docs/HARDWARE-BRINGUP.md) — day-one mock→real, H10, logs, risks
- [docs/submission/](docs/submission/) — Dec 20 shot list, pitch stubs, store media notes, checklist
- [docs/decisions/](docs/decisions/) — approved numbers & env ADR
- [docs/hrv-breathing-coach.plan.md](docs/hrv-breathing-coach.plan.md)
- [docs/docs-digest.md](docs/docs-digest.md)
