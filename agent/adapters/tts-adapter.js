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

const HR_DELTA_BPM = 2;
const RMSSD_DELTA_MS = 2;

/**
 * @param {number|null|undefined} before
 * @param {number|null|undefined} after
 * @param {number} threshold
 * @returns {'up'|'down'|'flat'|'unknown'}
 */
export function metricTrend(before, after, threshold) {
  if (
    before == null ||
    after == null ||
    !Number.isFinite(before) ||
    !Number.isFinite(after)
  ) {
    return 'unknown';
  }
  const d = after - before;
  if (d > threshold) return 'up';
  if (d < -threshold) return 'down';
  return 'flat';
}

/**
 * Human label for a box protocol id or adaptive session.
 * @param {string|null|undefined} protocolId
 */
export function protocolSpeechName(protocolId) {
  if (!protocolId) return 'adaptive paced breathing';
  if (protocolId === '3-3-3-3') return 'three-second box breathing';
  if (protocolId === '4-4-4-4') return 'four-second box breathing';
  if (protocolId === '5-5-5-5') return 'five-second box breathing';
  return `box breathing, ${protocolId.replace(/-/g, ' ')}`;
}

/**
 * Classify whether the biometric shift matches what the protocol aims for.
 * Box / calming protocols: expect HR down and/or RMSSD up.
 * @param {{
 *   hrBefore: number|null,
 *   hrAfter: number|null,
 *   rmssdBefore: number|null,
 *   rmssdAfter: number|null,
 *   protocolId?: string|null,
 * }} summary
 * @returns {'expected'|'unexpected'|'mixed'|'unknown'}
 */
export function classifySessionOutcome(summary) {
  const hr = metricTrend(summary.hrBefore, summary.hrAfter, HR_DELTA_BPM);
  const hrv = metricTrend(summary.rmssdBefore, summary.rmssdAfter, RMSSD_DELTA_MS);
  if (hr === 'unknown' && hrv === 'unknown') return 'unknown';

  const hrGood = hr === 'down' || hr === 'flat';
  const hrvGood = hrv === 'up' || hrv === 'flat';
  const hrBad = hr === 'up';
  const hrvBad = hrv === 'down';

  if ((hr === 'down' || hrv === 'up') && !hrBad && !hrvBad) return 'expected';
  if ((hrBad || hrvBad) && !(hr === 'down' || hrv === 'up')) return 'unexpected';
  if (hr === 'down' && hrv === 'down') return 'mixed';
  if (hr === 'up' && hrv === 'up') return 'mixed';
  if (hrGood && hrvGood) return 'expected';
  return 'mixed';
}

/**
 * Build a spoken wellness summary (not a verbatim read of the HUD).
 * Covers HR, HRV/RMSSD, breaths/min, protocol, with expected vs unexpected copy.
 * Wellness framing only — no medical claims.
 *
 * @param {{
 *   hrBefore: number|null,
 *   hrAfter: number|null,
 *   rmssdBefore: number|null,
 *   rmssdAfter: number|null,
 *   endRateBpm: number|null,
 *   protocolId?: string|null,
 *   rounds?: number|null,
 * }} summary
 */
export function buildSummarySpeech(summary) {
  const protocolId = summary.protocolId ?? null;
  const isBox = !!protocolId;
  const protoName = protocolSpeechName(protocolId);
  const outcome = classifySessionOutcome(summary);
  const hr = metricTrend(summary.hrBefore, summary.hrAfter, HR_DELTA_BPM);
  const hrv = metricTrend(summary.rmssdBefore, summary.rmssdAfter, RMSSD_DELTA_MS);

  const roundsBit =
    summary.rounds != null && Number.isFinite(summary.rounds)
      ? ` across ${Math.round(summary.rounds)} rounds`
      : '';

  const open = isBox
    ? `Nice work. You just finished ${protoName}${roundsBit}.`
    : `Nice work. You just finished a round of ${protoName}.`;

  const physiology = isBox
    ? 'Equal inhale, hold, exhale, and hold give the nervous system a steady rhythm to settle into.'
    : 'the pacer nudged your breath rate while watching how beat-to-beat variability responded.';

  let hrBit = '';
  if (
    summary.hrBefore != null &&
    summary.hrAfter != null &&
    Number.isFinite(summary.hrBefore) &&
    Number.isFinite(summary.hrAfter)
  ) {
    const a = Math.round(summary.hrBefore);
    const b = Math.round(summary.hrAfter);
    if (hr === 'down') {
      hrBit = `Your heart rate eased from about ${a} to ${b}.`;
    } else if (hr === 'up') {
      hrBit = `Your heart rate moved from about ${a} up to ${b}.`;
    } else {
      hrBit = `Your heart rate stayed near ${b}, close to where you started.`;
    }
  }

  let hrvBit = '';
  if (
    summary.rmssdBefore != null &&
    summary.rmssdAfter != null &&
    Number.isFinite(summary.rmssdBefore) &&
    Number.isFinite(summary.rmssdAfter)
  ) {
    const a = Math.round(summary.rmssdBefore);
    const b = Math.round(summary.rmssdAfter);
    if (hrv === 'up') {
      hrvBit = `Beat-to-beat variability rose from around ${a} to ${b} milliseconds — a sign your system had a little more flexibility.`;
    } else if (hrv === 'down') {
      hrvBit = `Beat-to-beat variability shifted from around ${a} to ${b} milliseconds.`;
    } else {
      hrvBit = `Beat-to-beat variability held near ${b} milliseconds.`;
    }
  }

  let meaning = '';
  if (isBox) {
    if (outcome === 'expected') {
      meaning =
        'That pattern fits what box breathing is aiming for — a calmer, more regulated pulse as the breath squares off.';
    } else if (outcome === 'unexpected') {
      meaning =
        'Box breathing often slows the heart a bit, but bodies do not always show that right away. Feeling more alert or unchanged can still mean the practice landed; give it another round when you are ready.';
    } else if (outcome === 'mixed') {
      meaning =
        'The signals moved in different directions — that is common. Slow square breathing is still a useful reset even when the numbers disagree for a minute.';
    } else {
      meaning =
        'We did not get a clear before-and-after reading this time, but the square rhythm itself is the practice.';
    }
  } else if (outcome === 'expected') {
    meaning =
      'Seeing the heart ease or variability open up is what this adaptive pace is fishing for.';
  } else if (outcome === 'unexpected') {
    meaning =
      'Not every session shows a drop in heart rate — some days the body stays busy. The guided pace is still a useful reset.';
  } else if (outcome === 'mixed') {
    meaning =
      'A mixed read is normal; keep noticing how the breath feels more than chasing any single number.';
  } else {
    meaning = 'Even without a clear biometric shift, finishing the paced round is the win.';
  }

  // endRateBpm is guided pacer cadence (e.g. 3.75 for 4-4-4-4), not measured breath rate.
  let rateBit = '';
  if (summary.endRateBpm != null && Number.isFinite(summary.endRateBpm)) {
    rateBit = isBox
      ? `The guided box cadence was about ${summary.endRateBpm.toFixed(1)} breaths per minute.`
      : `The guided pace finished near ${summary.endRateBpm.toFixed(1)} breaths per minute.`;
  }

  const disclaimer =
    'This is wellness and guided breathing only — not a medical device.';

  return [open, physiology, hrBit, hrvBit, meaning, rateBit, disclaimer]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}
