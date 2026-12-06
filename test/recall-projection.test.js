import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { COMPACTOR } from '../lib/core/build-sections.js';
import { runRecallCommand, RECALL_SOURCE_KIND } from '../lib/recall-command.js';
import { SUMMARY_SOURCE_KIND } from '../lib/command.js';
import {
  recallProjectionDefinition,
  RECALL_PROJECTION_KEY,
  RECALL_STATE_VERSION,
} from '../lib/recall-projection.js';

const definition = recallProjectionDefinition;

/** Fold a list of events through the definition, as the Host registry does. */
const fold = (events) => {
  let state = definition.init({}, 0);
  for (const event of events) state = definition.apply(state, event);
  return state;
};

const viewOf = (state) => definition.wire.view(state);

/** A recall result event, shaped exactly as `/vcc-recall` appends it. */
const recallEvent = (seq, { text = 'result body', time = seq * 1000, kind = RECALL_SOURCE_KIND } = {}) => ({
  seq,
  type: 'user/message',
  time,
  data: {
    id: `recall-${seq}`,
    role: 'user',
    content: [{ type: 'text', text: `[${COMPACTOR} recall]\n\n${text}` }],
    source: { kind },
  },
});

/** A session with a visible surface and a searchable log, as recall.test.js builds it. */
const makeSession = () => {
  const events = new Map();
  const add = (seq, type, data) => events.set(seq, { seq, type, time: seq, data });
  add(1, 'user/message', { id: 'u1', role: 'user', content: [{ type: 'text', text: 'please fix the auth token refresh' }], source: { kind: 'user' } });
  add(2, 'assistant/message', {
    message: {
      id: 'a2',
      role: 'assistant',
      source: { kind: 'model', provider: 'p', model: 'm' },
      content: [
        { type: 'text', text: 'Reading the auth module.' },
        { type: 'tool-call', id: 'c1', name: 'read', arguments: JSON.stringify({ file_path: '/repo/src/auth.ts' }) },
      ],
    },
    stream: [],
  });
  add(3, 'tool/result', { message: { id: 'r3', role: 'tool', source: { kind: 'tool', callId: 'c1' }, toolCallId: 'c1', content: [{ type: 'text', text: 'export function refresh() { /* token */ }' }] } });
  add(4, 'user/message', { id: 'u4', role: 'user', content: [{ type: 'text', text: 'now run the test suite' }], source: { kind: 'user' } });
  return {
    surface: { nodes: [1, 2] },
    eventAt: (seq) => events.get(seq),
    ownEvents: () => [...events.values()],
    appends: [],
    append(type, data, opts = {}) {
      this.appends.push({ type, data, opts });
      return { seq: 99, type, data };
    },
  };
};

const invocation = (rawInput, session) => ({
  commandId: 'cmd',
  agent: { id: 'sess', session },
  rawInput,
  attachments: [],
  signal: new AbortController().signal,
});

describe('recall projection identity', () => {
  it('is keyed under the compactor name, at version 1', () => {
    assert.equal(definition.key, RECALL_PROJECTION_KEY);
    assert.equal(definition.key, `${COMPACTOR}-recall`);
    assert.equal(definition.stateVersion, RECALL_STATE_VERSION);
    assert.equal(RECALL_STATE_VERSION, 1);
  });

  it('starts empty: no searches, no result', () => {
    assert.deepEqual(definition.init({}, 0), { count: 0, latest: null });
  });
});

describe('recall projection gating', () => {
  it('ignores events that are not user messages', () => {
    const state = definition.init({}, 0);
    const assistant = { ...recallEvent(1), type: 'assistant/message' };
    assert.equal(definition.apply(state, assistant), state);
    const tool = { ...recallEvent(2), type: 'tool/result' };
    assert.equal(definition.apply(state, tool), state);
  });

  it('ignores user messages from other sources', () => {
    const state = definition.init({}, 0);
    const plain = { seq: 1, type: 'user/message', time: 1000, data: { role: 'user', content: [{ type: 'text', text: 'hello' }], source: { kind: 'user' } } };
    assert.equal(definition.apply(state, plain), state);
    const summary = { seq: 2, type: 'user/message', time: 2000, data: { role: 'user', content: [], source: { kind: SUMMARY_SOURCE_KIND, dshVcc: {} } } };
    assert.equal(definition.apply(state, summary), state);
  });

  it('folds a recall event and strips the marker line', () => {
    const state = definition.apply(definition.init({}, 0), recallEvent(7, { text: 'the auth fix landed' }));
    assert.equal(state.count, 1);
    assert.deepEqual(state.latest, { seq: 7, time: 7000, text: 'the auth fix landed' });
  });

  it('keeps the newest result and counts every search', () => {
    let state = definition.init({}, 0);
    state = definition.apply(state, recallEvent(3, { text: 'first' }));
    state = definition.apply(state, recallEvent(9, { text: 'second' }));
    assert.equal(state.count, 2);
    assert.deepEqual(state.latest, { seq: 9, time: 9000, text: 'second' });
  });

  it('normalizes a missing or non-finite time to null', () => {
    const noTime = definition.apply(definition.init({}, 0), { ...recallEvent(1), time: undefined });
    assert.equal(noTime.latest.time, null);
    const badTime = definition.apply(definition.init({}, 0), { ...recallEvent(2), time: Number.NaN });
    assert.equal(badTime.latest.time, null);
  });

  it('reads text from string content and from mixed part arrays', () => {
    const asString = definition.apply(definition.init({}, 0), {
      seq: 1,
      type: 'user/message',
      time: 1000,
      data: { role: 'user', content: `[${COMPACTOR} recall]\n\nplain string`, source: { kind: RECALL_SOURCE_KIND } },
    });
    assert.equal(asString.latest.text, 'plain string');

    const mixed = definition.apply(definition.init({}, 0), {
      seq: 2,
      type: 'user/message',
      time: 2000,
      data: {
        role: 'user',
        content: [null, { type: 'image', data: 'x' }, { type: 'text', text: `[${COMPACTOR} recall]\n\npart one` }, { type: 'text', text: 'part two' }],
        source: { kind: RECALL_SOURCE_KIND },
      },
    });
    assert.equal(mixed.latest.text, 'part one\npart two');
  });

  it('leaves content without the marker untouched', () => {
    const state = definition.apply(definition.init({}, 0), {
      seq: 1,
      type: 'user/message',
      time: 1000,
      data: { role: 'user', content: [{ type: 'text', text: 'no marker here' }], source: { kind: RECALL_SOURCE_KIND } },
    });
    assert.equal(state.latest.text, 'no marker here');
  });

  it('tolerates a malformed event instead of throwing', () => {
    // A recall event with no content at all still folds; the text is empty.
    const state = definition.apply(definition.init({}, 0), {
      seq: 1,
      type: 'user/message',
      data: { source: { kind: RECALL_SOURCE_KIND } },
    });
    assert.equal(state.count, 1);
    assert.equal(state.latest.text, '');
    assert.equal(state.latest.seq, 1);
    // Missing events are ignored, not folded.
    assert.equal(definition.apply(state, undefined), state);
    assert.equal(definition.apply(state, null), state);
  });
});

describe('recall projection schema and view', () => {
  it('parses an empty row into the empty state', () => {
    const parsed = definition.stateSchema.parse({});
    assert.equal(parsed.count, 0);
    // The view — not the raw parse — is what the panel sees; it normalises.
    assert.deepEqual(viewOf(parsed), { count: 0, latest: null });
  });

  it('round-trips a full state', () => {
    const state = { count: 2, latest: { seq: 9, time: 9000, text: 'second' } };
    const parsed = definition.stateSchema.parse(state);
    assert.deepEqual(parsed, state);
    assert.deepEqual(viewOf(parsed), state);
  });

  it('memoises the view per state object', () => {
    const state = fold([recallEvent(1)]);
    assert.equal(viewOf(state), viewOf(state));
    const other = fold([recallEvent(1), recallEvent(2)]);
    assert.notEqual(viewOf(state), viewOf(other));
    assert.equal(viewOf(other).count, 2);
  });
});

describe('recall projection end to end', () => {
  it('folds the event `/vcc-recall` appends for a matching query', () => {
    const session = makeSession();
    const result = runRecallCommand(invocation('auth', session));
    assert.equal(result.kind, 'success');
    assert.equal(session.appends.length, 1);

    const events = session.appends.map((append, i) => ({ seq: 50 + i, time: 50 + i, type: append.type, data: append.data }));
    const state = fold(events);
    assert.equal(state.count, 1);
    assert.equal(state.latest.seq, 50);
    // The panel sees exactly what the command returned, marker stripped.
    assert.equal(state.latest.text, result.text);
    assert.match(state.latest.text, /auth/i);
  });

  it('folds a no-match answer too: the result text says so', () => {
    const session = makeSession();
    const result = runRecallCommand(invocation('zzqqxx-no-match', session));
    assert.equal(result.kind, 'success');
    // formatSearch answers "No matches ..." rather than an empty string, so
    // the command appends and the panel has an authoritative result to show.
    assert.equal(session.appends.length, 1);
    const events = session.appends.map((append, i) => ({ seq: 50 + i, time: 50 + i, type: append.type, data: append.data }));
    const state = fold(events);
    assert.equal(state.count, 1);
    assert.match(state.latest.text, /No matches/);
  });

  it('appends nothing for a malformed command line, leaving the fold empty', () => {
    const session = makeSession();
    const result = runRecallCommand(invocation('   ', session));
    assert.equal(result.kind, 'error');
    assert.equal(session.appends.length, 0);
    assert.deepEqual(fold([]), { count: 0, latest: null });
  });
});