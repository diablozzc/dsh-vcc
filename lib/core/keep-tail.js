/**
 * KeepTail selection: where to cut the visible session surface so the newest N
 * user turns stay verbatim and the span before them becomes the Summary.
 *
 * Rules:
 *  1. The span ends immediately before the first kept user turn.
 *  2. The span must be tool-pairing balanced on both edges: an assistant tool
 *     call inside the span whose result falls outside it (or a result whose
 *     call falls outside) would leave the model holding an unpaired call. When
 *     the requested cut is unbalanced the tail grows one node at a time until a
 *     balanced cut is found; if none exists the whole surface is compacted and
 *     `firstKeptEntryId` becomes the empty-string sentinel.
 *  3. The surface head is protected: when node 0 holds the system prompt the
 *     span never starts there (DSH allows only another system message to
 *     replace that node).
 *
 * Cut reasons are part of the observable output; ticket 05 turns them into the
 * compaction statistics.
 */

export const NODE_KIND = Object.freeze({
  system: 'system',
  user: 'user',
  assistant: 'assistant',
  toolResult: 'tool_result',
  other: 'other',
});

/** Why the cut landed where it did. */
export const CUT_REASON = Object.freeze({
  /** The requested KeepTail was kept verbatim. */
  keptTail: 'kept-tail',
  /** `keep:0` asked for everything to be compacted. */
  keepZero: 'keep-zero',
  /** Nothing precedes the requested KeepTail, so there is nothing to summarize. */
  noTail: 'no-tail',
  /** No tool-pairing-safe boundary exists before the requested tail: compact all. */
  noSafeCut: 'no-safe-cut',
  /** The surface holds nothing that can be summarized safely. */
  nothingToCompact: 'nothing-to-compact',
  /** The requested tail was too heavy, so the span was cut earlier (ticket 05). */
  oversizedTail: 'oversized-tail',
  /** No safe anchor exists for a token-budget cut, so everything was compacted. */
  noAnchor: 'no-anchor',
});

/**
 * Describe one surface event for cut selection.
 * @param {object} event a DSH `SessionEvent`
 * @returns {{ kind: string, toolCalls: number }}
 */
export const describeSurfaceNode = (event) => {
  if (!event || typeof event.type !== 'string') return { kind: NODE_KIND.other, toolCalls: 0 };
  switch (event.type) {
    case 'user/message':
      return { kind: NODE_KIND.user, toolCalls: 0 };
    case 'assistant/message': {
      const content = event.data?.message?.content;
      const toolCalls = Array.isArray(content)
        ? content.filter((block) => block?.type === 'tool-call').length
        : 0;
      return { kind: NODE_KIND.assistant, toolCalls };
    }
    case 'tool/result':
      return { kind: NODE_KIND.toolResult, toolCalls: 0 };
    case 'system/message':
      return { kind: NODE_KIND.system, toolCalls: 0 };
    default:
      return { kind: NODE_KIND.other, toolCalls: 0 };
  }
};

/**
 * `cutBalanced[i]` is true when the cut immediately before node `i` leaves no
 * unanswered tool call behind it. Length is nodes.length + 1, so both the cut
 * before the first node and the cut after the last node have an entry.
 * @returns {boolean[]}
 */
export const balanceCuts = (nodes) => {
  const cutBalanced = new Array(nodes.length + 1);
  let open = 0;
  cutBalanced[0] = true;
  nodes.forEach((node, index) => {
    if (node.kind === NODE_KIND.assistant) open += node.toolCalls ?? 0;
    else if (node.kind === NODE_KIND.toolResult) open -= 1;
    cutBalanced[index + 1] = open === 0;
  });
  return cutBalanced;
};

const countUsersFrom = (nodes, startIdx) => {
  let count = 0;
  for (let index = startIdx; index < nodes.length; index += 1) {
    if (nodes[index].kind === NODE_KIND.user) count += 1;
  }
  return count;
};

/** The first index a compaction span may start at: node 0 is protected when it is the system prompt. */
export const spanStartIndex = (nodes) => (nodes.length > 0 && nodes[0].kind === NODE_KIND.system ? 1 : 0);

/**
 * Describe the span `[firstIdx..endIdx]`.
 *
 * Exported so token-budget cuts (ticket 05) build the same shape as the
 * KeepTail-anchored cuts, instead of a second, subtly different plan.
 *
 * @param {readonly {seq: number, kind: string}[]} nodes ordered surface nodes
 * @param {number} endIdx last node inside the span
 * @param {string} reason one of {@link CUT_REASON}
 * @param {object} [extra] additional plan fields (`fallbackToAll`, `budgetCut`, ...)
 */
export const describeSpan = (nodes, endIdx, reason, extra = {}) => {
  const firstIdx = spanStartIndex(nodes);
  const next = nodes[endIdx + 1];
  return {
    empty: false,
    startIdx: firstIdx,
    endIdx,
    startSeq: nodes[firstIdx].seq,
    endSeq: nodes[endIdx].seq,
    shadowedSeqs: nodes.slice(firstIdx, endIdx + 1).map((node) => node.seq),
    keptUserTurns: countUsersFrom(nodes, endIdx + 1),
    totalUserTurns: countUsersFrom(nodes, 0),
    firstKeptEntryId: next === undefined ? '' : next.seq,
    fallbackToAll: false,
    reason,
    tailGrownForSafety: false,
    ...extra,
  };
};

/** Indices of every user message in the surface, in order. */
export const userIndicesOf = (nodes) => {
  const indices = [];
  for (let index = 0; index < nodes.length; index += 1) {
    if (nodes[index].kind === NODE_KIND.user) indices.push(index);
  }
  return indices;
};

/**
 * Choose the compaction span.
 *
 * @param {readonly {seq: number, kind: string, toolCalls?: number}[]} nodes
 *   ordered surface nodes (surface order, not numeric seq order)
 * @param {number} keepUserTurns resolved KeepTail
 * @returns {object} `{ empty: true, reason, totalUserTurns }`, or a span:
 *   `{ empty: false, startIdx, endIdx, startSeq, endSeq, shadowedSeqs,
 *      keptUserTurns, totalUserTurns, firstKeptEntryId, fallbackToAll, reason,
 *      tailGrownForSafety }`
 */
export const selectKeepTail = (nodes, keepUserTurns) => {
  const list = Array.isArray(nodes) ? nodes : [];
  const totalUserTurns = countUsersFrom(list, 0);
  if (list.length === 0) return { empty: true, reason: CUT_REASON.nothingToCompact, totalUserTurns };

  // The system prompt at node 0 is never part of a compaction span.
  const firstIdx = list[0].kind === NODE_KIND.system ? 1 : 0;
  if (firstIdx >= list.length) return { empty: true, reason: CUT_REASON.nothingToCompact, totalUserTurns };
  const cutBalanced = balanceCuts(list);

  /** Largest index whose trailing cut is balanced, or -1. */
  const lastBalancedIdx = () => {
    for (let index = list.length - 1; index >= firstIdx; index -= 1) {
      if (cutBalanced[index + 1]) return index;
    }
    return -1;
  };

  /** Describe the span `[firstIdx..endIdx]`, with `firstKeptEntryId` = next node. */
  const span = (endIdx, reason, fallback) => {
    const next = list[endIdx + 1];
    return {
      empty: false,
      startIdx: firstIdx,
      endIdx,
      startSeq: list[firstIdx].seq,
      endSeq: list[endIdx].seq,
      shadowedSeqs: list.slice(firstIdx, endIdx + 1).map((node) => node.seq),
      keptUserTurns: countUsersFrom(list, endIdx + 1),
      totalUserTurns,
      firstKeptEntryId: next === undefined ? '' : next.seq,
      fallbackToAll: fallback,
      reason,
      tailGrownForSafety: false,
    };
  };

  /** Compact the whole surface (except the protected head). */
  const wholeSurface = (reason, fallback) => {
    const endIdx = lastBalancedIdx();
    if (endIdx < firstIdx) return { empty: true, reason: CUT_REASON.nothingToCompact, totalUserTurns };
    return span(endIdx, reason, fallback);
  };

  if (keepUserTurns <= 0) return wholeSurface(CUT_REASON.keepZero, false);

  const userIndices = [];
  for (let index = 0; index < list.length; index += 1) {
    if (list[index].kind === NODE_KIND.user) userIndices.push(index);
  }
  const keptStartIdx = userIndices[userIndices.length - keepUserTurns];
  // Nothing precedes the requested KeepTail: summarizing would have to consume
  // the very turns the user asked to keep. Say so instead of compacting all.
  if (keptStartIdx === undefined || keptStartIdx <= firstIdx) {
    return { empty: true, reason: CUT_REASON.noTail, totalUserTurns };
  }

  // Grow the tail until the cut is balanced on both edges.
  let cut = keptStartIdx;
  let grew = false;
  while (cut > firstIdx && !cutBalanced[cut]) {
    cut -= 1;
    grew = true;
  }
  if (cut - 1 >= firstIdx && cutBalanced[cut]) return { ...span(cut - 1, CUT_REASON.keptTail, false), tailGrownForSafety: grew };

  // No balanced boundary survives before the requested tail: compact all and
  // hand the caller the sentinel boundary.
  return wholeSurface(CUT_REASON.noSafeCut, true);
};
