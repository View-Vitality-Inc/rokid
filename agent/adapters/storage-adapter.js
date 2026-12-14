/**
 * localStorage adapter for AIUI / browser. Falls back to memory if missing.
 */
export function createStorageAdapter() {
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
