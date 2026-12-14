/**
 * Mutable clock for headless replay / tests.
 */
export function createClock(startMs = 0) {
  let t = startMs;
  return {
    now: () => t,
    set(ms) {
      t = ms;
    },
    advance(ms) {
      t += ms;
      return t;
    },
  };
}
