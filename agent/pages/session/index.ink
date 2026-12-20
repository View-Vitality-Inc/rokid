<script def>
{
  "navigationBarTitleText": "Session",
  "description": "Guided breathing session with animated pacer ring, live HR/HRV, and adaptive pacing. Wellness only."
}
</script>

<script setup>
import { MockHeartRateSource } from '../../lib/mock-heart-rate-source.js';
import { BleHeartRateSource } from '../../lib/ble-heart-rate-source.js';
import { SessionOrchestrator } from '../../lib/session-orchestrator.js';
import { SessionGraphModel } from '../../lib/session-timeseries.js';
import {
  DUAL_GRAPH_GAP,
  drawDualSessionGraphs,
  flushCanvas,
  getCanvasContext
} from '../../lib/session-graph-draw.js';
import { BOX_PROTOCOLS } from '../../lib/constants.js';
import {
  cosineEase,
  createBreathClock,
  formatBoxPhaseSeconds,
  labelForBreathPhase
} from '../../lib/breath-timeline.js';
import {
  configureSessionAudioSession,
  createAudioEngine,
  formatAudioDebugLines
} from '../../lib/audio-engine.js';
import {
  createCueBank,
  formatCueDebugLines
} from '../../lib/cue-bank.js';
import {
  formatMusicDebugLines,
  loadMusicChoice,
  normalizeMusicChoice
} from '../../lib/music-catalog.js';
import {
  EYES_CLOSED_OPACITY,
  ensureSessionPrefs,
  glyphForBreathPhase,
  loadSessionPrefs,
  saveSessionMusicChoice,
  saveSwellOn,
  saveVoiceOn,
  saveVolumes
} from '../../lib/session-prefs.js';
import {
  SESSION_SCREEN_H,
  SESSION_SCREEN_W,
  focusFitDiameter,
  focusFlowerRadius
} from '../../lib/session-focus.js';
import {
  createSyncReadout,
  formatSyncDebugLines
} from '../../lib/sync-readout.js';
import { createSpeechAdapter } from '../../adapters/speech-adapter.js';
import { createStorageAdapter } from '../../adapters/storage-adapter.js';
import { exitAgent } from '../../adapters/exit-agent.js';
import {
  extractKeyCode,
  formatSessionDebugLines,
  cycleSessionCtrlFocus,
  isTempleSwipeCode,
  templeSwipeDelta,
  TEMPLE_SWIPE_DEBOUNCE_MS
} from '../../lib/hardware-debug.js';

/** One stacked canvas (~85% of 480px): BPM + HRV (avoids multi-canvas miss). */
const GRAPH_W = 408;
/** Two ~42px bands + gap so Y-axis labels aren’t scrunched. */
const GRAPH_H = 42 + DUAL_GRAPH_GAP + 42;
const GRAPH_CANVAS_ID = 'sessionGraphs';
/** Stable redraw cadence — smooth scroll over true real-time. */
const GRAPH_TICK_MS = 100;

function fmtMs(ms) {
  if (ms == null || !Number.isFinite(ms)) return '--:--';
  const s = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return String(m) + ':' + String(r).padStart(2, '0');
}

/** Display helper — value is RMSSD ms; UI label is HRV. */
function fmtHrv(v) {
  return v == null || !Number.isFinite(v) ? '—' : String(Math.round(v));
}

const STOP_CONFIRM_WINDOW_MS = 3000;
const ENTER_DEBOUNCE_MS = 400;

export default {
  data: {
    sessionPhase: 'CONNECTING',
    phaseLabel: 'Connecting…',
    countdownText: '',
    showSkip: false,
    showCanvas: true,
    showError: false,
    errorText: '',
    ringLabel: '',
    hrText: '—',
    hrFreshness: 'connecting',
    hrvText: '—',
    trendText: '',
    rateText: '—',
    timingText: '',
    buttonLabel: 'STOP',
    stopArmed: false,
    stopHint: '',
    modeLabel: 'mock',
    isDemo: false,
    statusGlyph: '\u25CB',
    statusLabel: 'connecting',
    showDemo: false,
    showGraphs: true,
    graphsOn: true,
    graphsChip: 'Graphs',
    devOverlay: false,
    devText: '',
    voiceOn: true,
    voiceChip: 'Voice On',
    swellOn: true,
    swellChip: 'Swell On',
    musicChip: 'Music',
    eyesClosed: false,
    focusMode: false,
    ctrlFocus: '',
    showHud: true,
    eyesGlyph: '\u25CB',
    eyesOpacity: EYES_CLOSED_OPACITY
  },

  onLoad(query) {
    const app = getApp();
    const mode = app?.globalData?.sourceMode || 'mock';
    const scenario = app?.globalData?.mockScenario || 'responder';
    const bleDevice = app?.globalData?.bleDevice || null;
    if (app?.globalData) app.globalData.bleDevice = null;
    this._mode = mode;
    this._lastError = null;
    this._storage = createStorageAdapter();
    const prefs = ensureSessionPrefs(this._storage);
    const storedMusic = prefs.musicChoice || loadMusicChoice(this._storage);
    const queryMusic = query && query.music ? normalizeMusicChoice(query.music) : '';
    this._musicChoice = queryMusic || storedMusic;
    if (queryMusic) saveSessionMusicChoice(queryMusic, this._storage);
    this._voiceOn = prefs.voiceOn;
    this._swellOn = prefs.swellOn;
    this._graphsOn = true;
    this._volumes = saveVolumes(prefs.volumes, this._storage);
    this._lastMusicBed = prefs.lastMusicBed;
    this._syncReadout = createSyncReadout();
    this.setData({
      voiceOn: this._voiceOn,
      voiceChip: this._voiceOn ? 'Voice On' : 'Voice Off',
      swellOn: this._swellOn,
      swellChip: this._swellOn ? 'Swell On' : 'Swell Off',
      musicChip: this._musicChoice === 'none' ? 'Music Off' : 'Music'
    });
    this._bootAudio();
    this._rafId = null;
    this._graphTimer = null;
    this._graphs = new SessionGraphModel();
    this._stopConfirmTimer = null;
    this._lastEnterAt = 0;

    // Parse optional box-breathing protocol + rounds from route params
    let protocolOpts = null;
    let protocolId = '';
    if (query && query.protocol) {
      const proto = BOX_PROTOCOLS.find(function (p) { return p.id === query.protocol; });
      if (proto) {
        const rounds = parseInt(query.rounds, 10);
        const safeRounds = Number.isFinite(rounds) && rounds > 0 ? rounds : 3;
        protocolId = proto.id;
        protocolOpts = {
          id: proto.id,
          inhaleS: proto.inhaleS,
          holdInS: proto.holdInS,
          exhaleS: proto.exhaleS,
          holdOutS: proto.holdOutS,
          rounds: safeRounds
        };
      }
    }
    this._protocolId = protocolId;
    this._protocolOpts = protocolOpts;
    configureSessionAudioSession();
    this._initSource(mode, scenario, bleDevice);
  },

  _initSource(mode, scenario, bleDevice) {
    const now = () => this._breathClock.now();
    const source =
      mode === 'ble'
        ? new BleHeartRateSource({ device: bleDevice, allowPicker: false, now })
        : new MockHeartRateSource({ scenario, now });
    this._source = source;
    const self = this;
    const orchOpts = {
      source,
      now,
      onUpdate(snap) {
        self._applySnap(snap);
      }
    };
    if (this._protocolOpts) {
      orchOpts.protocol = this._protocolOpts;
    }
    this._orch = new SessionOrchestrator(orchOpts);
    this._speech = createSpeechAdapter({
      onCommand: (cmd) => self._onVoiceCmd(cmd)
    });
    this._speech.start();
    this.setData({
      modeLabel: mode,
      isDemo: mode === 'mock',
      showDemo: mode === 'mock'
    });
    // note: ASR may need a later gesture kick (AIUI start() user-activation)
    const boot = async () => {
      try {
        // Do not let a hung AudioContext.resume() block the session.
        await Promise.race([
          Promise.resolve(self._audioEngine?.start?.()),
          new Promise((resolve) => setTimeout(resolve, 1500))
        ]);
        self._applyAudioPrefs();
      } catch (e) {
        console.warn('audio engine start failed', e);
      }
      try {
        // Pre-render cues off the live speak() path. A slow TTS must not block pacing.
        await Promise.race([
          Promise.resolve(self._cueBank?.prepare?.()),
          new Promise((resolve) => setTimeout(resolve, 2500))
        ]);
        if (self._cueBank && !self._cueBank.ready) {
          self._cueBank.notePrepareIncomplete('session start wait elapsed');
        }
      } catch (e) {
        console.warn('cue bank prepare failed', e);
      }
      await self._orch.start();
    };
    boot().catch((err) => {
      self._lastError = String(err?.message || err);
      self._setSessionError(
        mode === 'ble'
          ? 'Sensor connect failed'
          : 'Signal source failed'
      );
      console.warn(err);
    });
    this._armUiTick();
    this._armGraphTick();
  },

  _bootAudio() {
    this._audioEngine = createAudioEngine({
      musicChoice: this._musicChoice || 'none',
      voiceOn: this._voiceOn !== false,
      swellOn: this._swellOn !== false,
      volumes: this._volumes
    });
    this._cueBank = createCueBank({
      engine: this._audioEngine,
      voiceOn: this._voiceOn !== false,
      syncReadout: this._syncReadout
    });
    this._audioEngine.attachCueBank(this._cueBank);
    this._applyAudioPrefs();
    this._breathClock = createBreathClock({
      getAudioContext: () => this._audioEngine?.getRunningContext?.() || null
    });
  },

  _applyAudioPrefs() {
    this._audioEngine?.setVoiceEnabled?.(this._voiceOn !== false);
    this._audioEngine?.setSwellEnabled?.(this._swellOn !== false);
    this._audioEngine?.setBusVolumes?.(this._volumes || {});
    this._cueBank?.setVoiceEnabled?.(this._voiceOn !== false);
    this._cueBank?.attachSyncReadout?.(this._syncReadout);
  },

  _kickAudio() {
    this._audioEngine?.resumeFromGesture?.();
  },

  onReady() {
    this._graphsMounted = true;
    this._drawStaticRing();
    this._paintGraphs();
  },

  onShow() {
    this._kickSpeech();
    if (!this._rafId && this.data.sessionPhase === 'PACED') {
      this._startRaf();
    }
  },

  _kickSpeech() {
    this._speech?.kick?.() || this._speech?.start?.();
    this._kickAudio();
  },

  onHide() {
    this._abortSession('display_off');
  },

  onUnload() {
    this._abortSession('page_unload');
  },

  // --- UI tick (250ms) for text data ---

  _armUiTick() {
    const tick = () => {
      if (!this._orch || this._orch._ended) return;
      // Logic tick reads the clock; it does not add 250ms into the breath.
      this._orch.pulse();
      this._audioEngine?.followSession?.(this._orch, () => this._sessionNow());
      this._cueBank?.followSession?.(this._orch, () => this._sessionNow());
      this._cueBank?.observeStarts?.();
      this._applySnap(this._orch.snapshot());
      this._uiTimer = setTimeout(tick, 250);
    };
    this._uiTimer = setTimeout(tick, 250);
  },

  /** Buffered graph redraw — stable cadence, decoupled from BLE jitter. */
  _armGraphTick() {
    const tick = () => {
      if (this._aborted || this._suppressSummaryNav) return;
      this._paintGraphs();
      this._graphTimer = setTimeout(tick, GRAPH_TICK_MS);
    };
    this._graphTimer = setTimeout(tick, GRAPH_TICK_MS);
  },

  _paintGraphs() {
    if (!this._graphs || !this.data.showGraphs) return;
    // Wait until onReady so createCanvasContext can resolve the mounted node.
    if (!this._graphsMounted) return;
    const ctx = getCanvasContext(GRAPH_CANVAS_ID, this);
    if (!ctx) return;
    const frame = this._graphs.frame(this._sessionNow());
    try {
      drawDualSessionGraphs(ctx, {
        width: GRAPH_W,
        height: GRAPH_H,
        gap: DUAL_GRAPH_GAP,
        now: frame.now,
        visibleMs: frame.visibleMs,
        bpm: frame.bpm,
        hrv: frame.hrv,
        hrvEstablishing: frame.hrvEstablishing
      });
      flushCanvas(ctx);
    } catch (e) {
      console.warn('session graph paint failed', e);
    }
  },

  /** Snapshot series into globalData before leaving for summary. */
  _persistSessionSeries() {
    try {
      const app = getApp();
      if (!app?.globalData || !this._graphs) return;
      app.globalData.lastSessionSeries = this._graphs.exportSeries();
    } catch {
      /* ignore */
    }
  },

  // --- Breathing ring canvas ---

  _drawStaticRing() {
    const ctx = wx.createCanvasContext('breathCanvas');
    if (!ctx) return;
    const w = 120;
    const h = 120;
    const cx = w / 2;
    const cy = h / 2;
    const r = 5;

    ctx.clearRect(0, 0, w, h);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(64,255,94,0.48)';

    // Flower of Life — static, contracted (baseline / unpaced)
    this._strokeFlowerOfLife(ctx, cx, cy, r);

    ctx.fillStyle = 'rgba(64,255,94,0.48)';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('UNPACED', cx, cy + 2 * r + 12);
  },

  _strokeFlowerOfLife(ctx, cx, cy, r) {
    // Center circle
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    // 6 first-ring circles at distance r, 60° intervals
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      ctx.beginPath();
      ctx.arc(cx + r * Math.cos(a), cy + r * Math.sin(a), r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 6 second-ring circles at distance r*sqrt(3), offset 30°
    const d2 = r * Math.sqrt(3);
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 + Math.PI / 6;
      ctx.beginPath();
      ctx.arc(cx + d2 * Math.cos(a), cy + d2 * Math.sin(a), r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 6 outer circles at distance 2r, 60° intervals
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      ctx.beginPath();
      ctx.arc(cx + 2 * r * Math.cos(a), cy + 2 * r * Math.sin(a), r, 0, Math.PI * 2);
      ctx.stroke();
    }
  },

  _sessionNow() {
    if (this._orch && typeof this._orch.now === 'function') return this._orch.now();
    if (this._breathClock) return this._breathClock.now();
    return Date.now();
  },

  _drawBreathRing() {
    let breathPhase = 'INHALE';
    let progress = 0;
    if (this._orch && !this._orch._ended && this._orch.timeline) {
      const at = this._orch.timeline.at(this._sessionNow());
      breathPhase = at.phase;
      progress = at.progress;
    }

    if (this.data.focusMode) {
      this._drawFocusFlower(breathPhase, progress);
      return;
    }

    if (this.data.eyesClosed) {
      const glyph = glyphForBreathPhase(
        this.data.sessionPhase === 'PACED' || this.data.sessionPhase === 'COOLDOWN'
          ? breathPhase
          : ''
      );
      if (this.data.eyesGlyph !== glyph) {
        this.setData({ eyesGlyph: glyph });
      }
      return;
    }

    const ctx = wx.createCanvasContext('breathCanvas');
    if (!ctx) return;
    const w = 120;
    const h = 120;
    const cx = w / 2;
    const cy = h / 2;
    // Flower of Life base radius: contracted (end of exhale) → expanded (end of inhale)
    // At maxR=12, outer extent = 2*12 = 24px from center → 48px diameter, fits 120px canvas
    const baseR = 5;
    const maxR = 12;

    ctx.clearRect(0, 0, w, h);

    let r;
    let strokeStyle;
    let lineWidth;
    const eased = cosineEase(progress);
    let label = labelForBreathPhase(breathPhase);

    // Ease radius with a cosine inside each phase so holds stay still
    // and labels switch when the phase changes.
    if (breathPhase === 'INHALE') {
      r = baseR + (maxR - baseR) * eased;
      strokeStyle = 'rgba(64,255,94,1)';
      lineWidth = 2;
    } else if (breathPhase === 'HOLD_IN') {
      r = maxR;
      strokeStyle = 'rgba(64,255,94,0.72)';
      lineWidth = 1;
    } else if (breathPhase === 'EXHALE') {
      r = maxR - (maxR - baseR) * eased;
      strokeStyle = 'rgba(64,255,94,0.72)';
      lineWidth = 1;
    } else {
      r = baseR;
      strokeStyle = 'rgba(64,255,94,0.48)';
      lineWidth = 1;
    }

    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = strokeStyle;
    this._strokeFlowerOfLife(ctx, cx, cy, r);

    // Phase label below the pattern
    ctx.fillStyle = strokeStyle;
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, cx, cy + 2 * r + 10);
  },

  _drawFocusFlower(breathPhase, progress) {
    const ctx = wx.createCanvasContext('focusCanvas');
    if (!ctx) return;
    const size = focusFitDiameter(SESSION_SCREEN_W, SESSION_SCREEN_H);
    const cx = size / 2;
    const cy = size / 2;
    const paced =
      this.data.sessionPhase === 'PACED' || this.data.sessionPhase === 'COOLDOWN';
    // Baseline has no cadence: hold the expanded flower. Paced phases exaggerate
    // from a 1px contraction to a circle whose diameter is min(screen).
    const r = paced
      ? focusFlowerRadius(breathPhase, progress, {
          width: SESSION_SCREEN_W,
          height: SESSION_SCREEN_H
        })
      : focusFlowerRadius('HOLD_IN', 1, {
          width: SESSION_SCREEN_W,
          height: SESSION_SCREEN_H
        });

    ctx.clearRect(0, 0, size, size);
    ctx.lineWidth = r * 6 <= 2 ? 1 : 2;
    ctx.strokeStyle = 'rgba(64,255,94,1)';
    this._strokeFlowerOfLife(ctx, cx, cy, r);
  },

  _startRaf() {
    if (this._rafId) return;
    const loop = () => {
      if (!this._orch || this._orch._ended) {
        this._rafId = null;
        return;
      }
      this._cueBank?.observeStarts?.();
      this._drawBreathRing();
      this._rafId = requestAnimationFrame(loop);
    };
    this._rafId = requestAnimationFrame(loop);
  },

  _stopRaf() {
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  },

  // --- State management ---

  _applySnap(snap) {
    if (!snap || this._suppressSummaryNav) return;

    const sampleT =
      this._source?.getLastSample?.()?.t != null
        ? this._source.getLastSample().t
        : this._sessionNow();
    // Flat HRV until first valid RMSSD (enough cleaned RR pairs).
    const hrvEstablishing = snap.rmssd == null || !Number.isFinite(snap.rmssd);
    this._graphs?.ingest(
      {
        t: sampleT,
        hrBpm: snap.hrBpm,
        rmssd: snap.rmssd,
        hrvEstablishing
      },
      sampleT
    );

    // Error / abort detection
    if (snap.phase === 'SUMMARY' && (snap.summary?.aborted || snap.summary?.reason === 'sensor_disconnect')) {
      this._setSessionError('Sensor disconnected');
      return;
    }

    // Normal summary navigation
    if (snap.phase === 'SUMMARY' && !this._navigating) {
      this._navigating = true;
      const app = getApp();
      if (app?.globalData) {
        const summary = snap.summary ? { ...snap.summary } : {};
        // Ensure protocol id reaches TTS even if older orch builds omit it.
        if (!summary.protocolId && this._protocolId) {
          summary.protocolId = this._protocolId;
        }
        if (summary.rounds == null && this._protocolOpts?.rounds != null) {
          summary.rounds = this._protocolOpts.rounds;
        }
        app.globalData.lastSummary = summary;
      }
      this._persistSessionSeries();
      this._tearDown();
      wx.redirectTo({ url: '/pages/summary/index' });
      return;
    }

    const phase = snap.phase;
    const pacer = snap.pacer || {};
    const dbg = snap.sourceDebug || {};

    // HR freshness
    let freshness = '—';
    if (snap.hrBpm == null) {
      freshness = phase === 'BASELINE' || phase === 'CONNECTING' ? 'connecting' : '—';
    } else if (snap.contact === false) {
      freshness = 'stale';
    } else {
      freshness = 'live';
    }

    // HRV (= RMSSD) trend vs baseline
    let trend = '';
    if (snap.rmssd != null && snap.baselineRmssd != null) {
      if (snap.rmssd > snap.baselineRmssd + 1) trend = '\u25B2';
      else if (snap.rmssd < snap.baselineRmssd - 1) trend = '\u25BC';
      else trend = '\u2014';
    }

    // Countdown
    let countdown = '';
    if (phase === 'BASELINE') {
      countdown = fmtMs(Math.max(0, 60000 - snap.phaseElapsedMs)) + ' remaining';
    } else if (phase === 'PACED') {
      countdown = fmtMs(snap.pacedLeftMs) + ' remaining';
    } else if (phase === 'COOLDOWN') {
      countdown = fmtMs(Math.max(0, 10000 - snap.phaseElapsedMs)) + ' remaining';
    }

    // Rate + timing
    let rate = '—';
    let timing = '';
    if (phase === 'BASELINE' || phase === 'CONNECTING') {
      rate = 'unpaced';
    } else if (this._protocolId) {
      // Box breathing — show protocol id + 4-phase timing
      rate = 'box ' + this._protocolId;
      var iS = formatBoxPhaseSeconds(pacer.inhaleS);
      var hiS = formatBoxPhaseSeconds(pacer.holdInS);
      var eS = formatBoxPhaseSeconds(pacer.exhaleS);
      var hoS = formatBoxPhaseSeconds(pacer.holdOutS);
      timing = iS + 's \u2191  ' + hiS + 's \u00B7  ' + eS + 's \u2193  ' + hoS + 's \u00B7';
    } else {
      rate = (pacer.rateBpm != null ? pacer.rateBpm.toFixed(1) : '6.0') + ' bpm';
      timing =
        (pacer.inhaleS?.toFixed?.(1) || '4.0') +
        's \u2191  \u00B7  ' +
        (pacer.exhaleS?.toFixed?.(1) || '6.0') +
        's \u2193';
    }

    // Status
    let glyph = '\u25CB';
    let status = 'connecting';
    if (freshness === 'live') {
      glyph = '\u25CF';
      status = 'live';
    } else if (freshness === 'stale') {
      glyph = '\u25CB';
      status = 'stale';
    }

    // Phase label
    let phaseLabel = 'Connecting…';
    let ringLabel = '';
    if (phase === 'BASELINE') {
      phaseLabel = 'BASELINE';
      ringLabel = 'UNPACED';
    } else if (phase === 'PACED') {
      phaseLabel = 'PACED';
      ringLabel = pacer.label || '—';
    } else if (phase === 'COOLDOWN') {
      phaseLabel = 'COOLDOWN';
      ringLabel = pacer.label || '—';
    }

    const showCanvas = phase !== 'SUMMARY';
    const eyesClosed = Boolean(this.data.eyesClosed);
    const focusMode = Boolean(this.data.focusMode);
    let eyesGlyph = this.data.eyesGlyph || '\u25CB';
    if (eyesClosed && this._orch && this._orch.timeline && (phase === 'PACED' || phase === 'COOLDOWN')) {
      eyesGlyph = glyphForBreathPhase(this._orch.timeline.at(this._sessionNow()).phase);
    } else if (eyesClosed) {
      eyesGlyph = glyphForBreathPhase('');
    }

    // HRV text (RMSSD ms under the hood)
    let hrvText;
    if (phase === 'BASELINE' || phase === 'CONNECTING') {
      hrvText = snap.rmssd != null ? fmtHrv(snap.rmssd) : 'measuring…';
    } else {
      hrvText = fmtHrv(snap.rmssd);
    }

    const patch = {
      sessionPhase: phase,
      phaseLabel: phaseLabel,
      countdownText: countdown,
      showSkip: phase === 'BASELINE' && !eyesClosed && !focusMode,
      showCanvas: showCanvas,
      showGraphs: showCanvas && !this.data.showError && !eyesClosed && !focusMode && this._graphsOn !== false,
      showHud: !eyesClosed && !focusMode,
      eyesGlyph: eyesGlyph,
      showError: false,
      ringLabel: ringLabel,
      hrText: snap.hrBpm != null ? String(snap.hrBpm) : '—',
      hrFreshness: freshness,
      hrvText: hrvText,
      trendText: trend,
      rateText: rate,
      timingText: timing,
      buttonLabel: 'STOP',
      statusGlyph: glyph,
      statusLabel: status
    };

    // Dev text
    const debugLines = formatSessionDebugLines({
      mode: this._mode,
      sourceState: snap.sourceState || dbg.state,
      hrBpm: snap.hrBpm,
      contact: snap.contact,
      rrCount: snap.rrCount,
      hrSampleCount: snap.hrSampleCount,
      parseErrors: dbg.parseErrors,
      reconnectAttempt: dbg.reconnectAttempt,
      lastError: this._lastError || dbg.lastError,
      lastRrMs: snap.lastRrMs
    });
    const audioLines = formatAudioDebugLines(this._audioEngine?.status?.());
    const cueLines = formatCueDebugLines(this._cueBank?.status?.());
    const musicStatus = this._audioEngine?.status?.();
    const musicLines = formatMusicDebugLines({
      choice: musicStatus?.musicChoice || this._musicChoice,
      playing: musicStatus?.musicPlaying,
      warning: musicStatus?.musicWarning
    });
    const syncLines = formatSyncDebugLines(this._syncReadout);
    this._lastDebugText = debugLines.concat(audioLines).concat(cueLines).concat(musicLines).concat(syncLines).join('\n');
    if (this.data.devOverlay) {
      patch.devText = this._lastDebugText;
    }

    this.setData(patch);

    // Manage RAF based on phase. Focus mode keeps the centered flower painted.
    if (this.data.focusMode || phase === 'PACED' || phase === 'COOLDOWN') {
      if (!this._rafId) this._startRaf();
    } else {
      this._stopRaf();
      if (phase === 'BASELINE') {
        this._drawStaticRing();
      }
    }
  },

  _setSessionError(message) {
    this._stopRaf();
    this.setData({
      sessionPhase: 'ERROR',
      showCanvas: false,
      showGraphs: false,
      showError: true,
      errorText: message || 'Sensor disconnected',
      buttonLabel: 'RETRY',
      statusGlyph: '\u25CB',
      statusLabel: 'disconnected',
      hrFreshness: 'stale',
      eyesClosed: false,
      focusMode: false,
      showHud: true
    });
  },

  // --- Two-stage stop ---

  _handleEnter() {
    this._kickSpeech();
    if (this.data.sessionPhase === 'ERROR') {
      this.retry();
      return;
    }
    // Eyes-closed: one temple tap restores the regular session HUD.
    // Voice "stop" still ends the session immediately.
    if (this.data.eyesClosed) {
      const now = Date.now();
      if (this._lastEnterAt && now - this._lastEnterAt < ENTER_DEBOUNCE_MS) return;
      this._lastEnterAt = now;
      this.setEyesClosed(false);
      return;
    }
    // Focus mode hides the chip row. One temple tap restores the session HUD.
    if (this.data.focusMode) {
      const now = Date.now();
      if (this._lastEnterAt && now - this._lastEnterAt < ENTER_DEBOUNCE_MS) return;
      this._lastEnterAt = now;
      this.setFocusMode(false);
      return;
    }
    if (this.data.sessionPhase === 'COOLDOWN' || this.data.sessionPhase === 'SUMMARY') {
      return;
    }
    if (this.data.ctrlFocus && this.data.showHud) {
      this._activateCtrlFocus();
      return;
    }
    const now = Date.now();
    if (this._lastEnterAt && now - this._lastEnterAt < ENTER_DEBOUNCE_MS) return;
    this._lastEnterAt = now;

    if (this.data.stopArmed) {
      this._clearStopConfirm();
      this.endSession();
    } else {
      this.setData({
        stopArmed: true,
        stopHint: 'Press again to stop'
      });
      this._stopConfirmTimer = setTimeout(() => {
        this.setData({ stopArmed: false, stopHint: '' });
        this._stopConfirmTimer = null;
      }, STOP_CONFIRM_WINDOW_MS);
    }
  },

  _clearStopConfirm() {
    if (this._stopConfirmTimer) {
      clearTimeout(this._stopConfirmTimer);
      this._stopConfirmTimer = null;
    }
    this.setData({ stopArmed: false, stopHint: '' });
  },

  // --- Retry after error ---

  retry() {
    this._tearDown();
    this._navigating = false;
    this._suppressSummaryNav = false;
    this._aborted = false;
    this._lastError = null;
    const app = getApp();
    const mode = this._mode || 'mock';
    const scenario = app?.globalData?.mockScenario || 'responder';
    this.setData({
      sessionPhase: 'CONNECTING',
      phaseLabel: 'Connecting…',
      countdownText: '',
      showCanvas: true,
      showError: false,
      errorText: '',
      hrText: '—',
      hrFreshness: 'connecting',
      hrvText: '—',
      trendText: '',
      rateText: '—',
      timingText: '',
      buttonLabel: 'STOP',
      stopArmed: false,
      stopHint: '',
      showGraphs: true,
      graphsOn: true,
      graphsChip: 'Graphs',
      statusGlyph: '\u25CB',
      statusLabel: 'connecting',
      eyesClosed: false,
      focusMode: false,
      showHud: true,
      eyesGlyph: '\u25CB'
    });
    this._graphsOn = true;
    this._graphs?.clear();
    this._bootAudio();
    this._initSource(mode, scenario, null);
  },

  // --- Voice commands ---

  _onVoiceCmd(cmd) {
    if (cmd === 'exit') {
      const self = this;
      exitAgent({
        speech: this._speech,
        beforeExit() {
          self._clearStopConfirm?.();
          self._orch?.stop?.('user_exit');
          self._stopRaf?.();
        }
      });
      return;
    }
    if (cmd === 'skip') {
      this.skipBaseline();
    } else if (cmd === 'stop') {
      // Voice bypasses two-stage temple/click confirm — stop immediately.
      if (this.data.sessionPhase === 'ERROR') return;
      if (this.data.sessionPhase === 'COOLDOWN' || this.data.sessionPhase === 'SUMMARY') {
        return;
      }
      this._clearStopConfirm();
      this.endSession();
    } else if (cmd === 'retry') {
      if (this.data.sessionPhase === 'ERROR') this.retry();
    } else if (cmd === 'slower') this.slower();
    else if (cmd === 'faster') this.faster();
    else if (cmd === 'voice:off') this.setVoiceOn(false);
    else if (cmd === 'voice:on') this.setVoiceOn(true);
    else if (cmd === 'swell:off') this.setSwellOn(false);
    else if (cmd === 'swell:on') this.setSwellOn(true);
    else if (cmd === 'eyes:closed') this.setEyesClosed(true);
    else if (cmd && cmd.indexOf('music:') === 0) {
      this._applySessionMusic(cmd.slice('music:'.length), true);
    }
  },

  _confirmTick() {
    this._kickAudio();
    this._audioEngine?.playConfirmTick?.();
  },

  setVoiceOn(on) {
    const next = Boolean(on);
    this._voiceOn = next;
    saveVoiceOn(next, this._storage);
    this._applyAudioPrefs();
    this.setData({
      voiceOn: next,
      voiceChip: next ? 'Voice On' : 'Voice Off'
    });
    this._confirmTick();
  },

  toggleVoice() {
    this._kickSpeech();
    this.setVoiceOn(!this._voiceOn);
  },

  setSwellOn(on) {
    const next = Boolean(on);
    this._swellOn = next;
    saveSwellOn(next, this._storage);
    this._applyAudioPrefs();
    this.setData({
      swellOn: next,
      swellChip: next ? 'Swell On' : 'Swell Off'
    });
    this._confirmTick();
  },

  toggleSwell() {
    this._kickSpeech();
    this.setSwellOn(!this._swellOn);
  },

  _applySessionMusic(id, confirm) {
    const choice = saveSessionMusicChoice(id, this._storage);
    this._musicChoice = choice;
    if (choice !== 'none') this._lastMusicBed = choice;
    this._audioEngine?.setMusicChoice?.(choice);
    this._audioEngine?.followSession?.(this._orch, () => this._sessionNow());
    this.setData({
      musicChip: choice === 'none' ? 'Music Off' : 'Music'
    });
    if (confirm) this._confirmTick();
  },

  toggleMusic() {
    this._kickSpeech();
    if (this._musicChoice && this._musicChoice !== 'none') {
      this._applySessionMusic('none', true);
    } else {
      this._applySessionMusic(this._lastMusicBed || 'ocean', true);
    }
  },

  setEyesClosed(on) {
    const next = Boolean(on);
    const showGraphs =
      !next &&
      this._graphsOn !== false &&
      this.data.showCanvas &&
      !this.data.showError;
    this.setData({
      eyesClosed: next,
      focusMode: next ? false : this.data.focusMode,
      showHud: !next,
      ctrlFocus: next ? '' : this.data.ctrlFocus,
      showGraphs: showGraphs
    });
    if (next) {
      this._stopRaf();
      if (this._orch && (this.data.sessionPhase === 'PACED' || this.data.sessionPhase === 'COOLDOWN')) {
        this._startRaf();
      } else {
        this._drawBreathRing();
      }
    } else if (this.data.sessionPhase === 'PACED' || this.data.sessionPhase === 'COOLDOWN') {
      this._startRaf();
      if (showGraphs) this._paintGraphs();
    } else if (this.data.sessionPhase === 'BASELINE') {
      this._drawStaticRing();
      if (showGraphs) this._paintGraphs();
    } else if (showGraphs) {
      this._paintGraphs();
    }
    this._confirmTick();
  },

  toggleEyesClosed() {
    this._kickSpeech();
    this.setEyesClosed(!this.data.eyesClosed);
  },

  toggleGraphs() {
    this._kickSpeech();
    const next = this._graphsOn === false;
    this._graphsOn = next;
    this.setData({
      graphsOn: next,
      graphsChip: next ? 'Graphs' : 'Graphs Off',
      showGraphs:
        next &&
        this.data.showCanvas &&
        !this.data.showError &&
        !this.data.eyesClosed &&
        !this.data.focusMode
    });
    if (next) this._paintGraphs();
    this._confirmTick();
  },

  setFocusMode(on) {
    const next = Boolean(on);
    const showGraphs =
      !next &&
      !this.data.eyesClosed &&
      this._graphsOn !== false &&
      this.data.showCanvas &&
      !this.data.showError;
    this.setData({
      focusMode: next,
      eyesClosed: next ? false : this.data.eyesClosed,
      showHud: !next,
      ctrlFocus: next ? '' : this.data.ctrlFocus,
      showGraphs: showGraphs
    });
    if (next) {
      this._startRaf();
      this._drawBreathRing();
    } else if (this.data.sessionPhase === 'PACED' || this.data.sessionPhase === 'COOLDOWN') {
      this._startRaf();
      if (showGraphs) this._paintGraphs();
    } else {
      this._stopRaf();
      if (this.data.sessionPhase === 'BASELINE') this._drawStaticRing();
      if (showGraphs) this._paintGraphs();
    }
    this._confirmTick();
  },

  toggleFocusMode() {
    this._kickSpeech();
    this.setFocusMode(!this.data.focusMode);
  },

  exitFocusMode() {
    this._kickSpeech();
    if (this.data.focusMode) this.setFocusMode(false);
  },

  _activateCtrlFocus() {
    if (this.data.ctrlFocus === 'voice') this.toggleVoice();
    else if (this.data.ctrlFocus === 'swell') this.toggleSwell();
    else if (this.data.ctrlFocus === 'music') this.toggleMusic();
    else if (this.data.ctrlFocus === 'eyes') this.toggleEyesClosed();
    else if (this.data.ctrlFocus === 'graphs') this.toggleGraphs();
    else if (this.data.ctrlFocus === 'focus') this.toggleFocusMode();
  },

  exitEyesClosed() {
    this._kickSpeech();
    if (this.data.eyesClosed) this.setEyesClosed(false);
  },

  skipBaseline() {
    this._kickSpeech();
    if (this.data.sessionPhase !== 'BASELINE') return;
    this._orch?.skipBaseline?.();
    this._audioEngine?.noteBaselineSkipped?.();
    this._audioEngine?.followSession?.(this._orch, () => this._sessionNow());
    this._cueBank?.followSession?.(this._orch, () => this._sessionNow());
    this._cueBank?.observeStarts?.();
  },

  slower() {
    this._orch?.requestSlower();
  },

  faster() {
    this._orch?.requestFaster();
  },

  endSession() {
    this._orch?.stop('user_stop');
  },

  // --- Dev overlay ---

  toggleDevOverlay() {
    const next = !this.data.devOverlay;
    this.setData({
      devOverlay: next,
      devText: next ? this._lastDebugText || '…' : ''
    });
  },

  // --- Lifecycle / input ---

  onVoiceWakeup(event) {
    // Wake only arms ASR — button actions come from spoken phrases via speech-adapter.
    try {
      event && event.preventDefault && event.preventDefault();
    } catch (e) {
      /* ignore */
    }
    this._kickSpeech();
  },

  onKeyUp(event) {
    this._kickSpeech();
    const code = extractKeyCode(event);

    // Dev overlay open: intercept keys, Backspace closes
    if (this.data.devOverlay) {
      if (code === 'Backspace') {
        try { event && event.preventDefault && event.preventDefault(); } catch (e) { /* ignore */ }
        this.setData({ devOverlay: false });
        return;
      }
      if (isTempleSwipeCode(code)) {
        try { event && event.preventDefault && event.preventDefault(); } catch (e) { /* ignore */ }
        return;
      }
      if (code === 'Enter' || code === 'enter') return;
      return;
    }

    if (code === 'Backspace' || code === 'GlobalHook') return;

    // Forward swipe cycles session chip focus. Back swipe toggles the debug overlay.
    if (isTempleSwipeCode(code)) {
      const now = Date.now();
      if (this._lastSwipeAt && now - this._lastSwipeAt < TEMPLE_SWIPE_DEBOUNCE_MS) {
        try {
          event && event.preventDefault && event.preventDefault();
        } catch (e) {
          /* ignore */
        }
        return;
      }
      this._lastSwipeAt = now;
      try {
        event && event.preventDefault && event.preventDefault();
      } catch (e) {
        /* ignore */
      }
      const delta = templeSwipeDelta(code);
      if (delta < 0) {
        this.toggleDevOverlay();
        return;
      }
      if (!this.data.eyesClosed && !this.data.focusMode) {
        this.setData({ ctrlFocus: cycleSessionCtrlFocus(this.data.ctrlFocus) });
      }
      return;
    }

    if (code === 'Enter' || code === 'enter') {
      this._handleEnter();
    }
  },

  // --- Teardown ---

  _abortSession(reason) {
    if (this._aborted) {
      this._tearDown();
      return;
    }
    this._aborted = true;
    this._suppressSummaryNav = true;
    this._navigating = true;
    this._clearStopConfirm();
    this._stopRaf();
    if (this._orch && !this._orch._ended) {
      try {
        this._orch.abort(reason);
      } catch (e) {
        /* ignore */
      }
    }
    this._tearDown();
  },

  _tearDown() {
    if (this._uiTimer) clearTimeout(this._uiTimer);
    this._uiTimer = null;
    if (this._graphTimer) clearTimeout(this._graphTimer);
    this._graphTimer = null;
    this._stopRaf();
    this._clearStopConfirm();
    this._speech?.stop?.();
    try {
      this._cueBank?.close?.();
    } catch (e) {
      /* ignore */
    }
    this._cueBank = null;
    try {
      this._audioEngine?.close?.();
    } catch (e) {
      /* ignore */
    }
    this._audioEngine = null;
    if (this._orch && !this._orch._ended) {
      try {
        this._orch.abort('page_unload');
      } catch (e) {
        /* ignore */
      }
    }
  }
};
</script>

<page class="page-root {{eyesClosed ? 'page-eyes-closed' : ''}} {{focusMode ? 'page-focus' : ''}}">
  <!-- Eyes-closed HUD: one small phase glyph at ~40% opacity. Same timeline. -->
  <view ink:if="{{eyesClosed}}" class="eyes-closed-band" bindtap="exitEyesClosed">
    <text class="eyes-glyph">{{eyesGlyph}}</text>
  </view>

  <!-- Focus mode: hide session UI and center an exaggerated Flower of Life. -->
  <view class="focus-band {{focusMode ? '' : 'focus-hidden'}}" bindtap="exitFocusMode">
    <canvas id="focusCanvas" class="focus-canvas" width="352" height="352"></canvas>
  </view>

  <!-- Band 1: phase + countdown (+ SKIP under timer during baseline) -->
  <view class="phase-band" ink:if="{{showHud}}">
    <text class="phase-label">{{phaseLabel}}</text>
    <view class="countdown-col">
      <text class="countdown">{{countdownText}}</text>
      <view ink:if="{{showSkip}}" class="skip-wrap">
        <view class="skip-btn" bindtap="skipBaseline">
          <text class="skip-text">SKIP</text>
        </view>
      </view>
    </view>
  </view>

  <!-- Band 2: breathing ring canvas / error — 88px -->
  <view class="ring-band" ink:if="{{showHud}}">
    <canvas ink:if="{{showCanvas}}" id="breathCanvas" class="breath-canvas" width="120" height="120"></canvas>
    <view ink:if="{{showError}}" class="error-display">
      <text class="error-glyph">✕</text>
      <text class="error-heading">SENSOR DISCONNECTED</text>
      <text class="error-detail">{{errorText}}</text>
    </view>
  </view>

  <!-- Band 3: one stacked BPM+HRV canvas — always mounted so createCanvasContext resolves -->
  <view class="graphs-band {{showGraphs ? '' : 'graphs-hidden'}}">
    <canvas id="sessionGraphs" class="graph-canvas" width="408" height="94"></canvas>
  </view>

  <!-- Band 4: compact HR + HRV readings -->
  <view class="hr-band" ink:if="{{showHud}}">
    <text class="hr-value">{{hrText}}</text>
    <text class="hr-unit">bpm</text>
    <text class="hrv-inline">HRV {{hrvText}} ms {{trendText}}</text>
    <view class="flex-spacer"></view>
    <text class="hr-freshness">{{hrFreshness}}</text>
  </view>

  <!-- Band 5: rate + timing -->
  <view class="rate-band" ink:if="{{showHud}}">
    <text class="rate">{{rateText}}</text>
    <view class="flex-spacer"></view>
    <text class="timing">{{timingText}}</text>
  </view>

  <!-- Session controls: tap fallbacks for voice / swell / music / eyes-closed / graphs / focus -->
  <view class="ctrl-row" ink:if="{{showHud}}">
    <view class="ctrl-chip {{ctrlFocus === 'voice' ? 'ctrl-chip-focus' : ''}}" bindtap="toggleVoice">
      <text class="ctrl-chip-text">{{voiceChip}}</text>
    </view>
    <view class="ctrl-chip {{ctrlFocus === 'swell' ? 'ctrl-chip-focus' : ''}}" bindtap="toggleSwell">
      <text class="ctrl-chip-text">{{swellChip}}</text>
    </view>
    <view class="ctrl-chip {{ctrlFocus === 'music' ? 'ctrl-chip-focus' : ''}}" bindtap="toggleMusic">
      <text class="ctrl-chip-text">{{musicChip}}</text>
    </view>
    <view class="ctrl-chip {{ctrlFocus === 'eyes' ? 'ctrl-chip-focus' : ''}}" bindtap="toggleEyesClosed">
      <text class="ctrl-chip-text">Eyes</text>
    </view>
    <view class="ctrl-chip {{ctrlFocus === 'graphs' ? 'ctrl-chip-focus' : ''}}" bindtap="toggleGraphs">
      <text class="ctrl-chip-text">{{graphsChip}}</text>
    </view>
    <view class="ctrl-chip {{ctrlFocus === 'focus' ? 'ctrl-chip-focus' : ''}}" bindtap="toggleFocusMode">
      <text class="ctrl-chip-text">focus</text>
    </view>
  </view>

  <!-- Band 6: primary button -->
  <view class="cta-row" ink:if="{{showHud}}">
    <view class="cta" bindtap="_handleEnter">
      <text class="cta-text">{{buttonLabel}}</text>
    </view>
  </view>

  <!-- Band 7: status line -->
  <view class="status-band" ink:if="{{showHud}}">
    <text class="status-glyph">{{statusGlyph}}</text>
    <text class="status-label">{{statusLabel}}</text>
    <text ink:if="{{showDemo}}" class="demo-tag">DEMO</text>
    <view class="flex-spacer"></view>
    <text ink:if="{{stopArmed}}" class="stop-hint">{{stopHint}}</text>
  </view>

  <!-- Developer overlay (modal, hidden) -->
  <view ink:if="{{devOverlay}}" class="dev-overlay">
    <text class="dev-text">{{devText}}</text>
    <text class="dev-hint">Swipe toggles · Backspace closes</text>
  </view>
</page>

<style>
.page-root {
  width: 480px;
  height: 352px;
  padding: 8px 16px;
  box-sizing: border-box;
  background-color: #000000;
  color: #40ff5e;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.page-eyes-closed {
  justify-content: center;
}
.page-focus {
  padding: 0;
  justify-content: center;
}
.focus-band {
  width: 480px;
  height: 352px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.focus-hidden {
  height: 0;
  overflow: hidden;
  opacity: 0;
}
.focus-canvas {
  width: 352px;
  height: 352px;
}
.eyes-closed-band {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}
.eyes-glyph {
  font-size: 22px;
  font-weight: 400;
  color: rgba(64,255,94,0.40);
}

/* Band 1: phase + countdown (+ SKIP under timer in baseline) */
.phase-band {
  min-height: 28px;
  width: 100%;
  display: flex;
  flex-direction: row;
  align-items: flex-start;
  justify-content: space-between;
}
.phase-label {
  font-size: 16px;
  font-weight: 500;
  color: rgba(64,255,94,0.72);
}
.countdown-col {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
}
.countdown {
  font-size: 10px;
  font-weight: 400;
  color: rgba(64,255,94,0.48);
}
.skip-wrap {
  margin-top: 2px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
}
.skip-btn {
  padding: 0 8px;
  height: 18px;
  border: 2px solid #40ff5e;
  border-radius: 4px;
  background-color: #000000;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
}
.skip-text {
  font-size: 9px;
  font-weight: 500;
  color: #40ff5e;
}

/* Band 2: breathing ring / error — compressed to fit graphs */
.ring-band {
  height: 76px;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  overflow: hidden;
}
.breath-canvas {
  width: 76px;
  height: 76px;
}
.error-display {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}
.error-glyph {
  font-size: 22px;
  font-weight: 500;
  color: rgba(64,255,94,0.72);
}
.error-heading {
  margin-top: 4px;
  font-size: 11px;
  font-weight: 500;
  color: rgba(64,255,94,0.72);
}
.error-detail {
  margin-top: 2px;
  font-size: 10px;
  font-weight: 400;
  color: rgba(64,255,94,0.48);
}

/* Band 3: dual BPM + HRV graphs — ~85% width, horizontally centered */
.graphs-band {
  width: 100%;
  margin-top: 2px;
  margin-bottom: 2px;
  display: flex;
  flex-direction: row;
  justify-content: center;
  align-items: center;
  align-self: center;
}
.graphs-hidden {
  height: 0;
  margin: 0;
  overflow: hidden;
  opacity: 0;
}
.graph-canvas {
  width: 408px;
  height: 94px;
  margin-left: auto;
  margin-right: auto;
}

/* Band 4: compact HR + HRV readings */
.hr-band {
  height: 26px;
  width: 100%;
  display: flex;
  flex-direction: row;
  align-items: baseline;
}
.hr-value {
  font-size: 18px;
  font-weight: 500;
  font-family: monospace;
  color: #40ff5e;
}
.hr-unit {
  margin-left: 4px;
  font-size: 10px;
  font-weight: 400;
  color: rgba(64,255,94,0.72);
}
.hrv-inline {
  margin-left: 12px;
  font-size: 11px;
  font-weight: 400;
  font-family: monospace;
  color: rgba(64,255,94,0.6);
}
.hr-freshness {
  font-size: 10px;
  font-weight: 400;
  color: rgba(64,255,94,0.48);
}

/* Band 5: rate + timing */
.rate-band {
  height: 16px;
  width: 100%;
  display: flex;
  flex-direction: row;
  align-items: center;
}
.rate {
  font-size: 10px;
  font-weight: 400;
  font-family: monospace;
  color: rgba(64,255,94,0.72);
}
.timing {
  font-size: 9px;
  font-weight: 400;
  color: rgba(64,255,94,0.48);
}

/* Shared flex spacer for split rows */
.flex-spacer {
  flex: 1 1 auto;
}

.ctrl-row {
  height: 22px;
  width: 100%;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
}
.ctrl-chip {
  margin: 0 3px;
  padding: 0 6px;
  height: 18px;
  border: 1px solid rgba(64,255,94,0.48);
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
}
.ctrl-chip-text {
  font-size: 9px;
  font-weight: 500;
  color: rgba(64,255,94,0.72);
}
.ctrl-chip-focus {
  border-color: rgba(64,255,94,0.95);
  background-color: rgba(64,255,94,0.16);
}

/* Band 6: primary button */
.cta-row {
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.cta {
  padding: 0 24px;
  height: 32px;
  border: 2px solid #40ff5e;
  border-radius: 4px;
  background-color: #000000;
  display: flex;
  align-items: center;
  justify-content: center;
}
.cta-text {
  font-size: 11px;
  font-weight: 500;
  color: #40ff5e;
}

/* Band 8: status line — 24px */
.status-band {
  height: 24px;
  width: 100%;
  display: flex;
  flex-direction: row;
  align-items: center;
}
.status-glyph {
  font-size: 10px;
  color: rgba(64,255,94,0.72);
}
.status-label {
  margin-left: 4px;
  font-size: 10px;
  font-weight: 400;
  color: rgba(64,255,94,0.72);
}
.demo-tag {
  margin-left: 6px;
  font-size: 9px;
  font-weight: 500;
  color: rgba(64,255,94,0.48);
}
.stop-hint {
  font-size: 10px;
  font-weight: 400;
  color: rgba(64,255,94,0.72);
}

/* Developer overlay — modal */
.dev-overlay {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  background-color: rgba(0,0,0,0.92);
  border: 1px solid rgba(64,255,94,0.24);
  padding: 8px 16px;
  box-sizing: border-box;
}
.dev-text {
  font-size: 9px;
  line-height: 1.3;
  color: rgba(64,255,94,0.55);
  white-space: pre-wrap;
  word-break: break-word;
}
.dev-hint {
  margin-top: 4px;
  font-size: 9px;
  color: rgba(64,255,94,0.24);
}
</style>