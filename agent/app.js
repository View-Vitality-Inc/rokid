import { DISCLAIMER, AGENT_DISPLAY_NAME } from './lib/constants.js';

export default {
  globalData: {
    agentName: AGENT_DISPLAY_NAME,
    disclaimer: DISCLAIMER,
    /** 'mock' | 'ble' — Phase 1 defaults to mock */
    sourceMode: 'mock',
    mockScenario: 'responder',
    lastSummary: null,
  },
  onLaunch() {
    // Wellness and guided breathing only. Not a medical device. Not for diagnosis or treatment.
  },
};
