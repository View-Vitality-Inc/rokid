/**
 * Dev-overlay sync readout: scheduled cue boundary vs observed audio start.
 * Rolling mean and max skew. Software observation only.
 * Under 50 ms is a device goal, not a measurement from this agent.
 * Wellness and guided breathing only.
 */

/** Device goal from the brief. Do not treat overlay numbers as that proof. */
export const SYNC_TARGET_MS = 50;

/** Rolling window of completed cue starts. */
export const SYNC_WINDOW = 16;

/**
 * @param {number} actualStartMs
 * @param {number} playAtMs
 * @returns {number}
 */
export function startSkewMs(actualStartMs, playAtMs) {
  return actualStartMs - playAtMs;
}

export class SyncReadout {
  /**
   * @param {{ window?: number }} [opts]
   */
  constructor(opts = {}) {
    this.window = opts.window ?? SYNC_WINDOW;
    /** @type {Array<{
     *   key: string,
     *   cueId: string,
     *   text: string,
     *   boundaryMs: number,
     *   playAtMs: number,
     *   actualStartMs: number | null,
     *   skewMs: number | null,
     *   method: string,
     *   path: string,
     * }>} */
    this.samples = [];
    this._pending = new Map();
  }

  /**
   * @param {{
   *   key?: string,
   *   cueId?: string,
   *   text?: string,
   *   boundaryMs: number,
   *   playAtMs: number,
   *   path?: string,
   * }} ev
   */
  noteScheduled(ev) {
    const key = ev.key || `${ev.cueId || 'cue'}@${ev.boundaryMs}`;
    this._pending.set(key, {
      key,
      cueId: ev.cueId || '',
      text: ev.text || '',
      boundaryMs: ev.boundaryMs,
      playAtMs: ev.playAtMs,
      actualStartMs: null,
      skewMs: null,
      method: 'pending',
      path: ev.path || '',
    });
    return key;
  }

  /**
   * @param {string} key
   * @param {number} actualStartMs
   * @param {string} [method]
   */
  noteActualStart(key, actualStartMs, method = 'observed') {
    const pending = this._pending.get(key);
    if (!pending || pending.actualStartMs != null) return pending || null;
    if (!Number.isFinite(actualStartMs)) return pending;
    pending.actualStartMs = actualStartMs;
    pending.skewMs = startSkewMs(actualStartMs, pending.playAtMs);
    pending.method = method;
    this._pending.delete(key);
    this.samples.push({ ...pending });
    if (this.samples.length > this.window) {
      this.samples.splice(0, this.samples.length - this.window);
    }
    return pending;
  }

  /**
   * Drop a pending cue that never started (cancelled / voice off).
   * @param {string} key
   */
  dropPending(key) {
    this._pending.delete(key);
  }

  stats() {
    const skews = this.samples
      .map((s) => s.skewMs)
      .filter((n) => Number.isFinite(n));
    if (!skews.length) {
      return {
        count: 0,
        meanMs: null,
        maxMs: null,
        pending: this._pending.size,
        last: this.samples[this.samples.length - 1] || null,
      };
    }
    let sum = 0;
    let maxAbs = 0;
    for (const n of skews) {
      sum += n;
      const abs = Math.abs(n);
      if (abs > maxAbs) maxAbs = abs;
    }
    return {
      count: skews.length,
      meanMs: sum / skews.length,
      maxMs: maxAbs,
      pending: this._pending.size,
      last: this.samples[this.samples.length - 1] || null,
    };
  }
}

/**
 * @param {number | null} n
 * @returns {string}
 */
function fmtSkew(n) {
  if (n == null || !Number.isFinite(n)) return '—';
  const rounded = Math.round(n);
  return (rounded > 0 ? '+' : '') + String(rounded) + 'ms';
}

/**
 * Compact overlay lines. Numbers here are software observations, not a
 * glasses measurement. The 50 ms figure is a device goal only.
 * @param {SyncReadout | ReturnType<SyncReadout['stats']> | null | undefined} readout
 * @returns {string[]}
 */
export function formatSyncDebugLines(readout) {
  const stats =
    readout && typeof readout.stats === 'function' ? readout.stats() : readout;
  if (!stats) {
    return [
      'sync: idle',
      `goal <${SYNC_TARGET_MS}ms is a device target · UNVERIFIED`,
    ];
  }
  const lines = [
    `sync: n=${stats.count} mean ${fmtSkew(stats.meanMs)} max ${fmtSkew(
      stats.maxMs,
    )}`,
    `goal <${SYNC_TARGET_MS}ms is a device target · UNVERIFIED`,
  ];
  if (stats.pending) lines.push(`sync pending: ${stats.pending}`);
  const last = stats.last;
  if (last) {
    const bound = Number.isFinite(last.boundaryMs)
      ? String(Math.round(last.boundaryMs))
      : '—';
    const started =
      last.actualStartMs != null && Number.isFinite(last.actualStartMs)
        ? String(Math.round(last.actualStartMs))
        : '—';
    lines.push(
      `${last.text || last.cueId || 'cue'}  bound ${bound}  start ${started}  skew ${fmtSkew(
        last.skewMs,
      )}`,
    );
  }
  return lines;
}

/**
 * @param {ConstructorParameters<typeof SyncReadout>[0]} [opts]
 */
export function createSyncReadout(opts = {}) {
  return new SyncReadout(opts);
}
