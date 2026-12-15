# Pitch outline stubs — Breath Coach

**Owners:** Nate (recorded pitch) · Adam/Nate (deck)  
**Agents:** Stubs only — do **not** submit or record the pitch.

**Disclaimer (say once):** Wellness and guided breathing only. Not a medical device. Not for diagnosis or treatment.

## One-liner

Breath Coach turns Rokid Glasses + a Polar H10 into a glanceable guided breathing reset with live heart rate and beat-to-beat variability beside an adaptive pacer — no phone in the middle.

## Problem (20s)

Stress resets are hard to stick with when the UI lives on a phone. Glasses keep eyes up; a chest strap already has the signal.

## Solution (40s)

1. Polar H10 streams HR + R-R over BLE Heart Rate Service into AIUI.  
2. Lens shows HR, RMSSD, and a large inhale/exhale pacer.  
3. Deterministic adaptive rules (not a black-box) nudge rate between 4.5–7.0 breaths/min.  
4. Baseline → paced session → spoken summary.  
5. Demo signal mode for Simulator and first glasses bring-up without a strap.

## Why Rokid / why now (20s)

AIUI 0.20.1 documents Web Bluetooth with a Heart Rate example. View Vitality already knows Polar H10 paths; this agent stays glasses-direct.

## Demo beat (30s)

Point at video: connect → breathe → summary. Mention mock fallback if live BLE flaky.

## Ask / close (15s)

Shipping for hackathon Dec 20; CES showcase track Jan 2027. Wellness framing only.

## Deck slide stubs (titles only)

1. Title — Breath Coach  
2. Problem — phone-down resets  
3. Architecture — H10 → AIUI → pacer  
4. HUD — monochrome green  
5. Adaptive rules — explainable  
6. Demo path — live + synthetic  
7. Team + links  
8. Disclaimer
