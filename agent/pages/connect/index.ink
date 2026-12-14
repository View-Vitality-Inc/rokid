<script def>
{
  "navigationBarTitleText": "Sensor",
  "description": "Choose demo signal or Polar H10. Simulator has no Bluetooth — use demo."
}
</script>

<script setup>
import { DISCLAIMER, BLUETOOTH_PERMISSION_STATUS } from '../../lib/constants.js';
import { createPlatform } from '../../adapters/platform.js';

const SCENARIO_BLURBS = {
  responder: 'RSA grows near 6/min — best midpoint demo',
  'non-responder': 'Flat HRV → pacer should slow',
  noisy: 'Ectopics / noise stress test',
  disconnect: 'Contact loss then early summary'
};

export default {
  data: {
    status: 'idle',
    statusLabel: 'Idle',
    bleNote: 'Simulator: no Bluetooth. Midpoint: tap Use demo signal.',
    disclaimer: DISCLAIMER,
    scenario: 'responder',
    scenarioBlurb: SCENARIO_BLURBS.responder,
    scenarios: ['responder', 'non-responder', 'noisy', 'disconnect']
  },
  onLoad() {
    const app = getApp();
    if (app?.globalData?.mockScenario) {
      const scenario = app.globalData.mockScenario;
      this.setData({
        scenario,
        scenarioBlurb: SCENARIO_BLURBS[scenario] || ''
      });
    }
    try {
      const report = createPlatform().report();
      const bleLine =
        'Platform: BLE=' +
        report.bluetooth +
        ' · speech=' +
        report.speech +
        ' · tts=' +
        report.tts;
      this.setData({
        bleNote: this.data.bleNote + ' · ' + bleLine
      });
    } catch {
      /* Simulator / missing APIs — demo path still works */
    }
  },
  useDemo() {
    const app = getApp();
    if (app?.globalData) {
      app.globalData.sourceMode = 'mock';
      app.globalData.mockScenario = this.data.scenario;
    }
    this.setData({ status: 'connected', statusLabel: 'Connected (demo)' });
    wx.navigateTo({ url: '/pages/session/index?mode=mock' });
  },
  pairSensor() {
    const platform = createPlatform();
    const app = getApp();
    if (!platform.bluetooth.available()) {
      if (app?.globalData) app.globalData.sourceMode = 'mock';
      this.setData({
        status: 'error',
        statusLabel: 'BLE unavailable here',
        bleNote:
          'Use demo signal in Simulator (no Bluetooth). Live H10 needs glasses + firmware ≥4.0.4. Permission: ' +
          BLUETOOTH_PERMISSION_STATUS
      });
      return;
    }
    if (app?.globalData) app.globalData.sourceMode = 'ble';
    this.setData({ status: 'connecting', statusLabel: 'Connecting (H10)…' });
    wx.navigateTo({ url: '/pages/session/index?mode=ble' });
  },
  cycleScenario() {
    const list = this.data.scenarios;
    const i = list.indexOf(this.data.scenario);
    const next = list[(i + 1) % list.length];
    this.setData({
      scenario: next,
      scenarioBlurb: SCENARIO_BLURBS[next] || ''
    });
  },
  backHome() {
    wx.navigateBack({ delta: 1 });
  }
};
</script>

<page class="page">
  <text class="heading">SENSOR</text>
  <text class="status">● {{statusLabel}}</text>
  <text class="meta">Polar H10 · Heart Rate Service 0x180D</text>
  <text class="meta">Demo: {{scenario}}</text>
  <text class="blurb">{{scenarioBlurb}}</text>
  <view class="row">
    <view class="btn primary" bindtap="useDemo"><text class="btn-text">Use demo signal</text></view>
    <view class="btn" bindtap="pairSensor"><text class="btn-text">Pair sensor</text></view>
  </view>
  <view class="link" bindtap="cycleScenario"><text class="link-text">Cycle demo scenario</text></view>
  <text class="note">{{bleNote}}</text>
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
}
.status {
  margin-top: 10px;
  font-size: 15px;
}
.meta {
  margin-top: 6px;
  font-size: 13px;
  color: rgba(64, 255, 94, 0.6);
}
.blurb {
  margin-top: 4px;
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
  border: 1px solid rgba(64, 255, 94, 0.4);
  border-radius: 6px;
}
.btn.primary {
  border-color: rgba(64, 255, 94, 0.8);
}
.btn-text {
  font-size: 15px;
}
.link {
  margin-top: 10px;
}
.link-text {
  font-size: 13px;
  color: rgba(64, 255, 94, 0.6);
}
.note {
  margin-top: 14px;
  font-size: 11px;
  color: rgba(64, 255, 94, 0.4);
  line-height: 1.35;
}
.disclaimer {
  margin-top: 10px;
  font-size: 11px;
  color: rgba(64, 255, 94, 0.4);
}
</style>
