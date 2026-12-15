/**
 * Parse Bluetooth SIG Heart Rate Measurement (0x2A37).
 * Algorithm shape matches Web Bluetooth CG example / AIUI Bluetooth docs.
 *
 * @param {ArrayBuffer|Uint8Array|DataView|number[]} input
 * @returns {{ hrBpm: number, rrMs: number[], contact: boolean|null, energyExpended: number|null }}
 */
export function parseHrMeasurement(input) {
  const view = toDataView(input);
  if (view.byteLength < 2) {
    throw new Error('HR measurement truncated: need at least flags + HR byte');
  }

  const flags = view.getUint8(0);
  const hr16 = (flags & 0x01) !== 0;
  const contactSupported = (flags & 0x04) !== 0;
  const contactDetected = (flags & 0x02) !== 0;
  const energyPresent = (flags & 0x08) !== 0;
  const rrPresent = (flags & 0x10) !== 0;

  let offset = 1;
  let hrBpm;
  if (hr16) {
    if (view.byteLength < offset + 2) {
      throw new Error('HR measurement truncated: uint16 HR');
    }
    hrBpm = view.getUint16(offset, true);
    offset += 2;
  } else {
    if (view.byteLength < offset + 1) {
      throw new Error('HR measurement truncated: uint8 HR');
    }
    hrBpm = view.getUint8(offset);
    offset += 1;
  }

  let energyExpended = null;
  if (energyPresent) {
    if (view.byteLength < offset + 2) {
      throw new Error('HR measurement truncated: energy expended');
    }
    energyExpended = view.getUint16(offset, true);
    offset += 2;
  }

  const rrMs = [];
  if (rrPresent) {
    while (offset + 2 <= view.byteLength) {
      const units = view.getUint16(offset, true);
      offset += 2;
      // RR in 1/1024 second → ms
      rrMs.push((units * 1000) / 1024);
    }
  }

  const contact = contactSupported ? contactDetected : null;

  return { hrBpm, rrMs, contact, energyExpended };
}

function toDataView(input) {
  if (input instanceof DataView) return input;
  if (input instanceof ArrayBuffer) return new DataView(input);
  if (ArrayBuffer.isView(input)) {
    return new DataView(input.buffer, input.byteOffset, input.byteLength);
  }
  // AIUI BLE notify may deliver a plain number[] (typeof object, ctor Array).
  if (Array.isArray(input)) {
    return toDataView(Uint8Array.from(input));
  }
  throw new TypeError(`typeof=${typeof input} ctor=${input?.constructor?.name} len=${input?.byteLength ?? input?.length}`);
}

/**
 * Encode a sample as a 0x2A37 payload.
 * Used by MockHeartRateSource / fixtures so mock and BLE share the parser path.
 *
 * @param {{
 *   hrBpm: number,
 *   rrMs?: number[],
 *   contact?: boolean|null,
 *   energyExpended?: number|null,
 *   hr16?: boolean,
 *   includeRr?: boolean,
 * }} sample
 * @returns {Uint8Array}
 */
export function encodeHrMeasurement(sample) {
  const rrMs = sample.rrMs || [];
  const contact = sample.contact;
  const includeRr = sample.includeRr !== false && rrMs.length > 0;
  const hr16 = Boolean(sample.hr16) || sample.hrBpm > 255;
  const energy =
    sample.energyExpended != null && Number.isFinite(sample.energyExpended)
      ? sample.energyExpended
      : null;

  let flags = 0;
  if (hr16) flags |= 0x01;
  if (contact !== null && contact !== undefined) {
    flags |= 0x04;
    if (contact) flags |= 0x02;
  }
  if (energy != null) flags |= 0x08;
  if (includeRr) flags |= 0x10;

  const parts = [flags];
  if (hr16) {
    const hr = Math.max(0, Math.min(0xffff, Math.round(sample.hrBpm)));
    parts.push(hr & 0xff, (hr >> 8) & 0xff);
  } else {
    parts.push(Math.max(0, Math.min(255, Math.round(sample.hrBpm))) & 0xff);
  }
  if (energy != null) {
    const e = Math.max(0, Math.min(0xffff, Math.round(energy)));
    parts.push(e & 0xff, (e >> 8) & 0xff);
  }
  if (includeRr) {
    for (const ms of rrMs) {
      const units = Math.max(0, Math.min(0xffff, Math.round((ms * 1024) / 1000)));
      parts.push(units & 0xff, (units >> 8) & 0xff);
    }
  }
  return Uint8Array.from(parts);
}

/**
 * Parse a hex string fixture (spaces optional) into Uint8Array.
 * @param {string} hex
 */
export function hexToBytes(hex) {
  const clean = String(hex).replace(/[^0-9a-fA-F]/g, '');
  if (clean.length % 2 !== 0) {
    throw new Error('hex length must be even');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}
