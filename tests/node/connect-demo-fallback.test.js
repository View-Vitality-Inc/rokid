import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { matchVoiceCommand } from '../../agent/adapters/speech-adapter.js';
import {
  canActivateDemoSignal,
  connectTempleEnterAction,
  DEMO_FALLBACK_WAIT_MS,
  isNoSensorsListed,
  nextConnectCtaFocus,
  shouldShowDemoFallback,
} from '../../agent/lib/connect-demo-fallback.js';

const emptyPair = {
  selectPhase: 'none',
  connState: 'idle',
  h10Count: 0,
};

describe('connect demo-signal fallback', () => {
  it('treats empty Connect pair list as no sensors listed', () => {
    assert.equal(isNoSensorsListed(emptyPair), true);
    assert.equal(isNoSensorsListed({ ...emptyPair, h10Count: 1 }), false);
    assert.equal(isNoSensorsListed({ ...emptyPair, connState: 'searching' }), false);
    assert.equal(isNoSensorsListed({ ...emptyPair, selectPhase: 'protocol' }), false);
  });

  it('shows the demo CTA only after the empty-scan wait', () => {
    assert.equal(
      shouldShowDemoFallback({ ...emptyPair, elapsedMs: DEMO_FALLBACK_WAIT_MS - 1 }),
      false,
    );
    assert.equal(
      shouldShowDemoFallback({ ...emptyPair, elapsedMs: DEMO_FALLBACK_WAIT_MS }),
      true,
    );
  });

  it('does not offer demo fallback when a Polar H10 is listed', () => {
    assert.equal(
      shouldShowDemoFallback({
        ...emptyPair,
        h10Count: 1,
        elapsedMs: DEMO_FALLBACK_WAIT_MS + 1000,
      }),
      false,
    );
    assert.equal(
      canActivateDemoSignal({ ...emptyPair, h10Count: 1 }),
      false,
    );
  });

  it('accepts demo voice on the empty pair screen and in the dev overlay', () => {
    assert.equal(canActivateDemoSignal(emptyPair), true);
    assert.equal(
      canActivateDemoSignal({ ...emptyPair, h10Count: 2, devOverlay: true }),
      true,
    );
    assert.equal(matchVoiceCommand('use demo signal'), 'demo');
    assert.equal(matchVoiceCommand('Demo signal'), 'demo');
  });

  it('temple Enter uses demo only when that CTA is focused', () => {
    assert.equal(
      connectTempleEnterAction({
        showDemoFallback: true,
        ctaFocus: 'demo',
        h10Count: 0,
      }),
      'demo',
    );
    assert.equal(
      connectTempleEnterAction({
        showDemoFallback: true,
        ctaFocus: 'pair',
        h10Count: 0,
      }),
      'pair',
    );
    assert.equal(
      connectTempleEnterAction({
        showDemoFallback: false,
        ctaFocus: 'demo',
        h10Count: 1,
      }),
      'pair',
    );
  });

  it('swipe cycles demo and pair while the fallback is visible', () => {
    assert.equal(nextConnectCtaFocus('demo', 1, true), 'pair');
    assert.equal(nextConnectCtaFocus('pair', 1, true), 'demo');
    assert.equal(nextConnectCtaFocus('demo', -1, true), 'pair');
    assert.equal(nextConnectCtaFocus('demo', 1, false), 'pair');
  });
});
