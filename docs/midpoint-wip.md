# Midpoint WIP — Dec 17, 2026 (7:00 PM PT)

**Team:** View Vitality · Breath Coach  
**Deadline:** Thu Dec 17, 2026, 7:00 PM America/Los_Angeles  
**Disclaimer:** Wellness and guided breathing only. Not a medical device. Not for diagnosis or treatment.

## What Nate submits (human-only)

| Field | Value / action |
| --- | --- |
| Google Form / Project Form | **UNVERIFIED URL** — use Discord / Rokid Pioneer kit private update link Nate confirmed |
| WIP GitHub URL | https://github.com/View-Vitality-Inc/rokid |
| Branch for Studio import | This midpoint PR branch, or `main` after Nate merges Phase 2+ |
| AIUI directory | **`agent`** |
| Demo evidence | Studio Simulator Loom / GIF of Home → Connect → demo → Session → Summary (backup if no glasses) |

Agents do **not** submit the form or upload media.

## Demo path (Simulator — no Bluetooth)

1. Import `agent/` into [AIUI Studio Global](https://aiui-global.rokid.com/) (runtime **0.20.1**).
2. Open Simulator (Preview).
3. **Home** → Start session — if mouse click does nothing, either:
   - Temple panel **single-click** (maps to confirm), **or**
   - Jump the Simulator page list to **page-sensor**, then **Use demo signal**.
   (Temple **double-click** is Back — avoid it.)
4. **Sensor** → leave scenario `responder` (or cycle) → **Use demo signal** (primary CTA).
5. Watch baseline (60s unpaced) → paced (4s/6s at 6.0/min, adapts) → Summary + TTS if available.
6. Optional headless proof for judges/reviewers: `npm test && npm run replay:all`.

### Scenario cheat-sheet

| Scenario | What you should see |
| --- | --- |
| `responder` | RMSSD rises near 6/min; adapt mostly HOLD |
| `non-responder` | Flat HRV → pacer slows 0.5/min after non-rising ticks |
| `noisy` | Ectopics / noise; cleaner still produces a session |
| `disconnect` | Contact loss → early summary (`sensor_disconnect`) |

## Repo status at midpoint

- Phase 1 merged to `main` (`84cc18d`) — mock HR, orchestrator, replay CLI, tests.
- Phase 2 (this doc) — WIP packaging for the Dec 17 check-in.
- Later open PRs (Phases 3–5) may stack against `main` with branch dependencies noted — **Nate merges**; agents never merge.

## Still needs hardware / Nate

- Glasses wireless package + “Hi Rokid, open Breath Coach” (wake name **UNVERIFIED**).
- Polar H10 live BLE (Phase 4).
- Midpoint form URL if not already bookmarked.
- Optional: make repo visible per form rules if the form requires a public URL.
