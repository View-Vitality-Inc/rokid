<script def>
{
  "navigationBarTitleText": "Session",
  "description": "Guided breathing session with live HR/RMSSD and adaptive pacer. DBG overlay for wireless bring-up without logcat."
}
</script>

<script setup>
import { MockHeartRateSource } from '../../lib/mock-heart-rate-source.js';
import { BleHeartRateSource } from '../../lib/ble-heart-rate-source.js';
import { SessionOrchestrator } from '../../lib/session-orchestrator.js';
import { createSpeechAdapter } from '../../adapters/speech-adapter.js';
import { DISCLAIMER } from '../../lib/constants.js';
import {
  extractKeyCode,
  formatSessionDebugLines,
  isTempleSwipeCode,
  TEMPLE_SWIPE_DEBOUNCE_MS
} from '../../lib/hardware-debug.js';

function fmtMs(ms) {
  if (ms == null || !Number.isFinite(ms)) return '--:--';
  const s = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return String(m) + ':' + String(r).padStart(2, '0');
}

function fmtRmssd(v) {
  return v == null || !Number.isFinite(v) ? '—' : String(Math.round(v));
}

export default {
  data: {
    phaseLabel: 'Starting…',
    hrText: '—',
    rmssdText: '—',
    trendText: '',
    pacerLabel: 'UNPACED',
    rateText: '6.0 bpm',
    timingText: 'baseline unpaced',
    leftText: '',
    adaptText: 'last adapt: —',
    modeLabel: 'mock',
    debugVisible: false,
    debugText: '',
    disclaimer: DISCLAIMER
  },
  onLoad() {
    const app = getApp();
    const mode = app?.globalData?.sourceMode || 'mock';
    const scenario = app?.globalData?.mockScenario || 'responder';
    const bleDevice = app?.globalData?.bleDevice || null;
    if (app?.globalData) app.globalData.bleDevice = null;
    this._mode = mode;
    this._lastError = null;
    const source =
      mode === 'ble'
        ? new BleHeartRateSource({
            device: bleDevice,
            allowPicker: false
          })
        : new MockHeartRateSource({ scenario });
    this._source = source;
    const self = this;
    this._orch = new SessionOrchestrator({
      source,
      onUpdate(snap) {
        self._applySnap(snap);
      }
    });
    this._speech = createSpeechAdapter({
      onCommand: (cmd) => self._onVoiceCmd(cmd)
    });
    this._speech.start();
    this.setData({ modeLabel: mode });
    this._orch.start().catch((err) => {
      self._lastError = String(err?.message || err);
      self.setData({
        phaseLabel: 'ERROR',
        adaptText:
          mode === 'ble'
            ? 'BLE connect failed — try demo signal'
            : 'mock source failed',
        debugVisible: true,
        debugText: formatSessionDebugLines({
          mode,
          sourceState: source.getState?.(),
          lastError: self._lastError,
          parseErrors: source.getParseErrorCount?.() || 0,
          reconnectAttempt: source.getDebugSnapshot?.()?.reconnectAttempt || 0
        }).join('\n')
      });
      console.warn(err);
    });
    this._armUiTick();
  },
  /**
   * 2-finger double-tap blanks the HUD but historically left timers/orchestrator
   * running → countdown continued and SUMMARY+TTS still fired. Abort here.
   * 1-finger double-tap Back remains unintercepted (Backspace → host); that path
   * also hits onHide/onUnload and must not open summary TTS.
   */
  onHide() {
    this._abortSession('display_off');
  },
  onUnload() {
    this._abortSession('page_unload');
  },
  _armUiTick() {
    const tick = () => {
      if (!this._orch || this._orch._ended) return;
      this._orch._tickPacer(0.25);
      this._applySnap(this._orch.snapshot());
      this._uiTimer = setTimeout(tick, 250);
    };
    this._uiTimer = setTimeout(tick, 250);
  },
  _applySnap(snap) {
    if (!snap || this._suppressSummaryNav) return;
    const left =
      snap.phase === 'PACED'
        ? 'paced ' + fmtMs(snap.pacedLeftMs) + ' left'
        : snap.phase === 'BASELINE'
          ? 'baseline ' + fmtMs(Math.max(0, 60000 - snap.phaseElapsedMs))
          : snap.phase;
    const dbg = snap.sourceDebug || {};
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
    const patch = {
      phaseLabel: snap.phase,
      hrText: snap.hrBpm != null ? String(snap.hrBpm) : '—',
      rmssdText: fmtRmssd(snap.rmssd),
      trendText:
        snap.rmssdTrend === 'up' ? '▲' : snap.rmssdTrend === 'down' ? '▼' : '',
      pacerLabel: snap.pacer?.label || '—',
      rateText: (snap.pacer?.rateBpm != null ? snap.pacer.rateBpm.toFixed(1) : '6.0') + ' bpm',
      timingText:
        snap.phase === 'BASELINE'
          ? 'unpaced baseline'
          : (snap.pacer?.inhaleS?.toFixed?.(1) || '4.0') +
            's ↑  ·  ' +
            (snap.pacer?.exhaleS?.toFixed?.(1) || '6.0') +
            's ↓',
      leftText: left,
      adaptText: 'last adapt: ' + (snap.pacer?.lastReason || '—'),
      modeLabel: this._mode || 'mock'
    };
    if (this.data.debugVisible) {
      patch.debugText = debugLines.join('\n');
    }
    this._lastDebugText = debugLines.join('\n');
    this.setData(patch);
    if (snap.phase === 'SUMMARY' && !this._navigating) {
      this._navigating = true;
      const app = getApp();
      if (app?.globalData) app.globalData.lastSummary = snap.summary;
      this._tearDown();
      wx.redirectTo({ url: '/pages/summary/index' });
    }
  },
  toggleDebug() {
    const next = !this.data.debugVisible;
    this.setData({
      debugVisible: next,
      debugText: next ? this._lastDebugText || '…' : ''
    });
  },
  /**
   * Temple swipe toggles DBG (no touch HUD). Never GlobalHook / Backspace —
   * double-tap Back must reach the host (leave session / close agent).
   */
  onKeyUp(event) {
    const code = extractKeyCode(event);
    if (code === 'Backspace' || code === 'GlobalHook') return;
    if (!isTempleSwipeCode(code)) return;
    const now = Date.now();
    if (this._lastSwipeAt && now - this._lastSwipeAt < TEMPLE_SWIPE_DEBOUNCE_MS) {
      try {
        event?.preventDefault?.();
      } catch {
        /* ignore */
      }
      return;
    }
    this._lastSwipeAt = now;
    try {
      event?.preventDefault?.();
    } catch {
      /* ignore */
    }
    this.toggleDebug();
  },
  _onVoiceCmd(cmd) {
    if (cmd === 'stop') this.endSession();
    else if (cmd === 'slower') this.slower();
    else if (cmd === 'faster') this.faster();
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
  /** Stop timers/source without SUMMARY navigation or TTS. */
  _abortSession(reason) {
    if (this._aborted) {
      this._tearDown();
      return;
    }
    this._aborted = true;
    this._suppressSummaryNav = true;
    this._navigating = true;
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
    this._speech?.stop?.();
    // Prefer abort (no SUMMARY). Legacy stop only if somehow still running.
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

<page class="page">
  <view class="metrics">
    <text class="hr">{{hrText}} bpm</text>
    <text class="rmssd">RMSSD {{rmssdText}} ms {{trendText}}</text>
  </view>
  <view class="meta-row">
    <text class="mode">src {{modeLabel}}</text>
    <view class="chip tiny" bindtap="toggleDebug"><text class="chip-text">DBG</text></view>
  </view>
  <text class="hint">Swipe → DBG · voice “stop” · 1-tap Back exits · 2-finger blanks &amp; aborts</text>
  <view class="rule"></view>
  <view class="pacer">
    <text class="pacer-label">{{pacerLabel}}</text>
    <text class="timing">{{timingText}}</text>
    <text class="rate">rate {{rateText}}</text>
  </view>
  <text class="phase">{{leftText}}</text>
  <text class="adapt">{{adaptText}}</text>
  <text wx:if="{{debugVisible}}" class="debug">{{debugText}}</text>
  <view class="controls">
    <view class="chip" bindtap="slower"><text class="chip-text">slower</text></view>
    <view class="chip" bindtap="faster"><text class="chip-text">faster</text></view>
    <view class="chip" bindtap="endSession"><text class="chip-text">stop</text></view>
  </view>
</page>

<style>
.page {
  width: 480px;
  height: 352px;
  padding: 12px 16px;
  box-sizing: border-box;
  background: #000;
  color: #40ff5e;
}
.metrics {
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  align-items: baseline;
}
.hr {
  font-size: 24px;
  font-weight: 600;
}
.rmssd {
  font-size: 15px;
  color: rgba(64, 255, 94, 0.6);
}
.meta-row {
  margin-top: 4px;
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  align-items: center;
}
.mode {
  font-size: 11px;
  color: rgba(64, 255, 94, 0.45);
}
.hint {
  margin-top: 4px;
  font-size: 10px;
  color: rgba(64, 255, 94, 0.4);
}
.rule {
  margin-top: 6px;
  height: 1px;
  background: rgba(64, 255, 94, 0.24);
}
.pacer {
  margin-top: 20px;
  align-items: center;
  display: flex;
  flex-direction: column;
}
.pacer-label {
  font-size: 32px;
  font-weight: 600;
  letter-spacing: 2px;
}
.timing {
  margin-top: 10px;
  font-size: 15px;
  color: rgba(64, 255, 94, 0.6);
}
.rate {
  margin-top: 4px;
  font-size: 13px;
  color: rgba(64, 255, 94, 0.6);
}
.phase {
  margin-top: 16px;
  font-size: 13px;
  color: rgba(64, 255, 94, 0.6);
}
.adapt {
  margin-top: 4px;
  font-size: 11px;
  color: rgba(64, 255, 94, 0.4);
}
.debug {
  margin-top: 6px;
  font-size: 9px;
  line-height: 1.3;
  color: rgba(64, 255, 94, 0.55);
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 90px;
  overflow-y: auto;
}
.controls {
  margin-top: 12px;
  display: flex;
  flex-direction: row;
  gap: 10px;
}
.chip {
  padding: 6px 10px;
  border: 1px solid rgba(64, 255, 94, 0.4);
  border-radius: 4px;
}
.chip.tiny {
  padding: 2px 8px;
}
.chip-text {
  font-size: 13px;
}
</style>
