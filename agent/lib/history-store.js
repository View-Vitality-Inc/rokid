import { HISTORY_MAX_SESSIONS } from './constants.js';

/**
 * Session history behind an injected storage adapter (localStorage-like).
 */
export class HistoryStore {
  /**
   * @param {{ getItem(key: string): string|null, setItem(key: string, value: string): void }} storage
   * @param {{ key?: string, max?: number }} [opts]
   */
  constructor(storage, opts = {}) {
    this.storage = storage;
    this.key = opts.key || 'hrv-breath-coach.sessions';
    this.max = opts.max ?? HISTORY_MAX_SESSIONS;
  }

  list() {
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  /**
   * @param {object} record
   */
  push(record) {
    const list = this.list();
    list.unshift({
      ...record,
      savedAt: record.savedAt ?? Date.now(),
    });
    while (list.length > this.max) list.pop();
    this.storage.setItem(this.key, JSON.stringify(list));
    return list;
  }

  clear() {
    this.storage.setItem(this.key, JSON.stringify([]));
  }
}

/** In-memory storage for Node tests / CLI. */
export function createMemoryStorage() {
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
