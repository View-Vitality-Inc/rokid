---
cursor:
  subagentId: "bc-ef1fe928-f7b6-5c8d-bfb8-44acad7b128f"
---

# Documentation digest — Rokid AIUI 0.19 + Polar H10 (HRV Breathing Coach)

Inspected **2026-12-14** (UTC). Claims below are verified against fetched official pages, the vendored skill, and cloned public repos unless marked **UNVERIFIED** / **BLOCKED**.

## Sources read

| Source | Status |
| --- | --- |
| [CES 2027 Team Guide](https://breezelife.github.io/rokid-dev-start-kit/event/rokid/ces-2027/index.html) + [EN.md](https://breezelife.github.io/rokid-dev-start-kit/event/rokid/ces-2027/Rokid-CES-2027-Guide-EN.md) | Read |
| [Build · Rokid Pioneer](https://breezelife.github.io/rokid-dev-start-kit/build/) | Read |
| [AIUI intro 0.19](https://open.rokid.com/aiui/guide/quickstart/intro?lang=en-US&version=0.19.0) | Read (partial; long page) |
| [Bluetooth API 0.19](https://open.rokid.com/aiui/api/device/bluetooth?version=0.19.0&lang=en-US) + GitHub pin `7d62c2d9…` | Read — **includes Heart Rate Service example** |
| [Monochrome / Green](https://open.rokid.com/aiui/design/visual/monochrome?lang=en-US&version=0.19.0) | Read |
| [Real-device debug (Studio)](https://open.rokid.com/aiui/guide/debug/real_device_debug?lang=en-US&version=0.19.0) | Read |
| [Real-device debug (CLI)](https://open.rokid.com/aiui/guide/debug/cli_device_debug?lang=en-US&version=0.19.0) | Read |
| Studio quickstart `version=latest` | **UNVERIFIED** — fetch returned empty shell (JS site) |
| Speech recognition / synthesis / LanguageModel 0.19 | Read |
| [Web Bluetooth CG](https://webbluetoothcg.github.io/web-bluetooth/) HR example | Read — parseHeartRate algorithm |
| Bluetooth SIG Heart Rate Service 1.0 landing | Read (PDF links only; HTML body not fetched) |
| Skill `BreezeLife/rokid-aiui-agent-skill` (clone + install) | Read SKILL + key references |
| Polar BLE SDK clone (`PolarH10.md`, `KnownIssues.md`, README) | Read |
| Agora voice agent tutorial | Not deep-read (out of MVP scope) |

## Hackathon / delivery facts (verified)

- Build routes: **A** AIUI Studio coding + built-in `aiui-dev` skill; **B** third-party tools using `https://github.com/BreezeLife/rokid-aiui-agent-skill`, then import the folder that contains `app.json`.
- Simulate in Studio → then device via **wired AIX/ADB** or **Hi Rokid App → Developer Options → AIUI → Update glasses resource**.
- Optional store publish via Build & Review.
- Spatial Joy is a separate registration track.

**UNVERIFIED from these pages:** midpoint Dec 17 form URL, final Dec 20 submission portal fields, judging criteria, loaner hardware ETA. Those come from the user’s planning brief / Discord, not the public kit pages above.

## AIUI 0.19 platform constraints (verified)

### Project shape
- Mini-program style: `app.json`, `app.js`, `pages/**/*.ink` (or multi-file wxml/js/wxss).
- Studio import root = directory that **directly** contains `app.json`.
- Default target for new work: **0.19.0** (skill + changelog pin commit `7d62c2d9ac1cdc1389ba06ed0651b395903accff`).
- Widgets / Agent Workers supported in 0.19 (originated 0.18). Agent Workers: no `window`/`document`/`fetch`/WebRTC/media capture; `onOpen` must `event.waitUntil(promise)`.

### Display (Monochrome Green)
| Token | Value |
| --- | --- |
| Primary | `#40ff5e` |
| Opacity ladder | 100% / 60% / 40% / 8% |
| Background | `#000000` |
| Width | `480px` |
| Height | min `120px`, max `352px` (scroll after cap) |
| Type | mono headings (`24`/`18`), sans body (`15`/`13`/`11`) |

**Doc conflict (skill documents this):** site Monochrome page favors card + 2px/12px/40% grammar; design-system-green beta prefers lower-mass 1px lines, 4–6px radii, ≤12% fill, 480×352 canvas. Resolve on-device for glasses; plan UI for 480×352 with opacity hierarchy, not second hues.

### Bluetooth (critical for this app)
Official 0.19 docs explicitly show connecting to Heart Rate Service:

- Service UUID: `0000180d-0000-1000-8000-00805f9b34fb` / alias `heart_rate`
- Characteristic: `00002a37-0000-1000-8000-00805f9b34fb` (Heart Rate Measurement)
- APIs: `navigator.bluetooth.requestDevice`, `scanDevices`, GATT connect, `startNotifications`, `characteristicvaluechanged`
- Notes: user interaction usually required for device selection; distinguish unavailable / no permission / connect failure

**BLOCKED until glasses:** whether first-gen loaner firmware + Hi Rokid pairing actually exposes Web Bluetooth central role to AIUI agents with Polar H10 as peripheral. Docs support the API; physical proof does not exist yet.

### Speech / TTS / LLM
- Recognition: `SpeechRecognition` and/or `SpeechRecognitionSession` + `MediaRecorder`; mic path needs `RECORD_AUDIO`. Separate `SPEECH_RECOGNITION` permission **removed** in 0.19.
- Wakeup: `onVoiceWakeup` (keywords documented include `Hi Rokid`, `clickAiAssist`) — distinct from ASR.
- TTS: `speechSynthesis.speak(utterance, mode)` or `synthesize()` + `SpeechAudioPlayer`.
- LLM: `LanguageModel.availability()` / `create()` / `prompt()` — stretch only.

### Device debug
- Studio path: Package & Save → Hi Rokid → Update glasses resource → “Hi Rokid, open \<agent\>”.
- CLI path: `npm install -g @yodaos-pkg/aix-cli`, `adb devices`, `aix install`, `aix launch-page`. Needs development cable + ADB authorization.

## Skill vs docs conflicts

| Topic | Skill / fixture | Official 0.19 | Plan stance |
| --- | --- | --- | --- |
| Default runtime | Prefer 0.19.0; preserve older if explicit | 0.19.0 docs live | Target **0.19.0** |
| Focus Timer sample | Japanese UI; minimal `app.json` (no engine field observed) | Newer features in 0.19 | Use as **UX/input pattern** only; scaffold new 0.19 tree |
| Studio-importable-minimal | Minimal pages only | Valid for import | Good smoke fixture — AIX check/pack **passed** on this VM |
| AIX CLI version | Reference notes observed npm `0.8.2` (2026-09-07) | CLI docs say install `@yodaos-pkg/aix-cli` | This VM resolved npm **`0.13.0`** — use live `--help` |
| Capability audit | 0.19 policy inventory-only → rows stay `BLOCKED` until separate evidence | N/A | Keep honest BLOCKED capability matrix until glasses proof |
| Design grammar | Prefer design-system-green beta over older monochrome card page | Both published | Prefer beta on glasses; don’t invent colors |

## Polar H10 (reference only — native SDK cannot run in AIUI)

From `documentation/products/PolarH10.md`:
- HR bpm + RR interval (ms), sample rate **1 Hz** via BLE HR path
- Also ECG 130 Hz, ACC, internal recording — **out of scope** for MVP (no PMD/ECG)

From `KnownIssues.md` (H10):
- Removing sensor from strap disconnects BLE after ~45s (affects offline recording reads)
- ECG/ACC streams must be terminated by the client or sensor stays on — N/A if we only use standard HR Measurement notifications

**Implication:** Implement Bluetooth SIG Heart Rate Service client in AIUI JS. Do **not** depend on Polar BLE SDK APIs.

## 0x2A37 Heart Rate Measurement parse (from Web Bluetooth CG example)

Verified algorithm shape (little-endian):

1. `flags = data.getUint8(0)`
2. HR: if `flags & 0x01` → `uint16` LE; else `uint8`
3. Sensor contact: bits 1–2 if present
4. Energy expended: if `flags & 0x08` → skip/read `uint16` LE
5. RR intervals: if `flags & 0x10` → remaining bytes as `uint16` LE values in units of **1/1024 second**
6. Convert RR to ms: `rrMs = rrUnits * 1000 / 1024`

## Environment probe results (this cloud VM, 2026-12-14)

| Tool | Result |
| --- | --- |
| Node | `v22.24.0` (also saw nvm `v22.23.4` for npm global path) |
| npm | `10.9.9` |
| Python | `3.12.3` |
| git | `2.43.0` |
| ffmpeg / ffprobe | `6.1.1` present |
| Project Cursor environment | **None linked** (`environment: null`) |
| `npx skills add BreezeLife/rokid-aiui-agent-skill …` | **Succeeded** → `~/.agents/skills/rokid-aiui-agent` |
| Vendored skill | `/cursor/stores/self/tools/rokid-aiui-agent/` (34 files) |
| `@yodaos-pkg/aix-cli` | Local install **0.13.0**; `pack` / `check` / `ls` / `runtime` work |
| Global `npm i -g @yodaos-pkg/aix-cli` | **BLOCKED** — EACCES `/usr/lib/node_modules` |
| `adb` | **Not installed** — device CLI install **BLOCKED** on this VM |
| Glasses / H10 on this VM | **BLOCKED** — no hardware |

## Recommended persistence strategy

Cloud agent skills under `~/.agents/` may not survive new VMs. Prefer:

1. Vendored copy at `/cursor/stores/self/tools/rokid-aiui-agent/` (done).
2. Future Project environment install script should re-run `npx skills add …` **and** keep the vendored tree as source of truth.
3. AIX CLI: `npm i @yodaos-pkg/aix-cli` as a **devDependency** of the future app repo (or `npx --package @yodaos-pkg/aix-cli`), not global root install.
