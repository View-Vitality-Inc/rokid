/**
 * Platform facade — inject into pages / sources so hardware calls stay mockable.
 */
import { createBluetoothAdapter } from './bluetooth-adapter.js';
import { createSpeechAdapter } from './speech-adapter.js';
import { createTtsAdapter } from './tts-adapter.js';
import { createStorageAdapter } from './storage-adapter.js';

/**
 * @param {{
 *   bluetooth?: any,
 *   SpeechRecognitionCtor?: any,
 *   storage?: Storage,
 * }} [opts]
 */
export function createPlatform(opts = {}) {
  const bluetooth = createBluetoothAdapter({ bluetooth: opts.bluetooth });
  const speech = createSpeechAdapter({
    SpeechRecognitionCtor: opts.SpeechRecognitionCtor,
    onCommand: opts.onSpeechCommand,
  });
  const tts = createTtsAdapter();
  const storage = createStorageAdapter(opts.storage);

  return {
    bluetooth,
    speech,
    tts,
    storage,
    report() {
      return {
        bluetooth: bluetooth.classify(),
        speech: speech.available() ? 'ready' : 'unavailable',
        tts: tts.available() ? 'ready' : 'unavailable',
        storage: storage ? 'ready' : 'unavailable',
      };
    },
  };
}
