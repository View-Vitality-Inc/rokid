/**
 * Music catalog for Breath Coach: Drone, Rain Canopy, Night Piano, None.
 * Beatless beds only. Wellness and guided breathing only. Not a medical device.
 */

import { createStorageAdapter } from '../adapters/storage-adapter.js';
import { BASELINE_MS, COOLDOWN_MS } from './constants.js';

export const MUSIC_STORAGE_KEY = 'breath-coach.musicChoice';

export const MusicChoice = Object.freeze({
  OCEAN: 'ocean',
  RAIN: 'rain',
  PIANO: 'piano',
  NONE: 'none',
});

export const MUSIC_CHOICES = Object.freeze([
  {
    id: MusicChoice.OCEAN,
    label: 'Drone',
    shortLabel: 'DRONE',
    kind: 'generated',
    src: null,
  },
  {
    id: MusicChoice.RAIN,
    label: 'Rain Canopy',
    shortLabel: 'RAIN',
    kind: 'loop',
    src: 'audio/rain-canopy.mp3',
  },
  {
    id: MusicChoice.PIANO,
    label: 'Night Piano',
    shortLabel: 'PIANO',
    kind: 'loop',
    src: 'audio/night-piano.mp3',
  },
  {
    id: MusicChoice.NONE,
    label: 'None',
    shortLabel: 'NONE',
    kind: 'none',
    src: null,
  },
]);

export const DEFAULT_MUSIC_CHOICE = MusicChoice.NONE;

/** Catalog playback level on the music bus (under swell / voice). */
export const MUSIC_BUS_LEVEL = 0.22;

/** Fade in during baseline. Kept shorter than BASELINE_MS so the bed is present. */
export const MUSIC_FADE_IN_MS = 8000;

/** After a baseline skip, finish any remaining fade-in quickly. */
export const MUSIC_SKIP_FADE_IN_MS = 1500;

export const MUSIC_FADE_OUT_MS = COOLDOWN_MS;

const CHOICE_IDS = new Set(MUSIC_CHOICES.map((c) => c.id));

/**
 * @param {string | null | undefined} id
 * @returns {string}
 */
export function normalizeMusicChoice(id) {
  const key = String(id || '')
    .toLowerCase()
    .trim();
  if (CHOICE_IDS.has(key)) return key;
  if (key === 'off' || key === 'no' || key === 'silence') return MusicChoice.NONE;
  if (key === 'ocean drift' || key === 'oceandrift' || key === 'drone') return MusicChoice.OCEAN;
  if (key === 'rain canopy' || key === 'raincanopy') return MusicChoice.RAIN;
  if (key === 'night piano' || key === 'nightpiano') return MusicChoice.PIANO;
  return DEFAULT_MUSIC_CHOICE;
}

/**
 * @param {string} id
 * @returns {(typeof MUSIC_CHOICES)[number]}
 */
export function musicChoiceMeta(id) {
  const key = normalizeMusicChoice(id);
  return MUSIC_CHOICES.find((c) => c.id === key) || MUSIC_CHOICES[MUSIC_CHOICES.length - 1];
}

/**
 * Index of a catalog choice in MUSIC_CHOICES.
 * @param {string | null | undefined} id
 * @returns {number}
 */
export function musicChoiceIndex(id) {
  const key = normalizeMusicChoice(id);
  const i = MUSIC_CHOICES.findIndex((c) => c.id === key);
  return i >= 0 ? i : MUSIC_CHOICES.length - 1;
}

/**
 * Move temple-swipe focus among the four catalog buttons. Wraps at both ends.
 * @param {number} idx
 * @param {number} delta
 * @returns {number}
 */
export function moveMusicFocus(idx, delta) {
  const n = MUSIC_CHOICES.length;
  var cur = Number(idx);
  if (!Number.isFinite(cur)) cur = 0;
  cur = Math.round(cur);
  cur = ((cur % n) + n) % n;
  var step = Number(delta);
  if (!Number.isFinite(step) || step === 0) return cur;
  var next = cur + Math.round(step);
  return ((next % n) + n) % n;
}

/**
 * Bare catalog words for the dedicated music screen.
 * Prefixed phrases stay on matchMusicVoice so protocol / rounds / session
 * keep their existing "music ocean" / "music off" commands.
 * @param {string} transcript
 * @returns {string | null} `music-screen:<id>` or null
 */
export function matchMusicScreenVoice(transcript) {
  const t = String(transcript || '')
    .toLowerCase()
    .trim();
  if (!t) return null;
  if (/\bdrone\b/.test(t) || /\bocean\b/.test(t)) return 'music-screen:' + MusicChoice.OCEAN;
  if (/\brain\b/.test(t)) return 'music-screen:' + MusicChoice.RAIN;
  if (/\bpiano\b/.test(t)) return 'music-screen:' + MusicChoice.PIANO;
  if (/\bnone\b/.test(t)) return 'music-screen:' + MusicChoice.NONE;
  return null;
}

/**
 * Match spoken catalog phrases. More specific than a bare "music".
 * @param {string} transcript
 * @returns {string | null} `music:<id>` or null
 */
export function matchMusicVoice(transcript) {
  const t = String(transcript || '')
    .toLowerCase()
    .trim();
  if (!t) return null;
  if (/\bmusic\s+(off|none|no)\b/.test(t) || /\b(stop|disable)\s+music\b/.test(t)) {
    return 'music:' + MusicChoice.NONE;
  }
  if (/\bmusic\s+drone\b/.test(t) || /\bmusic\s+ocean\b/.test(t) || /\bocean\s+drift\b/.test(t)) {
    return 'music:' + MusicChoice.OCEAN;
  }
  if (/\bmusic\s+rain\b/.test(t) || /\brain\s+canopy\b/.test(t)) {
    return 'music:' + MusicChoice.RAIN;
  }
  if (/\bmusic\s+piano\b/.test(t) || /\bnight\s+piano\b/.test(t)) {
    return 'music:' + MusicChoice.PIANO;
  }
  return null;
}

/**
 * @param {{ getItem(key: string): string|null, setItem(key: string, value: string): void }} [storage]
 * @returns {string}
 */
export function loadMusicChoice(storage) {
  try {
    const store = storage || createStorageAdapter();
    return normalizeMusicChoice(store.getItem(MUSIC_STORAGE_KEY));
  } catch {
    return DEFAULT_MUSIC_CHOICE;
  }
}

/**
 * @param {string} id
 * @param {{ getItem(key: string): string|null, setItem(key: string, value: string): void }} [storage]
 * @returns {string}
 */
export function saveMusicChoice(id, storage) {
  const choice = normalizeMusicChoice(id);
  try {
    const store = storage || createStorageAdapter();
    store.setItem(MUSIC_STORAGE_KEY, choice);
  } catch {
    /* memory-less environments still return the normalized choice */
  }
  return choice;
}

/**
 * Plan the music-bus envelope for the current session phase.
 * Pure: Node tests can run this without Web Audio.
 *
 * @param {{
 *   choice?: string,
 *   phase?: string,
 *   nowMs?: number,
 *   phaseStartedAt?: number | null,
 *   baselineMs?: number,
 *   cooldownMs?: number,
 *   skippedBaseline?: boolean,
 * }} opts
 * @returns {{
 *   playing: boolean,
 *   fade: 'in' | 'hold' | 'out' | 'off',
 *   targetGain: number,
 *   fadeMs: number,
 *   choice: string,
 * }}
 */
export function planMusicEnvelope(opts = {}) {
  const choice = normalizeMusicChoice(opts.choice);
  const phase = opts.phase || '';
  const level = choice === MusicChoice.NONE ? 0 : MUSIC_BUS_LEVEL;
  const cooldownMs = Number.isFinite(opts.cooldownMs) ? opts.cooldownMs : MUSIC_FADE_OUT_MS;
  const baselineMs = Number.isFinite(opts.baselineMs) ? opts.baselineMs : BASELINE_MS;

  if (choice === MusicChoice.NONE || level <= 0) {
    return { playing: false, fade: 'off', targetGain: 0, fadeMs: 0, choice };
  }

  if (phase === 'BASELINE') {
    const started = Number.isFinite(opts.phaseStartedAt) ? opts.phaseStartedAt : opts.nowMs || 0;
    const now = Number.isFinite(opts.nowMs) ? opts.nowMs : started;
    const elapsed = Math.max(0, now - started);
    const fadeMs = opts.skippedBaseline
      ? MUSIC_SKIP_FADE_IN_MS
      : Math.min(MUSIC_FADE_IN_MS, baselineMs);
    if (elapsed >= fadeMs) {
      return { playing: true, fade: 'hold', targetGain: level, fadeMs: 0, choice };
    }
    return {
      playing: true,
      fade: 'in',
      targetGain: level,
      fadeMs: Math.max(0, fadeMs - elapsed),
      choice,
    };
  }

  if (phase === 'PACED') {
    return { playing: true, fade: 'hold', targetGain: level, fadeMs: 0, choice };
  }

  if (phase === 'COOLDOWN') {
    const started = Number.isFinite(opts.phaseStartedAt) ? opts.phaseStartedAt : opts.nowMs || 0;
    const now = Number.isFinite(opts.nowMs) ? opts.nowMs : started;
    const elapsed = Math.max(0, now - started);
    const remain = Math.max(0, cooldownMs - elapsed);
    return {
      playing: remain > 0,
      fade: 'out',
      targetGain: 0,
      fadeMs: remain,
      choice,
    };
  }

  return { playing: false, fade: 'off', targetGain: 0, fadeMs: 400, choice };
}

/**
 * Candidate URLs for a packaged loop, from page and module contexts.
 * @param {string} src
 * @returns {string[]}
 */
export function musicAssetCandidates(src) {
  const clean = String(src || '').replace(/^\.\//, '');
  if (!clean) return [];
  return [
    clean,
    './' + clean,
    '/' + clean,
    '../' + clean,
    '../../' + clean,
  ];
}

/**
 * Load packaged loop bytes. Prefers a local file read, then fetch of a
 * package-relative URL. Does not use XMLHttpRequest, so AIX does not treat
 * the loops as an undeclared network call. A miss leaves rain/piano silent.
 *
 * @param {string} src
 * @param {{
 *   fetch?: typeof fetch,
 *   readFile?: (path: string) => Promise<ArrayBuffer>,
 *   global?: any,
 * }} [opts]
 * @returns {Promise<ArrayBuffer | null>}
 */
export async function loadMusicBytes(src, opts = {}) {
  const readFile = opts.readFile || defaultReadFile(opts.global);
  if (typeof readFile === 'function') {
    for (const url of musicAssetCandidates(src)) {
      try {
        const buf = await readFile(url);
        if (buf && buf.byteLength) return asArrayBuffer(buf);
      } catch {
        /* try next candidate */
      }
    }
  }
  const fetchFn = opts.fetch || (typeof fetch === 'function' ? fetch : null);
  if (fetchFn) {
    for (const url of musicAssetCandidates(src)) {
      try {
        const res = await fetchFn(url);
        if (!res || (res.ok === false && res.status && res.status !== 0)) continue;
        const buf = await res.arrayBuffer();
        if (buf && buf.byteLength) return buf;
      } catch {
        /* try next candidate */
      }
    }
  }
  return null;
}

function defaultReadFile(globalObj) {
  const g = globalObj || (typeof globalThis !== 'undefined' ? globalThis : null);
  const wxApi = g && g.wx;
  if (!wxApi || typeof wxApi.getFileSystemManager !== 'function') return null;
  return (path) =>
    new Promise((resolve, reject) => {
      try {
        const fs = wxApi.getFileSystemManager();
        if (!fs || typeof fs.readFile !== 'function') {
          reject(new Error('readFile missing'));
          return;
        }
        fs.readFile({
          filePath: path,
          success(res) {
            resolve(res && (res.data || res));
          },
          fail(err) {
            reject(err || new Error('readFile failed'));
          },
        });
      } catch (err) {
        reject(err);
      }
    });
}

function asArrayBuffer(buf) {
  if (!buf) return null;
  if (buf instanceof ArrayBuffer) return buf;
  if (ArrayBuffer.isView(buf)) {
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  }
  return buf;
}

/**
 * Compact overlay lines for the catalog.
 * @param {{ choice?: string, playing?: boolean, warning?: string | null } | null | undefined} status
 * @returns {string[]}
 */
export function formatMusicDebugLines(status) {
  if (!status) return ['music: idle'];
  const meta = musicChoiceMeta(status.choice);
  const lines = [
    `music: ${meta.shortLabel} · ${status.playing ? 'on' : 'off'}`,
  ];
  if (status.warning) lines.push(`WARN ${status.warning}`);
  return lines;
}
