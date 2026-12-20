/**
 * Speech / voice command adapter.
 * Wires as far as Simulator / glasses allow; always keep tap fallbacks in pages.
 *
 * AIUI notes (open.rokid.com speech-recognition):
 *   - recognition.start() should run from a user gesture when possible
 *   - sessions end → restart via onend while still listening
 *   - read results via event.resultIndex
 *
 * Phrases (case-insensitive; more specific first):
 *   start session | start a reset | start → start
 *   begin breathing | begin → begin
 *   next → next (protocol select → rounds)
 *   exit → exit (any screen → close agent / standby)
 *   pair sensor | pair → pair
 *   retry → retry
 *   breathe again → again
 *   home → home
 *   use demo signal | demo signal | demo → demo
 *   cycle → cycle
 *   3-3-3-3 | 4-4-4-4 | 5-5-5-5 → protocol:<id>
 *   <number> rounds → rounds:<n>  (number then “rounds” only; 1–9 / one–nine)
 *   skip → skip (baseline only)
 *   stop | end | finish → stop
 *   slower | too fast → slower
 *   faster | too slow → faster
 *   music ocean | music rain | music piano | music off → music:<id>
 *   ocean | rain | piano | none → music-screen:<id>  (music screen only)
 *   voice off | voice on → voice:off | voice:on
 *   swell off | swell on → swell:off | swell:on
 *   eyes closed → eyes:closed
 */

import { matchMusicScreenVoice, matchMusicVoice } from '../lib/music-catalog.js';

/** Spoken / digit forms for rounds voice set (MIN_ROUNDS..MAX_ROUNDS = 1..9). */
const ROUNDS_WORD_TO_N = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
};

/**
 * Match “<number> rounds” only (not “rounds <number>”).
 * @returns {string|null} `rounds:<n>` or null
 */
export function matchRoundsVoice(transcript) {
  const t = String(transcript || '').toLowerCase().trim();
  if (!t) return null;
  // Number (word or digit) then “rounds” — reject “rounds …” by requiring number first.
  const m = t.match(
    /\b(one|two|three|four|five|six|seven|eight|nine|[1-9])\s+rounds\b/
  );
  if (!m) return null;
  const token = m[1];
  const n = ROUNDS_WORD_TO_N[token] != null ? ROUNDS_WORD_TO_N[token] : Number(token);
  if (!Number.isFinite(n) || n < 1 || n > 9) return null;
  return 'rounds:' + String(n);
}

export function matchVoiceCommand(transcript) {
  const t = String(transcript || '').toLowerCase().trim();
  if (!t) return null;
  if (/start\s+session|start\s+a\s+reset/.test(t)) return 'start';
  if (/begin\s+breathing|\bbegin\b/.test(t)) return 'begin';
  if (/\bnext\b/.test(t)) return 'next';
  if (/\bexit\b/.test(t)) return 'exit';
  const musicCmd = matchMusicVoice(t);
  if (musicCmd) return musicCmd;
  const musicScreenCmd = matchMusicScreenVoice(t);
  if (musicScreenCmd) return musicScreenCmd;
  if (/\bvoice\s+off\b/.test(t) || /\bmute\s+voice\b/.test(t)) return 'voice:off';
  if (/\bvoice\s+on\b/.test(t)) return 'voice:on';
  if (/\bswell\s+off\b/.test(t) || /\bmute\s+swell\b/.test(t)) return 'swell:off';
  if (/\bswell\s+on\b/.test(t)) return 'swell:on';
  if (/\beyes[\s-]*closed\b/.test(t) || /\bclose\s+(your\s+)?eyes\b/.test(t)) {
    return 'eyes:closed';
  }
  if (/breathe\s+again/.test(t)) return 'again';
  if (/pair\s+sensor|\bpair\b/.test(t)) return 'pair';
  if (/\bretry\b/.test(t)) return 'retry';
  if (/\bhome\b/.test(t)) return 'home';
  if (/demo\s+signal|\bdemo\b/.test(t)) return 'demo';
  if (/\bcycle\b/.test(t)) return 'cycle';
  if (/\bskip\b/.test(t)) return 'skip';
  const proto = t.match(/\b([345])\s*[-–]?\s*\1\s*[-–]?\s*\1\s*[-–]?\s*\1\b/);
  if (proto) {
    const d = proto[1];
    return 'protocol:' + d + '-' + d + '-' + d + '-' + d;
  }
  const roundsCmd = matchRoundsVoice(t);
  if (roundsCmd) return roundsCmd;
  if (/\bstop\b|\bend\b|finish/.test(t)) return 'stop';
  if (/slower|too\s+fast/.test(t)) return 'slower';
  if (/faster|too\s+slow/.test(t)) return 'faster';
  if (/\bstart\b/.test(t)) return 'start';
  return null;
}

/**
 * @param {{
 *   onCommand: (cmd: string, raw: string) => void,
 *   SpeechRecognitionCtor?: any,
 * }} [opts]
 */
export function createSpeechAdapter(opts = {}) {
  const Ctor =
    opts.SpeechRecognitionCtor ||
    (typeof SpeechRecognition !== 'undefined'
      ? SpeechRecognition
      : typeof webkitSpeechRecognition !== 'undefined'
        ? webkitSpeechRecognition
        : null);

  let recognition = null;
  let active = false;
  let wantListen = false;

  function wire(rec) {
    rec.lang = 'en-US';
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (event) => {
      const idx =
        typeof event.resultIndex === 'number'
          ? event.resultIndex
          : event.results.length - 1;
      const result = event.results?.[idx];
      if (!result || (result.isFinal === false)) return;
      const transcript = (result[0] && result[0].transcript) || '';
      const cmd = matchVoiceCommand(transcript);
      if (cmd) opts.onCommand?.(cmd, transcript);
    };
    rec.onerror = () => {
      active = false;
      /* Simulator/glasses may deny mic — pages keep tap fallbacks */
    };
    rec.onend = () => {
      active = false;
      if (!wantListen || !Ctor) return;
      try {
        rec.start();
        active = true;
      } catch {
        /* need a later user gesture — pages call start()/kick() again */
      }
    };
  }

  function tryStart() {
    if (!Ctor || !wantListen) return { ok: Boolean(Ctor), active };
    if (active) return { ok: true, active: true };
    try {
      if (!recognition) {
        recognition = new Ctor();
        wire(recognition);
      }
      recognition.start();
      active = true;
      return { ok: true, active: true };
    } catch {
      // Stale instance (e.g. previous page still held the mic) — drop and retry once.
      active = false;
      recognition = null;
      try {
        recognition = new Ctor();
        wire(recognition);
        recognition.start();
        active = true;
        return { ok: true, active: true };
      } catch {
        active = false;
        recognition = null;
        return { ok: false, active: false };
      }
    }
  }

  return {
    available() {
      return Boolean(Ctor);
    },
    /** Prefer calling from a user gesture (tap / key / wakeup) as well as onLoad. */
    start() {
      wantListen = true;
      return tryStart();
    },
    /**
     * Re-enter listening after hide/show or wake. Forces a fresh recognizer when idle
     * so a stacked previous page cannot leave us with a dead instance.
     */
    kick() {
      wantListen = true;
      if (!active) recognition = null;
      return tryStart();
    },
    stop() {
      wantListen = false;
      active = false;
      try {
        recognition?.abort?.();
      } catch {
        /* ignore */
      }
      try {
        recognition?.stop?.();
      } catch {
        /* ignore */
      }
      recognition = null;
    },
  };
}
