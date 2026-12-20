import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FOCUS_CONTRACTED_DIAMETER_PX,
  FLOWER_DIAMETER_PER_RADIUS,
  SESSION_SCREEN_H,
  SESSION_SCREEN_W,
  focusFitDiameter,
  focusFlowerRadius,
  focusFlowerRadiusFromDiameter,
} from '../../agent/lib/session-focus.js';

describe('session focus mode scale', () => {
  it('fits the expanded flower to the smaller screen side with no stretch', () => {
    assert.equal(SESSION_SCREEN_W, 480);
    assert.equal(SESSION_SCREEN_H, 352);
    assert.equal(focusFitDiameter(), 352);
    assert.equal(focusFitDiameter(480, 352), 352);
    const maxR = focusFlowerRadius('HOLD_IN', 0);
    assert.equal(maxR * FLOWER_DIAMETER_PER_RADIUS, 352);
    assert.equal(focusFlowerRadiusFromDiameter(352), 352 / 6);
  });

  it('shrinks the contracted flower to a single pixel and exaggerates the cadence', () => {
    assert.equal(FOCUS_CONTRACTED_DIAMETER_PX, 1);
    const minR = focusFlowerRadius('HOLD_OUT', 1);
    assert.equal(minR * FLOWER_DIAMETER_PER_RADIUS, 1);
    assert.equal(focusFlowerRadius('INHALE', 0), minR);
    assert.equal(focusFlowerRadius('INHALE', 1), focusFlowerRadius('HOLD_IN', 0));
    assert.equal(focusFlowerRadius('EXHALE', 0), focusFlowerRadius('HOLD_IN', 0));
    assert.equal(focusFlowerRadius('EXHALE', 1), minR);
    const mid = focusFlowerRadius('INHALE', 0.5);
    assert.ok(mid > minR);
    assert.ok(mid < focusFlowerRadius('HOLD_IN', 0));
  });
});
