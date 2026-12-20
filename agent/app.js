import { DISCLAIMER, AGENT_DISPLAY_NAME } from './lib/constants.js';

export default {
  globalData: {
    agentName: AGENT_DISPLAY_NAME,
    disclaimer: DISCLAIMER,
    /** 'mock' | 'ble' — Phase 1 defaults to mock */
    sourceMode: 'mock',
    mockScenario: 'responder',
    /** Web Bluetooth device from Connect Pair (user-gesture requestDevice). */
    bleDevice: null,
    lastSummary: null,
    /** { bpm, hrv, t0, t1 } from session graph model for summary full-session charts */
    lastSessionSeries: null,
    /** Last catalog choice: ocean | rain | piano | none */
    musicChoice: 'none',
  },
  onLaunch() {
    // Wellness and guided breathing only. Not a medical device. Not for diagnosis or treatment.
  },
};
