# Rokid — HRV Breathing Coach

**Team:** View Vitality — Nate Bietz and Adam
**Event:** Rokid Glasses Hackathon (CES 2027 showcase track) — 1 of 15 teams

A standalone, heart-rate-driven guided breathing coach for Rokid Glasses (AIUI). A Polar H10 chest strap streams heart rate and beat-to-beat (R-R) intervals directly to the glasses over BLE with no phone in the middle. The lens shows live HR and HRV (RMSSD) next to a breathing pacer that adapts, using a deterministic and explainable rule engine, to the wearer's real-time heart-rate variability. It includes a baseline, a paced session and a before/after summary spoken with TTS. A synthetic-data mode lets everything run in the AIUI Simulator and on glasses without a strap. This is a wellness and stress-management tool, not a medical device. It makes no diagnostic or treatment claims.

## Key dates (America/Los_Angeles)

| Milestone | When |
| --- | --- |
| Midpoint check-in (written Google Form + link to work-in-progress repo) | Thu Dec 17, 2026, 7:00 PM PT |
| Final submission (description, 1–3 min on-glasses workflow video, pitch deck, recorded pitch) | Sun Dec 20, 2026, 8:59 PM PT |
| Results announced | ~Dec 20, 2026 |
| CES rehearsal / Las Vegas showcase (top 3 teams) | Jan 4 / Jan 5, 2027 |

## Status

Planning. The implementation plan is awaiting approval, and **no application code has been written yet**.

- [Implementation plan](docs/hrv-breathing-coach.plan.md)
- [Documentation digest](docs/docs-digest.md)
- [Notes on how these docs were recovered](docs/RECONSTRUCTION-NOTES.md)

## Repo layout (planned)

The AIUI Studio import root is the directory that directly contains `app.json`. Docs, tests, tools and media stay outside it. See section 3.3 of the plan.

## Platform

- Rokid AIUI 0.19.x agent (Mini Program style: `app.json`, `app.js`, `pages/**/*.ink`)
- Polar H10 over the standard BLE Heart Rate Service (`0x180D` / `0x2A37`)
- Pure-JS signal and pacing core, unit-tested in Node
