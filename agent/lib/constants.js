/**
 * Session timing and pacing defaults (approved Phase 1 numbers).
 * Wellness and guided breathing only. Not a medical device. Not for diagnosis or treatment.
 */

export const DISCLAIMER =
  'Wellness and guided breathing only. Not a medical device. Not for diagnosis or treatment.';

export const BASELINE_MS = 60_000;
/** Unpaced baseline — no guided inhale/exhale during measurement. */
export const BASELINE_PACED = false;

export const PACED_DEFAULT_MS = 240_000;
export const COOLDOWN_MS = 10_000;

export const DEFAULT_RATE_BPM = 6.0;
export const INHALE_S = 4.0;
export const EXHALE_S = 6.0;
/** inhaleFraction = inhale / (inhale + exhale) at default I:E */
export const DEFAULT_INHALE_FRACTION = INHALE_S / (INHALE_S + EXHALE_S);

export const ADAPT_MIN_BPM = 4.5;
export const ADAPT_MAX_BPM = 7.0;
export const ADAPT_STEP_BPM = 0.5;
export const ADAPT_TICK_MS = 15_000;

/** After this many adapt ticks without RMSSD rising → slow by 0.5 bpm */
export const NON_RISING_TICKS_BEFORE_SLOW = 3;

export const RR_WINDOW_MS = 45_000;
export const RMSSD_MIN_PAIRS = 10;
export const RR_MIN_MS = 300;
export const RR_MAX_MS = 2000;
export const RR_JUMP_FRAC = 0.2;

export const HISTORY_MAX_SESSIONS = 20;

export const AGENT_DISPLAY_NAME = 'Breath Coach';
export const AGENT_VERSION = '1.0.0';
export const AGENT_CATEGORY = 'Life';
/** Primary Studio runtime (Global Studio v1.4.0 listed only 0.20.1 on 2026-12-14). */
export const AIUI_RUNTIME_TARGET = '0.20.1';
/** Wake / open phrase — UNVERIFIED whether Studio reserves this name globally. */
export const AGENT_WAKE_NOTE =
  'UNVERIFIED: confirm "Breath Coach" is free in AIUI Studio / Hi Rokid before locking marketing copy.';

export const H10_MIN_FIRMWARE = '4.0.4';

/**
 * Studio Permission Dependencies UI rendered empty for Bluetooth (2026-12-14).
 * BLE central permission string remains UNVERIFIED until device proof.
 */
export const BLUETOOTH_PERMISSION_STATUS = 'UNVERIFIED';
