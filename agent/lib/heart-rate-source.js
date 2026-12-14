/**
 * HeartRateSource contract (conceptual).
 *
 * ConnectionState: 'idle'|'scanning'|'connecting'|'connected'|'reconnecting'|'disconnected'|'error'
 * HeartRateSample: { t: number, hrBpm: number, rrMs: number[], contact: boolean|null }
 *
 * Methods:
 *   connect(options?): Promise<void>
 *   disconnect(): Promise<void>
 *   getState(): ConnectionState
 *   onState(cb): unsubscribe
 *   onSample(cb): unsubscribe
 *   getLastSample(): HeartRateSample | null
 */

export const ConnectionStates = Object.freeze({
  IDLE: 'idle',
  SCANNING: 'scanning',
  CONNECTING: 'connecting',
  CONNECTED: 'connected',
  RECONNECTING: 'reconnecting',
  DISCONNECTED: 'disconnected',
  ERROR: 'error',
});

/**
 * Tiny event helper used by sources.
 */
export class Emitter {
  constructor() {
    /** @type {Map<string, Set<Function>>} */
    this._map = new Map();
  }

  on(event, cb) {
    if (!this._map.has(event)) this._map.set(event, new Set());
    this._map.get(event).add(cb);
    return () => this.off(event, cb);
  }

  off(event, cb) {
    this._map.get(event)?.delete(cb);
  }

  emit(event, payload) {
    const set = this._map.get(event);
    if (!set) return;
    for (const cb of [...set]) {
      try {
        cb(payload);
      } catch {
        // swallow listener errors so one bad UI handler does not kill the source
      }
    }
  }
}
