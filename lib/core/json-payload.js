/**
 * Make an event payload safe for `Session.append`.
 *
 * dsh-session snapshots every event payload with a lossless JSON check and
 * rejects the whole append when any nested value cannot be represented —
 * `undefined` included, even as an object property that merely marks an absent
 * optional field. The Summary's attribution is built from optional plan fields
 * (`budgetCut`, `cutReason`, `firstKeptEntryId`) and from short-circuit
 * expressions (`adjust ? value : undefined`), so those keys can exist holding
 * `undefined` and take the entire Summary down with them.
 *
 * The event's real shape is the one that survives a JSON round-trip: a property
 * whose value is `undefined` is not part of it, so dropping that property here
 * states the same thing DSH would state if it accepted the value at all.
 * Everything else is copied unchanged — this helper normalizes absence, it
 * never repairs a value JSON cannot represent (a Map, a BigInt, a function),
 * so such a bug still surfaces at the append site instead of vanishing.
 */

/** Rebuild one JSON-shaped value without `undefined`, seen-guarded against cycles. */
const visit = (value, seen) => {
  if (Array.isArray(value)) {
    if (seen.has(value)) return value;
    seen.add(value);
    const items = [];
    for (const item of value) {
      if (item === undefined) continue;
      items.push(visit(item, seen));
    }
    return items;
  }
  if (value === null || typeof value !== 'object') return value;

  const proto = Object.getPrototypeOf(value);
  // Exotic objects are the host's to reject; copying them would invent a shape.
  if (proto !== Object.prototype && proto !== null) return value;
  if (seen.has(value)) return value;

  seen.add(value);
  const record = {};
  for (const key of Object.keys(value)) {
    const item = value[key];
    if (item === undefined) continue;
    // defineProperty, not assignment: a payload key named `__proto__` must stay data.
    Object.defineProperty(record, key, {
      value: visit(item, seen),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return record;
};

/**
 * Drop `undefined` object properties (and `undefined` array entries) from a
 * payload before it enters the session log.
 * @template T
 * @param {T} value
 * @returns {T} the same shape, minus every `undefined`
 */
export const jsonPayload = (value) => visit(value, new Set());
