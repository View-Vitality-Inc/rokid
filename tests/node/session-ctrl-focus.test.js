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

  it('exits eyes-closed on a single temple tap and restores the session HUD', () => {
    const enter = sessionInk.slice(
      sessionInk.indexOf('_handleEnter()'),
      sessionInk.indexOf('_clearStopConfirm()'),
    );
    assert.match(enter, /if \(this\.data\.eyesClosed\)/);
    assert.match(enter, /this\.setEyesClosed\(false\)/);
    assert.match(enter, /ENTER_DEBOUNCE_MS/);
    const eyesBlock = enter.slice(enter.indexOf('if (this.data.eyesClosed)'));
    assert.ok(
      eyesBlock.indexOf('this.setEyesClosed(false)') < eyesBlock.indexOf('if (this.data.stopArmed)'),
    );
    assert.match(sessionInk, /bindtap="exitEyesClosed"/);
  });

  it('adds a graphs chip to the session swipe cycle and toggle path', () => {
    assert.match(sessionInk, /bindtap="toggleGraphs"/);
    assert.match(sessionInk, /\{\{graphsChip\}\}/);
    assert.match(sessionInk, /ctrlFocus === 'graphs'/);
    assert.match(sessionInk, /this\.data\.ctrlFocus === 'graphs'/);
    assert.match(sessionInk, /toggleGraphs\(\)/);
    assert.match(sessionInk, /this\._graphsOn !== false/);
    assert.match(sessionInk, /graphsChip: next \? 'Graphs' : 'Graphs Off'/);
  });

  it('adds a focus chip and hides the session HUD in focus mode', () => {
    assert.match(sessionInk, /bindtap="toggleFocusMode"/);
    assert.match(sessionInk, />focus</);
    assert.match(sessionInk, /ctrlFocus === 'focus'/);
    assert.match(sessionInk, /this\.data\.ctrlFocus === 'focus'/);
    assert.match(sessionInk, /setFocusMode\(on\)/);
    assert.match(sessionInk, /showHud: !next/);
    assert.match(sessionInk, /focusFlowerRadius/);
    assert.match(sessionInk, /id="focusCanvas"/);
    assert.match(sessionInk, /width="352" height="352"/);
    const enter = sessionInk.slice(
      sessionInk.indexOf('_handleEnter()'),
      sessionInk.indexOf('_clearStopConfirm()'),
    );
    assert.match(enter, /if \(this\.data\.focusMode\)/);
    assert.match(enter, /this\.setFocusMode\(false\)/);
  });
});
