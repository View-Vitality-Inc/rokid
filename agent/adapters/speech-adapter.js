/**
 * Speech / voice command adapter.
 * Wires as far as Simulator allows; always keep tap fallbacks in pages.
 *
 * Phrases (case-insensitive substrings):
 *   start session | start a reset | start | begin → start
 *   stop | end | finish → stop
 *   slower | too fast → slower
 *   faster | too slow → faster
 */

export function matchVoiceCommand(transcript) {
  const t = String(transcript || '').toLowerCase().trim();
  if (!t) return null;
  if (/start\s+session|start\s+a\s+reset|\bstart\b|\bbegin\b/.test(t)) return 'start';
  if (/\bstop\b|\bend\b|finish/.test(t)) return 'stop';
  if (/slower|too\s+fast/.test(t)) return 'slower';
  if (/faster|too\s+slow/.test(t)) return 'faster';
  return null;
}

/**
 * @param {{
 *   onCommand: (cmd: string, raw: string) => void,
 *   SpeechRecognitionCtor?: any,
 * }} [opts]
 */
export function createSpeechAdapter(opts = {}) {
  const Ctor =
    opts.SpeechRecognitionCtor ||
    (typeof SpeechRecognition !== 'undefined'
      ? SpeechRecognition
      : typeof webkitSpeechRecognition !== 'undefined'
        ? webkitSpeechRecognition
        : null);

  let recognition = null;
  let active = false;

  return {
    available() {
      return Boolean(Ctor);
    },
    start() {
      if (!Ctor || active) return { ok: Boolean(Ctor), active };
      try {
        recognition = new Ctor();
        recognition.continuous = true;
        recognition.interimResults = false;
        recognition.onresult = (event) => {
          const last = event.results[event.results.length - 1];
          const transcript = last?.[0]?.transcript || '';
          const cmd = matchVoiceCommand(transcript);
          if (cmd) opts.onCommand?.(cmd, transcript);
        };
        recognition.onerror = () => {
          /* Simulator may lack mic — pages keep tap fallbacks */
        };
        recognition.start();
        active = true;
        return { ok: true, active };
      } catch {
        return { ok: false, active: false };
      }
    },
    stop() {
      try {
        recognition?.stop?.();
      } catch {
        /* ignore */
      }
      active = false;
    },
  };
}
