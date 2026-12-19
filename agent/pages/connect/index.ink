<script def>
{
  "navigationBarTitleText": "Connect Sensor",
  "description": "Prepare and pair Polar H10 chest strap. If no H10 is listed, use demo signal. Enter pairs / begins. Dev mode: ArrowDown x3."
}
</script>

<script setup>
import {
  DISCLAIMER,
  BOX_PROTOCOLS,
  DEFAULT_BOX_PROTOCOL_ID,
  DEFAULT_ROUNDS,
  MIN_ROUNDS,
  MAX_ROUNDS,
  BASELINE_MS,
  COOLDOWN_MS
} from '../../lib/constants.js';
import { createPlatform } from '../../adapters/platform.js';
import { createSpeechAdapter } from '../../adapters/speech-adapter.js';
import { exitAgent } from '../../adapters/exit-agent.js';
import {
  collectBleDiagnostics,
  formatBleDiagLines,
  templeSwipeDelta,
  isTempleSwipeCode,
  TEMPLE_SWIPE_DEBOUNCE_MS
} from '../../lib/hardware-debug.js';
import {
  createSimulatedH10List,
  formatH10Identity,
  isPolarH10Candidate,
  normalizeScanEvent,
  probeDeviceRssi,
  rssiToBars,
  upsertH10ScanHit,
  POLAR_H10_DISPLAY_NAME
} from '../../lib/polar-h10-pairing.js';
import {
  MUSIC_CHOICES,
  loadMusicChoice,
  moveMusicFocus,
  musicChoiceIndex,
  musicChoiceMeta
} from '../../lib/music-catalog.js';
import { saveSessionMusicChoice } from '../../lib/session-prefs.js';
import { createStorageAdapter } from '../../adapters/storage-adapter.js';
import {
  canActivateDemoSignal,
  connectTempleEnterAction,
  DEMO_FALLBACK_WAIT_MS,
  nextConnectCtaFocus,
  shouldShowDemoFallback
} from '../../lib/connect-demo-fallback.js';

const STATUS_MAP = {
  idle:      { glyph: '\u25CB', label: 'Awaiting connection',         luminance: '48' },
  searching: { glyph: '\u25CC', label: 'Searching for Polar H10',      luminance: '72' },
  connected: { glyph: '\u25CF', label: 'Connected',                    luminance: '72' },
  error:     { glyph: '\u25CB', label: 'Signal lost \u2014 Retry',     luminance: '72' }
};

const BUTTON_MAP = {
  idle:      'PAIR SENSOR',
  searching: 'PAIR SENSOR',
  connected: 'BEGIN BREATHING',
  error:     'RETRY'
};

const PAIR_TIMEOUT_MS = 15000;
const PHANTOM_WINDOW_MS = 800;
const ALIAS_DEDUPE_MS = 1200;
const ENTER_DEBOUNCE_MS = 400;

function defaultProtocolIdx() {
  const i = BOX_PROTOCOLS.findIndex(function (p) { return p.id === DEFAULT_BOX_PROTOCOL_ID; });
  return i >= 0 ? i : 0;
}

function formatEstimate(rounds, cycleS) {
  var totalS = Math.round((BASELINE_MS + rounds * cycleS * 1000 + COOLDOWN_MS) / 1000);
  var m = Math.floor(totalS / 60);
  var s = totalS % 60;
  return '\u2248 ' + String(m) + ':' + String(s).padStart(2, '0') + ' total';
}

export default {
  data: {
    heading: 'Connect Your Sensor',
    subheading: 'Polar H10 Heart Rate Sensor',
    step1Label: '01',
    step1Title: 'MOISTEN',
    step1Text: 'Wet the electrode areas inside the strap.',
    step2Label: '02',
    step2Title: 'FASTEN',
    step2Text: 'Secure the strap snugly below your chest.',
    step3Label: '03',
    step3Title: 'POSITION',
    step3Text: 'Center the sensor with the Polar logo upright.',
    fitNote: 'Firm skin contact without restricting breathing.',
    connState: 'idle',
    hrText: '',
    statusGlyph: STATUS_MAP.idle.glyph,
    statusLabel: STATUS_MAP.idle.label,
    buttonLabel: BUTTON_MAP.idle,
    buttonDisabled: false,
    illustrationDim: false,
    showCanvas: true,
    showHr: false,
    devOverlay: false,
    devText: '',
    scenario: 'responder',
    disclaimer: DISCLAIMER,
    // Protocol / rounds selection state
    selectPhase: 'none',
    protocols: BOX_PROTOCOLS,
    protocolIdx: defaultProtocolIdx(),
    selectedProtocolId: '',
    selectedProtocolCycleS: 0,
    rounds: DEFAULT_ROUNDS,
    roundsEstimate: '',
    roundsBoundary: '',
    selectHint: '',
    // Nearby Polar H10 scan list (multi-device).
    // showH10List starts true so the pair band is visible even before any hit
    // (glasses with live BLE previously hid this forever when scan returned 0 devices).
    h10Devices: [],
    h10FocusIdx: 0,
    h10Empty: true,
    showH10List: true,
    scanNote: 'Looking for Polar H10\u2026',
    scanActive: false,
    simulatedScan: false,
    // Empty-scan fallback: shown only after a few seconds with no H10 listed.
    showDemoFallback: false,
    ctaFocus: 'pair',
    // Connected identity / optional RSSI (protocol screen status band)
    connectedIdentity: '',
    showRssi: false,
    rssiBars: 0,
    rssiRing1On: false,
    rssiRing2On: false,
    rssiRing3On: false,
    musicChoices: MUSIC_CHOICES,
    musicChoice: 'none',
    musicLabel: 'None',
    musicFocusIdx: 3
  },

  onLoad() {
    const app = getApp();
    if (app && app.globalData) {
      app.globalData.sourceMode = 'mock';
    }
    this._selectArmedAt = Date.now();
    this._scanStartedAt = Date.now();
    this._deviceMap = new Map();
    this._scanSession = null;
    this._storage = createStorageAdapter();
    this._applyMusicChoice(loadMusicChoice(this._storage), false);
    const self = this;
    this._speech = createSpeechAdapter({
      onCommand: (cmd) => self._onVoiceCmd(cmd)
    });
    this._speech.start();
    // Best-effort auto-scan; AIUI prefers a user gesture — PAIR also restarts scan.
    this._startH10Scan({ reason: 'onload' });
  },

  onUnload() {
    this._stopH10Scan();
    this._speech?.stop?.();
  },

  onHide() {
    // Release mic when covered by session (or leaving stack) so the visible page owns ASR.
    this._speech?.stop?.();
  },

  onReady() {
    this._drawSensorIllustration();
  },

  onShow() {
    this._selectArmedAt = Date.now();
    this._kickSpeech();
    if (this.data.selectPhase === 'none' && this.data.connState !== 'connected') {
      this._startH10Scan({ reason: 'onshow' });
    }
  },

  _kickSpeech() {
    this._speech?.kick?.() || this._speech?.start?.();
  },

  _applyRssiBars(rssi) {
    const bars = rssiToBars(rssi);
    this.setData({
      showRssi: true,
      rssiBars: bars,
      rssiRing1On: bars >= 1,
      rssiRing2On: bars >= 2,
      rssiRing3On: bars >= 3
    });
  },

  _clearRssi() {
    this.setData({
      showRssi: false,
      rssiBars: 0,
      rssiRing1On: false,
      rssiRing2On: false,
      rssiRing3On: false
    });
  },

  async _stopH10Scan() {
    const scan = this._scanSession;
    this._scanSession = null;
    if (this._simScanTimer) {
      clearTimeout(this._simScanTimer);
      this._simScanTimer = null;
    }
    if (this._emptyScanTimer) {
      clearTimeout(this._emptyScanTimer);
      this._emptyScanTimer = null;
    }
    this._clearDemoFallbackWait();
    if (!scan) return;
    try {
      await scan.stop?.();
    } catch (e) {
      /* ignore */
    }
  },

  _publishH10List(list, extra) {
    var focus = this.data.h10FocusIdx || 0;
    if (focus >= list.length) focus = Math.max(0, list.length - 1);
    var note = extra && extra.scanNote;
    if (!note) {
      if (list.length > 1) {
        note = 'Swipe to choose H10 \u00B7 Pair sensor / click to pair';
      } else if (list.length === 1) {
        note = '1 H10 found \u00B7 Pair sensor / click to pair';
      } else {
        note = this.data.scanNote || 'Scanning for Polar H10\u2026';
      }
    }
    var patch = {
      h10Devices: list,
      h10FocusIdx: focus,
      h10Empty: list.length === 0,
      // Keep list band visible during pair even with 0 hits (was the glasses blank-UI bug).
      showH10List: this.data.selectPhase === 'none' && this.data.connState !== 'connected',
      scanNote: note,
      showCanvas: false
    };
    if (extra) {
      if (extra.simulatedScan != null) patch.simulatedScan = extra.simulatedScan;
      if (extra.scanActive != null) patch.scanActive = extra.scanActive;
    }
    // Real H10 listed: hide demo fallback and keep the existing pair path.
    if (list.length > 0) {
      this._clearDemoFallbackWait();
      patch.showDemoFallback = false;
      patch.ctaFocus = 'pair';
    }
    this.setData(patch);
    if (list.length === 0) this._armDemoFallbackWait();
  },

  _ingestScanHit(rawEvent, bleAdapter) {
    const hit = normalizeScanEvent(rawEvent);
    if (!hit.id) return;
    if (hit.name && !isPolarH10Candidate(hit.name) && !/^polar/i.test(hit.name)) {
      return;
    }
    if (hit.device) this._deviceMap.set(hit.id, hit.device);
    if (hit.rssi != null) bleAdapter?.markRssiSeen?.();
    const list = upsertH10ScanHit(this.data.h10Devices || [], hit);
    this._publishH10List(list, { scanActive: true });
  },

  async _seedRememberedH10s(ble) {
    try {
      const remembered = await ble.getDevices();
      if (!Array.isArray(remembered) || !remembered.length) return;
      var list = this.data.h10Devices || [];
      for (var i = 0; i < remembered.length; i++) {
        var d = remembered[i];
        var hit = normalizeScanEvent({ device: d });
        if (!hit.id) continue;
        if (hit.name && !isPolarH10Candidate(hit.name) && !/^polar/i.test(hit.name)) {
          continue;
        }
        if (!hit.name) hit.name = POLAR_H10_DISPLAY_NAME;
        this._deviceMap.set(hit.id, d);
        list = upsertH10ScanHit(list, hit);
      }
      if (list.length) {
        this._publishH10List(list, {
          scanNote: 'Remembered H10(s) \u00B7 scanning for more\u2026',
          scanActive: true
        });
      }
    } catch (e) {
      /* ignore */
    }
  },

  /**
   * Start / restart H10 discovery.
   * AIUI docs: scanning usually needs user interaction — PAIR / temple Enter
   * pass { fromGesture: true }. onLoad still tries, but must not hide the list
   * band while waiting for hits.
   */
  async _startH10Scan(opts) {
    opts = opts || {};
    if (this._scanStarting) return;
    if (this.data.connState === 'connected') return;
    if (this.data.selectPhase !== 'none') return;
    this._scanStarting = true;
    this._scanStartedAt = Date.now();
    await this._stopH10Scan();
    if (!this._deviceMap) this._deviceMap = new Map();

    const platform = createPlatform();
    const ble = platform.bluetooth;

    // Always reveal the list band immediately (empty state counts).
    this._publishH10List(this.data.h10Devices || [], {
      scanNote: opts.fromGesture
        ? 'Scanning for Polar H10\u2026'
        : 'Looking for Polar H10\u2026',
      scanActive: true,
      simulatedScan: false
    });

    if (!ble.available() || !ble.canScan?.()) {
      // Simulator / missing hardware — seed selectable fake H10s (incl. RSSI).
      const list = createSimulatedH10List();
      list.forEach((d) => {
        this._deviceMap.set(d.id, {
          id: d.id,
          name: d.name,
          rssi: d.rssi,
          gatt: {
            connect: async () => {
              throw Object.assign(new Error('Simulated H10 — use demo path'), {
                code: 'BLE_SIMULATED'
              });
            }
          }
        });
      });
      this._publishH10List(list, {
        simulatedScan: true,
        scanActive: false,
        scanNote: 'Simulated H10s (no BLE) \u00B7 Swipe \u00B7 Pair sensor'
      });
      this._scanStarting = false;
      return;
    }

    await this._seedRememberedH10s(ble);

    try {
      const scan = await ble.scanDevices();
      this._scanSession = scan;
      const self = this;
      scan.onDeviceFound((event) => {
        if (self._scanSession !== scan) return;
        self._ingestScanHit(event, ble);
      });
      // If still empty after a short window, surface explicit empty copy (not blank illustration).
      if (this._emptyScanTimer) clearTimeout(this._emptyScanTimer);
      this._emptyScanTimer = setTimeout(function () {
        if (self._scanSession !== scan) return;
        if ((self.data.h10Devices || []).length) return;
        self.setData({
          scanNote:
            'No H10 yet \u2014 wear moist strap, quit Polar app, click PAIR to rescan'
        });
        self._revealDemoFallbackIfEmpty();
      }, DEMO_FALLBACK_WAIT_MS);
    } catch (err) {
      // Keep any remembered devices; only simulate when the list is still empty.
      if ((this.data.h10Devices || []).length === 0) {
        const list = createSimulatedH10List();
        list.forEach((d) =>
          this._deviceMap.set(d.id, { id: d.id, name: d.name, rssi: d.rssi })
        );
        this._publishH10List(list, {
          simulatedScan: true,
          scanActive: false,
          scanNote:
            'Scan failed \u2014 simulated list (' +
            String(err && err.message || err) +
            ')'
        });
      } else {
        this.setData({
          scanActive: false,
          scanNote:
            'Live scan failed \u2014 using remembered (' +
            String(err && err.message || err) +
            ')'
        });
      }
    }
    this._scanStarting = false;
  },

  _clearDemoFallbackWait() {
    if (this._demoFallbackTimer) {
      clearTimeout(this._demoFallbackTimer);
      this._demoFallbackTimer = null;
    }
  },

  _demoFallbackState() {
    return {
      selectPhase: this.data.selectPhase,
      connState: this.data.connState,
      h10Count: (this.data.h10Devices || []).length,
      elapsedMs: Date.now() - (this._scanStartedAt || Date.now()),
      waitMs: DEMO_FALLBACK_WAIT_MS,
      showDemoFallback: this.data.showDemoFallback,
      ctaFocus: this.data.ctaFocus,
      devOverlay: this.data.devOverlay
    };
  },

  _armDemoFallbackWait() {
    this._clearDemoFallbackWait();
    if ((this.data.h10Devices || []).length > 0) {
      if (this.data.showDemoFallback || this.data.ctaFocus !== 'pair') {
        this.setData({ showDemoFallback: false, ctaFocus: 'pair' });
      }
      return;
    }
    if (this.data.selectPhase !== 'none') return;
    if (this.data.connState === 'connected' || this.data.connState === 'searching') {
      return;
    }
    const elapsed = Date.now() - (this._scanStartedAt || Date.now());
    if (elapsed >= DEMO_FALLBACK_WAIT_MS) {
      this._revealDemoFallbackIfEmpty();
      return;
    }
    const self = this;
    this._demoFallbackTimer = setTimeout(function () {
      self._demoFallbackTimer = null;
      self._revealDemoFallbackIfEmpty();
    }, DEMO_FALLBACK_WAIT_MS - elapsed);
  },

  _revealDemoFallbackIfEmpty() {
    if (!shouldShowDemoFallback(this._demoFallbackState())) return;
    this.setData({
      showDemoFallback: true,
      ctaFocus: 'demo'
    });
  },

  _hideDemoFallback() {
    this._clearDemoFallbackWait();
    if (!this.data.showDemoFallback && this.data.ctaFocus === 'pair') return;
    this.setData({ showDemoFallback: false, ctaFocus: 'pair' });
  },

  _moveH10Focus(delta) {
    const list = this.data.h10Devices || [];
    if (list.length === 0) return;
    var cur = this.data.h10FocusIdx || 0;
    var next = cur + delta;
    if (next < 0) next = 0;
    if (next > list.length - 1) next = list.length - 1;
    if (next === cur) return;
    this.setData({ h10FocusIdx: next });
  },

  _focusedH10() {
    const list = this.data.h10Devices || [];
    if (!list.length) return null;
    const idx = Math.min(Math.max(0, this.data.h10FocusIdx || 0), list.length - 1);
    return list[idx] || null;
  },

  _selectH10Row(e) {
    // Simulator / tap: focus row; second tap on focused pairs.
    var idx = e && e.currentTarget && e.currentTarget.dataset
      ? Number(e.currentTarget.dataset.index)
      : Number(e);
    if (!Number.isFinite(idx)) {
      idx = typeof e === 'number' ? e : -1;
    }
    const list = this.data.h10Devices || [];
    if (idx < 0 || idx >= list.length) return;
    if (idx === this.data.h10FocusIdx) {
      this.pairSensor();
      return;
    }
    this.setData({ h10FocusIdx: idx });
  },

  _onVoiceCmd(cmd) {
    if (cmd === 'exit') {
      const self = this;
      exitAgent({
        speech: this._speech,
        beforeExit() {
          self._stopH10Scan?.();
        }
      });
      return;
    }
    if (cmd === 'pair' || cmd === 'retry') {
      if (this.data.selectPhase !== 'none') return;
      if (this.data.connState === 'searching') return;
      // Voice "pair sensor" always pairs the focused H10 when a list exists.
      if ((this.data.h10Devices || []).length > 0) {
        this.pairSensor();
        return;
      }
      this._activatePrimary();
      return;
    }
    if (cmd === 'begin' || cmd === 'start') {
      // "Begin" / "Begin breathing" / "start" → same as BEGIN / confirm
      if (this.data.selectPhase === 'protocol') {
        this._confirmProtocol();
      } else if (this.data.selectPhase === 'rounds') {
        this._confirmRounds();
      } else if (this.data.selectPhase === 'music') {
        this._confirmMusic();
      } else if (this.data.connState === 'connected') {
        this._activatePrimary();
      }
      return;
    }
    if (cmd === 'next') {
      // Voice "next" → same as tap NEXT on protocol / rounds
      if (this.data.selectPhase === 'protocol') {
        this._confirmProtocol();
      } else if (this.data.selectPhase === 'rounds') {
        this._confirmRounds();
      } else if (this.data.selectPhase === 'music') {
        this._confirmMusic();
      }
      return;
    }
    if (cmd && cmd.indexOf('rounds:') === 0) {
      // "five rounds" / "2 rounds" → set count (rounds phase only)
      if (this.data.selectPhase !== 'rounds') return;
      const n = Number(cmd.slice('rounds:'.length));
      if (Number.isFinite(n)) this._setRounds(n);
      return;
    }
    if (cmd && cmd.indexOf('protocol:') === 0) {
      if (this.data.selectPhase !== 'protocol') return;
      const id = cmd.slice('protocol:'.length);
      const idx = BOX_PROTOCOLS.findIndex(function (p) { return p.id === id; });
      if (idx >= 0) this._selectProtocolRow(idx);
      return;
    }
    if (cmd && cmd.indexOf('music-screen:') === 0) {
      // Bare "ocean" / "rain" / "piano" / "none": select and advance.
      if (this.data.selectPhase !== 'music') return;
      this._confirmMusic(cmd.slice('music-screen:'.length));
      return;
    }
    if (cmd && cmd.indexOf('music:') === 0) {
      if (this.data.selectPhase === 'music') {
        this._confirmMusic(cmd.slice('music:'.length));
        return;
      }
      if (this.data.selectPhase !== 'protocol' && this.data.selectPhase !== 'rounds') return;
      this._applyMusicChoice(cmd.slice('music:'.length), true);
      return;
    }
    if (cmd === 'demo') {
      if (!canActivateDemoSignal(this._demoFallbackState())) return;
      if (this.data.devOverlay) {
        this.useDemo();
        return;
      }
      this.activateDemoFallback();
      return;
    }
    if (cmd === 'cycle') {
      if (!this.data.devOverlay) return;
      this.cycleScenario();
    }
  },

  _drawSensorIllustration() {
    const ctx = wx.createCanvasContext('sensorCanvas');
    if (!ctx) return;
    const w = 120;
    const h = 80;
    const cx = w / 2;
    const stroke = 'rgba(64,255,94,0.48)';
    const accent = 'rgba(64,255,94,0.72)';

    ctx.clearRect(0, 0, w, h);
    ctx.lineWidth = 1;
    ctx.strokeStyle = stroke;

    // --- Torso outline (simplified front-facing silhouette) ---
    ctx.beginPath();
    ctx.moveTo(36, 12);
    ctx.quadraticCurveTo(42, 8, 52, 8);
    ctx.quadraticCurveTo(62, 8, 68, 12);
    ctx.lineTo(66, 52);
    ctx.quadraticCurveTo(63, 62, 60, 68);
    ctx.lineTo(44, 68);
    ctx.quadraticCurveTo(41, 62, 38, 52);
    ctx.lineTo(36, 12);
    ctx.stroke();

    // --- Chest strap ---
    ctx.strokeStyle = accent;
    ctx.beginPath();
    ctx.moveTo(34, 40);
    ctx.lineTo(70, 40);
    ctx.moveTo(34, 44);
    ctx.lineTo(70, 44);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(34, 40);
    ctx.lineTo(34, 44);
    ctx.moveTo(70, 40);
    ctx.lineTo(70, 44);
    ctx.stroke();

    // --- Sensor module ---
    ctx.fillStyle = 'rgba(64,255,94,0.72)';
    ctx.beginPath();
    ctx.arc(cx, 42, 3, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(64,255,94,0.48)';
    ctx.beginPath();
    ctx.arc(cx, 42, 3, 0, Math.PI * 2);
    ctx.stroke();

    // --- Water droplets ---
    ctx.strokeStyle = stroke;
    this._drawDroplet(ctx, 40, 32);
    this._drawDroplet(ctx, 64, 32);

    ctx.beginPath();
    ctx.moveTo(38, 42);
    ctx.lineTo(42, 42);
    ctx.moveTo(60, 42);
    ctx.lineTo(64, 42);
    ctx.stroke();
  },

  _drawDroplet(ctx, x, y) {
    ctx.beginPath();
    ctx.moveTo(x, y - 3);
    ctx.quadraticCurveTo(x + 3, y, x, y + 3);
    ctx.quadraticCurveTo(x - 3, y, x, y - 3);
    ctx.stroke();
  },

  _setConnState(state) {
    const s = STATUS_MAP[state] || STATUS_MAP.idle;
    const isSearching = state === 'searching';
    var patch = {
      connState: state,
      statusGlyph: s.glyph,
      statusLabel: s.label,
      buttonLabel: BUTTON_MAP[state] || 'PAIR SENSOR',
      buttonDisabled: isSearching,
      illustrationDim: isSearching,
      showCanvas: state !== 'connected' && !(this.data.h10Devices || []).length,
      showHr: false
    };
    // On connected → enter protocol selection phase
    if (state === 'connected') {
      this._clearDemoFallbackWait();
      this._initProtocolPhase();
      patch.selectPhase = 'protocol';
      patch.selectHint = 'Swipe to choose \u00B7 Click to select \u00B7 Double-click to exit';
      patch.statusLabel = this._usingDemoSignal ? 'Demo signal' : 'Connected';
      patch.showH10List = false;
      patch.scanActive = false;
      patch.h10Empty = true;
      patch.showDemoFallback = false;
      patch.ctaFocus = 'pair';
    } else {
      this._usingDemoSignal = false;
      patch.selectPhase = 'none';
      // Restore list band whenever we leave connected (idle/searching/error).
      patch.showH10List = true;
      patch.showCanvas = false;
      if (state === 'searching') {
        patch.showDemoFallback = false;
        patch.ctaFocus = 'pair';
        this._clearDemoFallbackWait();
      }
      if (state !== 'searching') {
        patch.connectedIdentity = '';
        this._clearRssi();
      }
    }
    this.setData(patch);
    if (state !== 'connected' && state !== 'searching') {
      this._armDemoFallbackWait();
    }
  },

  // --- Protocol / rounds selection ---

  _initProtocolPhase() {
    const idx = defaultProtocolIdx();
    const proto = BOX_PROTOCOLS[idx];
    const rounds = DEFAULT_ROUNDS;
    this._selectArmedAt = Date.now();
    this._lastAliasAt = 0;
    this.setData({
      selectPhase: 'protocol',
      protocolIdx: idx,
      selectedProtocolId: proto.id,
      selectedProtocolCycleS: proto.cycleS,
      rounds: rounds,
      roundsEstimate: formatEstimate(rounds, proto.cycleS),
      roundsBoundary: '',
      selectHint: 'Swipe to choose \u00B7 Click to select \u00B7 Double-click to exit',
      heading: 'Select Protocol',
      subheading: 'Box Breathing Cadence',
      showCanvas: false,
      showHr: false
    });
  },

  _enterRoundsPhase() {
    this._selectArmedAt = Date.now();
    const proto = BOX_PROTOCOLS[this.data.protocolIdx];
    const rounds = this.data.rounds;
    this.setData({
      selectPhase: 'rounds',
      selectedProtocolId: proto.id,
      selectedProtocolCycleS: proto.cycleS,
      roundsEstimate: formatEstimate(rounds, proto.cycleS),
      roundsBoundary: '',
      selectHint: 'Swipe to adjust \u00B7 Click for music \u00B7 Double-click back',
      heading: 'Rounds',
      subheading: proto.id + ' \u00B7 ' + proto.cycleS + 's per round'
    });
  },

  _enterMusicPhase() {
    this._selectArmedAt = Date.now();
    const proto = BOX_PROTOCOLS[this.data.protocolIdx];
    const focus = musicChoiceIndex(this.data.musicChoice);
    this.setData({
      selectPhase: 'music',
      musicFocusIdx: focus,
      selectHint: 'Swipe to focus \u00B7 Click to begin \u00B7 Double-click back',
      heading: 'Music',
      subheading: proto.id + ' \u00B7 ' + String(this.data.rounds) + ' rounds'
    });
  },

  _backToRoundsPhase() {
    this._selectArmedAt = Date.now();
    const proto = BOX_PROTOCOLS[this.data.protocolIdx];
    this.setData({
      selectPhase: 'rounds',
      roundsBoundary: '',
      selectHint: 'Swipe to adjust \u00B7 Click for music \u00B7 Double-click back',
      heading: 'Rounds',
      subheading: proto.id + ' \u00B7 ' + proto.cycleS + 's per round'
    });
  },

  _backToProtocolPhase() {
    this._selectArmedAt = Date.now();
    this.setData({
      selectPhase: 'protocol',
      roundsBoundary: '',
      selectHint: 'Swipe to choose \u00B7 Click to select \u00B7 Double-click to exit',
      heading: 'Select Protocol',
      subheading: 'Box Breathing Cadence'
    });
  },

  _moveProtocol(delta) {
    var cur = this.data.protocolIdx;
    var next = cur + delta;
    if (next < 0) next = 0;
    if (next > BOX_PROTOCOLS.length - 1) next = BOX_PROTOCOLS.length - 1;
    if (next === cur) return;
    var proto = BOX_PROTOCOLS[next];
    this.setData({
      protocolIdx: next,
      selectedProtocolId: proto.id,
      selectedProtocolCycleS: proto.cycleS,
      roundsEstimate: formatEstimate(this.data.rounds, proto.cycleS)
    });
  },

  _flashRoundsBoundary(boundary) {
    this.setData({ roundsBoundary: boundary });
    var self = this;
    if (this._boundaryTimer) clearTimeout(this._boundaryTimer);
    this._boundaryTimer = setTimeout(function () {
      self.setData({ roundsBoundary: '' });
    }, 1200);
  },

  /** Absolute set (voice “N rounds”); clamps like temple swipe. */
  _setRounds(n) {
    var next = Math.round(Number(n));
    if (!Number.isFinite(next)) return;
    var boundary = '';
    if (next < MIN_ROUNDS) {
      next = MIN_ROUNDS;
      boundary = 'min';
    } else if (next > MAX_ROUNDS) {
      next = MAX_ROUNDS;
      boundary = 'max';
    }
    if (next === this.data.rounds) {
      if (boundary) this._flashRoundsBoundary(boundary);
      return;
    }
    this.setData({
      rounds: next,
      roundsEstimate: formatEstimate(next, this.data.selectedProtocolCycleS),
      roundsBoundary: ''
    });
  },

  _adjustRounds(delta) {
    var cur = this.data.rounds;
    var next = cur + delta;
    var boundary = '';
    if (next < MIN_ROUNDS) {
      next = MIN_ROUNDS;
      boundary = 'min';
    } else if (next > MAX_ROUNDS) {
      next = MAX_ROUNDS;
      boundary = 'max';
    }
    if (next === cur) {
      // Clamped — show boundary hint if at edge
      if ((delta < 0 && cur === MIN_ROUNDS) || (delta > 0 && cur === MAX_ROUNDS)) {
        this._flashRoundsBoundary(boundary);
      }
      return;
    }
    this.setData({
      rounds: next,
      roundsEstimate: formatEstimate(next, this.data.selectedProtocolCycleS),
      roundsBoundary: ''
    });
  },

  _confirmProtocol() {
    this._enterRoundsPhase();
  },

  _confirmRounds() {
    this._enterMusicPhase();
  },

  _moveMusicFocus(delta) {
    const next = moveMusicFocus(this.data.musicFocusIdx, delta);
    if (next === this.data.musicFocusIdx) return;
    this.setData({ musicFocusIdx: next });
  },

  _focusedMusicId() {
    const idx = moveMusicFocus(this.data.musicFocusIdx, 0);
    const choice = MUSIC_CHOICES[idx] || MUSIC_CHOICES[MUSIC_CHOICES.length - 1];
    return choice.id;
  },

  _confirmMusic(id) {
    // bindtap passes an event object; only a catalog id string is a choice.
    const choice = typeof id === 'string' && id ? id : this._focusedMusicId();
    this._applyMusicChoice(choice, true);
    this.setData({ musicFocusIdx: musicChoiceIndex(choice) });
    this._kickSpeech();
    this.beginBreathing();
  },

  _applyMusicChoice(id, persist) {
    const choice = persist === false
      ? loadMusicChoice(this._storage)
      : saveSessionMusicChoice(id, this._storage);
    this.setData({
      musicChoice: choice,
      musicLabel: musicChoiceMeta(choice).label
    });
    const app = getApp();
    if (app && app.globalData) app.globalData.musicChoice = choice;
  },

  _selectMusicChip(e) {
    if (this.data.selectPhase !== 'protocol' && this.data.selectPhase !== 'rounds') return;
    var id = e && e.currentTarget && e.currentTarget.dataset
      ? e.currentTarget.dataset.id
      : e;
    this._applyMusicChoice(id, true);
  },

  _selectMusicScreenChip(e) {
    if (this.data.selectPhase !== 'music') return;
    var id = e && e.currentTarget && e.currentTarget.dataset
      ? e.currentTarget.dataset.id
      : e;
    this._confirmMusic(id);
  },

  _selectProtocolRow(idx) {
    // bindtap from simulator
    if (idx < 0 || idx >= BOX_PROTOCOLS.length) return;
    if (this.data.selectPhase !== 'protocol') return;
    if (idx === this.data.protocolIdx) {
      this._confirmProtocol();
      return;
    }
    var proto = BOX_PROTOCOLS[idx];
    this.setData({
      protocolIdx: idx,
      selectedProtocolId: proto.id,
      selectedProtocolCycleS: proto.cycleS,
      roundsEstimate: formatEstimate(this.data.rounds, proto.cycleS)
    });
  },

  // --- Pair / begin ---

  _activatePrimary() {
    this._kickSpeech();
    const state = this.data.connState;
    if (state === 'connected') {
      // Already connected — if in protocol phase, Enter confirms protocol
      if (this.data.selectPhase === 'protocol') {
        this._confirmProtocol();
      } else if (this.data.selectPhase === 'rounds') {
        this._confirmRounds();
      } else if (this.data.selectPhase === 'music') {
        this._confirmMusic();
      } else {
        this._initProtocolPhase();
      }
    } else if (state === 'idle' || state === 'error') {
      this.pairSensor();
    }
  },

  async pairSensor() {
    if (this.data.connState === 'searching') return;
    this._usingDemoSignal = false;
    const platform = createPlatform();
    const app = getApp();
    const ble = platform.bluetooth;

    // User gesture: restart scan (AIUI usually requires interaction for discovery).
    await this._startH10Scan({ fromGesture: true, reason: 'pair' });

    var focused = this._focusedH10();
    this._setConnState('searching');
    // Keep list visible while pairing so status isn't a blank illustration.
    this.setData({
      showH10List: true,
      showCanvas: false,
      statusLabel: focused ? 'Pairing ' + focused.label + '\u2026' : 'Pick H10\u2026'
    });

    let timeoutId = null;
    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        reject(new Error('PAIR_TIMEOUT'));
      }, PAIR_TIMEOUT_MS);
    });

    try {
      let device = null;
      let fromScan = false;

      focused = this._focusedH10();
      if (focused && this._deviceMap && this._deviceMap.has(focused.id)) {
        device = this._deviceMap.get(focused.id);
        fromScan = true;
      }

      if (!device && ble.available()) {
        // Fallback: system chooser when list empty / device map miss.
        device = await Promise.race([ble.requestDevice(), timeoutPromise]);
      }

      if (timeoutId) clearTimeout(timeoutId);
      await this._stopH10Scan();

      if (!device) {
        throw new Error('No H10 selected');
      }

      const identity = formatH10Identity(device.name || focused?.name, device.id || focused?.id);
      let rssi =
        typeof focused?.rssi === 'number'
          ? focused.rssi
          : typeof device.rssi === 'number'
            ? device.rssi
            : null;

      const simulated = this.data.simulatedScan || device?.gatt?.connect == null;
      if (simulated || !ble.available()) {
        // Missing hardware: remember identity for protocol UI; session uses mock.
        if (app && app.globalData) {
          app.globalData.sourceMode = 'mock';
          app.globalData.bleDevice = null;
          app.globalData.pairedH10Meta = {
            id: device.id || focused?.id,
            name: POLAR_H10_DISPLAY_NAME,
            shortId: focused?.shortId,
            rssi,
            simulated: true
          };
        }
        this.setData({ connectedIdentity: identity });
        if (rssi != null) this._applyRssiBars(rssi);
        else this._clearRssi();
        this._setConnState('connected');
        return;
      }

      if (app && app.globalData) {
        app.globalData.sourceMode = 'ble';
        app.globalData.bleDevice = device;
        app.globalData.pairedH10Meta = {
          id: device.id,
          name: device.name || POLAR_H10_DISPLAY_NAME,
          rssi,
          simulated: false,
          fromScan
        };
      }

      // Best-effort RSSI if scan did not provide it (often unavailable on AIUI).
      if (rssi == null) {
        try {
          const probe = await probeDeviceRssi(device, { timeoutMs: 900 });
          if (probe.supported) {
            rssi = probe.rssi;
            ble.markRssiSeen?.();
          }
        } catch (e) {
          /* ignore */
        }
      }

      this.setData({ connectedIdentity: identity });
      if (rssi != null) this._applyRssiBars(rssi);
      else this._clearRssi();
      this._setConnState('connected');
    } catch (err) {
      if (timeoutId) clearTimeout(timeoutId);
      const msg = String(err && err.message || err);
      if (app && app.globalData) {
        app.globalData.bleDevice = null;
        app.globalData.pairedH10Meta = null;
      }
      this.setData({ connectedIdentity: '' });
      this._clearRssi();
      this._setConnState('error');
      if (msg === 'PAIR_TIMEOUT') {
        this.setData({ statusLabel: 'Signal lost \u2014 Retry' });
      } else if (/No H10/i.test(msg)) {
        this.setData({ statusLabel: 'No H10 in list \u2014 wait for scan' });
        this._startH10Scan();
      } else {
        this.setData({
          statusLabel: 'Pair failed \u2014 Retry',
          scanNote: String(err && err.message || err)
        });
        this._startH10Scan();
      }
    }
  },

  beginBreathing() {
    const app = getApp();
    const proto = BOX_PROTOCOLS[this.data.protocolIdx];
    const rounds = this.data.rounds;
    if (app && app.globalData) {
      app.globalData.sourceMode = app.globalData.bleDevice ? 'ble' : 'mock';
    }
    var url = '/pages/session/index?mode=' + (app && app.globalData && app.globalData.bleDevice ? 'ble' : 'mock');
    if (proto) {
      url += '&protocol=' + proto.id + '&rounds=' + String(rounds);
    }
    url += '&music=' + encodeURIComponent(loadMusicChoice(this._storage) || this.data.musicChoice || 'none');
    this._speech?.stop?.();
    wx.navigateTo({ url: url });
  },

  // --- Developer mode (hidden) ---

  async _refreshDevText() {
    try {
      const platform = createPlatform();
      const diag = await collectBleDiagnostics({
        bleAdapter: platform.bluetooth
      });
      const lines = formatBleDiagLines(diag);
      this.setData({ devText: lines.join('\n') });
    } catch (err) {
      this.setData({ devText: 'diag failed: ' + String(err && err.message || err) });
    }
  },

  toggleDevMode() {
    if (this.data.devOverlay) {
      this.setData({ devOverlay: false });
      return;
    }
    this.setData({ devOverlay: true });
    this._refreshDevText();
  },

  useDemo() {
    const app = getApp();
    if (app && app.globalData) {
      app.globalData.sourceMode = 'mock';
      app.globalData.mockScenario = this.data.scenario;
    }
    wx.navigateTo({
      url: '/pages/session/index?mode=mock&music=' + encodeURIComponent(this.data.musicChoice || 'none')
    });
  },

  /**
   * Empty-scan fallback: treat demo signal as the source and continue the
   * same protocol / rounds path used after a real Polar H10 connect.
   * Hidden developer overlay still uses useDemo() to jump straight to session.
   */
  activateDemoFallback() {
    if (this.data.selectPhase !== 'none') return;
    if ((this.data.h10Devices || []).length > 0) return;
    if (this.data.connState === 'searching' || this.data.connState === 'connected') {
      return;
    }
    this._kickSpeech();
    this._hideDemoFallback();
    this._stopH10Scan();
    this._usingDemoSignal = true;
    const app = getApp();
    if (app && app.globalData) {
      app.globalData.sourceMode = 'mock';
      app.globalData.bleDevice = null;
      app.globalData.mockScenario = this.data.scenario || 'responder';
      app.globalData.pairedH10Meta = {
        simulated: true,
        demo: true,
        name: 'Demo signal'
      };
    }
    this.setData({ connectedIdentity: 'Demo signal' });
    this._clearRssi();
    this._setConnState('connected');
  },

  cycleScenario() {
    const scenarios = ['responder', 'non-responder', 'noisy', 'disconnect'];
    const i = scenarios.indexOf(this.data.scenario);
    const next = scenarios[(i + 1) % scenarios.length];
    this.setData({ scenario: next });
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

  _isPhantom() {
    if (!this._selectArmedAt) return false;
    return Date.now() - this._selectArmedAt < PHANTOM_WINDOW_MS;
  },

  _isAliasDupes(now) {
    if (this._lastAliasAt && now - this._lastAliasAt < ALIAS_DEDUPE_MS) return true;
    this._lastAliasAt = now;
    return false;
  },

  onKeyUp(event) {
    this._kickSpeech();
    const code = String(
      (event && event.code) || (event && event.key) ||
      (event && event.detail && event.detail.code) || ''
    );

    // Dev overlay open: intercept Arrow keys, Backspace closes
    if (this.data.devOverlay) {
      if (code === 'Backspace') {
        try { event && event.preventDefault && event.preventDefault(); } catch (e) { /* ignore */ }
        this.setData({ devOverlay: false });
        return;
      }
      if (code === 'ArrowUp' || code === 'ArrowDown' ||
          code === 'ArrowLeft' || code === 'ArrowRight') {
        try { event && event.preventDefault && event.preventDefault(); } catch (e) { /* ignore */ }
        return;
      }
      if (code === 'Enter' || code === 'enter') return;
      return;
    }

    if (code === 'GlobalHook') return;

    // --- Protocol / rounds / music selection phases ---
    var phase = this.data.selectPhase;
    if (phase === 'protocol' || phase === 'rounds' || phase === 'music') {
      if (this._isPhantom()) return;

      if (code === 'Backspace') {
        try { event && event.preventDefault && event.preventDefault(); } catch (e) { /* ignore */ }
        if (phase === 'music') {
          this._backToRoundsPhase();
        } else if (phase === 'rounds') {
          this._backToProtocolPhase();
        } else {
          // Protocol phase → abandon setup, go back to home
          wx.navigateBack();
        }
        return;
      }

      // Direction keys with alias dedupe
      var isUp = code === 'ArrowUp' || code === 'ArrowLeft';
      var isDown = code === 'ArrowDown' || code === 'ArrowRight';
      if (isUp || isDown) {
        try { event && event.preventDefault && event.preventDefault(); } catch (e) { /* ignore */ }
        var now = Date.now();
        if (this._isAliasDupes(now)) return;
        if (phase === 'protocol') {
          // ArrowUp = previous protocol, ArrowDown = next protocol
          this._moveProtocol(isUp ? -1 : 1);
        } else if (phase === 'music') {
          // ArrowUp = previous music option, ArrowDown = next music option
          this._moveMusicFocus(isUp ? -1 : 1);
        } else {
          // ArrowUp = increase rounds, ArrowDown = decrease rounds
          this._adjustRounds(isUp ? 1 : -1);
        }
        return;
      }

      if (code === 'Enter' || code === 'enter') {
        try { event && event.preventDefault && event.preventDefault(); } catch (e) { /* ignore */ }
        var enterNow = Date.now();
        if (this._lastEnterAt && enterNow - this._lastEnterAt < ENTER_DEBOUNCE_MS) return;
        this._lastEnterAt = enterNow;
        if (phase === 'protocol') {
          this._confirmProtocol();
        } else if (phase === 'music') {
          this._confirmMusic();
        } else {
          this._confirmRounds();
        }
        return;
      }

      return;
    }

    // --- Pair / idle / error phases ---
    if (code === 'Backspace') return;

    // Empty-scan fallback: swipe moves focus between demo signal and pair.
    if (
      isTempleSwipeCode(code) &&
      this.data.showDemoFallback &&
      !(this.data.h10Devices || []).length
    ) {
      const nowSwipe = Date.now();
      if (this._lastH10SwipeAt && nowSwipe - this._lastH10SwipeAt < TEMPLE_SWIPE_DEBOUNCE_MS) {
        try { event && event.preventDefault && event.preventDefault(); } catch (e) { /* ignore */ }
        return;
      }
      this._lastH10SwipeAt = nowSwipe;
      try { event && event.preventDefault && event.preventDefault(); } catch (e) { /* ignore */ }
      const delta = templeSwipeDelta(code) || 1;
      this.setData({
        ctaFocus: nextConnectCtaFocus(this.data.ctaFocus, delta, true)
      });
      return;
    }

    // Temple swipe advances focus through detected H10 list.
    if (isTempleSwipeCode(code) && (this.data.h10Devices || []).length > 0) {
      const nowSwipe = Date.now();
      if (this._lastH10SwipeAt && nowSwipe - this._lastH10SwipeAt < TEMPLE_SWIPE_DEBOUNCE_MS) {
        try { event && event.preventDefault && event.preventDefault(); } catch (e) { /* ignore */ }
        return;
      }
      this._lastH10SwipeAt = nowSwipe;
      try { event && event.preventDefault && event.preventDefault(); } catch (e) { /* ignore */ }
      const delta = templeSwipeDelta(code) || 1;
      this._moveH10Focus(delta);
      return;
    }

    // ArrowDown x3 within 1.2s opens dev mode (only in idle, no H10 list)
    if (code === 'ArrowDown' || code === 'ArrowRight') {
      const now = Date.now();
      if (!this._devTapAt || now - this._devTapAt > 1200) {
        this._devTapCount = 1;
      } else {
        this._devTapCount = (this._devTapCount || 0) + 1;
      }
      this._devTapAt = now;
      if (
        this._devTapCount >= 3 &&
        this.data.connState === 'idle' &&
        !(this.data.h10Devices || []).length
      ) {
        this._devTapCount = 0;
        this.toggleDevMode();
      }
      return;
    }

    if (code === 'ArrowUp' || code === 'ArrowLeft') {
      return;
    }

    if (code === 'Enter' || code === 'enter') {
      const now = Date.now();
      if (this._lastEnterAt && now - this._lastEnterAt < ENTER_DEBOUNCE_MS) return;
      this._lastEnterAt = now;
      if (
        connectTempleEnterAction(this._demoFallbackState()) === 'demo' &&
        this.data.selectPhase === 'none'
      ) {
        this.activateDemoFallback();
        return;
      }
      // Single temple click pairs the focused H10 when a list is present.
      if ((this.data.h10Devices || []).length > 0 && this.data.selectPhase === 'none') {
        this.pairSensor();
        return;
      }
      this._activatePrimary();
    }
  }
};
</script>

<page class="page-root">
  <!-- Band 1: heading — 30px -->
  <view class="heading-band">
    <text class="heading">{{heading}}</text>
  </view>

  <!-- Band 2: subheading — 22px -->
  <view class="subheading-band">
    <text class="subheading">{{subheading}}</text>
  </view>

  <!-- Band 3: illustration / H10 list — pair states only -->
  <view class="illustration-band" ink:if="{{selectPhase === 'none' && !showH10List}}">
    <canvas ink:if="{{showCanvas}}" id="sensorCanvas" class="sensor-canvas" width="120" height="80"></canvas>
    <view ink:if="{{illustrationDim}}" class="canvas-dim"></view>
    <view ink:if="{{showHr}}" class="hr-display">
      <text class="hr-value">{{hrText}}</text>
      <text class="hr-unit">bpm</text>
    </view>
  </view>

  <!-- Nearby Polar H10 selectable list (multi-device). Shown even while empty. -->
  <view class="h10-band" ink:if="{{selectPhase === 'none' && showH10List}}">
    <text class="h10-scan-note">{{scanNote}}</text>
    <text ink:if="{{h10Empty}}" class="h10-empty">No sensors listed yet</text>
    <view class="h10-list" ink:if="{{!h10Empty}}">
      <view ink:for="{{h10Devices}}" ink:key="id" class="h10-row" bindtap="_selectH10Row" data-index="{{index}}">
        <view class="h10-marker">
          <view ink:if="{{h10FocusIdx === index}}" class="h10-marker-active"></view>
        </view>
        <text class="h10-label {{h10FocusIdx === index ? 'h10-label-active' : ''}}">{{item.label}}</text>
      </view>
    </view>
  </view>

  <!-- ===== Protocol selection phase ===== -->
  <!-- Replaces bands 3-8 when selectPhase === 'protocol' -->
  <view class="protocol-band" ink:if="{{selectPhase === 'protocol'}}">
    <view class="protocol-list">
      <view ink:for="{{protocols}}" ink:key="id" class="proto-row" bindtap="_selectProtocolRow" data-index="{{index}}">
        <view class="proto-marker">
          <view ink:if="{{protocolIdx === index}}" class="proto-marker-active"></view>
        </view>
        <text class="proto-label {{protocolIdx === index ? 'proto-label-active' : ''}}">{{item.label}}</text>
        <view class="proto-spacer"></view>
        <text class="proto-cycle">{{item.cycleS}}s / round</text>
      </view>
    </view>
    <view class="music-row">
      <text class="music-kicker">MUSIC</text>
      <view ink:for="{{musicChoices}}" ink:key="id" class="music-chip {{musicChoice === item.id ? 'music-chip-active' : ''}}" bindtap="_selectMusicChip" data-id="{{item.id}}">
        <text class="music-chip-text {{musicChoice === item.id ? 'music-chip-text-active' : ''}}">{{item.shortLabel}}</text>
      </view>
    </view>
  </view>

  <!-- ===== Rounds adjustment phase ===== -->
  <!-- Replaces bands 3-8 when selectPhase === 'rounds' -->
  <view class="rounds-band" ink:if="{{selectPhase === 'rounds'}}">
    <view class="rounds-display">
      <text class="rounds-value">{{rounds}}</text>
      <text class="rounds-unit">rounds</text>
    </view>
    <text class="rounds-estimate">{{roundsEstimate}}</text>
    <text ink:if="{{roundsBoundary}}" class="rounds-boundary">{{roundsBoundary}}</text>
    <view class="music-row">
      <text class="music-kicker">MUSIC</text>
      <view ink:for="{{musicChoices}}" ink:key="id" class="music-chip {{musicChoice === item.id ? 'music-chip-active' : ''}}" bindtap="_selectMusicChip" data-id="{{item.id}}">
        <text class="music-chip-text {{musicChoice === item.id ? 'music-chip-text-active' : ''}}">{{item.shortLabel}}</text>
      </view>
    </view>
  </view>

  <!-- ===== Music selection phase (after rounds) ===== -->
  <view class="music-band" ink:if="{{selectPhase === 'music'}}">
    <view class="music-list">
      <view ink:for="{{musicChoices}}" ink:key="id" class="music-option {{musicFocusIdx === index ? 'music-option-focus' : ''}} {{musicChoice === item.id ? 'music-option-active' : ''}}" bindtap="_selectMusicScreenChip" data-id="{{item.id}}">
        <view class="proto-marker">
          <view ink:if="{{musicFocusIdx === index}}" class="proto-marker-active"></view>
        </view>
        <text class="music-option-text {{musicFocusIdx === index ? 'music-option-text-focus' : ''}}">{{item.shortLabel}}</text>
      </view>
    </view>
  </view>

  <!-- Band: flex gap (negative space) -->
  <view class="flex-gap"></view>

  <!-- Band: NEXT mid-screen (protocol / rounds) — tap / voice "next" / temple Enter -->
  <view class="cta-row" ink:if="{{selectPhase === 'protocol'}}">
    <view class="cta" bindtap="_confirmProtocol">
      <text class="cta-text">NEXT</text>
    </view>
  </view>

  <!-- Rounds NEXT opens the music screen (swipes on rounds change the count). -->
  <view class="cta-row" ink:if="{{selectPhase === 'rounds'}}">
    <view class="cta" bindtap="_confirmRounds">
      <text class="cta-text">NEXT</text>
    </view>
  </view>

  <!-- Band: BEGIN mid-screen (music phase) -->
  <view class="cta-row" ink:if="{{selectPhase === 'music'}}">
    <view class="cta" bindtap="_confirmMusic">
      <text class="cta-text">BEGIN</text>
    </view>
  </view>

  <!-- Band: demo fallback above pair when no H10 is listed after a short wait -->
  <view class="cta-stack" ink:if="{{selectPhase === 'none'}}">
    <view class="cta-row" ink:if="{{showDemoFallback}}">
      <view class="cta {{ctaFocus === 'demo' ? 'cta-focused' : 'cta-unfocused'}}" bindtap="activateDemoFallback">
        <text class="cta-text">use demo signal</text>
      </view>
    </view>
    <view class="cta-row">
      <view class="cta {{buttonDisabled ? 'cta-disabled' : ''}} {{showDemoFallback && ctaFocus !== 'pair' ? 'cta-unfocused' : ''}}" bindtap="_activatePrimary">
        <text class="cta-text">{{buttonLabel}}</text>
      </view>
    </view>
  </view>

  <!-- Band: hint line (selection phases) -->
  <view class="hint-row" ink:if="{{selectPhase !== 'none'}}">
    <text class="hint-text">{{selectHint}}</text>
  </view>

  <!-- Band: connection status — always visible; identity + optional RSSI when connected -->
  <view class="status-row">
    <text class="status-glyph">{{statusGlyph}}</text>
    <text class="status-label">{{statusLabel}}</text>
    <view class="rssi-meter" ink:if="{{showRssi}}">
      <view class="rssi-ring rssi-ring-3 {{rssiRing3On ? 'rssi-on' : ''}}"></view>
      <view class="rssi-ring rssi-ring-2 {{rssiRing2On ? 'rssi-on' : ''}}"></view>
      <view class="rssi-ring rssi-ring-1 {{rssiRing1On ? 'rssi-on' : ''}}"></view>
      <view class="rssi-dot"></view>
    </view>
    <text class="status-identity" ink:if="{{connectedIdentity}}">{{connectedIdentity}}</text>
  </view>

  <!-- Developer overlay (modal, hidden) -->
  <view ink:if="{{devOverlay}}" class="dev-overlay">
    <text class="dev-text">{{devText}}</text>
    <view class="dev-buttons">
      <view class="dev-btn" bindtap="useDemo"><text class="dev-btn-text">Demo signal</text></view>
      <view class="dev-btn" bindtap="cycleScenario"><text class="dev-btn-text">Cycle: {{scenario}}</text></view>
    </view>
    <text class="dev-hint">Backspace closes</text>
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

/* Band 1: heading — 30px */
.heading-band {
  height: 30px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}
.heading {
  font-size: 22px;
  font-weight: 500;
  color: #40ff5e;
}

/* Band 2: subheading — 22px */
.subheading-band {
  height: 22px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}
.subheading {
  font-size: 12px;
  font-weight: 400;
  color: rgba(64,255,94,0.72);
}

/* Band 3: illustration / HR — 84px (pair states only) */
.illustration-band {
  height: 84px;
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  width: 100%;
}

/* Nearby H10 list (replaces illustration when devices detected / simulated) */
.h10-band {
  width: 100%;
  min-height: 84px;
  max-height: 120px;
  display: flex;
  flex-direction: column;
  align-items: stretch;
}
.h10-scan-note {
  font-size: 9px;
  color: rgba(64,255,94,0.48);
  text-align: center;
  margin-bottom: 4px;
}
.h10-empty {
  font-size: 12px;
  font-family: monospace;
  color: rgba(64,255,94,0.4);
  text-align: center;
  margin-top: 12px;
}
.h10-list {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 4px;
  overflow-y: auto;
  max-height: 100px;
}
.h10-row {
  min-height: 28px;
  display: flex;
  flex-direction: row;
  align-items: center;
  padding: 2px 8px;
  box-sizing: border-box;
}
.h10-marker {
  width: 4px;
  height: 16px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}
.h10-marker-active {
  width: 4px;
  height: 16px;
  background-color: #40ff5e;
  border-radius: 2px;
}
.h10-label {
  margin-left: 10px;
  font-size: 13px;
  font-family: monospace;
  color: rgba(64,255,94,0.48);
}
.h10-label-active {
  font-size: 15px;
  color: #40ff5e;
}
.sensor-canvas {
  width: 120px;
  height: 84px;
}
.canvas-dim {
  position: absolute;
  top: 0;
  left: 50%;
  margin-left: -60px;
  width: 120px;
  height: 84px;
  background-color: rgba(0,0,0,0.76);
}
.hr-display {
  display: flex;
  flex-direction: row;
  align-items: baseline;
  justify-content: center;
  gap: 6px;
}
.hr-value {
  font-size: 22px;
  font-weight: 500;
  font-family: monospace;
  color: #40ff5e;
}
.hr-unit {
  font-size: 11px;
  font-weight: 400;
  color: rgba(64,255,94,0.72);
}

/* ===== Protocol selection ===== */
/* Replaces bands 3-8: 132px list + flex gap + 24px hint + 24px status = 180+flex
   Heading 30 + subheading 22 = 52; remaining = 328-52 = 276;
   list 132 + NEXT CTA 44 + hint 24 + status 24 = 224; flex ≈ 52 */
.protocol-band {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.protocol-list {
  height: 108px;
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.proto-row {
  min-height: 36px;
  display: flex;
  flex-direction: row;
  align-items: center;
  border: 2px solid transparent;
  border-radius: 4px;
  padding: 2px 12px;
  background-color: rgba(0,0,0,0);
  box-sizing: border-box;
}
/* Selected treatment applied via inner marker + label brightness
   (border stays transparent on all rows to avoid geometry shift) */
.proto-marker {
  width: 4px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.proto-marker-active {
  width: 4px;
  height: 20px;
  background-color: #40ff5e;
  border-radius: 2px;
}
.proto-label {
  margin-left: 12px;
  font-size: 16px;
  font-weight: 500;
  font-family: monospace;
  color: rgba(64,255,94,0.48);
}
.proto-label-active {
  font-size: 22px;
  color: #40ff5e;
}
.proto-spacer {
  flex: 1 1 auto;
}
.proto-cycle {
  font-size: 10px;
  font-weight: 400;
  color: rgba(64,255,94,0.48);
}

.music-row {
  width: 100%;
  margin-top: 8px;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.music-kicker {
  font-size: 9px;
  color: rgba(64,255,94,0.48);
  margin-right: 4px;
}
.music-chip {
  padding: 3px 7px;
  border: 1px solid rgba(64,255,94,0.24);
  border-radius: 4px;
}
.music-chip-active {
  border-color: #40ff5e;
}
.music-chip-text {
  font-size: 10px;
  font-family: monospace;
  color: rgba(64,255,94,0.48);
}
.music-chip-text-active {
  color: #40ff5e;
}

/* ===== Music selection (after rounds) ===== */
.music-band {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.music-list {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.music-option {
  min-height: 32px;
  display: flex;
  flex-direction: row;
  align-items: center;
  border: 2px solid transparent;
  border-radius: 4px;
  padding: 2px 12px;
  box-sizing: border-box;
}
.music-option-focus {
  border-color: rgba(64,255,94,0.72);
}
.music-option-active {
  border-color: #40ff5e;
}
.music-option-text {
  margin-left: 12px;
  font-size: 16px;
  font-weight: 500;
  font-family: monospace;
  color: rgba(64,255,94,0.48);
}
.music-option-text-focus {
  font-size: 20px;
  color: #40ff5e;
}

/* ===== Rounds adjustment ===== */
.rounds-band {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.rounds-display {
  height: 64px;
  display: flex;
  flex-direction: row;
  align-items: baseline;
  justify-content: center;
  gap: 8px;
}
.rounds-value {
  font-size: 22px;
  font-weight: 500;
  font-family: monospace;
  color: #40ff5e;
}
.rounds-unit {
  font-size: 12px;
  font-weight: 400;
  color: rgba(64,255,94,0.72);
}
.rounds-estimate {
  margin-top: 4px;
  height: 20px;
  font-size: 10px;
  font-weight: 400;
  color: rgba(64,255,94,0.48);
}
.rounds-boundary {
  margin-top: 2px;
  font-size: 10px;
  font-weight: 500;
  color: rgba(64,255,94,0.72);
}

/* Band: flex gap */
.flex-gap {
  flex: 1 1 auto;
  min-height: 0;
}

/* Band: CTA button — 44px (pair / protocol NEXT / rounds NEXT / music BEGIN) */
.cta-stack {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}
.cta-stack .cta-row {
  height: 36px;
}
.cta-row {
  height: 44px;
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
.cta.cta-focused {
  border-color: #40ff5e;
}
.cta.cta-focused .cta-text {
  color: #40ff5e;
}
.cta.cta-unfocused {
  border-color: rgba(64,255,94,0.40);
}
.cta.cta-unfocused .cta-text {
  color: rgba(64,255,94,0.40);
}
.cta.cta-disabled {
  border-color: rgba(64,255,94,0.24);
}
.cta.cta-disabled .cta-text {
  color: rgba(64,255,94,0.24);
}

/* Band: hint line — 24px (selection phases) */
.hint-row {
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.hint-text {
  font-size: 10px;
  font-weight: 400;
  color: rgba(64,255,94,0.48);
  text-align: center;
}

/* Band: connection status — always visible */
.status-row {
  min-height: 24px;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex-wrap: wrap;
}
.status-glyph {
  font-size: 10px;
  color: rgba(64,255,94,0.72);
}
.status-label {
  font-size: 10px;
  font-weight: 400;
  color: rgba(64,255,94,0.72);
}
.status-identity {
  font-size: 10px;
  font-family: monospace;
  color: rgba(64,255,94,0.72);
}

/* Concentric Bluetooth/Wi‑Fi-style RSSI meter (shown only when RSSI available) */
.rssi-meter {
  position: relative;
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}
.rssi-ring {
  position: absolute;
  border-radius: 50%;
  border: 1px solid rgba(64,255,94,0.2);
  box-sizing: border-box;
}
.rssi-ring.rssi-on {
  border-color: #40ff5e;
}
.rssi-ring-1 {
  width: 8px;
  height: 8px;
  left: 4px;
  top: 4px;
}
.rssi-ring-2 {
  width: 12px;
  height: 12px;
  left: 2px;
  top: 2px;
}
.rssi-ring-3 {
  width: 16px;
  height: 16px;
  left: 0;
  top: 0;
}
.rssi-dot {
  position: absolute;
  width: 3px;
  height: 3px;
  left: 6.5px;
  top: 6.5px;
  border-radius: 50%;
  background-color: #40ff5e;
}

/* Developer overlay — modal */
.dev-overlay {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  background-color: rgba(0,0,0,0.92);
  border: 1px solid rgba(64,255,94,0.48);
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
.dev-buttons {
  margin-top: 6px;
  display: flex;
  flex-direction: row;
  gap: 10px;
}
.dev-btn {
  padding: 4px 8px;
  border: 1px solid rgba(64,255,94,0.24);
  border-radius: 4px;
}
.dev-btn-text {
  font-size: 10px;
  color: rgba(64,255,94,0.48);
}
.dev-hint {
  margin-top: 4px;
  font-size: 9px;
  color: rgba(64,255,94,0.24);
}
</style>
