---
name: HRV Breathing Coach
overview: Phased plan to ship a standalone Polar H10–driven guided breathing coach on Rokid Glasses (AIUI 0.19) for the CES 2027 hackathon—synthetic-first until hardware arrives, with pure-JS signal/pacing logic behind adapters. Nate reviews and approves before any application build.
todos:
  - id: env-setup
    content: "Phase 0: Confirm Studio/Discord/accounts; pin Node≥20 + AIX CLI + vendored skill; create GitHub import-root repo when Nate approves"
  - id: phase1-mock-sim
    content: "Phase 1 (Dec 14–16): Scaffold AIUI 0.19 app; HeartRateSource + MockHeartRateSource; HR/RMSSD + pacer UI in Studio Simulator; Node unit tests"
  - id: midpoint-checkin
    content: "Phase 2 (Dec 17): Midpoint Google Form + public WIP GitHub URL; demo synthetic session video/GIF"
  - id: phase3-glasses-synth
    content: "Phase 3: On-device deploy (Studio package or AIX+ADB); prove voice/tap + synthetic coach on loaner glasses"
  - id: phase4-h10-ble
    content: "Phase 4: Real Polar H10 over Web Bluetooth 0x180D/0x2A37; reconnect; adaptive pacing on live RR"
  - id: phase5-submission
    content: "Phase 5 (Dec 19–20): 1–3 min glasses workflow video, pitch deck, recorded pitch, description; submit by Sun Dec 20 8:59 PM PT"
---

# HRV Breathing Coach — Implementation Plan (for Nate approval)

**Status:** Plan mode complete — **awaiting Nate approval before any application code.**  
**Supporting digest:** [`/cursor/stores/self/internal/docs-digest.md`](/cursor/stores/self/internal/docs-digest.md)  
**Vendored skill:** [`/cursor/stores/self/tools/rokid-aiui-agent/`](/cursor/stores/self/tools/rokid-aiui-agent/)  
**Team:** View Vitality (Nate + Adam) · Rokid Glasses Hackathon (1 of 15) · CES rehearsal Jan 4 / showcase Jan 5, 2027  
**Optimize for:** final submission **Sun Dec 20, 2026, 8:59 PM PT**; keep Spatial Joy (Jan 28, 2027) as a follow-on shape, not a Dec 20 dependency.

---

## 1. Environment setup

### 1.1 What this cloud VM already has (verified 2026-12-14)

| Item | Result |
| --- | --- |
| Node | `v22.24.0` (≥20 required for AIX) |
| npm | `10.9.9` |
| Python | `3.12.3` |
| git | `2.43.0` |
| ffmpeg / ffprobe | `6.1.1` |
| Cursor Project environment | **None linked** — cannot create env from agent; configure at [Cursor Dashboard → Environments](https://cursor.com/dashboard/cloud-agents/environments) |
| Skill install | `npx skills add BreezeLife/rokid-aiui-agent-skill --skill rokid-aiui-agent --agent cursor --global` → **worked**; listed via `npx skills list --agent cursor --global` |
| Vendored skill (recommended) | Copied to `/cursor/stores/self/tools/rokid-aiui-agent/` (survives better than `~/.agents/` across VMs) |
| AIX CLI | Local `npm i @yodaos-pkg/aix-cli` → **npm 0.13.0** (skill docs previously observed 0.8.2; use live help). `aix check` / `pack` / `ls` / `runtime` work headless |
| Global AIX install | **BLOCKED** — `EACCES` writing `/usr/lib/node_modules` |
| ADB | **Not installed** — wired device install **BLOCKED** on this VM until env adds `adb` + USB/network device access |
| Hardware | Glasses in transit; H10 physical with team — neither available to cloud agent |

### 1.2 Exact install steps for Nate / future Project environment

```bash
# Toolchain (env install script)
# Node 20+ (prefer 22 LTS), Python 3.11+, git, ffmpeg/ffprobe
# Optional for wired glasses: android-platform-tools (adb)

# Skill (re-run on each new VM; also keep vendored tree)
npx skills add BreezeLife/rokid-aiui-agent-skill \
  --skill rokid-aiui-agent --agent cursor --global
npx skills list --agent cursor --global

# AIX CLI — prefer project-local, not global root
npm i -D @yodaos-pkg/aix-cli
npx aix --help
npx aix runtime versions   # preview Ink runtimes; current observed default 0.21.1

# Smoke (after app scaffold exists)
npx aix check ./hrv-breathing-coach
npx aix pack ./hrv-breathing-coach -o ./artifacts/hrv.aix
npx aix ls ./artifacts/hrv.aix
```

**Nate does manually (accounts / Studio):**
1. Rokid account → [AIUI Studio Global](https://aiui-global.rokid.com/) (not China Studio).
2. Join Rokid Developer Discord; ask open questions listed in §9.
3. Confirm Project Form / private update link for midpoint + final.
4. Hi Rokid on **iPhone** paired to glasses when hardware arrives.
5. Create GitHub repo when build is approved; import root = directory with `app.json`.

### 1.3 Environment BLOCKED / remains for human config

- No Cursor cloud environment attached to this Project — document above steps in env `install` when Nate creates one.
- No ADB / glasses / H10 on cloud VM — device and BLE proof stay on Nate’s machine + loaner glasses.
- Skill persistence across cloud VMs: **vendored tree is the durable copy**; global skill install may need re-run.

---

## 2. Documentation digest (summary)

Full citations and conflicts: [`/cursor/stores/self/internal/docs-digest.md`](/cursor/stores/self/internal/docs-digest.md).

### Verified platform facts
- **AIUI 0.19.0**, Mini Program style (`app.json` / `app.js` / `pages/*.ink`).
- **Web Bluetooth–style API** documented with **Heart Rate Service `0x180D` / Measurement `0x2A37` example** ([Bluetooth API](https://open.rokid.com/aiui/api/device/bluetooth?version=0.19.0&lang=en-US)).
- Speech recognition, TTS (`speechSynthesis`), LLM (`LanguageModel`), Canvas, device sensors, storage APIs exist in 0.19 docs/skill maps.
- Display: green `#40ff5e` on black; **480×120–352**; opacity tiers; mono/sans type tokens ([Monochrome](https://open.rokid.com/aiui/design/visual/monochrome?lang=en-US&version=0.19.0)).
- Studio import root = folder containing `app.json` ([CES guide](https://breezelife.github.io/rokid-dev-start-kit/event/rokid/ces-2027/index.html)).
- Device paths: Studio package → Hi Rokid “Update glasses resource”, or AIX CLI over ADB ([CLI debug](https://open.rokid.com/aiui/guide/debug/cli_device_debug?lang=en-US&version=0.19.0)).

### Doc vs skill conflicts (do not guess past these)
| Conflict | Resolution for this project |
| --- | --- |
| Focus Timer / minimal fixtures look older than full 0.19 feature surface | Scaffold **new** 0.19 agent; treat Focus Timer as interaction reference only |
| Monochrome site “card/2px” vs design-system-green beta “1px / low fill” | Prefer beta legibility on glasses; test both |
| Skill AIX note `0.8.2` vs npm `0.13.0` now | Probe installed `aix --help`; pin in package.json |
| Skill 0.19 capability audit rows stay `BLOCKED` until separate evidence | Keep matrices honest until glasses+BLE proved |

### Polar
- [PolarH10.md](https://github.com/polarofficial/polar-ble-sdk/blob/master/documentation/products/PolarH10.md): HR + RR (ms) at 1 Hz; ECG/ACC via proprietary paths — **out of scope**.
- Native Polar SDK **cannot** run in AIUI — reference only. Use SIG Heart Rate Service.

---

## 3. Architecture

### 3.1 Design principle
**Pure JS signal + pacing core**, unit-testable in Node with zero AIUI globals. All `navigator.bluetooth`, Speech, TTS, storage, and page UI sit behind **adapters** injected at the Page boundary.

### 3.2 Module diagram

```text
┌─────────────────────────────────────────────────────────────┐
│ AIUI Pages (ink)                                            │
│  connect → session → summary                                │
│  voice/tap handlers · TTS · setData UI                      │
└───────────────┬─────────────────────────────┬───────────────┘
                │                             │
        ┌───────▼────────┐           ┌────────▼────────┐
        │ Platform adapters│           │ SessionOrchestrator│
        │ ble / speech /   │◄──────────│ baseline→pace→end │
        │ tts / storage    │           └────────┬────────┘
        └───────┬────────┘                      │
                │                    ┌──────────▼──────────┐
                │                    │ AdaptivePacer       │
                │                    │ (rule engine)       │
                │                    └──────────┬──────────┘
        ┌───────▼────────┐           ┌──────────▼──────────┐
        │ HeartRateSource │           │ HrvMetrics          │
        │  interface      │──────────►│ RR clean · RMSSD    │
        └───────┬────────┘           └─────────────────────┘
     ┌──────────┼──────────┐
     ▼          ▼          ▼
 MockSource  BleH10Source  (future stubs only)
```

### 3.3 Proposed file tree (Studio import root = `hrv-breathing-coach/`)

```text
hrv-breathing-coach/                 # AIUI import root
├── AGENTS.md
├── app.json                         # engine 0.19.0; pages; permissions as needed
├── app.js
├── app.wxss                         # green tokens
├── aiui-audit-claims.json
├── pages/
│   ├── home/index.ink               # mode select / start
│   ├── connect/index.ink            # BLE or mock connect states
│   ├── session/index.ink            # live HR/HRV + pacer (primary)
│   └── summary/index.ink            # before/after + TTS
├── lib/                             # pure JS (also runnable under Node)
│   ├── heart-rate-source.js         # interface + factory
│   ├── mock-heart-rate-source.js
│   ├── ble-heart-rate-source.js     # thin; calls adapter
│   ├── parse-hr-measurement.js      # 0x2A37
│   ├── rr-clean.js
│   ├── hrv-rmssd.js
│   ├── adaptive-pacer.js
│   ├── session-orchestrator.js
│   └── history-store.js             # schema; storage adapter injected
├── adapters/
│   ├── ble-adapter.js               # navigator.bluetooth
│   ├── speech-adapter.js
│   ├── tts-adapter.js
│   └── storage-adapter.js           # localStorage / documented storage API
└── workers/                         # optional; only if BLE must outlive page — UNVERIFIED need

# Outside import root (same GitHub repo)
artifacts/                           # .aix builds
tests/node/                          # node:test / vitest for lib/*
docs/submission.md                   # after build approval
tools/                               # optional scripts
```

### 3.4 `HeartRateSource` interface (contract)

```js
// Conceptual contract — implement after approval
// HeartRateSample: { t: number, hrBpm: number, rrMs: number[] }
// ConnectionState: 'idle'|'scanning'|'connecting'|'connected'|'reconnecting'|'disconnected'|'error'

{
  connect(options?): Promise<void>,
  disconnect(): Promise<void>,
  getState(): ConnectionState,
  onState(cb): unsubscribe,
  onSample(cb): unsubscribe,   // HR + RR array per notification
  getLastSample(): HeartRateSample | null
}
```

- `MockHeartRateSource`: RSA-style synthetic RR modulated by current pacer phase (see §4).
- `BleHeartRateSource`: `requestDevice` / optional `scanDevices` → GATT → `0x180D` / `0x2A37` notifications → `parseHrMeasurement`.

### 3.5 Data flow
1. User starts session (voice / temple tap / button).
2. Source connects (mock auto; BLE needs user gesture for `requestDevice` — **verified doc note**).
3. Samples → RR cleaner → rolling window → RMSSD / optional lnRMSSD / trend.
4. SessionOrchestrator: **~60s baseline** (pacer idle or gentle cue) → **3–5 min paced** → summary.
5. AdaptivePacer reads metrics on a fixed tick (e.g. every 10–15s), adjusts breath rate in **0.5 bpm** steps, logs reason codes to UI.
6. Summary + TTS; persist session record via storage adapter.

### 3.6 Pacer state machine (numbers)

| State | Duration / rule | Breath timing | UI |
| --- | --- | --- | --- |
| `IDLE` | until Start | — | CTA |
| `CONNECTING` | until source ready | — | connection states |
| `BASELINE` | **60s** | optional hold or very soft 6 bpm; no adaptation | “Measuring baseline…” + live HR |
| `PACED` | **180–300s** (default **240s**) | default **6.0 bpm** = **4.0s inhale / 6.0s exhale** (I:E 2:3) | large pacer + HR/RMSSD |
| `ADAPT_TICK` | every **15s** inside PACED | see §4 rules; clamp **[4.5, 7.0] bpm**, step **0.5** | show last reason |
| `COOLDOWN` | **10s** optional | freeze last rate | “Finishing…” |
| `SUMMARY` | until dismiss | — | ΔHR, ΔRMSSD, breaths, TTS |
| `ERROR` / `RECONNECTING` | backoff | pause adaptation | actionable recovery |

Phase clock: accumulate phase in `[0,1)` over `60/rateBpm` seconds; `phase < inhaleFraction` → inhale (default inhaleFraction = `4/10 = 0.4`).

---

## 4. Algorithms

### 4.1 Parse `0x2A37` (Bluetooth SIG / Web Bluetooth CG — verified shape)

1. Read `flags` at byte 0.
2. Heart rate: if bit0 set → `uint16` LE bpm; else `uint8` bpm.
3. If energy bit (0x08): consume `uint16` LE (ignore for MVP).
4. If RR bit (0x10): each remaining `uint16` LE is RR in **1/1024 s** → `rrMs = units * 1000 / 1024`.
5. Emit `{ hrBpm, rrMs[], contact? }`.

Unit tests: fixtures for 8-bit HR only; 16-bit HR; HR+RR; HR+energy+RR; truncated buffer → safe error.

### 4.2 RR cleaning
- Drop non-positive / NaN.
- Physiological gate for resting coach: keep RR in **~300–2000 ms** (30–200 bpm equivalent); mark outliers.
- Optional: discard successive diffs that imply implausible jumps (e.g. \|ΔRR\| > 20% of median) — keep rule simple and logged.
- Maintain ring buffer of cleaned RR for **30–60s** (default **45s** or last N=24–48 intervals).

### 4.3 RMSSD / lnRMSSD
- On cleaned RR series `r[i]`:  
  `RMSSD = sqrt( mean( (r[i]-r[i-1])^2 ) )` for `i` in window with ≥ **Nmin** successive pairs (recommend **Nmin ≥ 10**; else `null`).
- `lnRMSSD = ln(RMSSD)` when RMSSD > 0.
- Trend: compare current window RMSSD to baseline window mean (sign + small deadband).

### 4.4 Adaptive pacing (deterministic, explainable)
Default start: **6.0 bpm**. Floor **4.5**, ceiling **7.0**, step **0.5**.

Example rule table (tunable constants — finalize in Phase 1 tests):

| Condition (on adapt tick) | Action | Reason code |
| --- | --- | --- |
| HR rising > +4 bpm vs baseline mid-pace AND RMSSD falling | −0.5 bpm | `HR_UP_HRV_DOWN` |
| RMSSD rising vs baseline by > threshold AND HR stable/falling | hold or −0.5 if rate > 6 | `HRV_IMPROVING` |
| User marked “too fast” (tap) | −0.5 | `USER_SLOWER` |
| User marked “too slow” | +0.5 | `USER_FASTER` |
| Else | hold | `HOLD` |

Log every change: `{ t, from, to, reason, hr, rmssd }`. Surface last reason on session UI (opacity-40 caption).

**Not medical advice** — copy: wellness / autonomic reset framing only; no diagnostic/treatment claims.

### 4.5 RSA synthetic model (`MockHeartRateSource`)
Purpose: demo without H10 / without BLE in Simulator.

- Base HR ~70 bpm; RR mean = 60000/HR.
- Modulate RR with sinusoid locked to pacer phase (RSA): longer RR near end-exhale, shorter near end-inhale; amplitude increases slowly during PACED to fake “HRV improvement.”
- Emit 0x2A37-equivalent samples through the **same parser** path used by BLE (encode then parse) so mock and live share bugs.

---

## 5. UI plan (480×120–352, green on black)

### 5.1 Visual rules
- Only `#40ff5e` (+ opacity 100/60/40/8) on `#000`.
- Primary metrics and pacer at high opacity; chrome at 40–60%.
- Large pacer dominates session page; avoid multi-card clutter (prefer open rows per design-system-green beta).
- Safe insets ~16px horizontal / 12px vertical; scroll if >352 tall.
- Wellness disclaimer once on home/summary (short).

### 5.2 Wireframes (text)

**Home (≈480×200)**
```text
┌──────────────────────────────────────────────┐
│ BREATH COACH                          [mock] │
│ Live HR + guided breathing                   │
│                                              │
│   [ Start session ]                          │
│   Voice: “start” · Tap: confirm              │
└──────────────────────────────────────────────┘
```

**Connect**
```text
┌──────────────────────────────────────────────┐
│ SENSOR                                       │
│ ○ Idle  ● Scanning  ○ Connected  ○ Error     │
│ Polar H10 · Heart Rate Service               │
│                                              │
│ [ Pair sensor ]     [ Use demo signal ]      │
└──────────────────────────────────────────────┘
```

**Session (full 480×352)**
```text
┌──────────────────────────────────────────────┐
│ 72 bpm          RMSSD 42 ms    ▲             │
│ ──────────────────────────────────────────── │
│                                              │
│              ╭──────────╮                    │
│              │  INHALE  │   ← large phase    │
│              ╰──────────╯                    │
│           4.0s ↑  ·  6.0s ↓                  │
│           rate 6.0 bpm                       │
│                                              │
│ baseline · paced 2:41 left                   │
│ last adapt: HOLD                             │
│ tap: slower / faster · voice: stop           │
└──────────────────────────────────────────────┘
```

**Summary**
```text
┌──────────────────────────────────────────────┐
│ SESSION SUMMARY                              │
│ HR  74 → 68                                  │
│ RMSSD  28 → 41 ms                            │
│ rate ended 5.5 bpm · 4:00 paced              │
│                                              │
│ TTS: one-sentence wellness recap             │
│ [ Save ]  [ Again ]                          │
└──────────────────────────────────────────────┘
```

### 5.3 Voice / tap mappings

| Input | Action |
| --- | --- |
| `onVoiceWakeup` / ASR phrases: start, begin | Start / confirm connect |
| stop, end, finish | End session → summary |
| slower / too fast | USER_SLOWER |
| faster / too slow | USER_FASTER |
| Temple tap / `Enter` / documented click | Primary CTA (start, pair, continue) |
| `Backspace` | Host back — only `preventDefault` if custom discard confirm |
| Fallback | Always on-screen buttons for start/stop/pair/mock |

ASR needs `RECORD_AUDIO` if using microphone recognition; wakeup alone may not. **Declare only permissions code uses.**

---

## 6. Test plan

| Layer | What | Pass criteria |
| --- | --- | --- |
| **Node** | parse, RR clean, RMSSD, pacer steps, orchestrator transitions, mock RSA | Deterministic fixtures; ≥90% of lib branches |
| **AIX static** | `aix check` + `pack` + `ls` | No diagnostics; artifact contains pages |
| **Skill scripts** | `validate_aiui_project.py` / fingerprint when repo exists | Exit 0 structure |
| **Studio Simulator** | Full synthetic session, voice/tap stubs, history write | Visible pacer + summary |
| **Device + synthetic** | Package → glasses; start/stop; readability bright/dark | Physical UX matrix cells filled |
| **H10 bench** | Pair, notify, RR present, reconnect after brief disconnect | Live RMSSD non-null within 60s on chest strap |
| **Submission media** | 1–3 min workflow video on glasses | Shows connect → breathe → summary |

Evidence ladder from skill: preview ≠ device. Keep capability rows **BLOCKED** until glasses proof.

---

## 7. Milestones (day-by-day)

Times in **America/Los_Angeles**.

### Phase 0 — Environment / repo (today Dec 14)
| Who | Task |
| --- | --- |
| Agent (done) | Doc research, skill vendor, AIX smoke, this plan |
| **Nate** | Review/approve plan; Studio login; Discord questions; decide GitHub org/name |
| **Nate** | Optional: create Cursor Project environment with §1.2 install script |
| After approval | Create repo; scaffold import root; pin AIX + test runner |

### Phase 1 — Simulator + synthetic (Dec 14 evening – Dec 16)
| Day | Build focus | Nate manual |
| --- | --- | --- |
| Dec 14–15 | `lib/*` + Node tests; mock source; session page shell | Import folder into Studio; confirm Simulator opens |
| Dec 15–16 | Pacer animation; baseline/paced/summary; TTS stub; local history | Click through synthetic demo; note UX nits |
| Dec 16 EOD | Voice/tap fallbacks; connection state UI for BLE (still mock) | Record short Loom of Simulator for midpoint backup |

### Phase 2 — Midpoint (Thu Dec 17, 7:00 PM PT)
| Who | Task |
| --- | --- |
| Team | Google Form + **WIP GitHub URL** |
| Demo bar | Synthetic end-to-end in Simulator (or glasses if arrived) |
| **Nate** | Submit form; ensure repo public or accessible per form rules |

### Phase 3 — Glasses on synthetic (as soon as loaner arrives; target Dec 17–18)
| Who | Task |
| --- | --- |
| **Nate** | Pair glasses via Hi Rokid (iPhone); enable Developer Options → AIUI |
| Dev | Package & Save / `aix install` if cable+ADB on Nate’s machine |
| Dev | Fix focus, opacity, temple events, display-dim behavior |
| Fallback | If glasses late: midpoint stays Simulator; compress Phase 3+4 into Dec 18–19 |

### Phase 4 — Real H10 (Dec 18–19)
| Who | Task |
| --- | --- |
| **Nate** | Moisten strap; wear H10; keep Polar app disconnected if it steals BLE exclusive link (**UNVERIFIED** interaction — test both) |
| Dev | BleHeartRateSource; reconnect; live adaptation; failure copy |
| Bench | 2+ full sessions recorded |

### Phase 5 — Submission (Dec 19 – Sun Dec 20, 8:59 PM PT)
| Deliverable | Owner |
| --- | --- |
| Description (wellness framing, no medical claims) | Nate + Adam |
| **1–3 min video** complete workflow **on Rokid Glasses** | Nate films; Adam/Nate edit |
| Pitch deck | Adam/Nate |
| Recorded pitch | Nate |
| Submit package | **Nate** before deadline |
| Stretch only if green | LLM one-liner, Web Audio cues, Chinese strings |

---

## 8. Risk register

| Risk | Impact | Mitigation / fallback demo |
| --- | --- | --- |
| Glasses arrive after Dec 17 | Midpoint weak; device video late | Midpoint = Simulator + GitHub; shoot glasses video Dec 18–19; if no glasses by Dec 19 → **BLOCKED submission quality** — escalate Discord/Rokid |
| AIUI BLE central ↔ H10 fails on device | No live HR | Ship mock RSA path as “Demo signal”; show BLE code + Simulator; Discord ask; optional phone-side capture **out of stated architecture** only as last-resort narrative (prefer stay glasses-direct) |
| `requestDevice` requires UI gesture / fails when display dims | Pairing flaky | Connect on bright connect page; keep Page focused; tap fallback; research dim lifecycle (**open Q**) |
| Hi Rokid iPhone pairing issues | Cannot load agent | Wired AIX+ADB path; Discord; reuse account region (Global) |
| RR flag not set / empty RR from H10 | RMSSD null | Fall back to HR-only pacing rules; show “HRV warming up…” |
| Polar app / another central holds connection | Glasses cannot connect | Quit other apps; power-cycle H10; document exclusive connection |
| Judging criteria unknown | Mis-weighted polish | Optimize for **clear glasses workflow video** + readable HUD + reliable demo path |
| Over-scope (LLM, ECG, cloud) | Miss Dec 20 | Hard cut: MVP list only until Phase 4 green |
| Medical claim risk | Disqualify / ethics | Disclaimer; “wellness / guided breathing”; no diagnose/treat |
| ADB/cable unavailable | Slow device loop | Studio wireless package path only |
| Skill/AIX version drift | Broken pack | Vendored skill + pin `@yodaos-pkg/aix-cli` in repo |

### Fallback demo paths (priority order)
1. **Glasses + H10 live** (ideal submission video).
2. **Glasses + MockHeartRateSource** (proves HUD/voice on hardware).
3. **Studio Simulator + Mock** (midpoint / disaster recovery — weaker for final).

---

## 9. Questions for Nate before build

1. Approve this plan’s MVP scope, numbers (60s baseline, 4 min paced default, 4/6 timing, 4.5–7.0 bpm adapt), and file-tree split?
2. GitHub owner/repo name and visibility for midpoint URL?
3. Agent display name for “Hi Rokid, open …” (e.g. “Breath Coach”)?
4. Prefer **Studio-only** device updates or invest in **ADB + AIX** on your Mac once glasses arrive?
5. Any brand/copy constraints from View Vitality (disclaimer text)?
6. Who films the Dec 20 glasses video; do we have a second phone for over-shoulder capture?
7. Confirm H10 firmware recent; willing to factory-reset / re-pair during BLE debugging?
8. Stretch goals priority if MVP early: LLM line vs Web Audio vs Chinese?
9. Create Cursor Project environment now with §1.2 tools?

### Open Discord questions (each with fallback)

| Question | Fallback if unanswered by Dec 17 |
| --- | --- |
| Judging criteria? | Optimize for clear on-glasses workflow video + reliability |
| AIUI 0.19 + BLE confirmed on first-gen glasses? | Mock-on-device path; keep BLE code ready |
| Hi Rokid iPhone pairing gotchas? | Follow official guide; try ADB path |
| Required lens/capture method for submission video? | Over-shoulder phone recording of worn glasses + HUD reflection if needed |
| Page/BLE behavior when display dims? | Keep interaction waking display; reconnect UI; don’t rely on background BLE without proof |

---

## Approval gate

**Do not start application scaffolding until Nate explicitly approves this plan** (scope + milestones). After approval, first build commit should be Phase 0 repo scaffold + Node test harness + empty pages importing mock session — still no feature creep.

---

## Appendix — key links

- CES guide: https://breezelife.github.io/rokid-dev-start-kit/event/rokid/ces-2027/index.html  
- Build kit: https://breezelife.github.io/rokid-dev-start-kit/build/  
- AIUI Bluetooth 0.19: https://open.rokid.com/aiui/api/device/bluetooth?version=0.19.0&lang=en-US  
- Monochrome: https://open.rokid.com/aiui/design/visual/monochrome?lang=en-US&version=0.19.0  
- Device debug Studio / CLI: https://open.rokid.com/aiui/guide/debug/real_device_debug?lang=en-US&version=0.19.0 · https://open.rokid.com/aiui/guide/debug/cli_device_debug?lang=en-US&version=0.19.0  
- Studio: https://aiui-global.rokid.com/  
- Skill: https://github.com/BreezeLife/rokid-aiui-agent-skill  
- Polar SDK (reference): https://github.com/polarofficial/polar-ble-sdk  
- Cursor environments: https://cursor.com/dashboard/cloud-agents/environments  
