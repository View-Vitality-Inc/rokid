<script def>
{
  "navigationBarTitleText": "Summary",
  "description": "Session summary with biometric comparison and TTS wellness recap. Not a medical device."
}
</script>

<script setup>
import { createTtsAdapter, buildSummarySpeech } from '../../adapters/tts-adapter.js';
import { createStorageAdapter } from '../../adapters/storage-adapter.js';
import { createSpeechAdapter } from '../../adapters/speech-adapter.js';
import { exitAgent } from '../../adapters/exit-agent.js';
import { HistoryStore } from '../../lib/history-store.js';
import {
  DUAL_GRAPH_GAP,
  drawDualSessionGraphs,
  flushCanvas,
  getCanvasContext
} from '../../lib/session-graph-draw.js';
import {
  MIN_Y_SPAN_BPM,
  MIN_Y_SPAN_HRV,
  staticYRange
} from '../../lib/session-timeseries.js';
import { DISCLAIMER } from '../../lib/constants.js';

var SUMMARY_GRAPH_W = 408;
var SUMMARY_GRAPH_H = 42 + DUAL_GRAPH_GAP + 42;
var SUMMARY_GRAPH_ID = 'summaryGraphs';

function fmtMetric(v) {
  return v == null || !Number.isFinite(v) ? '—' : String(Math.round(v));
}

function fmtDirection(before, after) {
  if (before == null || after == null || !Number.isFinite(before) || !Number.isFinite(after)) {
    return '\u2014';
  }
  if (after > before + 1) return '\u25B2';
  if (after < before - 1) return '\u25BC';
  return '\u2014';
}

function fmtDuration(ms) {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return '00:00';
  var s = Math.ceil(ms / 1000);
  var m = Math.floor(s / 60);
  var r = s % 60;
  return String(m) + ':' + String(r).padStart(2, '0');
}

/**
 * Format guided pacer rate for the HUD.
 * endRateBpm is the coach's guidance cadence (e.g. 3.75 for 4-4-4-4 box =
 * 60 / 16s cycle), not a measured user breath rate — there is no breath sensor.
 */
function fmtPace(bpm) {
  if (bpm == null || !Number.isFinite(bpm)) return '—';
  return bpm.toFixed(2) + ' breaths/min';
}

var PHANTOM_WINDOW_MS = 800;
var ALIAS_DEDUPE_MS = 1200;

export default {
  data: {
    heading: 'Session Complete',
    prompt: 'Take a moment to notice how you feel.',
    hrLabel: 'Heart Rate',
    hrStart: '—',
    hrEnd: '—',
    hrDirection: '\u2014',
    rmssdLabel: 'HRV \u00B7 RMSSD',
    rmssdStart: '—',
    rmssdEnd: '—',
    rmssdDirection: '\u2014',
    durationText: '00:00',
    paceText: '—',
    disclaimer: DISCLAIMER,
    selectedIdx: 0,
    /** True only while TTS audio is in flight — drives the “Speaking summary…” label. */
    ttsSpeaking: false,
    ttsLabel: 'Speaking summary\u2026'
  },

  onLoad() {
    this._armedAt = Date.now();
    this._ttsPending = false;
    this._tts = null;
    var self = this;
    this._ttsGen = 0;
    this._speech = createSpeechAdapter({
      onCommand: function (cmd) {
        if (cmd === 'exit') {
          self._stopSummarySpeech();
          exitAgent({ speech: self._speech });
          return;
        }
        if (cmd === 'stop') {
          // Voice "stop" kills the spoken summary and stays on this screen.
          self._stopSummarySpeech();
          return;
        }
        if (cmd === 'again') {
          self.again();
        } else if (cmd === 'home') {
          // Voice "Home" → Breath Coach start, independent of highlight.
          self.goHome();
        }
      }
    });

    var app = getApp();
    var summary = (app && app.globalData && app.globalData.lastSummary) || {
      hrBefore: null,
      hrAfter: null,
      rmssdBefore: null,
      rmssdAfter: null,
      endRateBpm: null,
      pacedMs: null,
      durationMs: null,
      protocolId: null,
      rounds: null,
      reason: 'unknown',
      aborted: false
    };

    this.setData({
      hrStart: fmtMetric(summary.hrBefore),
      hrEnd: fmtMetric(summary.hrAfter),
      hrDirection: fmtDirection(summary.hrBefore, summary.hrAfter),
      rmssdStart: fmtMetric(summary.rmssdBefore),
      rmssdEnd: fmtMetric(summary.rmssdAfter),
      rmssdDirection: fmtDirection(summary.rmssdBefore, summary.rmssdAfter),
      durationText: fmtDuration(summary.durationMs != null ? summary.durationMs : summary.pacedMs),
      paceText: fmtPace(summary.endRateBpm)
    });

    try {
      var history = new HistoryStore(createStorageAdapter());
      history.push({
        ...summary,
        agent: 'Breath Coach',
        mode: (app && app.globalData && app.globalData.sourceMode) || 'mock',
        scenario: (app && app.globalData && app.globalData.mockScenario) || null
      });
    } catch (e) {
      /* storage may be limited in Simulator */
    }

    if (summary.aborted || summary.reason === 'display_off' || summary.reason === 'page_unload') {
      this.setData({ ttsSpeaking: false });
      this._kickSpeech();
      return;
    }

    this._speakSessionSummary(summary);
  },

  /**
   * Speak the wellness recap and listen for stop / again / home while it plays.
   * Label uses boolean `ttsSpeaking` (not a sticky string) and is cleared when
   * speak() settles or when playback is cancelled.
   */
  _speakSessionSummary(summary) {
    var self = this;
    var gen = (this._ttsGen || 0) + 1;
    this._ttsGen = gen;
    var finish = function () {
      if (self._ttsGen !== gen) return;
      self._ttsPending = false;
      self.setData({ ttsSpeaking: false });
      self._tts = null;
      self._kickSpeech();
    };
    try {
      var tts = createTtsAdapter();
      this._tts = tts;
      var speech = buildSummarySpeech(summary);
      if (tts.available()) {
        this._ttsPending = true;
        this.setData({ ttsSpeaking: true });
        // ASR must be live during TTS so voice "stop" can cancel playback.
        this._kickSpeech();
        Promise.resolve(tts.speak(speech)).then(finish, finish);
      } else {
        this.setData({ ttsSpeaking: false });
        this._kickSpeech();
      }
    } catch (e) {
      this.setData({ ttsSpeaking: false });
      this._kickSpeech();
    }
  },

  /** Cancel spoken summary playback immediately. Safe if nothing is speaking. */
  _stopSummarySpeech() {
    this._ttsGen = (this._ttsGen || 0) + 1;
    this._ttsPending = false;
    try {
      this._tts?.cancel?.();
    } catch (e) {
      /* ignore */
    }
    this._tts = null;
    this.setData({ ttsSpeaking: false });
  },

  onShow() {
    this._armedAt = Date.now();
    this._kickSpeech();
  },

  onHide() {
    this._stopSummarySpeech();
    this._speech?.stop?.();
  },

  onUnload() {
    this._stopSummarySpeech();
    this._speech?.stop?.();
  },

  _kickSpeech() {
    this._speech?.kick?.() || this._speech?.start?.();
  },

  onReady() {
    this._paintSummaryGraphs();
  },

  /** Full-session BPM + HRV from t0 → last sample (same stacked layout as session). */
  _paintSummaryGraphs() {
    var app = getApp();
    var series =
      (app && app.globalData && app.globalData.lastSessionSeries) || {
        bpm: [],
        hrv: [],
        t0: null,
        t1: null
      };
    var ctx = getCanvasContext(SUMMARY_GRAPH_ID, this);
    if (!ctx) return;

    var t0 = series.t0;
    var t1 = series.t1;
    if (t0 == null || t1 == null || t1 <= t0) {
      t0 = 0;
      t1 = 1000;
    }
    var visibleMs = Math.max(1000, t1 - t0);
    var bpmY = staticYRange(series.bpm || [], MIN_Y_SPAN_BPM);
    var hrvY = staticYRange(series.hrv || [], MIN_Y_SPAN_HRV);
    var hrvEmpty = !(series.hrv && series.hrv.length);

    try {
      drawDualSessionGraphs(ctx, {
        width: SUMMARY_GRAPH_W,
        height: SUMMARY_GRAPH_H,
        gap: DUAL_GRAPH_GAP,
        now: t1,
        visibleMs: visibleMs,
        bpm: { points: series.bpm || [], y: bpmY },
        hrv: { points: series.hrv || [], y: hrvY },
        hrvEstablishing: false,
        hrvPlaceholder: hrvEmpty ? 'no HRV' : null
      });
      flushCanvas(ctx);
    } catch (e) {
      console.warn('summary graph paint failed', e);
    }
  },

  again() {
    this._stopSummarySpeech();
    this._speech?.stop?.();
    wx.redirectTo({ url: '/pages/connect/index' });
  },

  /** bindtap HOME */
  home() {
    this.goHome();
  },

  /**
   * Navigate to Breath Coach start (home page). Used by bindtap, temple Enter
   * when HOME is highlighted, and voice "home".
   */
  goHome() {
    this.setData({ selectedIdx: 1 });
    this._stopSummarySpeech();
    this._speech?.stop?.();
    var url = '/pages/home/index';
    if (typeof wx.reLaunch === 'function') {
      wx.reLaunch({
        url: url,
        fail: function () {
          wx.redirectTo({ url: url });
        }
      });
    } else {
      wx.redirectTo({ url: url });
    }
  },

  _activateSelected() {
    if (this.data.selectedIdx === 0) {
      this.again();
    } else {
      // Temple Enter with HOME highlighted → Breath Coach start
      this.goHome();
    }
  },

  _selectButton(idx) {
    if (idx === this.data.selectedIdx) return;
    this.setData({ selectedIdx: idx });
  },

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
    var code = (event && event.code) || (event && event.key) || (event && event.detail && event.detail.code) || '';

    // Phantom key guard — drop keys within 800ms of page arm
    var now = Date.now();
    if (this._armedAt && now - this._armedAt < PHANTOM_WINDOW_MS) return;

    if (code === 'Backspace' || code === 'GlobalHook') return;

    if (code === 'Enter' || code === 'enter') {
      // Temple click: activate highlighted button (HOME → goHome)
      this._activateSelected();
      return;
    }

    // ArrowUp / ArrowLeft → previous (clamp at 0)
    // ArrowDown / ArrowRight → next (clamp at 1) — temple swipe highlight
    var isUp = code === 'ArrowUp' || code === 'ArrowLeft';
    var isDown = code === 'ArrowDown' || code === 'ArrowRight';
    if (!isUp && !isDown) return;

    // Dedupe alias: ArrowUp+ArrowLeft or ArrowDown+ArrowRight arrive together
    if (this._lastAliasAt && now - this._lastAliasAt < ALIAS_DEDUPE_MS) return;
    this._lastAliasAt = now;

    var cur = this.data.selectedIdx;
    if (isUp) {
      this._selectButton(cur > 0 ? cur - 1 : 0);
    } else {
      this._selectButton(cur < 1 ? cur + 1 : 1);
    }
  }
};
</script>

<page class="page-root">
  <!-- Band 1: full-session BPM + HRV (~85% width, centered, stacked) -->
  <view class="graphs-band">
    <canvas id="summaryGraphs" class="graph-canvas" width="408" height="94"></canvas>
  </view>

  <!-- Band 2: heading + reflective prompt -->
  <view class="heading-block">
    <text class="heading">{{heading}}</text>
    <text class="prompt">{{prompt}}</text>
  </view>

  <!-- Band 3: column headers — 16px -->
  <view class="col-headers">
    <text class="col-h-metric">METRIC</text>
    <text class="col-h-start">START</text>
    <text class="col-h-arrow"></text>
    <text class="col-h-end">END</text>
  </view>

  <!-- Band 4: HR comparison row — 32px -->
  <view class="metric-row">
    <view class="metric-label-col">
      <text class="metric-label">{{hrLabel}}</text>
      <text class="metric-unit">BPM</text>
    </view>
    <text class="metric-start">{{hrStart}}</text>
    <text class="metric-arrow">{{hrDirection}}</text>
    <text class="metric-end">{{hrEnd}}</text>
  </view>

  <!-- Band 5: RMSSD comparison row — 32px -->
  <view class="metric-row">
    <view class="metric-label-col">
      <text class="metric-label">{{rmssdLabel}}</text>
      <text class="metric-unit">ms</text>
    </view>
    <text class="metric-start">{{rmssdStart}}</text>
    <text class="metric-arrow">{{rmssdDirection}}</text>
    <text class="metric-end">{{rmssdEnd}}</text>
  </view>

  <!-- Band 6: duration + pace — 24px -->
  <view class="stats-row">
    <view class="stat-item">
      <text class="stat-label">SESSION DURATION</text>
      <text class="stat-value">{{durationText}}</text>
    </view>
    <view class="stat-item">
      <text class="stat-label">GUIDED BREATHING PACE</text>
      <text class="stat-value">{{paceText}}</text>
    </view>
  </view>

  <!-- Band 7: flex gap -->
  <view class="flex-gap"></view>

  <!-- TTS status — centered just above the two buttons; only while speaking -->
  <view class="tts-slot">
    <text ink:if="{{ttsSpeaking}}" class="tts-text">{{ttsLabel}}</text>
  </view>

  <!-- Band 8: two buttons — 44px -->
  <view class="btn-row">
    <view class="btn {{selectedIdx === 0 ? 'btn-selected' : ''}}" bindtap="again">
      <text class="btn-text {{selectedIdx === 0 ? 'btn-text-selected' : ''}}">BREATHE AGAIN</text>
    </view>
    <view class="btn {{selectedIdx === 1 ? 'btn-selected' : ''}}" bindtap="home">
      <text class="btn-text {{selectedIdx === 1 ? 'btn-text-selected' : ''}}">HOME</text>
    </view>
  </view>

  <!-- Band 9: disclaimer — 20px -->
  <view class="disclaimer-wrap">
    <text class="disclaimer">{{disclaimer}}</text>
  </view>
</page>

<style>
.page-root {
  width: 480px;
  height: 352px;
  padding: 12px 16px;
  box-sizing: border-box;
  background-color: #000000;
  color: #40ff5e;
  display: flex;
  flex-direction: column;
  align-items: center;
}

/* Band 1: full-session graphs — horizontally centered */
.graphs-band {
  width: 100%;
  margin-bottom: 4px;
  display: flex;
  flex-direction: row;
  justify-content: center;
  align-items: center;
  align-self: center;
}
.graph-canvas {
  width: 408px;
  height: 94px;
  margin-left: auto;
  margin-right: auto;
}

/* Band 2: heading + prompt */
.heading-block {
  height: 28px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}
.heading {
  font-size: 16px;
  font-weight: 500;
  color: rgba(64, 255, 94, 0.72);
}
.prompt {
  margin-top: 2px;
  font-size: 12px;
  font-weight: 400;
  color: rgba(64, 255, 94, 0.48);
}

/* Band 3: column headers — 16px */
.col-headers {
  height: 16px;
  width: 100%;
  display: flex;
  flex-direction: row;
  align-items: center;
}
.col-h-metric {
  width: 120px;
  font-size: 10px;
  font-weight: 400;
  color: rgba(64, 255, 94, 0.48);
}
.col-h-start {
  flex: 1 1 0;
  text-align: center;
  font-size: 10px;
  font-weight: 400;
  color: rgba(64, 255, 94, 0.48);
}
.col-h-arrow {
  width: 20px;
}
.col-h-end {
  flex: 1 1 0;
  text-align: center;
  font-size: 10px;
  font-weight: 400;
  color: rgba(64, 255, 94, 0.48);
}

/* Bands 4-5: metric rows — 32px each */
.metric-row {
  height: 32px;
  width: 100%;
  display: flex;
  flex-direction: row;
  align-items: center;
}
.metric-label-col {
  width: 120px;
  display: flex;
  flex-direction: column;
}
.metric-label {
  font-size: 10px;
  font-weight: 400;
  color: rgba(64, 255, 94, 0.48);
}
.metric-unit {
  font-size: 9px;
  font-weight: 400;
  color: rgba(64, 255, 94, 0.24);
}
.metric-start {
  flex: 1 1 0;
  text-align: center;
  font-size: 22px;
  font-weight: 500;
  font-family: monospace;
  color: rgba(64, 255, 94, 0.72);
}
.metric-arrow {
  width: 20px;
  text-align: center;
  font-size: 13px;
  font-weight: 500;
  color: rgba(64, 255, 94, 0.72);
}
.metric-end {
  flex: 1 1 0;
  text-align: center;
  font-size: 22px;
  font-weight: 500;
  font-family: monospace;
  color: #40ff5e;
}

/* Band 6: duration + pace — 24px */
.stats-row {
  height: 24px;
  width: 100%;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}
.stat-item {
  display: flex;
  flex-direction: column;
}
.stat-label {
  font-size: 10px;
  font-weight: 400;
  color: rgba(64, 255, 94, 0.48);
}
.stat-value {
  font-size: 13px;
  font-weight: 500;
  font-family: monospace;
  color: rgba(64, 255, 94, 0.72);
}

/* Band 7: flex gap */
.flex-gap {
  flex: 1 1 auto;
  min-height: 0;
}

/* TTS status — fixed slot just above buttons so layout does not jump */
.tts-slot {
  height: 14px;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}
.tts-text {
  font-size: 10px;
  font-weight: 400;
  color: rgba(64, 255, 94, 0.48);
  text-align: center;
}

/* Band 8: buttons — 44px */
.btn-row {
  height: 44px;
  width: 100%;
  display: flex;
  flex-direction: row;
  gap: 12px;
  align-items: center;
  justify-content: center;
}
.btn {
  flex: 1 1 0;
  min-width: 0;
  height: 32px;
  border: 2px solid #40ff5e;
  border-radius: 4px;
  background-color: #000000;
  display: flex;
  align-items: center;
  justify-content: center;
}
.btn-selected {
  background-color: rgba(64, 255, 94, 0.12);
}
.btn-text {
  font-size: 11px;
  font-weight: 500;
  color: rgba(64, 255, 94, 0.72);
}
.btn-text-selected {
  color: #40ff5e;
}

/* Band 9: disclaimer — 20px */
.disclaimer-wrap {
  height: 20px;
  width: 100%;
  display: flex;
  align-items: flex-end;
  justify-content: center;
}
.disclaimer {
  font-size: 10px;
  line-height: 1.35;
  color: rgba(64, 255, 94, 0.48);
  text-align: center;
}
</style>
