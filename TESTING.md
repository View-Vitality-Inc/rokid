# Testing — Breath Coach

**Disclaimer:** Wellness and guided breathing only. Not a medical device. Not for diagnosis or treatment.

Primary runtime target: **AIUI v0.20.1** (Studio Global v1.4.0 listed only this version on 2026-12-14).  
Studio import root: **`agent/`** (directory that contains `app.json`).

**WIP repo (midpoint):** https://github.com/View-Vitality-Inc/rokid  
**Midpoint notes:** [docs/midpoint-wip.md](docs/midpoint-wip.md)

---

## 0. What the cloud agent verified vs Nate-only

| Item | Status |
| --- | --- |
| `npm test` (parser, RR, RMSSD, pacer, mock, session) | Run in CI / local Node |
| `npm run replay:all` (4 scenarios) | Run in CI / local Node |
| `npx aix check ./agent` | Run after `npm install` |
| Studio Simulator click-through | **Nate only** (needs Studio login) |
| Midpoint Google Form submit | **Nate only** — form URL **UNVERIFIED** in-repo |
| Wireless glasses package / Hi Rokid | **Nate only** (loaner hardware) |
| adb + scrcpy lens capture | **Nate only** (local machine) |
| Live Polar H10 BLE | **Phase 4** — Simulator has **no Bluetooth** |
| Bluetooth permission string | **UNVERIFIED** (Studio Permission Dependencies UI empty) |
| Agent wake name “Breath Coach” free? | **UNVERIFIED** |
| Web Audio `AudioContext`, `decodeAudioData`, `start(when)` accuracy | **UNVERIFIED** on glasses — see [docs/audio-engine-unverified.md](docs/audio-engine-unverified.md). Simulator is not proof of sync. |
| Cue `synthesize`, cache, measured lead time, `SpeechAudioPlayer` start latency | **UNVERIFIED** on glasses — same note. Lead 200 ms and player latency 80 ms are **PLACEHOLDERS**, not measurements. |
| Eyes-closed HUD, temple tap to leave eyes-closed, session voice / swell / music / eyes / graphs / focus chips, focus-mode Flower of Life scale, confirm tick, preference persistence, sync overlay skew | **UNVERIFIED** on glasses — see [docs/audio-engine-unverified.md](docs/audio-engine-unverified.md). Under 50 ms is a device goal, not a measured result. |
| Music selection screen swipe focus, voice `ocean`/`rain`/`piano`/`none`, and advance to session | **UNVERIFIED** on glasses — see [docs/audio-engine-unverified.md](docs/audio-engine-unverified.md). |
| Cursor dashboard env link | **Nate** if Project still unbound — see §7 |

---

## 1. Headless (any machine with Node ≥20)

```bash
git clone https://github.com/View-Vitality-Inc/rokid.git
cd rokid
npm install
npm test
npm run replay:all
npm run ble:replay
npm run e2e:timing
npm run aix:check
# optional pack:
mkdir -p artifacts && npm run aix:pack && npm run aix:ls
```

Replay one scenario:

```bash
npm run replay -- responder
npm run replay -- non-responder
npm run replay -- noisy
npm run replay -- disconnect
```

BLE packet fixtures (no hardware): `npm run ble:replay` · virtual full-session timing: `npm run e2e:timing`  
Day-one hardware steps: [docs/HARDWARE-BRINGUP.md](docs/HARDWARE-BRINGUP.md).

---

## 1b. Midpoint check-in (Thu Dec 17, 2026, 7:00 PM PT)

| Item | Notes |
| --- | --- |
| Form | Nate submits via Discord / Pioneer kit Project Form — URL **UNVERIFIED** here |
| WIP GitHub URL | `https://github.com/View-Vitality-Inc/rokid` |
| Studio branch | Midpoint PR branch (or `main` after Nate merges) |
| Directory | `agent` |
| Demo bar | Simulator synthetic session (or glasses if loaner arrived) |
| Headless proof | `npm test && npm run replay:all` |
| Agents | Do **not** submit forms or film Loom |

Full checklist: [docs/midpoint-wip.md](docs/midpoint-wip.md).

---

## 2. AIUI Studio import (Nate)

1. Sign in at [AIUI Studio Global](https://aiui-global.rokid.com/) (not China Studio). Confirm Studio **v1.4.0+** and runtime **AIUI v0.20.1**.
2. **New Agent** → **Import from GitHub (Remote)**  
   - Repo: `View-Vitality-Inc/rokid`  
   - Branch: PR branch or `main` after merge  
   - **Subdirectory / project directory: `agent`**
3. Or **Import from local folder** → select the `agent` folder (the one with `app.json`).
4. Open **Simulator**. There is **no Bluetooth** in Simulator — use **Use demo signal** on the Sensor page (primary green CTA).
5. Click through: Home → Connect → **Use demo signal** → Session (pacer + HR/RMSSD) → Summary (TTS if available).
6. For midpoint filming: prefer scenario `responder`; use **Cycle demo scenario** only if you want non-responder / noisy / disconnect.
7. Voice: try “start a reset” / “stop” if Simulator mic works; always have tap fallbacks.

### Device Debug / AIX packaging fields (draft in repo)

| Field | Value |
| --- | --- |
| Agent Name | Breath Coach |
| Version | 1.0.0 |
| App Category | **Life** |
| Intent Description | See `agent/aiui-package.json` (≤500 chars) |

Also copied in `agent/AGENTS.md`.

---

## 3. Wireless glasses path (Studio → Hi Rokid) — Phase 3 primary

Goal: prove **synthetic / demo signal** coach on loaner glasses (no H10 yet).

1. In Studio: Package & Save / Device Debug for **Breath Coach**  
   - Name: Breath Coach · Version: 1.0.0 · Category: **Life** · Intent: `agent/aiui-package.json`
2. On iPhone: **Hi Rokid** paired to glasses → Developer Options → AIUI → **Update glasses resource**.
3. Say: “Hi Rokid, open Breath Coach” (wake name **UNVERIFIED** — if taken, rename in Studio and update `AGENTS.md`).
4. On glasses: Home → Sensor → **Use demo signal** → full session → Summary.
5. Fill device matrix checkboxes in [docs/lifecycle-dim-assumptions.md](docs/lifecycle-dim-assumptions.md).

**Log / failure capture (wireless):** note Studio build id, glasses firmware if shown, and whether TTS/ASR worked. Prefer screen recording from over-shoulder phone if scrcpy unavailable.

---

## 4. Wired path — adb + AIX (+ optional scrcpy)

On Nate’s machine (cloud VM often lacks `adb`):

```bash
# once: platform-tools on PATH
adb devices
npm install
npx aix check ./agent
npx aix pack ./agent -o ./artifacts/hrv-breathing-coach.aix
npx aix install ./agent          # or install the packed .aix
npx aix launch-page ./agent
```

**Lens / HUD capture for midpoint or submission drafts:**

```bash
# USB debugging authorized on glasses / bridge device as documented by Rokid
adb devices
adb logcat | tee glasses-breath-coach.log   # filter later; keep raw capture
scrcpy   # mirror for recording; filming notes only — agents do not film
```

Studio wireless first; keep adb+scrcpy as the secondary capture path.

### Phase 3 device checklist (synthetic only)

| Step | Pass? |
| --- | --- |
| Wireless package installs | |
| Agent opens by wake / launcher | |
| Demo signal session completes | |
| HUD readable bright + dim ambient | |
| Tap Stop / voice stop works | |
| TTS summary heard (or graceful silent) | |

---

## 5. Polar H10 checklist (before any reset)

1. Confirm firmware **≥ 4.0.4** (dual BLE). Check in Polar app / manufacturer docs.
2. **Do not factory-reset without Nate.**
3. Moisten electrodes; wear strap; quit Polar app if it holds an exclusive BLE link (**UNVERIFIED** interaction — test both).
4. Live BLE: Connect → **Pair sensor** (needs glasses + `navigator.bluetooth`). Simulator still has **no Bluetooth** — use demo.
5. Full bring-up, log capture, unverified assumptions: [docs/HARDWARE-BRINGUP.md](docs/HARDWARE-BRINGUP.md).

---

## 6. Mock toggle / scenarios

On Connect page: **Use demo signal**. Tap **Cycle demo scenario** to rotate:

- `responder` — RSA grows near 6/min  
- `non-responder` — flat HRV → pacer should slow  
- `noisy` — ectopics / noise  
- `disconnect` — contact loss then disconnect  

Headless equivalent: `npm run replay -- <scenario>`.

---

## 7. Cursor environment (dashboard)

Repo commits `.cursor/environment.json` (install Node tools + `npm install`).

If the Project environment is still empty/`{}` in the dashboard:

1. Open [Cursor Dashboard → Environments](https://cursor.com/dashboard/cloud-agents/environments)
2. Select / create the environment linked to `View-Vitality-Inc/rokid`
3. Point it at the repo `.cursor/environment.json` (or paste the same `install` script)
4. Trigger a new environment build so future agents boot with deps

Current Project env id (observed): see dashboard; agent cannot finish linking alone.

---

## 8. Filming notes (do not film from agents)

- Midpoint: Simulator Loom is fine backup.  
- Final: 1–3 min **on glasses** workflow — shot list in [docs/submission/demo-shot-list.md](docs/submission/demo-shot-list.md).  
- Capture options: over-shoulder phone, or scrcpy mirror.  
- Store listing (separate from hackathon): 3–5 preview media — [docs/submission/store-media-notes.md](docs/submission/store-media-notes.md).  
- Final checklist (Nate submits): [docs/submission/final-checklist.md](docs/submission/final-checklist.md).

---

## 9. Stretch (only if MVP solid on hardware)

Priority: Web Audio breath cues → LLM one-liner summary → Chinese strings. See `docs/stretch-stubs.md`. Prefer surfacing BLE/integration risks first.
