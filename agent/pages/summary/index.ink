<script def>
{
  "navigationBarTitleText": "Summary",
  "description": "Session summary with TTS wellness recap. Not a medical device."
}
</script>

<script setup>
import { createTtsAdapter, buildSummarySpeech } from '../../adapters/tts-adapter.js';
import { createStorageAdapter } from '../../adapters/storage-adapter.js';
import { HistoryStore } from '../../lib/history-store.js';
import { DISCLAIMER } from '../../lib/constants.js';

function roundOrDash(v) {
  return v == null || !Number.isFinite(v) ? '—' : String(Math.round(v));
}

export default {
  data: {
    hrLine: 'HR  — → —',
    rmssdLine: 'RMSSD  — → — ms',
    rateLine: 'rate ended — bpm',
    disclaimer: DISCLAIMER,
    ttsStatus: ''
  },
  onLoad() {
    const app = getApp();
    const summary = app?.globalData?.lastSummary || {
      hrBefore: null,
      hrAfter: null,
      rmssdBefore: null,
      rmssdAfter: null,
      endRateBpm: 6,
      pacedMs: 240000,
      reason: 'unknown'
    };

    this.setData({
      hrLine:
        'HR  ' +
        roundOrDash(summary.hrBefore) +
        ' → ' +
        roundOrDash(summary.hrAfter),
      rmssdLine:
        'RMSSD  ' +
        roundOrDash(summary.rmssdBefore) +
        ' → ' +
        roundOrDash(summary.rmssdAfter) +
        ' ms',
      rateLine:
        'rate ended ' +
        (summary.endRateBpm != null ? Number(summary.endRateBpm).toFixed(1) : '—') +
        ' bpm · paced ' +
        Math.round((summary.pacedMs || 0) / 1000) +
        's'
    });

    try {
      const history = new HistoryStore(createStorageAdapter());
      history.push({
        ...summary,
        agent: 'Breath Coach',
        mode: app?.globalData?.sourceMode || 'mock',
        scenario: app?.globalData?.mockScenario || null
      });
    } catch (e) {
      /* storage may be limited in Simulator */
    }

    // Abort / display-off / unload must never speak a wellness summary.
    if (summary?.aborted || summary?.reason === 'display_off' || summary?.reason === 'page_unload') {
      this.setData({ ttsStatus: '' });
      return;
    }
    const tts = createTtsAdapter();
    const speech = buildSummarySpeech(summary);
    if (tts.available()) {
      this.setData({ ttsStatus: 'Speaking summary…' });
      tts.speak(speech).then(() => this.setData({ ttsStatus: '' }));
    } else {
      this.setData({ ttsStatus: 'TTS unavailable in this runtime — text only' });
    }
  },
  again() {
    wx.redirectTo({ url: '/pages/connect/index' });
  },
  home() {
    wx.reLaunch({ url: '/pages/home/index' });
  }
};
</script>

<page class="page">
  <text class="heading">SESSION SUMMARY</text>
  <text class="line">{{hrLine}}</text>
  <text class="line">{{rmssdLine}}</text>
  <text class="line muted">{{rateLine}}</text>
  <text class="tts">{{ttsStatus}}</text>
  <view class="row">
    <view class="btn" bindtap="again"><text class="btn-text">Again</text></view>
    <view class="btn" bindtap="home"><text class="btn-text">Home</text></view>
  </view>
  <text class="disclaimer">{{disclaimer}}</text>
</page>

<style>
.page {
  width: 480px;
  min-height: 200px;
  max-height: 352px;
  padding: 12px 16px;
  box-sizing: border-box;
  background: #000;
  color: #40ff5e;
}
.heading {
  font-size: 18px;
  font-weight: 600;
  margin-bottom: 12px;
}
.line {
  font-size: 15px;
  margin-top: 6px;
}
.muted {
  color: rgba(64, 255, 94, 0.6);
}
.tts {
  margin-top: 14px;
  font-size: 11px;
  color: rgba(64, 255, 94, 0.4);
}
.row {
  margin-top: 18px;
  display: flex;
  flex-direction: row;
  gap: 12px;
}
.btn {
  padding: 8px 12px;
  border: 1px solid rgba(64, 255, 94, 0.6);
  border-radius: 6px;
}
.btn-text {
  font-size: 15px;
}
.disclaimer {
  margin-top: 16px;
  font-size: 11px;
  color: rgba(64, 255, 94, 0.4);
  line-height: 1.35;
}
</style>
