/**
 * localStorage adapter for AIUI / browser. Falls back to memory if missing.
 * @param {Storage} [override] — inject for tests
 */
export function createStorageAdapter(override) {
  if (override) return override;
  if (typeof localStorage !== 'undefined' && localStorage) {
    return localStorage;
  }
  const map = new Map();
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}
