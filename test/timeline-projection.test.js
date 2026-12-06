import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { runCompactCommand, SUMMARY_SOURCE_KIND } from '../lib/command.js';
import { COMPACTOR } from '../lib/core/build-sections.js';
import {
  TIMELINE_PROJECTION_KEY,
  TIMELINE_STATE_VERSION,
  timelineProjectionDefinition,
} from '../lib/timeline-projection.js';

/**
 * A Summary event exactly as `compactSession` lands it: user/message with the
 * dsh-vcc source attribution. `overrides` lets a test bend one field.
 */
const summaryEvent = (seq, { text = 'a Summary', time = seq * 1000, dshVcc = {}, kind = SUMMARY_SOURCE_KIND } = {}) => ({
  type: 'user/message',
  seq,
  time,
  data: {
    id: `s${seq}`,
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind, compactor: COMPACTOR, version: 1, dshVcc },
  },
});

const fullDetails = {
  compactor: COMPACTOR,
  version: 1,
  sections: ['Early Session Requests', 'User Messages'],
  sourceMessageCount: 3,
  refs: [],
  previousSummaryUsed: false,
  firstKeptEntryId: 5,
  tokensBefore: 1200,
  tokensAfter: 300,
  keptUserTurns: 1,
  totalUserTurns: 3,
  fallbackToAll: false,
  cutReason: null,
  replacedRange: { startSeq: 0, endSeq: 3 },
  requestedKeepUserTurns: 1,
  requestedKeepExplicit: true,
  smartKeepAdjusted: false,
  trigger: 'manual',
};

/** A minimal recording Session: the log plus the surface nodes we need. */
const createRecordingSession = (events) => {
  const log = events.slice();
  const surface = { nodes: log.map((event) => event.seq) };
  return {
    log,
    surface,
    eventAt: (seq) => log.find((event) => event.seq === seq),
    append(type, data, opts) {
      const seq = log.length;
      const op = opts?.surfaceOp;
      if (op !== undefined && op !== 'append') {
        const start = surface.nodes.indexOf(op.startSeq);
        const end = surface.nodes.indexOf(op.endSeq);
        assert.ok(start !== -1 && end !== -1, 'replace must cite surface nodes');
        surface.nodes.splice(start, end - start + 1, seq);
      } else {
        surface.nodes.push(seq);
      }
      log.push({ type, seq, time: seq * 1000, data });
      return { type, seq };
    },
  };
};

const userEvent = (seq, text) => ({
  type: 'user/message',
  seq,
  time: seq * 1000,
  data: { id: `u${seq}`, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } },
});

const assistantEvent = (seq, text) => ({
  type: 'assistant/message',
  seq,
  time: seq * 1000,
  data: {
    turn: 1,
    step: 1,
    stream: [],
    message: {
      id: `a${seq}`,
      role: 'assistant',
      source: { kind: 'model', provider: 'p', model: 'm' },
      content: [{ type: 'text', text }],
    },
  },
});

const invocation = (rawInput, session) => ({
  commandId: 'c',
  agent: { id: 's', session },
  rawInput,
  attachments: [],
  signal: new AbortController().signal,
});

/** Fold a list of events through the definition; returns the final state. */
const fold = (events) => {
  const definition = timelineProjectionDefinition;
  let state = definition.init({}, 0);
  for (const event of events) state = definition.apply(state, event);
  return state;
};

describe('dsh-vcc-timeline projection', () => {
  it('is keyed and versioned as declared', () => {
    assert.equal(TIMELINE_PROJECTION_KEY, 'dsh-vcc-timeline');
    assert.equal(timelineProjectionDefinition.key, 'dsh-vcc-timeline');
    assert.equal(TIMELINE_STATE_VERSION, 1);
    assert.equal(timelineProjectionDefinition.stateVersion, 1);
  });

  it('starts from an empty entry list', () => {
    assert.deepEqual(timelineProjectionDefinition.init({}, 0), { entries: [] });
  });

  it('ignores every non-Summary event and returns the same state reference', () => {
    const definition = timelineProjectionDefinition;
    const start = { entries: [] };
    const ignored = [
      userEvent(0, 'plain user text'),
      assistantEvent(1, 'plain assistant text'),
      { type: 'tool/result', seq: 2, time: 2000, data: { content: [] } },
      // A user/message that is not ours: the kind gate, not just the type gate.
      summaryEvent(3, { kind: 'other-summary' }),
      // A dsh-vcc Summary without its attribution: nothing to narrate.
      {
        type: 'user/message',
        seq: 4,
        time: 4000,
        data: { id: 'x', role: 'user', content: [{ type: 'text', text: 'x' }], source: { kind: SUMMARY_SOURCE_KIND } },
      },
      // An event with no data at all must not throw.
      { type: 'user/message', seq: 5, time: 5000 },
    ];
    for (const event of ignored) {
      assert.equal(definition.apply(start, event), start, `must not fold seq ${event.seq}`);
    }
  });

  it('folds a Summary into one fully normalized entry', () => {
    const event = summaryEvent(7, { text: '# Summary\n- kept one turn', dshVcc: fullDetails });
    const { entries } = fold([event]);
    assert.equal(entries.length, 1);
    assert.deepEqual(entries[0], {
      seq: 7,
      time: 7000,
      trigger: 'manual',
      tokensBefore: 1200,
      tokensAfter: 300,
      keptUserTurns: 1,
      totalUserTurns: 3,
      replacedStartSeq: 0,
      replacedEndSeq: 3,
      previousSummaryUsed: false,
      fallbackToAll: false,
      budgetCut: false,
      cutReason: null,
      summaryText: '# Summary\n- kept one turn',
      sections: ['Early Session Requests', 'User Messages'],
    });
  });

  it('normalizes a missing event time to null instead of inventing one', () => {
    const event = summaryEvent(1, { dshVcc: fullDetails });
    delete event.time;
    const { entries } = fold([event]);
    assert.equal(entries[0].time, null);
  });

  it('keeps entries in commit order across multiple Summaries', () => {
    const first = summaryEvent(4, { dshVcc: { ...fullDetails, tokensBefore: 900, tokensAfter: 200 } });
    const second = summaryEvent(9, {
      dshVcc: { ...fullDetails, tokensBefore: 1500, tokensAfter: 400, previousSummaryUsed: true, replacedRange: { startSeq: 2, endSeq: 4 } },
    });
    const { entries } = fold([userEvent(0, 'a'), first, userEvent(5, 'b'), second]);
    assert.deepEqual(entries.map((entry) => entry.seq), [4, 9]);
    assert.equal(entries[0].tokensBefore, 900);
    assert.equal(entries[1].tokensBefore, 1500);
    assert.equal(entries[1].previousSummaryUsed, true);
    assert.equal(entries[1].replacedStartSeq, 2);
  });

  it('joins multiple text blocks into the browsable Summary text', () => {
    const event = summaryEvent(2, { dshVcc: fullDetails });
    event.data.content = [{ type: 'text', text: 'one' }, { type: 'image' }, { type: 'text', text: 'two' }];
    const { entries } = fold([event]);
    assert.equal(entries[0].summaryText, 'one\ntwo');
  });

  it('hands the same view object back for the same state and a new one for a new state', () => {
    const definition = timelineProjectionDefinition;
    const state = { entries: [{ seq: 1 }] };
    const view = definition.wire.view(state);
    assert.equal(definition.wire.view(state), view, 'identical state must publish the identical view reference');
    const grown = { entries: [...state.entries, { seq: 2 }] };
    const grownView = definition.wire.view(grown);
    assert.notEqual(grownView, view, 'a new state must produce a new view');
    assert.equal(grownView.entries.length, 2);
    // The view carries the entries by reference; the state is never mutated.
    assert.equal(view.entries, state.entries);
  });

  it('validates state through the { parse } contract', () => {
    const { stateSchema } = timelineProjectionDefinition;
    const state = fold([summaryEvent(1, { dshVcc: fullDetails })]);
    const reparsed = stateSchema.parse(state);
    assert.equal(reparsed.entries.length, 1);
    assert.equal(reparsed.entries[0].seq, 1);
    // A type mismatch must throw so a corrupt cache row is skipped, not trusted.
    assert.throws(() => stateSchema.parse({ entries: [{ ...fullDetails, seq: 'nope' }] }));
    // A missing optional field falls back to its default instead of throwing.
    const noSections = stateSchema.parse({ entries: [{ ...fullDetails, sections: undefined }] });
    assert.deepEqual(noSections.entries[0].sections, []);
  });

  it('validates the wire view through the same contract', () => {
    const { wire } = timelineProjectionDefinition;
    const state = fold([summaryEvent(1, { dshVcc: fullDetails })]);
    const view = wire.view(state);
    const reparsed = wire.viewSchema.parse(view);
    assert.deepEqual(reparsed, view);
    assert.throws(() => wire.viewSchema.parse({ entries: 'not-an-array' }));
  });

  it('folds the Summary that a real compaction lands', () => {
    const session = createRecordingSession([
      userEvent(0, 'fix the login bug'),
      assistantEvent(1, 'Found it in the auth module.'),
      userEvent(2, 'now run the tests'),
      assistantEvent(3, 'Running them.'),
    ]);
    const result = runCompactCommand({}, invocation('', session));
    assert.equal(result.kind, 'success');

    const { entries } = fold(session.log);
    assert.equal(entries.length, 1);
    const [entry] = entries;
    assert.equal(entry.trigger, 'manual');
    assert.ok(entry.tokensBefore > 0);
    assert.ok(entry.tokensAfter > 0);
    // A tiny fixture can weigh less than the Summary it produces; the
    // compression-rate guarantee is what bench/ measures, not this fold test.
    assert.equal(entry.keptUserTurns, 1);
    assert.equal(entry.totalUserTurns, 2);
    assert.equal(entry.replacedStartSeq, 0);
    assert.equal(entry.replacedEndSeq, 1);
    assert.equal(entry.previousSummaryUsed, false);
    // A plain KeepTail cut records why the span ended where it did.
    assert.equal(entry.cutReason, 'kept-tail');
    assert.equal(typeof entry.time, 'number');
    assert.match(entry.summaryText, /\[user\]\nfix the login bug/);
    assert.ok(entry.sections.length > 0);
  });

  it('keeps a shadowed Summary in the timeline and marks the merge it fed', () => {
    const session = createRecordingSession([
      userEvent(0, 'fix the login bug'),
      assistantEvent(1, 'Found it in the auth module.'),
      userEvent(2, 'now run the tests'),
      assistantEvent(3, 'Running them.'),
    ]);
    runCompactCommand({}, invocation('', session));
    // More conversation lands, then a second Compaction replaces the first Summary.
    session.log.push(userEvent(5, 'ship it'));
    session.log.push(assistantEvent(6, 'Shipped.'));
    session.surface.nodes.push(5, 6);
    const second = runCompactCommand({}, invocation('keep:1', session));
    assert.equal(second.kind, 'success');

    const { entries } = fold(session.log);
    assert.equal(entries.length, 2, 'both Summaries stay in the log even when the first is shadowed');
    assert.deepEqual(entries.map((entry) => entry.seq), [4, 7]);
    assert.equal(entries[0].previousSummaryUsed, false);
    assert.equal(entries[1].previousSummaryUsed, true, 'the second Compaction merged the first Summary');
    // The range is the surface-order span the Summary replaced, exactly as
    // stamped: after the first replace the Summary sits at the head of the
    // surface, so the second span starts at seq 4 and ends at seq 3.
    assert.equal(entries[1].replacedStartSeq, 4);
    assert.equal(entries[1].replacedEndSeq, 3);
  });
});