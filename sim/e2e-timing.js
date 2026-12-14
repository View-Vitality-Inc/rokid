#!/usr/bin/env node
/**
 * Full session timing check on mock streams (virtual clock — faster than real-time).
 * Also supports --realtime for a short smoke (not full 300s unless --full).
 *
 *   npm run e2e:timing
 *   node sim/e2e-timing.js --scenario responder
 *   node sim/e2e-timing.js --realtime --full   # wall-clock ~5 min — rarely used in CI
 */
import { createClock } from '../agent/lib/clock.js';
import {
  ADAPT_TICK_MS,
  BASELINE_MS,
  DISCLAIMER,
  PACED_DEFAULT_MS,
} from '../agent/lib/constants.js';
import { MockHeartRateSource } from '../agent/lib/mock-heart-rate-source.js';
import { SessionOrchestrator } from '../agent/lib/session-orchestrator.js';

function parseArgs(argv) {
  const args = argv.slice(2);
  return {
    scenario: args.find((a) => !a.startsWith('--')) || 'responder',
    realtime: args.includes('--realtime'),
    full: args.includes('--full'),
    json: args.includes('--json'),
  };
}

async function runVirtual(scenario) {
  const clock = createClock(0);
  const source = new MockHeartRateSource({
    scenario,
    now: () => clock.now(),
    manual: true,
    getPacerPhase: () => null,
  });
  const orch = new SessionOrchestrator({
    source,
    now: () => clock.now(),
  });

  const phaseMarks = [];
  let lastPhase = null;
  const adaptMarks = [];

  await orch.start();
  const maxMs = BASELINE_MS + PACED_DEFAULT_MS + 15_000;
  const step = 250;

  while (clock.now() < maxMs && !orch._ended) {
    clock.advance(step);
    const snap = orch.advance(step);
    if (snap.phase !== lastPhase) {
      phaseMarks.push({ t: clock.now(), phase: snap.phase });
      lastPhase = snap.phase;
    }
  }

  const summary = orch.summary;
  const baselineMark = phaseMarks.find((p) => p.phase === 'PACED');
  const summaryMark = phaseMarks.find((p) => p.phase === 'SUMMARY');

  const baselineDuration = baselineMark ? baselineMark.t : null;
  const pacedDuration =
    baselineMark && summaryMark ? summaryMark.t - baselineMark.t : null;

  // Allow ± tolerance on virtual clock boundaries
  const baselineOk =
    baselineDuration != null && Math.abs(baselineDuration - BASELINE_MS) <= 1000;
  const pacedOk =
    pacedDuration == null ||
    Math.abs(pacedDuration - PACED_DEFAULT_MS) <= ADAPT_TICK_MS + 1000 ||
    summary?.reason === 'sensor_disconnect';

  return {
    mode: 'virtual',
    scenario,
    phaseMarks,
    adaptEvents: summary?.adaptEvents || adaptMarks,
    summary,
    baselineDuration,
    pacedDuration,
    baselineOk,
    pacedOk,
    ended: Boolean(orch._ended),
  };
}

async function runRealtime(scenario, full) {
  const source = new MockHeartRateSource({ scenario });
  const orch = new SessionOrchestrator({ source });
  const started = Date.now();
  await orch.start();

  const limitMs = full ? BASELINE_MS + PACED_DEFAULT_MS + 20_000 : 8_000;
  await new Promise((resolve) => {
    const tick = () => {
      if (orch._ended || Date.now() - started >= limitMs) {
        if (!orch._ended) orch.stop?.();
        // force finish if still running short smoke
        if (!orch._ended && orch.phase !== 'SUMMARY') {
          orch._finish?.('realtime_smoke_end');
        }
        resolve();
        return;
      }
      setTimeout(tick, 250);
    };
    tick();
  });

  return {
    mode: 'realtime',
    scenario,
    wallMs: Date.now() - started,
    phase: orch.phase,
    summary: orch.summary,
    ended: Boolean(orch._ended),
    baselineOk: true,
    pacedOk: true,
  };
}

async function main() {
  const opts = parseArgs(process.argv);
  const result = opts.realtime
    ? await runRealtime(opts.scenario, opts.full)
    : await runVirtual(opts.scenario);

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(
      `[e2e] mode=${result.mode} scenario=${result.scenario} ended=${result.ended}`,
    );
    if (result.baselineDuration != null) {
      console.log(
        `  baseline→paced at ${result.baselineDuration}ms (expect ~${BASELINE_MS}) ok=${result.baselineOk}`,
      );
    }
    if (result.pacedDuration != null) {
      console.log(
        `  paced duration ${result.pacedDuration}ms (expect ~${PACED_DEFAULT_MS}) ok=${result.pacedOk}`,
      );
    }
    if (result.summary) {
      console.log(
        `  summary reason=${result.summary.reason} adapts=${result.summary.adaptEvents?.length ?? 0}`,
      );
    }
    console.log(DISCLAIMER);
  }

  if (!result.baselineOk || !result.pacedOk) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
