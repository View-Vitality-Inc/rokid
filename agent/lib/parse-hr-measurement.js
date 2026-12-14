/**
 * Parse Bluetooth SIG Heart Rate Measurement (0x2A37).
 * Algorithm shape matches Web Bluetooth CG example / AIUI Bluetooth docs.
 *
 * @param {ArrayBuffer|Uint8Array|DataView} input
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
  throw new TypeError('Expected ArrayBuffer, TypedArray, or DataView');
}

/**
 * Encode a sample as a 0x2A37 payload (uint8 HR + RR intervals).
 * Used by MockHeartRateSource so mock and BLE share the same parser path.
 *
 * @param {{ hrBpm: number, rrMs?: number[], contact?: boolean|null }} sample
 * @returns {Uint8Array}
 */
export function encodeHrMeasurement(sample) {
  const rrMs = sample.rrMs || [];
  const contact = sample.contact;
  let flags = 0x10; // RR present
  if (contact !== null && contact !== undefined) {
    flags |= 0x04; // contact supported
    if (contact) flags |= 0x02;
  }

  const bytes = new Uint8Array(2 + rrMs.length * 2);
  bytes[0] = flags;
  bytes[1] = Math.max(0, Math.min(255, Math.round(sample.hrBpm))) & 0xff;
  let offset = 2;
  for (const ms of rrMs) {
    const units = Math.max(0, Math.min(0xffff, Math.round((ms * 1024) / 1000)));
    bytes[offset] = units & 0xff;
    bytes[offset + 1] = (units >> 8) & 0xff;
    offset += 2;
  }
  return bytes;
}
