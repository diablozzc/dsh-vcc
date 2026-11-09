/**
 * Whether an automatic Compaction should run right now.
 *
 * Kept separate from the compaction itself so the decision can be tested
 * without a session, and so a "why not" reason can be reported in the debug
 * snapshot instead of an unexplained silence.
 *
 * The rule is deliberately conservative: automatic compaction only runs when
 * the user asked for it, the host can actually measure pressure, and the
 * session has something to compact. Anything unknown means "do not act".
 */

/** Fraction of the context window at which automatic compaction fires. */
export const DEFAULT_AUTO_THRESHOLD = 0.8;

/** Modes that enable automatic compaction. `override` behaves like `auto` (ADR-0003). */
export const AUTO_MODES = Object.freeze(['auto', 'override']);

/** Why automatic compaction is or is not running. */
export const AUTO_REASON = Object.freeze({
  compact: 'compact',
  disabled: 'disabled',
  manualMode: 'manual-mode',
  inFlight: 'in-flight',
  noMeter: 'no-token-meter',
  unknownPressure: 'unknown-pressure',
  belowThreshold: 'below-threshold',
  nothingToCompact: 'nothing-to-compact',
});

/**
 * @param {object} input
 * @param {string} [input.mode] resolved `mode`
 * @param {boolean} [input.enabled] resolved `enabled`
 * @param {number} [input.pressureTokens] measured pressure
 * @param {number} [input.contextWindow] measured window
 * @param {number} [input.threshold] fraction of the window to trigger at
 * @param {boolean} [input.inFlight] a compaction is already running for this session
 * @param {number} [input.totalUserTurns] user turns on the visible surface
 * @param {number} [input.keepTailTurns] turns that would be kept
 * @returns {{ compact: boolean, reason: string }}
 */
export const shouldAutoCompact = ({
  mode,
  enabled = true,
  pressureTokens,
  contextWindow,
  threshold = DEFAULT_AUTO_THRESHOLD,
  inFlight = false,
  totalUserTurns = 0,
  keepTailTurns = 1,
} = {}) => {
  if (enabled === false) return { compact: false, reason: AUTO_REASON.disabled };
  if (!AUTO_MODES.includes(mode)) return { compact: false, reason: AUTO_REASON.manualMode };
  if (inFlight === true) return { compact: false, reason: AUTO_REASON.inFlight };
  if (typeof pressureTokens !== 'number' || typeof contextWindow !== 'number') {
    return { compact: false, reason: AUTO_REASON.noMeter };
  }
  if (!Number.isFinite(pressureTokens) || !Number.isFinite(contextWindow) || contextWindow <= 0 || pressureTokens < 0) {
    return { compact: false, reason: AUTO_REASON.unknownPressure };
  }
  // Compacting would consume everything the user asked to keep: nothing to do.
  if (totalUserTurns <= keepTailTurns) return { compact: false, reason: AUTO_REASON.nothingToCompact };
  if (pressureTokens / contextWindow < threshold) return { compact: false, reason: AUTO_REASON.belowThreshold };
  return { compact: true, reason: AUTO_REASON.compact };
};
