/**
 * Session-global `#N` references.
 *
 * The number a Summary prints is the session event `seq` — already unique and
 * stable across every window and branch of one session, which is exactly what
 * a reference needs. This module is the one place that builds the index a
 * summary's references are resolved against, so prose and `details` can never
 * disagree about what `#N` means.
 */

/**
 * Every surface event, keyed by its seq.
 * @param {readonly {seq: number, type?: string}[]} events
 * @returns {Map<number, object>}
 */
export const buildRefIndex = (events) => {
  const index = new Map();
  for (const event of events ?? []) {
    if (typeof event?.seq !== 'number') continue;
    index.set(event.seq, event);
  }
  return index;
};

/**
 * The references a block list actually earned.
 *
 * Only blocks whose index is a real session seq qualify; a positional index is
 * not a reference and is never listed.
 *
 * @param {readonly object[]} blocks normalized blocks
 * @returns {number[]} sorted, de-duplicated session seqs
 */
export const refsOf = (blocks) => {
  const refs = new Set();
  for (const block of blocks ?? []) {
    if (block?.refKind !== 'seq') continue;
    if (typeof block.sourceIndex !== 'number') continue;
    refs.add(block.sourceIndex);
  }
  return [...refs].sort((left, right) => left - right);
};

/** Resolve one emitted reference, or undefined when the session no longer holds it. */
export const resolveRef = (index, ref) => (index instanceof Map ? index.get(ref) : undefined);

/** Every emitted reference that the index cannot resolve — must be empty for a healthy Summary. */
export const danglingRefs = (blocks, index) => refsOf(blocks).filter((ref) => resolveRef(index, ref) === undefined);

/** Extract the `#N` references a Summary's text mentions, in order of appearance. */
export const refsInText = (text) =>
  [...String(text ?? '').matchAll(/#(\d+)/g)].map((match) => Number(match[1]));
