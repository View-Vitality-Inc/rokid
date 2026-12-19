# Lifecycle & display-dim assumptions (Phase 3)

**Runtime target:** AIUI **0.20.1**  
**Disclaimer:** Wellness and guided breathing only. Not a medical device. Not for diagnosis or treatment.

These are **assumptions**, not device-proven facts. Mark each cell after glasses arrive.

## Page lifecycle (agent code)

| Event | Intended behavior | Status |
| --- | --- | --- |
| `onLoad` | Create mock/BLE source + orchestrator; start speech adapter | Implemented (Simulator path) |
| `onUnload` | **Abort** orchestrator (no SUMMARY/TTS), speech, timers; disconnect BLE | Implemented in session page |
| `onHide` | **Abort** active session on display-off / background (2-finger blank) — no countdown/TTS continue | Implemented; glasses proof pending |
| Hide / blur (host) | Previously assumed timers continue — **bug**. Now abort on `onHide` | Code fixed; device **UNVERIFIED** |
| Re-open after unload | Fresh session; no stale `lastSummary` unless saved | Logic OK; device **UNVERIFIED** |
| 1-finger double-tap Back | `Backspace` unintercepted → host back; abort via onHide/onUnload (no TTS) | Code intent; device **UNVERIFIED** |
| Temple swipe | **Connect:** cycle focus demo|pair|dbg + Enter activates; **Session:** forward swipe cycles chip focus; back swipe toggles DBG. Not Back/GlobalHook | Implemented; device **UNVERIFIED** |

## Display dim / focus (risk from plan §8)

| Risk | Mitigation in code / process | Device proof |
| --- | --- | --- |
| `requestDevice` needs user interaction while HUD is bright | Pair on Connect page before session; never auto-pair mid-session | **BLOCKED** until glasses |
| Display dims mid-session | `onHide` aborts session (no SUMMARY/TTS); voice “stop” still finishes with summary | Code fixed; device **UNVERIFIED** |
| BLE reconnect while dimmed | Phase 4 backoff; may need temple tap to re-auth | **UNVERIFIED** |

## Dual-BLE / Polar H10 (bring-up later)

- Firmware **≥ 4.0.4** assumed for dual BLE (phone + glasses).
- Polar app may hold exclusive link — quit before glasses pair (**UNVERIFIED** interaction).

## Adapters (isolation boundary)

| Adapter | File | Mockable? |
| --- | --- | --- |
| Bluetooth | `agent/adapters/bluetooth-adapter.js` | Inject `bluetooth` fake |
| Speech / ASR | `agent/adapters/speech-adapter.js` | Inject `SpeechRecognitionCtor` |
| TTS | `agent/adapters/tts-adapter.js` | No-op when `speechSynthesis` missing |
| Storage | `agent/adapters/storage-adapter.js` | Memory map fallback |
| Platform bundle | `agent/adapters/platform.js` | `createPlatform({…})` |

Live `BleHeartRateSource` consumes the Bluetooth adapter only — no direct `navigator.*` required from pages.

## Device matrix (fill on loaner)

| Check | Wireless Studio | adb + AIX | scrcpy |
| --- | --- | --- | --- |
| Package installs | ☐ | ☐ | n/a |
| Open via “Hi Rokid, open Breath Coach” | ☐ wake name free? | ☐ | ☐ HUD readable |
| Demo signal session end-to-end | ☐ | ☐ | ☐ record |
| TTS audible | ☐ | ☐ | n/a |
| ASR / voice commands | ☐ | ☐ | n/a |
| Display dim mid-session | ☐ | ☐ | ☐ |
