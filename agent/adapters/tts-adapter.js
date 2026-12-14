/**
 * Thin TTS adapter around speechSynthesis when available.
 */
export function createTtsAdapter() {
  const hasSynth =
    typeof speechSynthesis !== 'undefined' &&
    typeof SpeechSynthesisUtterance !== 'undefined';

  return {
    available() {
      return hasSynth;
    },
    /**
     * @param {string} text
     * @param {{ mode?: string }} [opts]
     */
    async speak(text, opts = {}) {
      if (!hasSynth) {
        return { ok: false, reason: 'unavailable' };
      }
      const utterance = new SpeechSynthesisUtterance(text);
      return new Promise((resolve) => {
        utterance.onend = () => resolve({ ok: true });
        utterance.onerror = () => resolve({ ok: false, reason: 'error' });
        try {
          if (opts.mode != null) {
            speechSynthesis.speak(utterance, opts.mode);
          } else {
            speechSynthesis.speak(utterance);
          }
        } catch {
          speechSynthesis.speak(utterance);
        }
      });
    },
    cancel() {
      if (hasSynth) speechSynthesis.cancel();
    },
  };
}

/**
 * Build a one-sentence wellness summary (no medical claims).
 * @param {{ hrBefore: number|null, hrAfter: number|null, rmssdBefore: number|null, rmssdAfter: number|null, endRateBpm: number }} summary
 */
export function buildSummarySpeech(summary) {
  const hrBit =
    summary.hrBefore != null && summary.hrAfter != null
      ? `Heart rate moved from ${Math.round(summary.hrBefore)} to ${Math.round(summary.hrAfter)}.`
      : '';
  const hrvBit =
    summary.rmssdBefore != null && summary.rmssdAfter != null
      ? ` Beat-to-beat variability ended around ${Math.round(summary.rmssdAfter)} milliseconds.`
      : '';
  return (
    `Session complete. ${hrBit}${hrvBit} You finished near ${summary.endRateBpm.toFixed(1)} breaths per minute. ` +
    `This is wellness and guided breathing only — not a medical device.`
  ).replace(/\s+/g, ' ').trim();
}
