<script def>
{
  "navigationBarTitleText": "Sensor",
  "description": "Choose demo signal or Polar H10. Simulator has no Bluetooth — use demo. Temple: swipe cycles focus demo|pair|dbg; Enter activates."
}
</script>

<script setup>
import { DISCLAIMER, BLUETOOTH_PERMISSION_STATUS } from '../../lib/constants.js';
import { createPlatform } from '../../adapters/platform.js';
import {
  collectBleDiagnostics,
  cycleConnectFocus,
  extractKeyCode,
  formatBleDiagLines,
  isTempleSwipeCode,
  templeSwipeDelta,
  TEMPLE_SWIPE_DEBOUNCE_MS
} from '../../lib/hardware-debug.js';

const SCENARIO_BLURBS = {
  responder: 'RSA grows near 6/min — best midpoint demo',
  'non-responder': 'Flat HRV → pacer should slow',
  noisy: 'Ectopics / noise stress test',
  disconnect: 'Contact loss then early summary'
};

const FOCUS_HINT = {
  demo: 'Focus: DEMO — Enter starts demo',
  pair: 'Focus: PAIR — Enter pairs H10',
  dbg: 'Focus: DBG — Enter toggles/refresh DBG'
};

export default {
  data: {
    status: 'idle',
    statusLabel: 'Idle',
    bleNote: 'Wireless path: Package → Hi Rokid → Update glasses resource.',
    debugVisible: true,
    debugText: 'Refreshing BLE diagnostics…',
    disclaimer: DISCLAIMER,
    scenario: 'responder',
    scenarioBlurb: SCENARIO_BLURBS.responder,
    scenarios: ['responder', 'non-responder', 'noisy', 'disconnect'],
    focus: 'demo',
    focusHint: FOCUS_HINT.demo,
    demoClass: 'btn primary focused',
    pairClass: 'btn',
    dbgClass: 'link'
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
    this._setFocus('demo');
    this.refreshDebug();
  },
  _setFocus(focus) {
    const f = focus || 'demo';
    this.setData({
      focus: f,
      focusHint: FOCUS_HINT[f] || FOCUS_HINT.demo,
      demoClass: f === 'demo' ? 'btn primary focused' : 'btn primary',
      pairClass: f === 'pair' ? 'btn focused' : 'btn',
      dbgClass: f === 'dbg' ? 'link focused' : 'link'
    });
  },
  async refreshDebug() {
    try {
      const platform = createPlatform();
      const diag = await collectBleDiagnostics({
        bleAdapter: platform.bluetooth,
        permissionStatus: BLUETOOTH_PERMISSION_STATUS
      });
      const lines = formatBleDiagLines(diag);
      const report = platform.report();
      this.setData({
        debugText: lines.join('\n'),
        bleNote:
          'Platform speech=' +
          report.speech +
          ' · tts=' +
          report.tts +
          ' · Swipe focus · Enter activates. Permission: ' +
          BLUETOOTH_PERMISSION_STATUS
      });
    } catch (err) {
      this.setData({
        debugText: 'diag failed: ' + String(err?.message || err),
        bleNote: 'Diagnostics failed — demo signal still available.'
      });
    }
  },
  toggleDebug() {
    if (this.data.debugVisible) {
      this.setData({ debugVisible: false });
      return;
    }
    this.setData({ debugVisible: true });
    this.refreshDebug();
  },
  activateFocus() {
    const f = this.data.focus || 'demo';
    if (f === 'pair') this.pairSensor();
    else if (f === 'dbg') this.toggleDebug();
    else this.useDemo();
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
  /**
   * requestDevice MUST run here under temple Enter (user gesture).
   * Session must not call the picker — that caused reconnect#5 + QuickJS unknown.
   */
  async pairSensor() {
    const platform = createPlatform();
    const app = getApp();
    if (!platform.bluetooth.available()) {
      if (app?.globalData) {
        app.globalData.sourceMode = 'mock';
        app.globalData.bleDevice = null;
      }
      this.setData({
        status: 'error',
        statusLabel: 'BLE unavailable here',
        bleNote:
          'Use demo signal (Simulator / no navigator.bluetooth). Live H10 needs glasses + firmware ≥4.0.4. Permission: ' +
          BLUETOOTH_PERMISSION_STATUS
      });
      this.refreshDebug();
      return;
    }
    this.setData({ status: 'connecting', statusLabel: 'Pick H10…' });
    try {
      const device = await platform.bluetooth.requestDevice();
      if (app?.globalData) {
        app.globalData.sourceMode = 'ble';
        app.globalData.bleDevice = device;
      }
      this.setData({ status: 'connecting', statusLabel: 'Connecting (H10)…' });
      wx.navigateTo({ url: '/pages/session/index?mode=ble' });
    } catch (err) {
      if (app?.globalData) app.globalData.bleDevice = null;
      this.setData({
        status: 'error',
        statusLabel: 'Pair failed',
        bleNote:
          'requestDevice: ' +
          String(err?.message || err) +
          ' — quit Polar app, wear moist H10, HUD bright; filter=Polar H10|0x180D (no MAC). Retry PAIR Enter'
      });
      this.refreshDebug();
    }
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
  },
  onVoiceWakeup(event) {
    try {
      event?.preventDefault?.();
    } catch {
      /* ignore */
    }
    this.activateFocus();
  },
  /**
   * Swipe cycles focus demo|pair|dbg (replaces swipe-only DBG toggle on Connect).
   * Enter activates focused action. Never GlobalHook / Backspace.
   * Session page still uses swipe-only DBG toggle.
   */
  onKeyUp(event) {
    const code = extractKeyCode(event);
    if (code === 'Backspace' || code === 'GlobalHook') return;
    if (isTempleSwipeCode(code)) {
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
      const delta = templeSwipeDelta(code) || 1;
      this._setFocus(cycleConnectFocus(this.data.focus || 'demo', delta));
      return;
    }
    if (code === 'Enter' || code === 'enter') {
      const now = Date.now();
      if (this._lastEnterAt && now - this._lastEnterAt < 400) return;
      this._lastEnterAt = now;
      this.activateFocus();
    }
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
    <view class="{{demoClass}}" bindtap="useDemo"><text class="btn-text">Use demo signal</text></view>
    <view class="{{pairClass}}" bindtap="pairSensor"><text class="btn-text">Pair sensor</text></view>
  </view>
  <view class="row secondary">
    <view class="link" bindtap="cycleScenario"><text class="link-text">Cycle demo scenario</text></view>
    <view class="{{dbgClass}}" bindtap="toggleDebug"><text class="link-text">DBG</text></view>
  </view>
  <text class="hint">{{focusHint}}</text>
  <text class="hint muted">Swipe cycle DEMO→PAIR→DBG · Enter activates · Double-tap Back exits</text>
  <text wx:if="{{debugVisible}}" class="debug">{{debugText}}</text>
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
  overflow-y: auto;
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
.row.secondary {
  margin-top: 10px;
  justify-content: space-between;
}
.btn {
  padding: 8px 12px;
  border: 1px solid rgba(64, 255, 94, 0.4);
  border-radius: 6px;
}
.btn.primary {
  border-color: rgba(64, 255, 94, 0.8);
}
.btn.focused,
.link.focused {
  border-color: #40ff5e;
  background: rgba(64, 255, 94, 0.12);
}
.link {
  padding: 4px 8px;
  border: 1px solid transparent;
  border-radius: 4px;
}
.btn-text {
  font-size: 15px;
}
.link-text {
  font-size: 13px;
  color: rgba(64, 255, 94, 0.6);
}
.hint {
  margin-top: 8px;
  font-size: 11px;
  color: rgba(64, 255, 94, 0.7);
}
.hint.muted {
  margin-top: 2px;
  color: rgba(64, 255, 94, 0.4);
}
.debug {
  margin-top: 8px;
  font-size: 9px;
  line-height: 1.3;
  color: rgba(64, 255, 94, 0.55);
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 110px;
  overflow-y: auto;
}
.note {
  margin-top: 10px;
  font-size: 11px;
  color: rgba(64, 255, 94, 0.4);
  line-height: 1.35;
}
.disclaimer {
  margin-top: 8px;
  font-size: 11px;
  color: rgba(64, 255, 94, 0.4);
}
</style>
