/**
 * Voice cue bank for Breath Coach.
 *
 * Pre-renders short cadence cues with speechSynthesis.synthesize() (never live
 * speak()), caches the bytes, and schedules playback from BreathTimeline.
 * Wellness and guided breathing only. Not a medical device.
 */

import { BreathPhase } from './breath-timeline.js';
import { createStorageAdapter } from '../adapters/storage-adapter.js';

/** Calm English narrator — documented AIUI voice ID. On-device timbre UNVERIFIED. */
export const CUE_VOICE_ID = 'English_expressive_narrator';

export const CueId = Object.freeze({
  BREATHE_IN: 'breathe-in',
  HOLD: 'hold',
  BREATHE_OUT: 'breathe-out',
  SLOWER: 'slower',
  LAST_ROUND: 'last-round',
  SETTLE: 'settle',
});

/** Spoken text for each pre-rendered cue. */
export const CUE_TEXTS = Object.freeze({
  [CueId.BREATHE_IN]: 'Breathe in',
  [CueId.HOLD]: 'Hold',
  [CueId.BREATHE_OUT]: 'Breathe out',
  [CueId.SLOWER]: 'Slower now',
  [CueId.LAST_ROUND]: 'Last round',
  [CueId.SETTLE]: 'Let your breath settle',
});

export const ALL_CUE_IDS = Object.freeze(Object.values(CueId));

/**
 * PLACEHOLDER lead so the stressed syllable can land on the boundary.
 * This is NOT a glasses measurement. Status stays UNVERIFIED until
 * setMeasuredCueLeadMs() is called with a device reading.
 */
export const PLACEHOLDER_CUE_LEAD_MS = 200;

/**
 * PLACEHOLDER SpeechAudioPlayer start latency for the timed-play fallback.
 * Also UNVERIFIED — play() has no `when` argument in the published API.
 */
export const PLACEHOLDER_SPEECH_PLAYER_START_LATENCY_MS = 80;

/** Cycles 1–3 (cycleIndex 0–2): speak every phase boundary. */
export const FULL_CUE_CYCLES = 3;

/**
 * After the dense opening, speak every Nth cycle (1-based cycle number
 * divisible by 3: cycles 6, 9, 12, …).
 */
export const PERIODIC_CUE_EVERY = 3;

/**
 * After this many completed cycles, cadence words fade and only change
 * cues remain (pace change, last round, cooldown). Swell keeps guiding.
 */
export const CHANGES_ONLY_AFTER_CYCLES = 12;

export const CACHE_PREFIX = 'breath-coach-cue-v1';
export const OPFS_DIR = 'breath-coach-cues';

const TIME_EPS_MS = 1e-3;
const LATE_SKIP_MS = 80;

/** Runtime lead. Starts as the placeholder; measurement replaces it. */
let cueLeadMs = PLACEHOLDER_CUE_LEAD_MS;
let cueLeadMeasured = false;
let speechPlayerStartLatencyMs = PLACEHOLDER_SPEECH_PLAYER_START_LATENCY_MS;
let speechPlayerLatencyMeasured = false;
/** null = not yet overridden; true/false forces the webaudio vs fallback choice. */
let startWhenReliableOverride = null;

/**
 * Current lead time in ms. Placeholder until setMeasuredCueLeadMs().
 * @returns {number}
 */
export function getCueLeadMs() {
  return cueLeadMs;
}

/** @returns {boolean} */
export function isCueLeadMeasured() {
  return cueLeadMeasured;
}

/**
 * Record a glasses-measured lead. Until this is called, scheduling uses
 * PLACEHOLDER_CUE_LEAD_MS and the lead stays UNVERIFIED.
 * @param {number} ms
 */
export function setMeasuredCueLeadMs(ms) {
  if (!Number.isFinite(ms) || ms < 0) {
    throw new Error('measured cue lead must be a non-negative finite number');
  }
  cueLeadMs = ms;
  cueLeadMeasured = true;
}

/**
 * Restore the placeholder lead. Used by tests and if a measurement is discarded.
 */
export function resetCueLeadToPlaceholder() {
  cueLeadMs = PLACEHOLDER_CUE_LEAD_MS;
  cueLeadMeasured = false;
}

/** @returns {number} */
export function getSpeechPlayerStartLatencyMs() {
  return speechPlayerStartLatencyMs;
}

/** @returns {boolean} */
export function isSpeechPlayerLatencyMeasured() {
  return speechPlayerLatencyMeasured;
}

/**
 * Record SpeechAudioPlayer.play() start latency measured on glasses.
 * @param {number} ms
 */
export function setMeasuredSpeechPlayerStartLatencyMs(ms) {
  if (!Number.isFinite(ms) || ms < 0) {
    throw new Error('measured start latency must be a non-negative finite number');
  }
  speechPlayerStartLatencyMs = ms;
  speechPlayerLatencyMeasured = true;
}

export function resetSpeechPlayerLatencyToPlaceholder() {
  speechPlayerStartLatencyMs = PLACEHOLDER_SPEECH_PLAYER_START_LATENCY_MS;
  speechPlayerLatencyMeasured = false;
}

/**
 * After a device check, mark whether AudioBufferSourceNode.start(when) is
 * accurate enough for cadence cues. null restores feature-detect default.
 * @param {boolean | null} reliable
 */
export function setStartWhenReliable(reliable) {
  startWhenReliableOverride = reliable == null ? null : Boolean(reliable);
}

/** @returns {boolean | null} */
export function getStartWhenReliableOverride() {
  return startWhenReliableOverride;
}

/**
 * Feature-detect synthesize, start(when), decode, and SpeechAudioPlayer.
 * Presence is not accuracy. Does not call speak().
 *
 * @param {any} [globalObj]
 * @returns {{
 *   synthesize: boolean,
 *   SpeechAudioPlayer: boolean,
 *   SpeechSynthesisUtterance: boolean,
 *   startWhen: boolean,
 *   decodeAudioData: boolean,
 *   AudioContext: boolean,
 *   opfs: boolean,
 *   speak: boolean,
 * }}
 */
export function detectCueFeatures(globalObj = globalThis) {
  const g = globalObj || {};
  const synth = g.speechSynthesis;
  const Ctor = g.AudioContext || g.webkitAudioContext || null;
  const hasCtor = typeof Ctor === 'function';
  const proto = hasCtor ? Ctor.prototype || {} : {};
  const sourceProto = (g.AudioBufferSourceNode && g.AudioBufferSourceNode.prototype) || {};
  const storage = g.navigator && g.navigator.storage;
  return {
    synthesize: typeof synth?.synthesize === 'function',
    SpeechAudioPlayer: typeof g.SpeechAudioPlayer === 'function',
    SpeechSynthesisUtterance: typeof g.SpeechSynthesisUtterance === 'function',
    startWhen:
      typeof sourceProto.start === 'function' || typeof proto.createBufferSource === 'function',
    decodeAudioData: typeof proto.decodeAudioData === 'function',
    AudioContext: hasCtor,
    opfs: typeof storage?.getDirectory === 'function',
    speak: typeof synth?.speak === 'function',
  };
}

/**
 * Fallback order from the brief:
 * 1. synthesize + decode + start(when) on the audio clock
 * 2. if start(when) is missing or marked unreliable: timed SpeechAudioPlayer.play()
 * 3. if synthesize is missing: no voice (swell + visuals still run)
 *
 * Cached decoded audio can still take the webaudio path without synthesize.
 *
 * @param {ReturnType<typeof detectCueFeatures>} features
 * @param {{
 *   startWhenReliable?: boolean | null,
 *   hasCachedAudio?: boolean,
 *   liveDecode?: boolean,
 *   liveStartWhen?: boolean,
 * }} [opts]
 * @returns {'webaudio' | 'speech-player' | 'none'}
 */
export function selectCuePlaybackPath(features, opts = {}) {
  const f = features || detectCueFeatures({});
  const startWhen =
    opts.liveStartWhen != null ? Boolean(opts.liveStartWhen) : Boolean(f.startWhen);
  const decode =
    opts.liveDecode != null ? Boolean(opts.liveDecode) : Boolean(f.decodeAudioData);
  const override =
    opts.startWhenReliable !== undefined
      ? opts.startWhenReliable
      : startWhenReliableOverride;
  // Presence of start(when) is not a glasses measurement. Until
  // setStartWhenReliable(true), play synthesize() tasks through
  // SpeechAudioPlayer / AudioPlayer, the documented speech output path.
  const startWhenOk = startWhen && override === true;
  const canRenderOrCache = Boolean(f.synthesize) || Boolean(opts.hasCachedAudio);
  const utteranceOk = f.SpeechSynthesisUtterance !== false;

  if (canRenderOrCache && decode && startWhenOk && f.AudioContext !== false) {
    return 'webaudio';
  }
  if (f.synthesize && f.SpeechAudioPlayer && utteranceOk) {
    return 'speech-player';
  }
  // Cached bytes and no TTS: Web Audio is the remaining playback path.
  if (opts.hasCachedAudio && decode && startWhen && f.AudioContext !== false) {
    return 'webaudio';
  }
  return 'none';
}

/**
 * A decode that resolves is not enough. Empty or zero-length buffers stay silent
 * on the webaudio path and must fall back.
 * @param {any} buffer
 */
export function isPlayableCueBuffer(buffer) {
  if (!buffer) return false;
  if (Number.isFinite(buffer.duration) && !(buffer.duration > 0)) return false;
  if (Number.isFinite(buffer.length) && !(buffer.length > 0)) return false;
  return true;
}

/**
 * 1-based cycle number from timeline cycleIndex.
 * @param {number} cycleIndex
 */
export function cycleNumber(cycleIndex) {
  return (Number(cycleIndex) || 0) + 1;
}

/**
 * Thinning stage for a timeline cycle.
 * Count cycles off the timeline (cycleIndex), never off wall-clock guesses.
 *
 * @param {number} cycleIndex
 * @returns {'full' | 'periodic' | 'changes-only'}
 */
export function thinningStage(cycleIndex) {
  const n = cycleNumber(cycleIndex);
  if (n <= FULL_CUE_CYCLES) return 'full';
  if (n <= CHANGES_ONLY_AFTER_CYCLES) return 'periodic';
  return 'changes-only';
}

/**
 * Whether cadence boundary words speak on this cycle (ignoring change cues).
 * @param {number} cycleIndex
 */
export function cycleSpeaksCadence(cycleIndex) {
  const stage = thinningStage(cycleIndex);
  if (stage === 'full') return true;
  if (stage === 'periodic') {
    return cycleNumber(cycleIndex) % PERIODIC_CUE_EVERY === 0;
  }
  return false;
}

/**
 * Cadence cue id for a breath phase, or null.
 * Adaptive cycles omit holds; box holds speak "Hold" because the swell is silent.
 * @param {string} phase
 */
export function cadenceCueForPhase(phase) {
  if (phase === BreathPhase.INHALE) return CueId.BREATHE_IN;
  if (phase === BreathPhase.HOLD_IN || phase === BreathPhase.HOLD_OUT) return CueId.HOLD;
  if (phase === BreathPhase.EXHALE) return CueId.BREATHE_OUT;
  return null;
}

function previousInhaleRate(segments, inhaleStart) {
  let prev = null;
  for (const seg of segments) {
    if (!seg || seg.phase !== BreathPhase.INHALE) continue;
    if (seg.start >= inhaleStart - TIME_EPS_MS) break;
    prev = seg;
  }
  return prev ? prev.rateBpm : null;
}

/**
 * Plan voice cues whose play time (boundary minus lead) falls in [fromMs, untilMs].
 * Pure: Node tests run this without TTS or Web Audio.
 *
 * @param {{
 *   segments: { phase: string, start: number, end: number, cycleIndex: number, rateBpm: number }[],
 *   fromMs: number,
 *   untilMs: number,
 *   leadMs?: number,
 *   sessionPhase?: string,
 *   protocolRounds?: number | null,
 *   cooldownStartedAt?: number | null,
 * }} opts
 * @returns {{
 *   key: string,
 *   cueId: string,
 *   text: string,
 *   cycleIndex: number,
 *   boundaryMs: number,
 *   playAtMs: number,
 *   kind: 'cadence' | 'change',
 *   phase: string | null,
 * }[]}
 */
export function planCueEvents(opts) {
  const segments = Array.isArray(opts?.segments) ? opts.segments : [];
  const fromMs = opts?.fromMs;
  const untilMs = opts?.untilMs;
  const leadMs = Number.isFinite(opts?.leadMs) ? opts.leadMs : getCueLeadMs();
  if (!Number.isFinite(fromMs) || !Number.isFinite(untilMs)) return [];

  const out = [];
  const sessionPhase = opts.sessionPhase || 'PACED';
  const rounds =
    opts.protocolRounds != null && Number.isFinite(opts.protocolRounds)
      ? opts.protocolRounds
      : null;

  const push = (partial) => {
    const playAtMs = partial.boundaryMs - leadMs;
    // Window on the phase boundary so a lead that starts before t=0 still
    // schedules; playback clamps a past playAt to now.
    if (partial.boundaryMs < fromMs - TIME_EPS_MS) return;
    if (partial.boundaryMs >= untilMs - TIME_EPS_MS) return;
    out.push({
      key: `${partial.cueId}:${partial.boundaryMs}:${partial.cycleIndex}:${partial.kind}`,
      text: CUE_TEXTS[partial.cueId],
      playAtMs,
      ...partial,
    });
  };

  if (
    sessionPhase === 'COOLDOWN' &&
    opts.cooldownStartedAt != null &&
    Number.isFinite(opts.cooldownStartedAt)
  ) {
    push({
      cueId: CueId.SETTLE,
      cycleIndex: -1,
      boundaryMs: opts.cooldownStartedAt,
      kind: 'change',
      phase: null,
    });
  }

  for (const seg of segments) {
    if (!seg || !(seg.end > seg.start)) continue;
    const cycleIndex = seg.cycleIndex;
    const speakCadence = cycleSpeaksCadence(cycleIndex);
    const cadenceId = cadenceCueForPhase(seg.phase);

    if (seg.phase === BreathPhase.INHALE) {
      const prevRate = previousInhaleRate(segments, seg.start);
      const slower =
        prevRate != null &&
        Number.isFinite(prevRate) &&
        Number.isFinite(seg.rateBpm) &&
        seg.rateBpm < prevRate - 1e-9;
      const lastRound = rounds != null && cycleIndex === rounds - 1;
      const paceChanged =
        prevRate != null &&
        Number.isFinite(prevRate) &&
        Number.isFinite(seg.rateBpm) &&
        Math.abs(seg.rateBpm - prevRate) > 1e-9;

      if (slower) {
        const slowerTextMs = estimateCueDurationMs(CUE_TEXTS[CueId.SLOWER]);
        push({
          cueId: CueId.SLOWER,
          cycleIndex,
          boundaryMs: seg.start - slowerTextMs,
          kind: 'change',
          phase: seg.phase,
        });
      }
      if (lastRound) {
        const lastTextMs = estimateCueDurationMs(CUE_TEXTS[CueId.LAST_ROUND]);
        const extra = slower ? lastTextMs + estimateCueDurationMs(CUE_TEXTS[CueId.SLOWER]) : lastTextMs;
        push({
          cueId: CueId.LAST_ROUND,
          cycleIndex,
          boundaryMs: seg.start - (slower ? extra - lastTextMs : 0),
          kind: 'change',
          phase: seg.phase,
        });
      }

      // Changes-only still speaks cadence on a pace-change cycle so the new
      // rate is audible; otherwise only the change phrases above.
      const cadenceOnChange = thinningStage(cycleIndex) === 'changes-only' && paceChanged;
      if ((speakCadence || cadenceOnChange) && cadenceId) {
        push({
          cueId: cadenceId,
          cycleIndex,
          boundaryMs: seg.start,
          kind: 'cadence',
          phase: seg.phase,
        });
      }
      continue;
    }

    if (speakCadence && cadenceId) {
      push({
        cueId: cadenceId,
        cycleIndex,
        boundaryMs: seg.start,
        kind: 'cadence',
        phase: seg.phase,
      });
    }
  }

  out.sort((a, b) => a.playAtMs - b.playAtMs || a.boundaryMs - b.boundaryMs);
  return out;
}

/**
 * Rough spoken duration for stacking change cues. Not a device measurement.
 * @param {string} text
 */
export function estimateCueDurationMs(text) {
  const chars = String(text || '').length;
  return Math.min(2500, Math.max(400, Math.ceil(chars / 14) * 1000));
}

function concatBytes(chunks) {
  let total = 0;
  for (const c of chunks) total += c.byteLength || c.length || 0;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    const u8 = c instanceof Uint8Array ? c : new Uint8Array(c);
    out.set(u8, offset);
    offset += u8.byteLength;
  }
  return out;
}

function bytesToBase64(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(u8).toString('base64');
  }
  let bin = '';
  for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
  return btoa(bin);
}

function base64ToBytes(b64) {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(String(b64), 'base64'));
  }
  const bin = atob(String(b64));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function cacheStorageKey(cueId, voiceId = CUE_VOICE_ID) {
  return `${CACHE_PREFIX}:${voiceId}:${cueId}`;
}

/**
 * Read / write cue bytes. Prefers OPFS, then Storage (localStorage / memory).
 * Failures are non-fatal: later sessions just synthesize again.
 */
export function createCueCache(opts = {}) {
  const globalObj = opts.global || globalThis;
  const storage = opts.storage || createStorageAdapter(opts.storageOverride);
  const memory = new Map();

  async function opfsDir() {
    try {
      const getDirectory = globalObj?.navigator?.storage?.getDirectory;
      if (typeof getDirectory !== 'function') return null;
      const root = await getDirectory.call(globalObj.navigator.storage);
      if (!root || typeof root.getDirectoryHandle !== 'function') return null;
      return await root.getDirectoryHandle(OPFS_DIR, { create: true });
    } catch {
      return null;
    }
  }

  return {
    /**
     * @param {string} cueId
     * @returns {Promise<{ bytes: Uint8Array, format: string } | null>}
     */
    async get(cueId) {
      if (memory.has(cueId)) return memory.get(cueId);
      try {
        const dir = await opfsDir();
        if (dir && typeof dir.getFileHandle === 'function') {
          const handle = await dir.getFileHandle(cacheStorageKey(cueId), { create: false });
          const file = await handle.getFile();
          const buf = await file.arrayBuffer();
          const rec = { bytes: new Uint8Array(buf), format: file.type || 'audio/mpeg' };
          memory.set(cueId, rec);
          return rec;
        }
      } catch {
        /* miss */
      }
      try {
        const raw = storage.getItem(cacheStorageKey(cueId));
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed?.b64) return null;
        const rec = { bytes: base64ToBytes(parsed.b64), format: parsed.format || 'audio/mpeg' };
        memory.set(cueId, rec);
        return rec;
      } catch {
        return null;
      }
    },

    /**
     * @param {string} cueId
     * @param {Uint8Array} bytes
     * @param {string} [format]
     */
    async set(cueId, bytes, format = 'audio/mpeg') {
      const rec = { bytes, format };
      memory.set(cueId, rec);
      try {
        const dir = await opfsDir();
        if (dir && typeof dir.getFileHandle === 'function') {
          const handle = await dir.getFileHandle(cacheStorageKey(cueId), { create: true });
          if (typeof handle.createWritable === 'function') {
            const writable = await handle.createWritable();
            await writable.write(bytes);
            await writable.close();
            return;
          }
        }
      } catch {
        /* fall through to Storage */
      }
      try {
        storage.setItem(
          cacheStorageKey(cueId),
          JSON.stringify({ b64: bytesToBase64(bytes), format }),
        );
      } catch {
        /* memory still holds the clip this session */
      }
    },
  };
}

/** Cap wait for synthesize() completion so prepare cannot hang on `finished`. */
export const SYNTH_FINISH_TIMEOUT_MS = 8000;

/** Cap CueBank.prepare() so a stuck render cannot leave `ready` false forever. */
export const CUE_PREPARE_TIMEOUT_MS = 12000;

const armedChunkTasks = new WeakSet();

function chunkAudio(ev) {
  return ev?.audio || ev?.data?.audio || null;
}

/**
 * Subscribe to task audio before any await. Safe to call more than once.
 * @param {any} task
 * @param {(ev: any) => void} onChunk
 */
export function armCueTaskChunkCapture(task, onChunk) {
  if (!task || typeof task !== 'object' || typeof onChunk !== 'function') return;
  if (armedChunkTasks.has(task)) return;
  armedChunkTasks.add(task);
  try {
    if (typeof task.addEventListener === 'function') {
      task.addEventListener('chunk', onChunk);
    }
  } catch {
    /* ignore */
  }
  try {
    const prev = task.onchunk;
    task.onchunk = (ev) => {
      onChunk(ev);
      if (typeof prev === 'function') prev(ev);
    };
  } catch {
    /* ignore */
  }
}

function harvestBufferedTaskAudio(task, chunks) {
  if (!task || chunks.length) return;
  const buffered = task.chunks || task.audioChunks || task.audio;
  if (!buffered) return;
  if (Array.isArray(buffered)) {
    for (const item of buffered) {
      const audio = chunkAudio(item) || item;
      if (audio) chunks.push(audio);
    }
    return;
  }
  chunks.push(buffered);
}

function waitTaskFinished(task, timeoutMs = SYNTH_FINISH_TIMEOUT_MS) {
  if (!task) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    let timer = null;
    const finish = () => {
      if (done) return;
      done = true;
      if (timer != null) clearTimeout(timer);
      resolve(task);
    };
    if (task.finished && typeof task.finished.then === 'function') {
      task.finished.then(finish, finish);
    }
    try {
      if (typeof task.addEventListener === 'function') {
        task.addEventListener('end', finish);
        task.addEventListener('error', finish);
        task.addEventListener('abort', finish);
      }
    } catch {
      /* ignore */
    }
    if (typeof task.onend !== 'undefined') task.onend = finish;
    timer = setTimeout(finish, timeoutMs);
  });
}

/**
 * Resolve synthesize() and arm chunk capture in the same turn the task appears.
 * @param {any} synthResult
 * @param {(ev: any) => void} onChunk
 * @returns {Promise<any>}
 */
function resolveArmedSynthesisTask(synthResult, onChunk) {
  if (synthResult && typeof synthResult.then === 'function') {
    return new Promise((resolve, reject) => {
      synthResult.then((task) => {
        armCueTaskChunkCapture(task, onChunk);
        resolve(task);
      }, reject);
    });
  }
  armCueTaskChunkCapture(synthResult, onChunk);
  return Promise.resolve(synthResult);
}

/**
 * Collect synthesize() audio chunks. Never calls speak().
 * Arms chunk listeners as soon as the task exists, before waiting for audio.
 *
 * @param {any} globalObj
 * @param {string} text
 * @param {string} [voiceId]
 * @returns {Promise<{ bytes: Uint8Array, format: string, task: any } | null>}
 */
export async function synthesizeCueBytes(globalObj, text, voiceId = CUE_VOICE_ID) {
  const g = globalObj || globalThis;
  if (typeof g.speechSynthesis?.synthesize !== 'function') return null;
  if (typeof g.SpeechSynthesisUtterance !== 'function') return null;
  const utterance = new g.SpeechSynthesisUtterance(String(text || ''));
  try {
    utterance.voice = voiceId;
  } catch {
    /* voice assignment is best-effort */
  }
  const chunks = [];
  const onChunk = (ev) => {
    const audio = chunkAudio(ev);
    if (audio) chunks.push(audio);
  };
  // Kick off synthesis, then arm capture in the fulfillment turn — do not
  // await anything between the task appearing and the chunk subscription.
  const started = g.speechSynthesis.synthesize(utterance, {
    subtitles: 'word',
    audio: { preferredFormat: 'mp3' },
  });
  if (started && typeof started.then !== 'function') {
    armCueTaskChunkCapture(started, onChunk);
  }
  const task = await resolveArmedSynthesisTask(started, onChunk);
  await waitTaskFinished(task);
  // Chunks can land on the same turn as `finished`; yield once before concat.
  await new Promise((resolve) => setTimeout(resolve, 0));
  harvestBufferedTaskAudio(task, chunks);
  const audioConfig = task?.audioConfig || null;
  const format = audioConfig?.format || audioConfig?.mimeType || 'mp3';
  if (!chunks.length) {
    console.warn(`Cue synthesize captured no audio chunks for "${String(text || '')}".`);
  }
  return { bytes: concatBytes(chunks), format: String(format), audioConfig, task };
}

/**
 * Start a synthesize() task and play it immediately through SpeechAudioPlayer.
 * Official AIUI samples attach the player and call play() before task.finished.
 * A task that already completed during prepare is not reused.
 *
 * @param {any} globalObj
 * @param {string} text
 * @param {string} [voiceId]
 * @returns {Promise<{ task: any, player: any } | null>}
 */
export async function startLiveSpeechCue(globalObj, text, voiceId = CUE_VOICE_ID) {
  const g = globalObj || globalThis;
  if (typeof g.speechSynthesis?.synthesize !== 'function') return null;
  if (typeof g.SpeechSynthesisUtterance !== 'function') return null;
  if (typeof g.SpeechAudioPlayer !== 'function') return null;
  const utterance = new g.SpeechSynthesisUtterance(String(text || ''));
  try {
    utterance.voice = voiceId;
  } catch {
    /* voice assignment is best-effort */
  }
  const started = g.speechSynthesis.synthesize(utterance, {
    subtitles: 'word',
    audio: { preferredFormat: 'mp3' },
  });
  const task = started && typeof started.then === 'function' ? await started : started;
  if (!task) return null;
  const player = new g.SpeechAudioPlayer(task, { trackMode: 'hidden' });
  try {
    if (player?.audioPlayer && typeof player.audioPlayer.volume === 'number') {
      player.audioPlayer.volume = 1;
    }
  } catch {
    /* volume assignment is best-effort */
  }
  player.play();
  return { task, player };
}

/**
 * True when synthesize() actually produced PCM rather than encoded audio.
 * `preferredFormat: 'mp3'` is only a hint; `decodeAudioData` wants encoded bytes.
 * @param {unknown} format
 * @param {{ sampleFormat?: string, mimeType?: string } | null} [audioConfig]
 */
export function isPcmCueFormat(format, audioConfig = null) {
  const tokens = [format, audioConfig?.sampleFormat, audioConfig?.mimeType]
    .filter(Boolean)
    .map((v) => String(v).toLowerCase());
  return tokens.some(
    (v) =>
      v === 'pcm' ||
      v === 'raw' ||
      v.includes('pcm') ||
      v.includes('l16') ||
      v === 's16' ||
      v === 's16le' ||
      v.includes('float32') ||
      v.includes('f32'),
  );
}

/**
 * Build an AudioBuffer from PCM cue bytes. Returns null if the context cannot.
 * @param {any} ctx
 * @param {Uint8Array} bytes
 * @param {{ sampleRate?: number, channels?: number, sampleFormat?: string, format?: string } | null} [audioConfig]
 */
export function pcmBytesToAudioBuffer(ctx, bytes, audioConfig = null) {
  if (!ctx || typeof ctx.createBuffer !== 'function' || !bytes?.byteLength) return null;
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const channels = audioConfig?.channels === 2 ? 2 : 1;
  const sampleRate =
    Number(audioConfig?.sampleRate) > 0 ? Number(audioConfig.sampleRate) : ctx.sampleRate || 16000;
  const sampleFormat = String(audioConfig?.sampleFormat || audioConfig?.format || 's16').toLowerCase();
  const floatSamples = sampleFormat.includes('f32') || sampleFormat.includes('float');
  const bytesPerSample = floatSamples ? 4 : 2;
  const frameCount = Math.floor(u8.byteLength / (bytesPerSample * channels));
  if (!(frameCount > 0)) return null;
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  try {
    const buffer = ctx.createBuffer(channels, frameCount, sampleRate);
    for (let ch = 0; ch < channels; ch++) {
      const channel = new Float32Array(frameCount);
      for (let i = 0; i < frameCount; i++) {
        const offset = (i * channels + ch) * bytesPerSample;
        channel[i] = floatSamples ? view.getFloat32(offset, true) : view.getInt16(offset, true) / 32768;
      }
      if (typeof buffer.copyToChannel === 'function') {
        buffer.copyToChannel(channel, ch);
      } else if (typeof buffer.getChannelData === 'function') {
        buffer.getChannelData(ch).set(channel);
      } else {
        return null;
      }
    }
    return buffer;
  } catch {
    return null;
  }
}

function decodeAudioData(ctx, arrayBuffer) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const ok = (buf) => {
      if (settled) return;
      settled = true;
      resolve(buf);
    };
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    try {
      const ret = ctx.decodeAudioData(arrayBuffer, ok, fail);
      if (ret && typeof ret.then === 'function') ret.then(ok, fail);
    } catch (err) {
      fail(err);
    }
  });
}

/**
 * Session-facing cue bank: prepare, thin, schedule, fall back.
 */
export class CueBank {
  /**
   * @param {{
   *   engine?: any,
   *   global?: any,
   *   cache?: ReturnType<typeof createCueCache>,
   *   storage?: any,
   *   schedule?: (fn: () => void, ms: number) => any,
   *   clearSchedule?: (id: any) => void,
   *   now?: () => number,
   * }} [opts]
   */
  constructor(opts = {}) {
    this.engine = opts.engine || null;
    this._global = opts.global || globalThis;
    this._cache = opts.cache || createCueCache({ global: this._global, storage: opts.storage });
    this._schedule = opts.schedule || ((fn, ms) => setTimeout(fn, ms));
    this._clearSchedule = opts.clearSchedule || ((id) => clearTimeout(id));
    this._clockNow = typeof opts.now === 'function' ? opts.now : null;

    this.features = detectCueFeatures(this._global);
    this.path = 'none';
    this.ready = false;
    this.warning = null;
    /** @type {Map<string, { bytes: Uint8Array, format: string, audioConfig: any, buffer: any, durationMs: number, task: any }>} */
    this.clips = new Map();
    this._timeline = null;
    this._orch = null;
    this._scheduledKeys = new Set();
    this._windowKey = '';
    this._voiceSources = [];
    this._playerTimers = [];
    this._players = [];
    this._closed = false;
    this.scheduled = [];
    this._preparePromise = null;
    this._prepareTimer = null;
    this._voiceOn = opts.voiceOn !== false;
    this._sync = opts.syncReadout || null;
    this._pendingStarts = [];
  }

  status() {
    return {
      path: this.path,
      ready: this.ready,
      warning: this.warning,
      leadMs: getCueLeadMs(),
      leadMeasured: isCueLeadMeasured(),
      leadStatus: isCueLeadMeasured() ? 'measured' : 'PLACEHOLDER UNVERIFIED',
      startLatencyMs: getSpeechPlayerStartLatencyMs(),
      startLatencyMeasured: isSpeechPlayerLatencyMeasured(),
      features: this.features,
      voiceOn: this._voiceOn,
    };
  }

  /**
   * Session voice mute. Future cues are not scheduled; swell continues.
   * @param {boolean} on
   */
  setVoiceEnabled(on) {
    this._voiceOn = Boolean(on);
    if (!this._voiceOn && this._clockNow) {
      this._cancelFuture(this._clockNow());
      this._scheduledKeys = new Set();
      this._windowKey = '';
    }
    return this._voiceOn;
  }

  attachSyncReadout(readout) {
    this._sync = readout || null;
  }

  /**
   * Load cache, synthesize missing cues, decode when the webaudio path is open.
   * Failures drop to the next fallback; they do not throw into the session.
   */
  async prepare() {
    if (this._preparePromise) return this._preparePromise;
    this._preparePromise = this._prepareWithGuard();
    return this._preparePromise;
  }

  /**
   * Session boot can stop waiting before prepare finishes. Log that, and keep
   * the in-flight prepare running so a later tick can still speak.
   */
  notePrepareIncomplete(reason = 'session continued before cue prepare finished') {
    if (this.ready) return this.status();
    this.warning = `Cue preparation did not complete (${reason}). Swell and visuals continue.`;
    console.warn(this.warning);
    return this.status();
  }

  async _prepareWithGuard() {
    const timeoutMs = CUE_PREPARE_TIMEOUT_MS;
    let timedOut = false;
    const timeout = new Promise((resolve) => {
      this._prepareTimer = setTimeout(() => {
        timedOut = true;
        resolve('timeout');
      }, timeoutMs);
    });
    try {
      const winner = await Promise.race([
        this._prepareInner().then(() => 'ok'),
        timeout,
      ]);
      if (winner === 'timeout' || timedOut) {
        if (!this.ready) {
          this.notePrepareIncomplete(`prepare exceeded ${timeoutMs} ms`);
          this.path = selectCuePlaybackPath(this.features, {
            startWhenReliable: false,
            hasCachedAudio: false,
          });
          this.ready = true;
        }
      }
    } finally {
      if (this._prepareTimer != null) {
        clearTimeout(this._prepareTimer);
        this._prepareTimer = null;
      }
    }
    return this.status();
  }

  async _prepareInner() {
    this.features = detectCueFeatures(this._global);
    const live = this.engine?.features || {};
    let cachedCount = 0;
    for (const id of ALL_CUE_IDS) {
      const hit = await this._cache.get(id);
      if (hit?.bytes?.byteLength) {
        cachedCount += 1;
        this.clips.set(id, {
          bytes: hit.bytes,
          format: hit.format,
          audioConfig: { format: hit.format },
          buffer: null,
          durationMs: estimateCueDurationMs(CUE_TEXTS[id]),
          task: null,
        });
      }
    }

    this.path = selectCuePlaybackPath(this.features, {
      hasCachedAudio: cachedCount === ALL_CUE_IDS.length,
      liveDecode: live.decodeAudioData,
      liveStartWhen: live.startWhen,
    });

    if (this.path === 'none') {
      this.ready = true;
      this.warning =
        'Voice cues unavailable (synthesize / SpeechAudioPlayer missing). Swell and visuals continue.';
      return this.status();
    }

    if (this.features.synthesize) {
      for (const id of ALL_CUE_IDS) {
        if (this.clips.get(id)?.bytes?.byteLength) continue;
        try {
          const rendered = await synthesizeCueBytes(this._global, CUE_TEXTS[id], CUE_VOICE_ID);
          if (rendered?.bytes?.byteLength) {
            this.clips.set(id, {
              bytes: rendered.bytes,
              format: rendered.format,
              audioConfig: rendered.audioConfig || { format: rendered.format },
              buffer: null,
              durationMs: estimateCueDurationMs(CUE_TEXTS[id]),
              task: rendered.task,
            });
            await this._cache.set(id, rendered.bytes, rendered.format);
          } else if (rendered?.task) {
            this.clips.set(id, {
              bytes: new Uint8Array(0),
              format: rendered.format,
              audioConfig: rendered.audioConfig || { format: rendered.format },
              buffer: null,
              durationMs: estimateCueDurationMs(CUE_TEXTS[id]),
              task: rendered.task,
            });
          }
        } catch (err) {
          this.warning = `Cue synthesize failed (${String(err?.message || err)}).`;
        }
      }
    }

    const ctx = this.engine?.ctx;
    const decodeOk =
      this.path === 'webaudio' && ctx && typeof ctx.decodeAudioData === 'function';
    if (decodeOk) {
      for (const id of ALL_CUE_IDS) {
        const clip = this.clips.get(id);
        if (!clip?.bytes?.byteLength) continue;
        try {
          let buffer = null;
          if (isPcmCueFormat(clip.format, clip.audioConfig)) {
            buffer = pcmBytesToAudioBuffer(ctx, clip.bytes, {
              ...(clip.audioConfig || {}),
              format: clip.format,
            });
          }
          if (!buffer && typeof ctx.decodeAudioData === 'function') {
            const copy = clip.bytes.buffer.slice(
              clip.bytes.byteOffset,
              clip.bytes.byteOffset + clip.bytes.byteLength,
            );
            buffer = await decodeAudioData(ctx, copy);
          }
          clip.buffer = isPlayableCueBuffer(buffer) ? buffer : null;
          if (clip.buffer?.duration) clip.durationMs = clip.buffer.duration * 1000;
        } catch {
          clip.buffer = null;
        }
      }
      const decoded = ALL_CUE_IDS.every((id) => isPlayableCueBuffer(this.clips.get(id)?.buffer));
      if (!decoded) {
        this.path = selectCuePlaybackPath(this.features, {
          startWhenReliable: false,
          hasCachedAudio: false,
        });
        if (this.path === 'none') {
          this.warning =
            'Cue decode failed and SpeechAudioPlayer fallback is missing. Swell and visuals continue.';
        } else {
          this.warning =
            'Cue decode or start(when) path failed; using timed SpeechAudioPlayer.play(). Lead/latency UNVERIFIED.';
        }
      }
    } else if (this.path === 'webaudio') {
      this.path = selectCuePlaybackPath(this.features, { startWhenReliable: false });
    }

    if (this.path === 'speech-player') {
      this.warning =
        this.warning ||
        'start(when) unused; timed SpeechAudioPlayer.play() with PLACEHOLDER start latency (UNVERIFIED).';
    }

    this.ready = true;
    if (this.path !== 'none' && !isCueLeadMeasured()) {
      this.warning =
        this.warning ||
        `Cue lead ${getCueLeadMs()} ms is a PLACEHOLDER, not a glasses measurement (UNVERIFIED).`;
    }
    return this.status();
  }

  /**
   * @param {{ phase?: string, timeline?: any, protocol?: any, phaseStartedAt?: number } | null} orch
   * @param {() => number} clockNow
   */
  followSession(orch, clockNow) {
    if (typeof clockNow === 'function') this._clockNow = clockNow;
    this._orch = orch || null;
    const phase = orch?.phase;
    const timeline = orch?.timeline || null;
    if ((phase === 'PACED' || phase === 'COOLDOWN') && timeline) {
      this._timeline = timeline;
      this.tick();
    } else {
      this._timeline = null;
    }
  }

  tick() {
    if (this._closed || !this.ready || this.path === 'none') return;
    if (!this._timeline || !this._clockNow) return;
    this.observeStarts();
    if (!this._voiceOn) return;
    const nowMs = this._clockNow();
    const leadMs = getCueLeadMs();
    const lookahead = Math.max(this.engine?.lookaheadMs || 1500, leadMs + 800);
    this._timeline.ensureLookahead?.(nowMs + lookahead + leadMs);
    const segments = this._timeline.segments || [];
    const protocolRounds = this._orch?.protocol?.rounds ?? this._orch?.protocolRounds ?? null;
    const plan = planCueEvents({
      segments,
      fromMs: nowMs - LATE_SKIP_MS,
      untilMs: nowMs + lookahead + leadMs,
      leadMs,
      sessionPhase: this._orch?.phase,
      protocolRounds,
      cooldownStartedAt:
        this._orch?.phase === 'COOLDOWN' ? this._orch.phaseStartedAt : null,
    });
    const windowKey = plan.map((p) => p.key).join('|');
    if (windowKey !== this._windowKey) {
      this._cancelFuture(nowMs);
      this._scheduledKeys = new Set();
      this._windowKey = windowKey;
    }
    for (const ev of plan) {
      if (this._scheduledKeys.has(ev.key)) continue;
      if (ev.boundaryMs < nowMs - LATE_SKIP_MS) continue;
      this._scheduleEvent(ev, nowMs);
      this._scheduledKeys.add(ev.key);
    }
  }

  _scheduleEvent(ev, nowMs) {
    const clip = this.clips.get(ev.cueId);
    const durationMs = clip?.durationMs || estimateCueDurationMs(ev.text);
    this.engine?.scheduleMusicDuck?.({
      playAtMs: ev.playAtMs,
      durationMs,
      clockNow: this._clockNow,
    });
    this.scheduled.push({ ...ev, path: this.path, durationMs });
    this._sync?.noteScheduled?.({ ...ev, path: this.path });

    if (this.path === 'webaudio') {
      if (isPlayableCueBuffer(clip?.buffer)) {
        this._playWebAudio(ev, clip);
        return;
      }
      // A missing decoded buffer used to skip the cue with no fallback.
      this._playSpeechPlayer(ev, clip, nowMs);
      return;
    }
    if (this.path === 'speech-player') {
      this._playSpeechPlayer(ev, clip, nowMs);
    }
  }

  _playWebAudio(ev, clip) {
    const engine = this.engine;
    const ctx = engine?.ctx;
    if (!ctx || !clip?.buffer || typeof ctx.createBufferSource !== 'function') return;
    try {
      const src = ctx.createBufferSource();
      src.buffer = clip.buffer;
      const dest = engine.voiceBus || ctx.destination;
      src.connect(dest);
      const when = Math.max(ctx.currentTime, engine.audioTimeForClockMs(ev.playAtMs));
      src.start(when);
      this._voiceSources.push({ src, playAtMs: ev.playAtMs });
      this._pendingStarts.push({
        key: ev.key,
        path: 'webaudio',
        when,
        playAtMs: ev.playAtMs,
        recorded: false,
      });
    } catch (err) {
      this.warning = `Cue start(when) failed (${String(err?.message || err)}); swell continues.`;
    }
  }

  _playSpeechPlayer(ev, clip, nowMs) {
    const latency = getSpeechPlayerStartLatencyMs();
    const delay = Math.max(0, ev.playAtMs - nowMs - latency);
    const id = this._schedule(() => {
      this._startSpeechPlayer(ev, clip);
    }, delay);
    this._playerTimers.push({ id, playAtMs: ev.playAtMs });
    this._pendingStarts.push({
      key: ev.key,
      path: 'speech-player',
      playAtMs: ev.playAtMs,
      recorded: false,
    });
  }

  async _startSpeechPlayer(ev, clip) {
    if (this._closed) return;
    try {
      // Prepare waits for synthesize() to finish so bytes can be cached.
      // SpeechAudioPlayer must consume a live task: attach and play before
      // finished, matching the AIUI sample. Do not replay the prepare task.
      const live = await startLiveSpeechCue(this._global, ev.text, CUE_VOICE_ID);
      if (this._closed) {
        try {
          live?.player?.stop?.();
        } catch {
          /* ignore */
        }
        try {
          live?.player?.destroy?.();
        } catch {
          /* ignore */
        }
        return;
      }
      if (!live?.player) return;
      if (clip) clip.task = live.task;
      this._players.push(live.player);
      const startedAt = this._clockNow ? this._clockNow() : Date.now();
      const pending = this._pendingStarts.find((p) => p.key === ev.key && !p.recorded);
      if (pending) pending.playCalledAt = startedAt;
      else {
        this._pendingStarts.push({
          key: ev.key,
          path: 'speech-player',
          playAtMs: ev.playAtMs,
          playCalledAt: startedAt,
          recorded: false,
        });
      }
      this.observeStarts();
    } catch (err) {
      this.warning = `SpeechAudioPlayer fallback failed (${String(err?.message || err)}).`;
    }
  }

  /**
   * Record observed cue starts for the dev overlay. Analyser onset when
   * present; otherwise the audio clock crossing `when`, or SpeechAudioPlayer
   * play() time. These are software observations, not a glasses measurement.
   */
  observeStarts() {
    if (!this._clockNow) return;
    const nowMs = this._clockNow();
    const engine = this.engine;
    const ctx = engine?.ctx;
    const rms = engine?.readVoiceRms?.();
    const remain = [];
    for (const item of this._pendingStarts) {
      if (item.recorded) continue;
      let actual = null;
      let method = '';
      if (item.path === 'webaudio' && ctx && Number.isFinite(item.when)) {
        if (rms != null && rms > 0.012 && ctx.currentTime + 0.02 >= item.when) {
          actual = nowMs;
          method = 'onset';
        } else if (rms == null && ctx.currentTime >= item.when) {
          actual =
            typeof engine.clockMsForAudioTime === 'function'
              ? engine.clockMsForAudioTime(item.when)
              : nowMs;
          method = 'audio-clock';
        }
      } else if (item.path === 'speech-player' && item.playCalledAt != null) {
        actual = item.playCalledAt;
        method = 'play-call';
      }
      if (actual != null) {
        item.recorded = true;
        this._sync?.noteActualStart?.(item.key, actual, method);
      } else if (nowMs < item.playAtMs + 2500) {
        remain.push(item);
      } else {
        this._sync?.dropPending?.(item.key);
      }
    }
    this._pendingStarts = remain;
  }

  _cancelFuture(nowMs) {
    const keep = [];
    for (const item of this._voiceSources) {
      if (item.playAtMs >= nowMs - TIME_EPS_MS) {
        try {
          item.src.stop?.();
        } catch {
          /* ignore */
        }
      } else {
        keep.push(item);
      }
    }
    this._voiceSources = keep;
    const remain = [];
    for (const t of this._playerTimers) {
      if (t.playAtMs >= nowMs - TIME_EPS_MS) {
        this._clearSchedule(t.id);
      } else {
        remain.push(t);
      }
    }
    this._playerTimers = remain;
    const keepPending = [];
    for (const item of this._pendingStarts) {
      if (item.playAtMs >= nowMs - TIME_EPS_MS && !item.recorded) {
        this._sync?.dropPending?.(item.key);
      } else {
        keepPending.push(item);
      }
    }
    this._pendingStarts = keepPending;
    this.engine?.cancelFutureDucks?.(nowMs);
  }

  async close() {
    this._closed = true;
    this._timeline = null;
    for (const item of this._voiceSources) {
      try {
        item.src.stop?.();
      } catch {
        /* ignore */
      }
    }
    this._voiceSources = [];
    for (const t of this._playerTimers) this._clearSchedule(t.id);
    this._playerTimers = [];
    for (const p of this._players) {
      try {
        p.stop?.();
      } catch {
        /* ignore */
      }
      try {
        p.destroy?.();
      } catch {
        /* ignore */
      }
    }
    this._players = [];
    this._pendingStarts = [];
  }
}

/**
 * Debug overlay lines for the cue bank.
 * @param {ReturnType<CueBank['status']> | null | undefined} status
 * @returns {string[]}
 */
export function formatCueDebugLines(status) {
  if (!status) return ['cues: idle'];
  const leadTag = status.leadMeasured ? 'measured' : 'PLACEHOLDER UNVERIFIED';
  const lines = [
    `cues: ${status.path} · lead ${status.leadMs}ms ${leadTag}`,
    `synth ${status.features?.synthesize ? 'yes' : 'NO'} · start(when) ${
      status.features?.startWhen ? 'yes' : 'NO'
    } · SpeechAudioPlayer ${status.features?.SpeechAudioPlayer ? 'yes' : 'NO'}`,
  ];
  if (status.warning) lines.push(`WARN ${status.warning}`);
  return lines;
}

/**
 * @param {ConstructorParameters<typeof CueBank>[0]} [opts]
 */
export function createCueBank(opts = {}) {
  return new CueBank(opts);
}
