/**
 * Request host exit of the current AIUI agent instance.
 *
 * Official AIUI (WeChat-compatible) API:
 *   wx.exitMiniProgram(options?) — request exit; success only if accepted.
 * Also documented:
 *   window.close() — request host close the current agent.
 *
 * Neither navigates inside the agent (unlike goHome / navigateBack / reLaunch).
 * On glasses, an accepted exit returns to system standby (clock / weather HUD).
 *
 * @param {{
 *   speech?: { stop?: () => void },
 *   beforeExit?: () => void,
 *   exitMiniProgram?: (opts?: object) => void,
 *   windowClose?: () => void,
 * }} [opts]
 * @returns {{ method: 'exitMiniProgram' | 'window.close' | null }}
 */
export function exitAgent(opts = {}) {
  try {
    opts.speech?.stop?.();
  } catch {
    /* ignore */
  }
  try {
    opts.beforeExit?.();
  } catch {
    /* ignore */
  }

  const exitMini =
    opts.exitMiniProgram !== undefined
      ? opts.exitMiniProgram
      : typeof wx !== 'undefined' && typeof wx.exitMiniProgram === 'function'
        ? wx.exitMiniProgram.bind(wx)
        : null;

  if (typeof exitMini === 'function') {
    let method = 'exitMiniProgram';
    try {
      exitMini({
        fail() {
          if (tryWindowClose(opts)) method = 'window.close';
        },
      });
      return { method };
    } catch {
      /* fall through to window.close */
    }
  }

  if (tryWindowClose(opts)) return { method: 'window.close' };
  return { method: null };
}

function tryWindowClose(opts) {
  const closeFn =
    opts.windowClose !== undefined
      ? opts.windowClose
      : typeof window !== 'undefined' && typeof window.close === 'function'
        ? window.close.bind(window)
        : null;
  if (typeof closeFn !== 'function') return false;
  try {
    closeFn();
    return true;
  } catch {
    return false;
  }
}
