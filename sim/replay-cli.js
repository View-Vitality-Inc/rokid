#!/usr/bin/env node
/**
 * Headless session replay — prints timeline for mock scenarios.
 *
 * Usage:
 *   node sim/replay-cli.js responder
 *   node sim/replay-cli.js --all
 *   npm run replay -- noisy
 *   npm run replay:all
 */
import { createClock } from '../agent/lib/clock.js';
import { listScenarios, MockHeartRateSource } from '../agent/lib/mock-heart-rate-source.js';
import { SessionOrchestrator } from '../agent/lib/session-orchestrator.js';
import { DISCLAIMER } from '../agent/lib/constants.js';

const STEP_MS = 1000;
const MAX_MS = 60_000 + 240_000 + 10_000 + 5_000; // baseline + paced + cooldown + pad

function parseArgs(argv) {
  const args = argv.slice(2);
  const all = args.includes('--all');
  const json = args.includes('--json');
  const names = args.filter((a) => !a.startsWith('--'));
  return { all, json, names };
}

async function replay(scenarioName, { json = false } = {}) {
  const clock = createClock(0);
  const source = new MockHeartRateSource({
    scenario: scenarioName,
    now: () => clock.now(),
    manual: true,
    getPacerPhase: () => null,
  });

  const timeline = [];
  let lastRate = null;
  let lastPhase = null;

  const orch = new SessionOrchestrator({
    source,
    now: () => clock.now(),
    onUpdate: () => {},
  });

  await orch.start();

  while (clock.now() < MAX_MS && !orch._ended) {
    clock.advance(STEP_MS);
    const snap = orch.advance(STEP_MS);
    const rate = snap.pacer?.rateBpm;
    const phase = snap.phase;
    const rateChanged = rate != null && lastRate != null && rate !== lastRate;
    const phaseChanged = phase !== lastPhase;

    if (phaseChanged || rateChanged || clock.now() % 30_000 === 0) {
      const row = {
        tSec: clock.now() / 1000,
        phase,
        hr: snap.hrBpm,
        rmssd: snap.rmssd != null ? Number(snap.rmssd.toFixed(2)) : null,
        rateBpm: rate,
        reason: snap.pacer?.lastReason ?? null,
        contact: snap.contact,
        sourceState: snap.sourceState,
      };
      timeline.push(row);
      if (!json) {
        const rmssdStr = row.rmssd == null ? '—' : String(row.rmssd);
        console.log(
          `[${String(row.tSec).padStart(5)}s] ${row.phase.padEnd(10)} HR=${String(row.hr ?? '—').padStart(3)}  RMSSD=${rmssdStr.padStart(6)}  rate=${row.rateBpm?.toFixed?.(1) ?? '—'}  ${rateChanged ? `ADAPT:${row.reason}` : ''}`.trimEnd(),
        );
      }
    }
    lastRate = rate;
    lastPhase = phase;

    if (snap.sourceState === 'disconnected' && phase !== 'SUMMARY') {
      // orchestrator should finish; give it one more tick
      orch.advance(0);
      break;
    }
  }

  const summary = orch.summary || orch.snapshot().summary;
  if (!json) {
    console.log('--- summary ---');
    console.log(
      JSON.stringify(
        {
          scenario: scenarioName,
          reason: summary?.reason,
          hrBefore: summary?.hrBefore,
          hrAfter: summary?.hrAfter,
          rmssdBefore: summary?.rmssdBefore,
          rmssdAfter: summary?.rmssdAfter,
          endRateBpm: summary?.endRateBpm,
          adaptEvents: summary?.adaptLog?.filter((e) => e.from !== e.to) ?? [],
        },
        null,
        2,
      ),
    );
    console.log(DISCLAIMER);
  }

  return { scenario: scenarioName, timeline, summary };
}

async function main() {
  const { all, json, names } = parseArgs(process.argv);
  const scenarios = all
    ? listScenarios()
    : names.length
      ? names
      : ['responder'];

  for (const name of scenarios) {
    if (!listScenarios().includes(name)) {
      console.error(`Unknown scenario: ${name}`);
      console.error(`Available: ${listScenarios().join(', ')}`);
      process.exitCode = 1;
      continue;
    }
    if (!json) {
      console.log(`\n=== scenario: ${name} ===`);
    }
    const result = await replay(name, { json });
    if (json) {
      console.log(JSON.stringify(result, null, 2));
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
