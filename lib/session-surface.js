/**
 * Reading the ordered session surface.
 *
 * `session.surface.nodes` is the single authoritative ordered list of visible
 * nodes (DSH's own compaction reads it the same way). Seqs inside it are
 * surface positions, not numeric order: an earlier surface replace can leave a
 * newer node with a smaller seq, so every read here goes through the list
 * rather than by sorting or slicing seqs.
 */

/**
 * Resolve one surface node list to its events.
 * @param {object} session DSH session
 * @param {readonly number[]} nodes ordered surface seqs
 * @returns {object[]} the events in surface order; skipped entries are dropped
 */
export const readSurfaceEvents = (session, nodes) => {
  const events = [];
  for (const seq of nodes ?? []) {
    const event = typeof session.eventAt === 'function' ? session.eventAt(seq) : undefined;
    if (event !== undefined) events.push(event);
  }
  return events;
};
