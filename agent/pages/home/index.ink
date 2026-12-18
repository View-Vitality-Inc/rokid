<script def>
{
  "navigationBarTitleText": "Breath Coach",
  "description": "Start a guided breathing reset. Voice: start a reset. Wellness only — not a medical device."
}
</script>

<script setup>
import { DISCLAIMER, AGENT_DISPLAY_NAME } from '../../lib/constants.js';
import { createSpeechAdapter } from '../../adapters/speech-adapter.js';

export default {
  data: {
    title: AGENT_DISPLAY_NAME,
    subtitle: 'Live Biometrics and Guided Breathing',
    ctaLabel: 'START SESSION',
    voiceCmd: 'Start session',
    instructLine: 'Tap once or say \u201CStart session\u201D',
    disclaimer: DISCLAIMER
  },
  onLoad() {
    const app = getApp();
    if (app && app.globalData) {
      app.globalData.sourceMode = 'mock';
    }
    const self = this;
    this._speech = createSpeechAdapter({
      onCommand: (cmd) => {
        if (cmd === 'start' || cmd === 'begin') self.startSession();
      }
    });
    this._speech.start();
  },
  onShow() {
    // Reclaim mic after navigateBack / reLaunch (stacked pages must not keep ASR).
    this._kickSpeech();
  },
  onHide() {
    // navigateTo leaves this page stacked — release mic so connect can own ASR.
    this._speech?.stop?.();
  },
  onUnload() {
    this._speech?.stop?.();
  },
  onReady() {
    this._drawFlowerOfLife();
  },
  _kickSpeech() {
    this._speech?.kick?.() || this._speech?.start?.();
  },
  _drawFlowerOfLife() {
    const ctx = wx.createCanvasContext('flowerCanvas');
    if (!ctx) return;
    const w = 120;
    const h = 120;
    const cx = w / 2;
    const cy = h / 2;
    const r = 18;

    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(64,255,94,0.48)';
    ctx.lineWidth = 1;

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
  startSession() {
    const now = Date.now();
    if (this._lastStartAt && now - this._lastStartAt < 400) return;
    this._lastStartAt = now;
    // Release mic before stack push so connect onLoad/onShow can start ASR.
    this._speech?.stop?.();
    wx.navigateTo({ url: '/pages/connect/index' });
  },
  onVoiceWakeup(event) {
    // Wake only arms ASR — button actions come from spoken phrases via speech-adapter.
    try {
      event?.preventDefault?.();
    } catch {
      /* ignore */
    }
    this._kickSpeech();
  },
  onKeyUp(event) {
    this._kickSpeech();
    const code = event?.code || event?.key || event?.detail?.code || '';
    if (code === 'Backspace') return;
    if (code === 'Enter' || code === 'enter') {
      this.startSession();
    }
  }
};
</script>

<page class="page-root">
  <canvas id="flowerCanvas" class="flower-canvas" width="120" height="120"></canvas>

  <view class="title-block">
    <text class="title">{{title}}</text>
  </view>

  <view class="subtitle-block">
    <text class="subtitle">{{subtitle}}</text>
  </view>

  <view class="flex-gap"></view>

  <view class="cta-row">
    <view class="cta-wrap">
      <view class="cta" bindtap="startSession">
        <text class="cta-text">{{ctaLabel}}</text>
      </view>
      <text class="voice-cmd">{{voiceCmd}}</text>
    </view>
  </view>

  <text class="instruct">{{instructLine}}</text>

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

/* Band 1: Flower of Life canvas — 120px */
.flower-canvas {
  width: 120px;
  height: 120px;
}

/* Band 2: title — 32px */
.title-block {
  height: 32px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}
.title {
  font-size: 22px;
  font-weight: 500;
  color: #40ff5e;
}

/* Band 3: subtitle — 20px */
.subtitle-block {
  height: 20px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}
.subtitle {
  font-size: 12px;
  font-weight: 400;
  color: rgba(64, 255, 94, 0.72);
}

/* Band 4: negative space — flex 56px */
.flex-gap {
  flex: 1 1 auto;
  min-height: 0;
}

/* Band 5: START SESSION button + voice hint */
.cta-row {
  display: flex;
  align-items: center;
  justify-content: center;
}
.cta-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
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
.voice-cmd {
  margin-top: 2px;
  font-size: 9px;
  font-style: italic;
  font-weight: 400;
  color: rgba(64, 255, 94, 0.48);
  text-align: center;
}

/* Band 6: instruction — 16px */
.instruct {
  height: 16px;
  font-size: 10px;
  color: rgba(64, 255, 94, 0.48);
  text-align: center;
}

/* Band 7: disclaimer — 40px, bottom-anchored */
.disclaimer-wrap {
  height: 40px;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  width: 100%;
}
.disclaimer {
  font-size: 10px;
  line-height: 1.35;
  color: rgba(64, 255, 94, 0.48);
  text-align: center;
}
</style>