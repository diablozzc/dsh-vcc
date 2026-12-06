/**
 * The three benchmark numbers, as pure functions.
 *
 * Every metric here is a pure function of its inputs — no session, no clock,
 * no randomness — so the benchmark is testable with `node --test` and its
 * output is citable. The definitions:
 *
 *  - Compression rate: `1 - tokensAfter / tokensBefore` from one Compaction's
 *    own attribution (`compactSession` details). 0.75 means the surface lost
 *    75% of its estimated token weight.
 *  - Recall hit rate: the share of probe queries whose Recall output reports at
 *    least one match. A hit is recognised by the exact header `formatSearch`
 *    prints on success (`N matches` or `Page p/t (N matches`), so an error or
 *    a `No matches for "..."` line never counts.
 *  - KeepTail fidelity: the share of promised KeepTail events that are still
 *    on the surface after the Compaction, byte-identical to their pre-Compact
 *    snapshot.
 */

/**
 * Compression rate for one Compaction.
 * @param {{ tokensBefore: number, tokensAfter: number }} attribution
 * @returns {number|null} 0..1 (higher = more compressed), or null when the
 *   inputs cannot yield a meaningful rate
 */
export const compressionRate = ({ tokensBefore, tokensAfter } = {}) => {
  if (!Number.isFinite(tokensBefore) || tokensBefore <= 0) return null;
  if (!Number.isFinite(tokensAfter) || tokensAfter < 0) return null;
  const rate = 1 - tokensAfter / tokensBefore;
  return Number.isFinite(rate) ? rate : null;
};

/**
 * The header `formatSearch` prints when it has hits: `${n} matches...` or,
 * past page 1, `Page p/t (${n} matches...`. Anything else — `No matches for`,
 * a parse error, a clipped-output warning — is not a hit.
 */
const HIT_HEADER = /^\d+ matches/;
const HIT_PAGE_HEADER = /^Page \d+\/\d+ \(\d+ matches/;

/**
 * True when one Recall output reports at least one match.
 * @param {unknown} output the text `runRecall` returned
 * @returns {boolean}
 */
export const isRecallHit = (output) =>
  typeof output === 'string' && (HIT_HEADER.test(output) || HIT_PAGE_HEADER.test(output));

/**
 * Recall hit rate over a list of probes.
 * @param {{ output: string }[]} probes one entry per query, each carrying the
 *   Recall output for that query
 * @returns {{ hits: number, total: number, rate: number|null }} rate is null
 *   when there were no probes (an empty benchmark is not a zero percent one)
 */
export const recallHitRate = (probes = []) => {
  const total = probes.length;
  const hits = probes.filter((probe) => isRecallHit(probe?.output)).length;
  return { hits, total, rate: total === 0 ? null : hits / total };
};

/**
 * KeepTail fidelity: did everything KeepTail promised survive, verbatim?
 *
 * `expectedSeqs` names the events the Compaction's own plan promised to keep
 * (the last `keptUserTurns` user turns and their replies). `snapshot` is the
 * pre-Compact capture — `{ seq, json }[]` — so "verbatim" is checked against
 * the bytes the session held before, not against a second reading of the same
 * log.
 *
 * @param {object} options
 * @param {number[]} options.expectedSeqs seqs the plan promised to keep
 * @param {object} options.session the (post-Compact) session
 * @param {{ seq: number, json: string }[]} options.snapshot pre-Compact capture
 * @returns {{ intact: number, expected: number, fidelity: number|null,
 *   missing: number[], altered: number[] }} fidelity is null when nothing was
 *   promised (e.g. `keep:0`); `missing` lists promised seqs gone from the
 *   surface, `altered` lists promised seqs still on the surface but changed.
 */
export const keepTailFidelity = ({ expectedSeqs = [], session, snapshot = [] } = {}) => {
  const surface = session?.surface?.nodes ?? [];
  const before = new Map(snapshot.map((entry) => [entry.seq, entry.json]));
  const missing = [];
  const altered = [];
  let intact = 0;
  for (const seq of expectedSeqs) {
    if (!surface.includes(seq)) {
      missing.push(seq);
      continue;
    }
    const current = typeof session.eventAt === 'function' ? session.eventAt(seq) : undefined;
    const currentJson = current === undefined ? undefined : JSON.stringify(current);
    if (before.get(seq) === undefined || currentJson !== before.get(seq)) {
      altered.push(seq);
      continue;
    }
    intact += 1;
  }
  return {
    intact,
    expected: expectedSeqs.length,
    fidelity: expectedSeqs.length === 0 ? null : intact / expectedSeqs.length,
    missing,
    altered,
  };
};

/** Format a 0..1 rate for reports: null stays an em dash, else a percent. */
export const formatPercent = (rate) =>
  rate === null || rate === undefined ? '—' : `${(rate * 100).toFixed(1)}%`;