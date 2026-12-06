/**
 * The `dsh-vcc-recall` projection unit: a pure fold over the recall results
 * the `/vcc-recall` command appends for the model.
 *
 * The timeline projection (lib/timeline-projection.js) folds Summary events;
 * this one folds the `user/message` events the recall command lands when it
 * finds something. Recall results are ordinary transcript events — the model
 * reads them in place — so the panel keeps no second copy of them: it reads
 * this projection to know how many searches returned results and what the
 * newest result said, without replaying the whole log.
 *
 * Two shapes differ from the timeline:
 *
 * - the gate is the source kind alone. A recall event carries no `dshVcc`
 *   marker (the command writes a plain user message), so `source.kind`
 *   equality is the whole test.
 * - the state is one slot, not a list: the panel shows the newest result and
 *   a count. Older results stay in the transcript; Recall finds them again.
 *
 * The appended text carries a `[dsh-vcc recall]` marker line so the model can
 * tell the result apart from a user's own message. The fold strips it — the
 * panel shows the result, not the envelope.
 */

import z from '@deepseek-ai/schemastery';

import { COMPACTOR } from './core/build-sections.js';
import { RECALL_SOURCE_KIND } from './recall-command.js';

/** The projection key the panel reads through `useProjection`. */
export const RECALL_PROJECTION_KEY = `${COMPACTOR}-recall`;

/** Bumped when the state shape changes; rows from older versions are re-derived. */
export const RECALL_STATE_VERSION = 1;

const parser = (schema) => ({ parse: (value) => schema(value) });
const nullable = (inner) => z.union([inner, z.const(null)]);

const LatestSchema = z.object({
  seq: z.number(),
  time: nullable(z.number()),
  text: z.string(),
});

const StateSchema = z.object({
  count: z.number().default(0),
  latest: nullable(LatestSchema),
});

const ViewSchema = z.object({
  count: z.number(),
  latest: nullable(LatestSchema),
});

const numOr = (value, fallback = 0) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

/** The marker line the recall command prepends; the fold strips it again. */
const MARKER = `[${COMPACTOR} recall]\n\n`;

/** The event's text parts, joined and with the recall marker line removed. */
const textOf = (event) => {
  const content = event?.data?.content;
  let text = '';
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content)) {
    text = content
      .filter((part) => part && typeof part === 'object' && part.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join('\n');
  }
  return text.startsWith(MARKER) ? text.slice(MARKER.length) : text;
};

const viewCache = new WeakMap();

/** The wire view: a stable object per state, normalised against partial parses. */
const viewOf = (state) => {
  const cached = viewCache.get(state);
  if (cached !== undefined) return cached;
  const view = { count: numOr(state?.count), latest: state?.latest ?? null };
  viewCache.set(state, view);
  return view;
};

/** The definition `apply` registers on the Host. */
export const recallProjectionDefinition = {
  key: RECALL_PROJECTION_KEY,
  stateSchema: parser(StateSchema),
  stateVersion: RECALL_STATE_VERSION,
  init: () => ({ count: 0, latest: null }),
  apply: (state, event) => {
    if (event?.type !== 'user/message') return state;
    if (event?.data?.source?.kind !== RECALL_SOURCE_KIND) return state;
    const latest = {
      seq: numOr(event.seq),
      time: typeof event.time === 'number' && Number.isFinite(event.time) ? event.time : null,
      text: textOf(event),
    };
    return { count: state.count + 1, latest };
  },
  wire: {
    viewSchema: parser(ViewSchema),
    view: viewOf,
  },
};