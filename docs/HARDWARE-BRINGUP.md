# Hardware bring-up — mock → glasses → Polar H10

**Audience:** Nate / Adam on day-one hardware  
**Runtime:** AIUI **0.20.1** · Import root: **`agent/`**  
**Disclaimer:** Wellness and guided breathing only. Not a medical device. Not for diagnosis or treatment.

Agents verified the **simulation** path. Everything marked **UNVERIFIED** or **BLOCKED** needs physical proof.

---

## 0. Pre-flight (software already in repo)

```bash
git clone https://github.com/View-Vitality-Inc/rokid.git
cd rokid
# Prefer Phase 4 branch tip until Nate merges the stack
git checkout cphase4-h10-ble-7198   # or main after merges
npm ci
npm test
npm run replay:all
npm run ble:replay
npm run e2e:timing
npm run aix:check
```

Expected: all green. `e2e:timing` uses a **virtual clock** (full baseline+paced in &lt;1s).

---

## 1. Day-one switch: mock → real

| Step | Action | Expected |
| --- | --- | --- |
| 1 | Import `agent/` in Studio Global (0.20.1) | Project opens |
| 2 | Simulator: **Use demo signal** | Full session works (midpoint path) |
| 3 | Package Breath Coach → Hi Rokid → Update glasses resource | Agent on glasses |
| 4 | Glasses: still **Use demo signal** first | HUD + TTS/ASR matrix |
| 5 | H10 firmware **≥ 4.0.4** (dual BLE) | Check Polar app — **do not factory-reset without Nate** |
| 6 | Moisten electrodes; wear strap; **quit Polar app** if it holds exclusive BLE | **UNVERIFIED** interaction |
| 7 | Glasses Connect → **Pair sensor** (user gesture while HUD bright) | `requestDevice` picker / connect |
| 8 | Notifications on `0x2A37` | Live HR + RR → RMSSD non-null within ~60s |

Code path: `createBluetoothAdapter` → `BleHeartRateSource` (reconnect backoff 0.5→8s). Pages keep tap fallbacks.

### Feature flag / mode

- Connect page: **Use demo signal** = mock (`MockHeartRateSource`)
- **Pair sensor** = BLE (`BleHeartRateSource`) when `navigator.bluetooth` ready
- Simulator / no API → Pair explains unavailable; demo remains primary

---

## 2. First tests on hardware

### A. Glasses + synthetic (no H10)

1. Open Breath Coach → demo signal → complete session.  
2. Note: bright vs dim ambient readability; temple tap Stop; TTS.  
3. Fill checkboxes in [lifecycle-dim-assumptions.md](lifecycle-dim-assumptions.md).

### B. Glasses + H10

1. Pair on Connect page (bright, focused).  
2. Confirm contact flag / HR updates ≥1 Hz.  
3. Confirm RR present (RMSSD leaves “—”).  
4. Walk out of range ~10s → expect `reconnecting` then recover, or graceful summary.  
5. Two full sessions recorded (scrcpy or over-shoulder).

### C. Parser regression (no hardware)

```bash
npm run ble:replay
# fixtures: sim/ble-fixtures/packets.json
# covers 8/16-bit HR, energy, multi-RR, contact lost, malformed
```

---

## 3. Log capture (adb / scrcpy)

Cloud agents often lack `adb`. On Nate’s machine:

```bash
adb devices
adb logcat | tee artifacts/glasses-breath-coach.log
scrcpy   # mirror HUD for recording
```

Also keep: Studio package build id, glasses firmware string (if shown), H10 firmware, whether Polar app was quit.

Wireless-only: phone over-shoulder video + notes; less ideal for logcat.

---

## 4. AIUI BLE APIs (verified from official 0.20.1 docs)

| API | Role |
| --- | --- |
| `navigator.bluetooth.getAvailability()` | BT on/off |
| `navigator.bluetooth.getDevices()` | remembered devices |
| `navigator.bluetooth.requestDevice({filters, optionalServices})` | user-gesture picker |
| `navigator.bluetooth.scanDevices({filters})` | continuous scan |
| GATT `heart_rate` / `0000180d-…` + char `00002a37-…` | HR Measurement notify |

Docs: [Bluetooth API 0.20.1](https://open.rokid.com/aiui/api/device/bluetooth?version=0.20.1&lang=en-US)

### Permissions / manifest

| Item | Status |
| --- | --- |
| `RECORD_AUDIO` in `app.json` | Declared (ASR) |
| Bluetooth permission string | **UNVERIFIED** — Studio Permission Dependencies empty (2026-12-14) |
| Whether loaner exposes BLE central to agents | **BLOCKED** until glasses proof |

---

## 5. Known risks / unverified assumptions

1. **BLE central on loaner firmware** — docs say yes; hardware unproven.  
2. **Permission string** — may be required at package time; unknown name.  
3. **`requestDevice` + display dim** — pair only on bright Connect page.  
4. **Polar app exclusive connection** — quit before glasses pair.  
5. **Dual-BLE** — needs H10 firmware ≥4.0.4.  
6. **RR flag absent** — RMSSD stays null; HR-only pacing fallback.  
7. **Wake name “Breath Coach”** — may be taken; rename if needed.  
8. **adb/scrcpy path** — cable/authorization device-specific.

Fallback demo order: Glasses+H10 → Glasses+mock → Simulator+mock.

---

## 6. Expected outputs (healthy path)

| Stage | Signal |
| --- | --- |
| Baseline 60s | Unpaced; HR stable; RMSSD may warm up |
| Paced 240s | 4s/6s at 6.0/min; adapt 4.5–7.0 by 0.5 every 15s |
| RMSSD not rising | After N ticks → slow 0.5/min (`RMSSD_NOT_RISING`) |
| Summary | HR before→after, RMSSD before→after, end rate; TTS wellness line |
| Disconnect | State `reconnecting` or session ends `sensor_disconnect` |

Headless mirrors: `npm run replay -- responder` and `npm run e2e:timing`.
