# nRF Connect vs glasses GATT — H10 `…4C:31`

Canonical copy in repo: [`docs/internal/rokid-nrf-vs-glasses-gatt.md`](../../../../docs/internal/rokid-nrf-vs-glasses-gatt.md)

(Host path `/cursor/stores/self/internal/` was not present on this self-hosted machine; this is the workspace mirror under `.cursor/stores/self/internal/`.)

---

**Date:** 2026-12-15 (America/Los_Angeles)  
**ROK-8 / stack tip:** PR #12 `105a499` → this note + fix PR  
**Strap:** Polar H10 MAC `…4C:31`, fw 4.2.0 (Nate); phone Polar/nRF quit; 30s power-cycle

## 1. nRF dump in chat (HR service / characteristic lines)

Source: Nate paste in bring-up chat (nRF Connect). Exact lines from transcript:

```text
[03:25:00.059] Normal: Appearance changed from Generic to Heart Monitor.
[03:27:07.550] Normal: Discovered Heart Rate, Device Information, Battery Service,
              6217FF4B-FB31-1140-AD5A-A45545D7ECF3, FB005C80-02E7-F387-1CAD-8ACD2D8DF0C8,
              and FEEE Services.
[03:27:08.417] Normal: Discovered Heart Rate Measurement and Body Sensor Location
              Characteristics for Service Heart Rate.
[03:27:13.436] Normal: Discovered Client Characteristic Configuration Descriptors
              for Characteristic Heart Rate Measurement
```

SIG mapping (same UUIDs we use):

| Item | UUID |
| --- | --- |
| Heart Rate service | `0000180d-0000-1000-8000-00805f9b34fb` (`0x180D`) |
| Heart Rate Measurement | `00002a37-0000-1000-8000-00805f9b34fb` (`0x2A37`) |

**Conclusion from nRF:** service + measurement characteristic + CCCD **exist on the strap**. Glasses “missing service” is an **AIUI/Web Bluetooth access or resolution** problem, not a dead H10.

## 2. Our path vs nRF

```text
Connect.pairSensor (Enter gesture)
  → bluetooth-adapter.requestDevice({ filters, optionalServices })
  → globalData.bleDevice
Session
  → BleHeartRateSource({ device, allowPicker:false })
  → device.gatt.connect()
  → getPrimaryService('heart_rate'|full UUID)   ← fails on glasses
  → getCharacteristic(0x2A37) → startNotifications
```

| Step | nRF | Glasses (pre-fix) |
| --- | --- | --- |
| Discover | Appearance Heart Monitor; full GATT list | `requestDevice` with `namePrefix: 'Polar'` **or** services |
| Connect | GATT Connected | `gatt.connect` (timeout/flap history) |
| HR service | Found | `getPrimaryService` fails → reconnect#5 |

### Why glasses can miss a service nRF sees

1. **AIUI filter schema has no `namePrefix`**  
   Ink/AIUI docs type filters as `{ name?: string; services?: string[] }` only. Official samples use **full** `0000180d-…` in `filters.services`. Our `namePrefix: 'Polar'` may be **ignored or mishandled**, so the chooser can authorize the device under a path that does **not** correctly attach `optionalServices` → later `getPrimaryService(0x180D)` fails (Security / NotFound), even though the strap has the service.

2. **Alias-first lookup**  
   We tried `getPrimaryService('heart_rate')` before the full UUID. AIUI samples use the **full UUID**. Alias resolution may be weak on QuickJS → noisy failures.

3. **No `getPrimaryServices()` fallback**  
   nRF enumerates all services; we only did exact `getPrimaryService`. If the host needs discovery-first or UUID normalization differs, enumeration finds what a single lookup misses.

4. **Not primarily “services filter only”**  
   Services-only previously caused **empty chooser** when ads omit `0x180D`. Keep **name OR services** — but use AIUI-supported `name: 'Polar H10'` instead of `namePrefix`.

5. **Race**  
   Brief window after `connect()` before primaries are ready; short settle + enumerate mitigates.

6. **Reconnect flap**  
   Treating permanent NotFound/Security as transient GATT drop caused **reconnect#5** with HR samples 0.

## 3. Root cause (working)

**Primary:** AIUI-incompatible discovery filter (`namePrefix`) + brittle alias-first `getPrimaryService`, without enumerate fallback → authorized connect then **service lookup fails** despite H10 exposing `0x180D` (proven by nRF).

**Secondary:** reconnect loop on non-transient service errors.

## 4. Concrete fix (this PR)

1. `bluetooth-adapter.requestDevice`: drop `namePrefix`; AIUI-shaped filters:
   - `{ services: [full 0x180D] }`
   - `{ services: ['heart_rate'] }`
   - `{ name: 'Polar H10' }`
   - keep HR/Battery in `optionalServices`
2. `BleHeartRateSource`: resolve HR via full UUID → alias → `getPrimaryServices()` UUID match; clearer `_lastError`; **do not** reconnect on service NotFound/Security; short post-connect settle.

## 5. Nate retest

Package tip after stack green → quit Polar/nRF → power-cycle H10 → Connect PAIR Enter → Session DBG: `src: connected`, samples > 0, no reconnect#5 on missing service.
