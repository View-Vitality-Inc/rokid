<script def>
{
  "navigationBarTitleText": "Session",
  "description": "Guided breathing session with live HR/RMSSD and adaptive pacer. Say stop to end."
}
</script>

<script setup>
import { MockHeartRateSource } from '../../lib/mock-heart-rate-source.js';
import { BleHeartRateSource } from '../../lib/ble-heart-rate-source.js';
import { SessionOrchestrator } from '../../lib/session-orchestrator.js';
import { createSpeechAdapter } from '../../adapters/speech-adapter.js';
import { DISCLAIMER } from '../../lib/constants.js';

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
    disclaimer: DISCLAIMER
  },
  onLoad() {
    const app = getApp();
    const mode = app?.globalData?.sourceMode || 'mock';
    const scenario = app?.globalData?.mockScenario || 'responder';
    const source =
      mode === 'ble'
        ? new BleHeartRateSource()
        : new MockHeartRateSource({ scenario });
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
    this._orch.start().catch((err) => {
      self.setData({
        phaseLabel: 'ERROR',
        adaptText: mode === 'ble' ? 'BLE connect failed — try demo signal' : 'mock source failed'
      });
      console.warn(err);
    });
    this._armUiTick();
  },
  onUnload() {
    this._tearDown();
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
    if (!snap) return;
    const left =
      snap.phase === 'PACED'
        ? 'paced ' + fmtMs(snap.pacedLeftMs) + ' left'
        : snap.phase === 'BASELINE'
          ? 'baseline ' + fmtMs(Math.max(0, 60000 - snap.phaseElapsedMs))
          : snap.phase;
    this.setData({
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
      adaptText: 'last adapt: ' + (snap.pacer?.lastReason || '—')
    });
    if (snap.phase === 'SUMMARY' && !this._navigating) {
      this._navigating = true;
      const app = getApp();
      if (app?.globalData) app.globalData.lastSummary = snap.summary;
      this._tearDown();
      wx.redirectTo({ url: '/pages/summary/index' });
    }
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
  _tearDown() {
    if (this._uiTimer) clearTimeout(this._uiTimer);
    this._uiTimer = null;
    this._speech?.stop?.();
    if (this._orch && !this._orch._ended) {
      try {
        this._orch.stop('page_unload');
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
  <view class="rule"></view>
  <view class="pacer">
    <text class="pacer-label">{{pacerLabel}}</text>
    <text class="timing">{{timingText}}</text>
    <text class="rate">rate {{rateText}}</text>
  </view>
  <text class="phase">{{leftText}}</text>
  <text class="adapt">{{adaptText}}</text>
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
.rule {
  margin-top: 8px;
  height: 1px;
  background: rgba(64, 255, 94, 0.24);
}
.pacer {
  margin-top: 28px;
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
  margin-top: 24px;
  font-size: 13px;
  color: rgba(64, 255, 94, 0.6);
}
.adapt {
  margin-top: 4px;
  font-size: 11px;
  color: rgba(64, 255, 94, 0.4);
}
.controls {
  margin-top: 16px;
  display: flex;
  flex-direction: row;
  gap: 10px;
}
.chip {
  padding: 6px 10px;
  border: 1px solid rgba(64, 255, 94, 0.4);
  border-radius: 4px;
}
.chip-text {
  font-size: 13px;
}
</style>
