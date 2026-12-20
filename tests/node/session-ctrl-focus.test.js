import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const sessionInk = readFileSync(
  new URL('../../agent/pages/session/index.ink', import.meta.url),
  'utf8',
);

describe('session temple swipe', () => {
  it('cycles chip focus on forward swipe and opens debug on back swipe', () => {
    assert.match(sessionInk, /templeSwipeDelta\(code\)/);
    assert.match(sessionInk, /cycleSessionCtrlFocus\(this\.data\.ctrlFocus\)/);
    assert.match(sessionInk, /if \(delta < 0\) \{\s*this\.toggleDevOverlay\(\);/);
    assert.match(sessionInk, /ctrl-chip-focus/);
    assert.match(sessionInk, /_activateCtrlFocus/);
    assert.match(
      sessionInk,
      /toggleVoice[\s\S]*toggleSwell[\s\S]*toggleMusic[\s\S]*toggleEyesClosed/,
    );
    assert.match(sessionInk, /swellChip: this\._swellOn \? 'Swell On' : 'Swell Off'/);
    assert.doesNotMatch(sessionInk, /\/\/ Temple swipe toggles dev overlay/);
  });

  it('keeps eyes-closed as a phase glyph that hides the session HUD', () => {
    assert.match(sessionInk, /setEyesClosed\(on\)/);
    assert.match(sessionInk, /showHud: !next/);
    assert.match(sessionInk, /glyphForBreathPhase/);
  });
});
