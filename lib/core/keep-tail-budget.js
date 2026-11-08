/**
 * KeepTail sizing (ticket 05): when the requested tail is too small, grow it;
 * when it is too heavy, cut earlier at the nearest safe boundary.
 *
 * Both adjustments are pure functions of the surface, so a Compaction is
 * reproducible from the session log alone.
 *
 * The two thresholds mirror pi-vcc's smart-keep band: below 5k tokens a
 * `keep:1` tail is too thin to carry the thread of the work, and above 25k it
 * stops being a "tail" and starts being most of the context.
 */

import { CUT_REASON, NODE_KIND, balanceCuts, describeSpan, userIndicesOf } from './keep-tail.js';

/** A tail under this weight is too thin; grow the KeepTail. */
export const SMART_TAIL_MIN_TOKENS = 5000;

/** A tail above this weight is too heavy; cut earlier. */
export const SMART_TAIL_MAX_TOKENS = 25000;

const tokenOf = (node) => (typeof node?.tokens === 'number' && Number.isFinite(node.tokens) ? node.tokens : null);

/**
 * Sum the per-node tokens from `startIdx` to the end of the surface.
 * @returns {number|null} null when any node's weight is unknown, so a caller
 *   never treats missing data as a zero-cost tail
 */
export const tailTokensFrom = (nodes, startIdx) => {
  if (startIdx < 0 || startIdx > nodes.length) return null;
  let total = 0;
  for (let index = startIdx; index < nodes.length; index += 1) {
    const tokens = tokenOf(nodes[index]);
    if (tokens === null) return null;
    total += tokens;
  }
  return total;
};

/**
 * Decide the effective KeepTail before the cut is chosen.
 *
 * An explicit `keep:N` is always respected: the user said what they wanted and
 * silently keeping more would contradict them.
 *
 * @param {object} input
 * @param {readonly object[]} input.nodes surface nodes carrying `tokens`
 * @param {number} input.requestedKeepUserTurns KeepTail before adjustment
 * @param {boolean} input.explicit  the user wrote `keep:N`
 * @param {boolean} [input.smartKeepTail]  allow the grow pass (default true)
 * @returns {{ keepUserTurns: number, smartAdjusted: boolean, fromKeep: number }}
 */
export const resolveSmartKeep = ({ nodes, requestedKeepUserTurns, explicit, smartKeepTail = true }) => {
  const unchanged = { keepUserTurns: requestedKeepUserTurns, smartAdjusted: false, fromKeep: requestedKeepUserTurns };
  if (explicit === true || smartKeepTail !== true) return unchanged;
  if (!Number.isInteger(requestedKeepUserTurns) || requestedKeepUserTurns <= 0) return unchanged;

  const userIndices = userIndicesOf(nodes);
  const baseStart = userIndices[userIndices.length - requestedKeepUserTurns];
  if (baseStart === undefined) return unchanged;

  const baseTokens = tailTokensFrom(nodes, baseStart);
  // Unknown weight means "do not guess": a wrong grow would keep more history
  // than the model can hold.
  if (baseTokens === null || baseTokens > SMART_TAIL_MIN_TOKENS) return unchanged;

  let selected = requestedKeepUserTurns;
  for (let keep = requestedKeepUserTurns + 1; keep <= userIndices.length; keep += 1) {
    const tokens = tailTokensFrom(nodes, userIndices[userIndices.length - keep]);
    if (tokens === null || tokens > SMART_TAIL_MAX_TOKENS) break;
    selected = keep;
  }

  return {
    keepUserTurns: selected,
    smartAdjusted: selected !== requestedKeepUserTurns,
    fromKeep: requestedKeepUserTurns,
  };
};

/**
 * Shrink an over-heavy tail by moving the cut LATER — compacting more — to the
 * nearest tool-pairing-safe boundary that leaves an affordable tail.
 *
 * The direction matters: the tail is everything after the cut, so moving the
 * cut earlier can only make it heavier. A cut that lands after the requested
 * KeepTail keeps fewer of the user's recent turns than they asked for, which is
 * the one thing a budget cut is allowed to trade away.
 *
 * @param {readonly object[]} nodes surface nodes carrying `tokens`
 * @param {object} plan a span from `selectKeepTail`
 * @param {object} [options]
 * @param {number} [options.maxTailTokens]
 * @returns {object} the same plan when it already fits, a tighter one when it
 *   does not, or a whole-surface plan when even that leaves an unaffordable tail
 */
export const applyTailBudget = (nodes, plan, { maxTailTokens = SMART_TAIL_MAX_TOKENS } = {}) => {
  if (plan === undefined || plan.empty === true) return plan;

  const keptTokens = tailTokensFrom(nodes, plan.endIdx + 1);
  if (keptTokens === null || keptTokens <= maxTailTokens) return plan;

  const balanced = balanceCuts(nodes);
  const lastIdx = nodes.length - 1;

  for (let endIdx = plan.endIdx + 1; endIdx <= lastIdx; endIdx += 1) {
    if (!balanced[endIdx + 1]) continue;
    const tokens = tailTokensFrom(nodes, endIdx + 1);
    if (tokens === null) continue;
    if (tokens > maxTailTokens) continue;
    // Compacting up to the very last node leaves no KeepTail at all. That is a
    // real outcome — the session has no affordable anchor — and is reported
    // separately from a merely tighter tail.
    if (endIdx === lastIdx) {
      return describeSpan(nodes, endIdx, CUT_REASON.noAnchor, {
        fallbackToAll: true,
        tailGrownForSafety: false,
        budgetCut: 'no-anchor',
      });
    }
    return describeSpan(nodes, endIdx, CUT_REASON.oversizedTail, {
      fallbackToAll: false,
      tailGrownForSafety: false,
      budgetCut: 'oversized-tail',
    });
  }

  // No boundary at all can afford the tail: leave the plan as requested rather
  // than compacting history for no measurable gain.
  return plan;
};

/** True when a node list carries per-node weights (so budgeting can be trusted). */
export const hasNodeTokens = (nodes) =>
  Array.isArray(nodes) && nodes.length > 0 && nodes.every((node) => tokenOf(node) !== null);

export { NODE_KIND };
