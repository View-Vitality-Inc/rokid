/**
 * Session preferences for Breath Coach: voice on/off, swell on/off, music choice, volumes.
 * Stored in local storage. Wellness and guided breathing only.
 */

import { createStorageAdapter } from '../adapters/storage-adapter.js';
import {
  MUSIC_STORAGE_KEY,
  loadMusicChoice,
  normalizeMusicChoice,
  saveMusicChoice,
} from './music-catalog.js';

export const VOICE_STORAGE_KEY = 'breath-coach.voiceOn';
export const SWELL_STORAGE_KEY = 'breath-coach.swellOn';
export const VOLUMES_STORAGE_KEY = 'breath-coach.volumes';
export const LAST_MUSIC_BED_KEY = 'breath-coach.musicLastBed';

export const DEFAULT_VOICE_ON = true;
export const DEFAULT_SWELL_ON = true;

/** Bus multipliers. Music 1 keeps the catalog level; 0 silences that bus. */
export const DEFAULT_VOLUMES = Object.freeze({
  swell: 1,
  voice: 1,
  music: 1,
});

/**
 * @param {unknown} value
 * @param {number} fallback
 * @returns {number}
 */
export function clampVolume(value, fallback = 1) {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}

/**
 * @param {unknown} raw
 * @returns {{ swell: number, voice: number, music: number }}
 */
export function normalizeVolumes(raw) {
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
  }
  const src = parsed && typeof parsed === 'object' ? parsed : {};
  return {
    swell: clampVolume(src.swell, DEFAULT_VOLUMES.swell),
    voice: clampVolume(src.voice, DEFAULT_VOLUMES.voice),
    music: clampVolume(src.music, DEFAULT_VOLUMES.music),
  };
}

/**
 * @param {unknown} raw
 * @returns {boolean}
 */
export function normalizeVoiceOn(raw) {
  if (raw == null || raw === '') return DEFAULT_VOICE_ON;
  const t = String(raw).toLowerCase().trim();
  if (t === '0' || t === 'false' || t === 'off' || t === 'no') return false;
  if (t === '1' || t === 'true' || t === 'on' || t === 'yes') return true;
  return DEFAULT_VOICE_ON;
}

/**
 * @param {unknown} raw
 * @returns {boolean}
 */
export function normalizeSwellOn(raw) {
  if (raw == null || raw === '') return DEFAULT_SWELL_ON;
  const t = String(raw).toLowerCase().trim();
  if (t === '0' || t === 'false' || t === 'off' || t === 'no') return false;
  if (t === '1' || t === 'true' || t === 'on' || t === 'yes') return true;
  return DEFAULT_SWELL_ON;
}

function storeOf(storage) {
  return storage || createStorageAdapter();
}

/**
 * @param {{ getItem(key: string): string|null }} [storage]
 */
export function loadSessionPrefs(storage) {
  const store = storeOf(storage);
  let voiceRaw = null;
  let swellRaw = null;
  let volumesRaw = null;
  let lastBedRaw = null;
  try {
    voiceRaw = store.getItem(VOICE_STORAGE_KEY);
    swellRaw = store.getItem(SWELL_STORAGE_KEY);
    volumesRaw = store.getItem(VOLUMES_STORAGE_KEY);
    lastBedRaw = store.getItem(LAST_MUSIC_BED_KEY);
  } catch {
    /* missing storage still returns defaults */
  }
  const musicChoice = loadMusicChoice(store);
  const lastMusicBed = normalizeMusicChoice(lastBedRaw);
  return {
    voiceOn: normalizeVoiceOn(voiceRaw),
    swellOn: normalizeSwellOn(swellRaw),
    musicChoice,
    lastMusicBed: lastMusicBed === 'none' ? 'ocean' : lastMusicBed,
    volumes: normalizeVolumes(volumesRaw),
  };
}

/**
 * @param {boolean} on
 * @param {{ setItem(key: string, value: string): void }} [storage]
 * @returns {boolean}
 */
export function saveVoiceOn(on, storage) {
  const voiceOn = Boolean(on);
  try {
    storeOf(storage).setItem(VOICE_STORAGE_KEY, voiceOn ? '1' : '0');
  } catch {
    /* ignore */
  }
  return voiceOn;
}

/**
 * @param {boolean} on
 * @param {{ setItem(key: string, value: string): void }} [storage]
 * @returns {boolean}
 */
export function saveSwellOn(on, storage) {
  const swellOn = Boolean(on);
  try {
    storeOf(storage).setItem(SWELL_STORAGE_KEY, swellOn ? '1' : '0');
  } catch {
    /* ignore */
  }
  return swellOn;
}

/**
 * @param {{ swell?: number, voice?: number, music?: number }} volumes
 * @param {{ setItem(key: string, value: string): void }} [storage]
 */
export function saveVolumes(volumes, storage) {
  const next = normalizeVolumes(volumes);
  try {
    storeOf(storage).setItem(VOLUMES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  return next;
}

/**
 * Persist music choice. Non-none choices also become the last bed so a later
 * tap can restore it after "music off".
 * @param {string} id
 * @param {{ getItem(key: string): string|null, setItem(key: string, value: string): void }} [storage]
 */
export function saveSessionMusicChoice(id, storage) {
  const store = storeOf(storage);
  const choice = saveMusicChoice(id, store);
  if (choice !== 'none') {
    try {
      store.setItem(LAST_MUSIC_BED_KEY, choice);
    } catch {
      /* ignore */
    }
  }
  return choice;
}

/**
 * Write defaults when keys are missing so a later session can read them.
 * @param {{ getItem(key: string): string|null, setItem(key: string, value: string): void }} [storage]
 */
export function ensureSessionPrefs(storage) {
  const store = storeOf(storage);
  const prefs = loadSessionPrefs(store);
  try {
    if (store.getItem(VOICE_STORAGE_KEY) == null) {
      saveVoiceOn(prefs.voiceOn, store);
    }
    if (store.getItem(SWELL_STORAGE_KEY) == null) {
      saveSwellOn(prefs.swellOn, store);
    }
    if (store.getItem(VOLUMES_STORAGE_KEY) == null) {
      saveVolumes(prefs.volumes, store);
    }
    if (store.getItem(MUSIC_STORAGE_KEY) == null) {
      saveMusicChoice(prefs.musicChoice, store);
    }
  } catch {
    /* ignore */
  }
  return prefs;
}

/**
 * Small eyes-closed phase glyph. Same timeline phases as the Flower of Life.
 * @param {string} phase
 * @returns {string}
 */
export function glyphForBreathPhase(phase) {
  if (phase === 'INHALE') return '\u2191';
  if (phase === 'EXHALE') return '\u2193';
  if (phase === 'HOLD_IN' || phase === 'HOLD_OUT') return '\u00B7';
  return '\u25CB';
}

/** HUD opacity for the eyes-closed glyph, matching the brief (~40%). */
export const EYES_CLOSED_OPACITY = 0.4;
