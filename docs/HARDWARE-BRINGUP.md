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

**Primary path = wireless** (Studio Package & Save → Hi Rokid Update glasses resource). Wired `adb`/`scrcpy` is optional and currently **BLOCKED** without a 5-pin cable — see §7–§8.

| Step | Action | Expected |
| --- | --- | --- |
| 1 | Import `agent/` in Studio Global (0.20.1) | Project opens |
| 2 | Simulator: **Use demo signal** | Full session works (midpoint path) — **no glasses pairing required** |
| 3 | Package Breath Coach → Hi Rokid → Update glasses resource | Agent on glasses (needs phone↔glasses pair) |
| 4 | Glasses: still **Use demo signal** first; open Connect **DBG** | HUD + TTS/ASR matrix; BLE diagnostic lines |
| 5 | H10 firmware **≥ 4.0.4** (dual BLE) | Check Polar app — **do not factory-reset without Nate** |
| 6 | Moisten electrodes; wear strap; **quit Polar app** if it holds exclusive BLE | **UNVERIFIED** interaction |
| 7 | Glasses Connect → swipe **PAIR** → **Enter** while HUD bright | `requestDevice` **on Connect** (gesture); AIUI filters: `services: 0x180D` / `heart_rate` **or** `name: Polar H10` — **no MAC/ID / no namePrefix**; then Session GATT |
| 8 | Notifications on `0x2A37`; Session **DBG** for counters | Live HR + RR → RMSSD non-null within ~60s; no reconnect# without device |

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

## 3. Log capture (adb / scrcpy) — optional

Prefer **wireless Studio → Hi Rokid** when there is no 5-pin development cable (see §7).

When a **5-pin data cable** + Hi Rokid **ADB debugging** are available:

```bash
adb devices
adb logcat | tee artifacts/glasses-breath-coach.log
scrcpy   # mirror HUD for recording
```

Also keep: Studio package build id, glasses firmware string (if shown), H10 firmware, whether Polar app was quit.

Wireless-only: phone over-shoulder video + notes; use on-HUD **DBG** panels (Connect + Session) instead of logcat.

---

## 7. No dev cable / wireless-only

**Constraint (2026-12-14):** loaner kit has the **3-pin charging cable only**. The standard charge cable does **not** expose ADB. Without a 5-pin development cable:

| Path | Status |
| --- | --- |
| `adb devices` / `logcat` / `scrcpy` | **BLOCKED** |
| Studio **Package & Save** → Hi Rokid **Update glasses resource** | **Primary** |
| On-HUD diagnostics (`DBG` on Connect + Session) | **Required** for BLE/permission failures |
| Temple mapping (no touch HUD; `bindtap` unusable) | **Connect:** swipe cycles **DEMO→PAIR→DBG**; **Enter** activates. **Session:** forward swipe cycles voice / swell / music / eyes / graphs / focus; back swipe toggles DBG. Never GlobalHook / Backspace |
| 2-finger double-tap (display blank) | Session **`onHide` → abort** (no SUMMARY/TTS); 1-finger double-tap Back still host `Backspace` |

### Wireless deploy checklist

1. AIUI Studio Global **0.20.1** — import `agent/` (not repo root).
2. Simulator: **Use demo signal** end-to-end (works without glasses pairing).
3. Package & Save Breath Coach — record build / package id.
4. Hi Rokid (once glasses pair to phone) → **Settings → Developer Options → AIUI** → **Update glasses resource** (official Studio real-device debug path; App Store notes AIUI debugging since Hi Rokid **1.9.0**). Confirm signed into the **same Global account** as Studio.
5. “Hi Rokid, open Breath Coach” — note if wake name is taken.
6. On Connect: confirm **DBG** shows `nav.bluetooth` present/MISSING, `classify`, `getAvailability`, permission constant, remembered device count.
7. Session: tap **DBG** for mode, source state, HR sample count, RR window count, contact, parse errors, reconnect#, last error.

### If iOS Hi Rokid has no Developer Options / AIUI menu

Official docs assume the menu exists. Community (AIUI GitHub #89) has seen it on **iPhone + Global Hi Rokid** (ADB toggle, Retail Demo, AIUI Update). If missing on Nate’s iPhone Xs:

1. Check **Hi Rokid app version** (needs ≥1.9.0 for developer options per App Store notes) and update from the App Store.
2. Confirm glasses firmware is current via Hi Rokid device settings (older Sprite builds may hide AIUI debug).
3. Look under **Glasses settings** (device card) as well as app-level **Settings** — some builds nest Developer under the connected glasses page.
4. Ask in Rokid Discord **#development** / Rokid support with: iOS version, Hi Rokid version, glasses firmware, Global vs China account.
5. Wired fallback remains **BLOCKED** without a 5-pin cable (`aix install` over ADB).

### Hi Rokid pairing troubleshooting (no factory reset unless Nate asks)

If glasses fail to pair to iPhone (iOS 16+ is fine for the app):

1. Forget the glasses under iOS **Settings → Bluetooth**.
2. Hi Rokid → **+ → Add device**; put glasses in pairing mode (function button → blue LED per kit card).
3. Try a **~12s force restart** of the glasses, then add device again.
4. Confirm Hi Rokid is signed into the **same Rokid account / region (Global)** as Studio.
5. If the loaner still looks bound to a **previous tester**, ask Rokid (e.g. Sihan) to **unbind** — do **not** factory-reset the glasses or H10 without Nate’s explicit OK.

Fallback demo order remains: Glasses+H10 → Glasses+mock → Simulator+mock.

---

## 8. Day-one results

| Field | Value |
| --- | --- |
| Date (America/Los_Angeles) | 2026-12-14 evening → late evening |
| Branch / tip | Import / package from **`chw-bringup-fixes-9807`** (PR #6; stacked on Phase 4) |
| Pre-flight | `npm ci` / `npm test` / `npm run aix:check` green (local 52 tests + CI `headless` on PR #6) |
| Phone | iPhone Xs · **iOS 18.7.3** (meets Hi Rokid iOS 16+) |
| Hi Rokid pairing | **OK (2026-12-14 ~11:41 PM PT)** — glasses paired over Bluetooth in Hi Rokid iOS. Exact fix step unknown (forget BT / Add device / blue-LED / 12s restart). Prior suspicion of previous-tester lock unresolved but no longer blocking. **No factory reset performed.** |
| Studio account | **Confirmed** Global / `viewvitality@gmail.com` (matches Studio) |
| Hi Rokid iOS → Settings → Developer Options → AIUI | **Present** (Nate, 2026-12-15 ~12:13 AM PT) |
| Hi Rokid app version | **G1.19.0.1209** |
| Glasses system (YodaOS-Sprite) | **1.31.012-20261211-150201** |
| On-device AIUI engine | **0.21.1-RC.20261207115832** — repo/Studio primary target was **0.20.1**; treat as **runtime skew** — package in Studio with engine that matches glasses if listed, else keep 0.20.1 and watch for install/compat errors |
| USB / ADB | **BLOCKED** — **no 5-pin data cable** (3-pin charge only) |
| Capture plan | Wireless-only: Studio package → Hi Rokid update; HUD **DBG**; over-shoulder if needed |
| Simulator demo (2.2) | **PASS (2026-12-15 ~12:35 AM PT)** — `page-session` with updating HR, RMSSD, pacer after Use demo signal (page-sensor jump / temple path) |
| Studio package build id | **`8361e59b88374edc8c323a3bbff6c7e9-1797324063241.aix`** (~26.01 KB; Package & Save 2.3 PASS; no engine picker) |
| Step 2.4 status | Agent opens; exit issue: temple double-tap was eaten as two confirms (GlobalHook→start). Fix: Enter-only confirm + 400ms debounce; re-Package after pull `chw-bringup-fixes-9807`. Escape without rebuild: temple **long-press** (AI assistant overlays), or **2-finger double-tap** (screen off) then remove/reseat glasses. |
| Glasses firmware | see system version above |
| H10 firmware | _pending_ (≥4.0.4 required) |
| Polar app quit before pair? | _pending_ |
| Wake name “Breath Coach” free? | _pending_ |
| `navigator.bluetooth` on glasses | _pending_ (Connect **DBG**: present/MISSING, `getAvailability`, permission) |
| BLE permission string | still **UNVERIFIED** |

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
| Summary | HR before→after, RMSSD before→after, guided pace (coach cadence — e.g. 3.75/min for 4-4-4-4 = 60/16s; not measured user breath rate); TTS wellness line |
| Disconnect | State `reconnecting` or session ends `sensor_disconnect` |

Headless mirrors: `npm run replay -- responder` and `npm run e2e:timing`.
