/**
 * Polar H10 pairing helpers — scan list, short-id display, optional RSSI bars.
 *
 * AIUI 0.20/0.21 Bluetooth docs expose scanDevices → onDeviceFound with
 * `event.device.id` and `event.device.name` only. RSSI is not documented on
 * AIUI; Web Bluetooth may surface it on advertisement events (`event.rssi`)
 * or via `device.watchAdvertisements()`. Probe and show a meter only when a
 * finite RSSI number is actually received.
 */

export const POLAR_H10_DISPLAY_NAME = 'Polar H10';

/**
 * @param {string|null|undefined} name
 * @returns {boolean}
 */
export function isPolarH10Candidate(name) {
  const n = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!n) return false;
  return n === 'polar h10' || n.startsWith('polar h10');
}

/**
 * Last 3–4 hex digits of a BLE id/MAC for matching the printed H10 case label.
 * Examples: `aa:bb:cc:dd:4c:31` → `0x…4C31`; UUID tail similarly.
 * @param {string|null|undefined} id
 * @returns {string}
 */
export function formatH10ShortId(id) {
  const raw = String(id || '').trim();
  const hex = raw.replace(/[^0-9a-fA-F]/g, '');
  if (hex.length >= 4) return '0x\u2026' + hex.slice(-4).toUpperCase();
  if (hex.length >= 3) return '0x\u2026' + hex.slice(-3).toUpperCase();
  const compact = raw.replace(/\s+/g, '');
  if (compact.length >= 4) return '0x\u2026' + compact.slice(-4).toUpperCase();
  if (compact.length > 0) return '0x\u2026' + compact.toUpperCase();
  return '0x\u2026????';
}

/**
 * @param {string|null|undefined} name
 * @param {string|null|undefined} id
 * @returns {string} e.g. "Polar H10 0x…4C31"
 */
export function formatH10Identity(name, id) {
  const label =
    isPolarH10Candidate(name) || !String(name || '').trim()
      ? POLAR_H10_DISPLAY_NAME
      : String(name).trim();
  return label + ' ' + formatH10ShortId(id);
}

/**
 * Normalize AIUI / Web Bluetooth scan or advertisement payloads.
 * @param {any} event
 * @returns {{ id: string, name: string, rssi: number|null, device: any }}
 */
export function normalizeScanEvent(event) {
  const device = event?.device || event || null;
  const id = String(device?.id || event?.id || '');
  const name = String(device?.name || event?.name || '');
  let rssi = null;
  const candidates = [event?.rssi, event?.RSSI, device?.rssi, device?.RSSI];
  for (const v of candidates) {
    if (typeof v === 'number' && Number.isFinite(v)) {
      rssi = v;
      break;
    }
  }
  return { id, name, rssi, device };
}

/**
 * Map dBm to 0–3 bars (Wi‑Fi-style). Caller must already know RSSI is available.
 * @param {number} rssi
 * @returns {0|1|2|3}
 */
export function rssiToBars(rssi) {
  if (typeof rssi !== 'number' || !Number.isFinite(rssi)) return 0;
  if (rssi >= -55) return 3;
  if (rssi >= -70) return 2;
  if (rssi >= -85) return 1;
  return 0;
}

/**
 * Merge a scan hit into an existing list (by id). Keeps strongest RSSI seen.
 * @param {Array<{ id: string, name: string, rssi: number|null, shortId: string, label: string }>} list
 * @param {{ id: string, name: string, rssi: number|null }} hit
 * @returns {Array<{ id: string, name: string, rssi: number|null, shortId: string, label: string }>}
 */
export function upsertH10ScanHit(list, hit) {
  if (!hit?.id) return list.slice();
  if (hit.name && !isPolarH10Candidate(hit.name)) {
    // Still allow exact Polar H10 filter misses that advertise HR only under
    // a Polar name variant; drop unrelated names when a name is present.
    if (!/^polar/i.test(String(hit.name))) return list.slice();
  }
  const next = list.slice();
  const i = next.findIndex((d) => d.id === hit.id);
  const shortId = formatH10ShortId(hit.id);
  const name = isPolarH10Candidate(hit.name) || !hit.name
    ? POLAR_H10_DISPLAY_NAME
    : String(hit.name).trim();
  const row = {
    id: hit.id,
    name,
    rssi: hit.rssi,
    shortId,
    label: name + ' ' + shortId,
  };
  if (i < 0) {
    next.push(row);
    return next;
  }
  const prev = next[i];
  const rssi =
    hit.rssi != null && (prev.rssi == null || hit.rssi > prev.rssi)
      ? hit.rssi
      : prev.rssi;
  next[i] = {
    ...prev,
    name: row.name || prev.name,
    shortId,
    label: row.label,
    rssi,
  };
  return next;
}

/**
 * Simulated nearby H10s for Simulator / missing hardware.
 * @param {{ devices?: Array<{ id: string, name?: string, rssi?: number|null }> }} [opts]
 * @returns {Array<{ id: string, name: string, rssi: number|null, shortId: string, label: string }>}
 */
export function createSimulatedH10List(opts = {}) {
  const devices = opts.devices || [
    { id: 'a1:b2:c3:d4:4c:31', name: 'Polar H10', rssi: -58 },
    { id: 'a1:b2:c3:d4:8f:02', name: 'Polar H10', rssi: -72 },
    { id: 'a1:b2:c3:d4:0a:9e', name: 'Polar H10', rssi: -81 },
  ];
  return devices.reduce((list, d) => upsertH10ScanHit(list, {
    id: d.id,
    name: d.name || POLAR_H10_DISPLAY_NAME,
    rssi: typeof d.rssi === 'number' ? d.rssi : null,
  }), []);
}

/**
 * Best-effort RSSI probe after a device is selected.
 * Returns { supported, rssi }. supported is true only when a numeric RSSI arrives.
 * @param {any} device
 * @param {{ timeoutMs?: number, schedule?: (fn: Function, ms: number) => any, clearSchedule?: (id: any) => void }} [opts]
 * @returns {Promise<{ supported: boolean, rssi: number|null, method: string }>}
 */
export async function probeDeviceRssi(device, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 1200;
  const schedule = opts.schedule || ((fn, ms) => setTimeout(fn, ms));
  const clearSchedule = opts.clearSchedule || ((id) => clearTimeout(id));

  if (!device) {
    return { supported: false, rssi: null, method: 'none' };
  }

  // Already cached on the device object (rare / host-specific).
  if (typeof device.rssi === 'number' && Number.isFinite(device.rssi)) {
    return { supported: true, rssi: device.rssi, method: 'device.rssi' };
  }

  if (typeof device.watchAdvertisements !== 'function') {
    return { supported: false, rssi: null, method: 'unsupported' };
  }

  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const finish = (rssi, method) => {
      if (settled) return;
      settled = true;
      if (timer != null) clearSchedule(timer);
      try {
        device.removeEventListener?.('advertisementreceived', onAdv);
      } catch {
        /* ignore */
      }
      resolve({
        supported: typeof rssi === 'number' && Number.isFinite(rssi),
        rssi: typeof rssi === 'number' && Number.isFinite(rssi) ? rssi : null,
        method,
      });
    };

    const onAdv = (ev) => {
      const hit = normalizeScanEvent(ev);
      if (hit.rssi != null) finish(hit.rssi, 'watchAdvertisements');
    };

    try {
      device.addEventListener?.('advertisementreceived', onAdv);
    } catch {
      finish(null, 'watchAdvertisements_error');
      return;
    }

    timer = schedule(() => finish(null, 'watchAdvertisements_timeout'), timeoutMs);

    Promise.resolve()
      .then(() => device.watchAdvertisements())
      .catch(() => finish(null, 'watchAdvertisements_rejected'));
  });
}
