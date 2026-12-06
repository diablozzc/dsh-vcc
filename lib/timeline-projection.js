/**
 * The `dsh-vcc-timeline` projection unit: a pure fold of the session's
 * Compaction history — one entry per Summary event, in commit order.
 *
 * The fold reads only what the compactor itself stamped onto each Summary
 * (`event.data.source.dshVcc` plus the Summary text), so the timeline is a
 * reader of recorded facts, never a re-derivation: `apply` is synchronous,
 * returns the same state reference for every non-Summary event, and adds one
 * immutable entry per landed Summary. A Summary shadowed by a later
 * Compaction still appears here — the log keeps every event, and the
 * `previousSummaryUsed` flag on the newer entry says which Compaction merged
 * it away.
 *
 * The `wire` block is what makes the fold visible: the client reads the view
 * through the session projection face (`session.projections.faceOf(key)`)
 * and renders it without folding session events itself. `view` is memoized
 * per state object so consecutive identical state references publish nothing,
 * as the registry's `Object.is` comparison requires.
 *
 * The registry only requires `{ parse }` from a state/view schema, so the
 * plugin's existing schemastery dependency doubles as the validator — no new
 * dependency, and a corrupt persisted-cache row fails parse and falls back to
 * a full replay.
 *
 * @module dsh-vcc/timeline-projection
 */

import z from '@deepseek-ai/schemastery';

import { SUMMARY_SOURCE_KIND } from './command.js';
import { COMPACTOR } from './core/build-sections.js';

/** The projection key this unit owns; also the client's read handle. */
export const TIMELINE_PROJECTION_KEY = `${COMPACTOR}-timeline`;

/** Bump when entry fields or fold semantics change (checkpoint invalidation). */
export const TIMELINE_STATE_VERSION = 1;

/**
 * Wrap a schemastery Schema as the registry's `{ parse }` contract. The
 * schema is callable and throws `ValidationError` on a type mismatch, which
 * is exactly what "validates persisted state before it seeds a fold" needs;
 * missing optional keys fall back to their defaults instead of throwing.
 */
const parser = (schema) => ({ parse: (value) => schema(value) });

/** A field that is either `inner` or a recorded absence (`null`). */
const nullable = (inner) => z.union([inner, z.const(null)]);

const EntrySchema = z.object({
  /** Session seq of the Summary event. */
  seq: z.number(),
  /** Commit time (epoch ms), or null when the event carries none. */
  time: nullable(z.number()),
  /** What triggered the Compaction: 'manual', 'auto', or another trigger. */
  trigger: z.string(),
  tokensBefore: z.number(),
  tokensAfter: z.number(),
  keptUserTurns: z.number(),
  totalUserTurns: z.number(),
  /**
   * The surface-order span the Summary replaced, exactly as stamped. After an
   * earlier replace moved a Summary to the head of the surface, a later span
   * can start at a higher seq than it ends; the shadowed set, not the numeric
   * order, is the truth.
   */
  replacedStartSeq: z.number(),
  replacedEndSeq: z.number(),
  /** True when this Compaction merged a previous Summary into itself. */
  previousSummaryUsed: z.boolean(),
  /** True when the smart KeepTail grew the tail and everything was summarized. */
  fallbackToAll: z.boolean(),
  /** True when the tail budget cut kept turns. */
  budgetCut: z.boolean(),
  /** Why the tail was cut, or null when it was not. */
  cutReason: nullable(z.string()),
  /** The full Summary text, for browsing. */
  summaryText: z.string(),
  /** Section titles present in the Summary, in order. */
  sections: z.array(z.string()).default([]),
});

const StateSchema = z.object({ entries: z.array(EntrySchema).default([]) });
const ViewSchema = z.object({ entries: z.array(EntrySchema).default([]) });

const numOr = (value, fallback = 0) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

const boolOr = (value) => value === true;

/** The Summary text is the event's first text content; '' when there is none. */
const summaryTextOf = (event) => {
  const content = event.data?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part !== null && typeof part === 'object' && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
};

/** One timeline entry from one committed Summary event; every field is normalized. */
const entryOf = (event) => {
  const dshVcc = event.data.source.dshVcc;
  const range = dshVcc.replacedRange ?? {};
  return {
    seq: numOr(event.seq),
    time: typeof event.time === 'number' && Number.isFinite(event.time) ? event.time : null,
    trigger: typeof dshVcc.trigger === 'string' ? dshVcc.trigger : 'unknown',
    tokensBefore: numOr(dshVcc.tokensBefore),
    tokensAfter: numOr(dshVcc.tokensAfter),
    keptUserTurns: numOr(dshVcc.keptUserTurns),
    totalUserTurns: numOr(dshVcc.totalUserTurns),
    replacedStartSeq: numOr(range.startSeq),
    replacedEndSeq: numOr(range.endSeq),
    previousSummaryUsed: boolOr(dshVcc.previousSummaryUsed),
    fallbackToAll: boolOr(dshVcc.fallbackToAll),
    budgetCut: boolOr(dshVcc.budgetCut),
    cutReason: typeof dshVcc.cutReason === 'string' ? dshVcc.cutReason : null,
    summaryText: summaryTextOf(event),
    sections: Array.isArray(dshVcc.sections) ? dshVcc.sections.filter((section) => typeof section === 'string') : [],
  };
};

/**
 * View memo: the registry compares consecutive `wire.view` results with
 * `Object.is`, so the same state object must hand back the same view object.
 * Entries are only ever appended, and a new state object accompanies every
 * append, so a per-state WeakMap entry is exact.
 */
const viewCache = new WeakMap();
const viewOf = (state) => {
  const cached = viewCache.get(state);
  if (cached !== undefined) return cached;
  const view = { entries: state.entries };
  viewCache.set(state, view);
  return view;
};

/**
 * The projection definition handed to `ctx.sessionProjections.register`.
 * @type {object}
 */
export const timelineProjectionDefinition = {
  key: TIMELINE_PROJECTION_KEY,
  stateSchema: parser(StateSchema),
  stateVersion: TIMELINE_STATE_VERSION,

  init: () => ({ entries: [] }),

  apply: (state, event) => {
    if (event.type !== 'user/message') return state;
    const source = event.data?.source;
    if (source?.kind !== SUMMARY_SOURCE_KIND) return state;
    // Only a Summary carrying its own attribution is a timeline entry; a
    // kind match without `dshVcc` is not something this unit can narrate.
    if (source.dshVcc === undefined || source.dshVcc === null || typeof source.dshVcc !== 'object') return state;
    return { entries: [...state.entries, entryOf(event)] };
  },

  wire: {
    viewSchema: parser(ViewSchema),
    view: viewOf,
  },
};