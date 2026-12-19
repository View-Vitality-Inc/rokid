/**
 * Local storage adapter for AIUI / browser.
 * Prefers localStorage, then documented wx storage, then memory.
 * @param {Storage} [override] — inject for tests
 */
export function createStorageAdapter(override) {
  if (override) return override;
  if (typeof localStorage !== 'undefined' && localStorage) {
    return localStorage;
  }
  const wxStore = wrapWxStorage();
  if (wxStore) return wxStore;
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

function wrapWxStorage() {
  try {
    const api = typeof wx !== 'undefined' ? wx : null;
    if (!api || typeof api.getStorageSync !== 'function') return null;
    return {
      getItem(key) {
        try {
          const value = api.getStorageSync(key);
          if (value === undefined || value === null || value === '') return null;
          return typeof value === 'string' ? value : JSON.stringify(value);
        } catch {
          return null;
        }
      },
      setItem(key, value) {
        if (typeof api.setStorageSync === 'function') {
          api.setStorageSync(key, String(value));
        }
      },
      removeItem(key) {
        if (typeof api.removeStorageSync === 'function') {
          api.removeStorageSync(key);
        }
      },
    };
  } catch {
    return null;
  }
}
