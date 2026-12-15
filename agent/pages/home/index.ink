<script def>
{
  "navigationBarTitleText": "Breath Coach",
  "description": "Start a guided breathing reset. Voice: start a reset. Wellness only — not a medical device."
}
</script>

<script setup>
import { DISCLAIMER } from '../../lib/constants.js';

export default {
  data: {
    title: 'BREATH COACH',
    subtitle: 'Live HR + guided breathing',
    disclaimer: DISCLAIMER,
    mockHint: 'Simulator: no Bluetooth — use demo signal next',
    flowHint: 'Home → Sensor → Use demo signal → Session → Summary'
  },
  onLoad() {
    const app = getApp();
    if (app && app.globalData) {
      app.globalData.sourceMode = 'mock';
    }
  },
  startSession() {
    const now = Date.now();
    if (this._lastStartAt && now - this._lastStartAt < 400) return;
    this._lastStartAt = now;
    wx.navigateTo({ url: '/pages/connect/index' });
  },
  onVoiceWakeup(event) {
    try {
      event?.preventDefault?.();
    } catch {
      /* ignore */
    }
    this.startSession();
  },
  /**
   * Confirm = Enter only. Do NOT map GlobalHook — temple double-tap can
   * arrive as two GlobalHooks and would steal OS Back (close agent).
   * Never intercept Backspace — host default closes agent at root.
   */
  onKeyUp(event) {
    const code = event?.code || event?.key || event?.detail?.code || '';
    if (code === 'Backspace') return; // host: back / close agent
    if (code === 'Enter' || code === 'enter') {
      this.startSession();
    }
  },
  handleKey(e) {
    const key = e?.key || e?.detail?.key || e?.code;
    if (key === 'Backspace') return;
    if (key === 'Enter' || key === 'enter') this.startSession();
  }
};
</script>

<page class="page" bindkeyup="handleKey">
  <view class="row brand">
    <text class="title">{{title}}</text>
    <text class="badge">mock</text>
  </view>
  <text class="subtitle">{{subtitle}}</text>
  <text class="hint">{{mockHint}}</text>
  <text class="flow">{{flowHint}}</text>
  <view class="cta" bindtap="startSession">
    <text class="cta-text" bindtap="startSession">Start session</text>
  </view>
  <text class="voice">Voice: “start a reset” · Confirm/Enter → Sensor · Double-tap Back exits</text>
  <text class="disclaimer">{{disclaimer}}</text>
</page>

<style>
.page {
  width: 480px;
  min-height: 200px;
  max-height: 352px;
  padding: 12px 16px;
  box-sizing: border-box;
  background-color: #000000;
  color: #40ff5e;
}
.row {
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  align-items: center;
}
.brand {
  margin-bottom: 4px;
}
.title {
  font-size: 24px;
  font-weight: 600;
  letter-spacing: 1px;
}
.badge {
  font-size: 11px;
  color: rgba(64, 255, 94, 0.4);
  border: 1px solid rgba(64, 255, 94, 0.4);
  padding: 2px 6px;
  border-radius: 4px;
}
.subtitle {
  font-size: 15px;
  color: rgba(64, 255, 94, 0.6);
  margin-top: 4px;
}
.hint {
  margin-top: 12px;
  font-size: 13px;
  color: rgba(64, 255, 94, 0.4);
}
.flow {
  margin-top: 6px;
  font-size: 11px;
  color: rgba(64, 255, 94, 0.4);
}
.cta {
  margin-top: 20px;
  padding: 10px 14px;
  border: 1px solid rgba(64, 255, 94, 0.6);
  border-radius: 6px;
  align-self: flex-start;
}
.cta-text {
  font-size: 18px;
  color: #40ff5e;
}
.voice {
  margin-top: 12px;
  font-size: 11px;
  color: rgba(64, 255, 94, 0.4);
}
.disclaimer {
  margin-top: 16px;
  font-size: 11px;
  color: rgba(64, 255, 94, 0.4);
  line-height: 1.35;
}
</style>
