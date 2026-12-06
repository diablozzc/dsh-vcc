/**
 * Replay one synthetic session through the real compaction and recall code.
 *
 * The benchmark runs the shipped modules — `compactSession` from `lib/command.js`
 * and `runRecall` from `lib/recall.js` — against the deterministic sessions from
 * `bench/synthetic-session.js`, then scores the outcome with the pure metrics
 * from `bench/metrics.js`. Nothing is stubbed, so the numbers describe the code
 * users actually run.
 */

import { compactSession } from '../lib/command.js';
import { runRecall } from '../lib/recall.js';
import { makeSyntheticSession } from './synthetic-session.js';
import { compressionRate, keepTailFidelity, recallHitRate } from './metrics.js';

/**
 * Replay one scenario end to end.
 * @param {object} options
 * @param {string} options.name report label
 * @param {number} options.seed PRNG seed for the synthetic session
 * @param {number} options.turns user turns to generate
 * @param {number|null} [options.keepUserTurns=null] explicit KeepTail (null = default/smart)
 * @param {boolean} [options.explicit=false] whether KeepTail was written explicitly
 * @param {number} [options.compactions=1] how many Compactions to run back to back
 * @returns {object} the scenario report. `tokensBefore`/`tokensAfter`/
 *   `compression` headline the FIRST Compaction; `recall`/`keepTail` describe
 *   the FINAL surface state; `rounds` keeps every round's numbers auditable.
 */
export const runScenario = ({
  name,
  seed,
  turns,
  keepUserTurns = null,
  explicit = false,
  compactions = 1,
} = {}) => {
  const { session, needles } = makeSyntheticSession({ seed, turns });

  // Pre-Compact capture: every surface event as it reads before any rewrite.
  const beforeSurface = [...session.surface.nodes];
  const snapshot = beforeSurface.map((seq) => ({ seq, json: JSON.stringify(session.eventAt(seq)) }));

  const rounds = [];
  let last = null;
  for (let round = 0; round < compactions; round += 1) {
    const outcome = compactSession({}, {
      session,
      keepUserTurns,
      explicit,
      trigger: 'manual',
    });
    if (outcome.ok !== true) {
      return { name, seed, turns, compactions, ok: false, error: outcome.text, rounds };
    }
    last = outcome;
    rounds.push(outcome.details);
  }

  // KeepTail fidelity against the plan's own promise: the last
  // `keptUserTurns` user turns must still sit on the surface, byte-identical to
  // the snapshot. A turn is every event it spans (request, tool calls, results,
  // closing reply), because KeepTail keeps whole turns verbatim.
  const keptCount = last.details.keptUserTurns ?? 0;
  // `slice(-0)` is `slice(0)` (the whole array), so guard the zero case:
  // a keep:0 plan promises to keep nothing, and fidelity is then null.
  const expectedSeqs = keptCount === 0
    ? []
    : needles
      .slice(-keptCount)
      .flatMap((needle) => needle.seqs);
  const keepTail = keepTailFidelity({ expectedSeqs, session, snapshot });

  // Recall probes: every embedded needle token, searched in both scopes.
  //  - `lineage` reads only the visible surface: can the model still answer
  //    without leaving the conversation? This is the honest "what did the
  //    Compaction cost us" number.
  //  - `all` reads the whole session log: the recovery guarantee.
  const probes = needles.map((needle) => ({
    turn: needle.turn,
    token: needle.token,
    lineage: runRecall(session, { query: needle.token, scope: 'lineage' }),
    all: runRecall(session, { query: needle.token, scope: 'all' }),
  }));
  const lineage = recallHitRate(probes.map((probe) => ({ output: probe.lineage })));
  const all = recallHitRate(probes.map((probe) => ({ output: probe.all })));

  return {
    name,
    seed,
    turns,
    compactions,
    ok: true,
    // Headline tokens/compression describe the FIRST Compaction — the round
    // where the weight actually left the surface. A later round over an
    // already-compacted session has a span that is mostly Summary, so its
    // "compression" measures noise; `rounds` keeps every round auditable.
    tokensBefore: rounds[0].tokensBefore,
    tokensAfter: rounds[0].tokensAfter,
    compression: compressionRate(rounds[0]),
    rounds: rounds.map(({ tokensBefore, tokensAfter, keptUserTurns, totalUserTurns, cutReason, previousSummaryUsed, budgetCut }) => ({
      tokensBefore,
      tokensAfter,
      keptUserTurns,
      totalUserTurns,
      cutReason,
      previousSummaryUsed: previousSummaryUsed === true,
      budgetCut: budgetCut ?? null,
    })),
    keptUserTurns: last.details.keptUserTurns,
    totalUserTurns: last.details.totalUserTurns,
    previousSummaryUsed: last.details.previousSummaryUsed === true,
    fallbackToAll: last.details.fallbackToAll === true,
    budgetCut: last.details.budgetCut ?? null,
    cutReason: last.details.cutReason ?? null,
    sections: last.details.sections ?? [],
    surfaceNodesBefore: beforeSurface.length,
    surfaceNodesAfter: session.surface.nodes.length,
    recall: { lineage, all },
    keepTail,
    probes,
  };
};

/**
 * The fixed scenario set. Seeds and turn counts are constants, so
 * `node bench/run.js` prints the same numbers on every machine.
 */
export const SCENARIOS = Object.freeze([
  Object.freeze({ name: 'short-8', seed: 20260101, turns: 8 }),
  Object.freeze({ name: 'long-40', seed: 20260102, turns: 40 }),
  Object.freeze({ name: 'twice-24', seed: 20260103, turns: 24, compactions: 2 }),
  Object.freeze({ name: 'keep0-16', seed: 20260104, turns: 16, keepUserTurns: 0, explicit: true }),
]);

/**
 * Run every scenario.
 * @param {readonly object[]} [scenarios=SCENARIOS]
 * @returns {object[]} one report per scenario
 */
export const runBench = (scenarios = SCENARIOS) => scenarios.map((scenario) => runScenario(scenario));