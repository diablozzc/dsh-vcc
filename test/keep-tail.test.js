import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { selectKeepTail, CUT_REASON } from '../lib/core/keep-tail.js';

const system = (seq) => ({ seq, kind: 'system', toolCalls: 0 });
const user = (seq) => ({ seq, kind: 'user', toolCalls: 0 });
const assistant = (seq, toolCalls = 0) => ({ seq, kind: 'assistant', toolCalls });
const result = (seq) => ({ seq, kind: 'tool_result', toolCalls: 0 });

/**
 * Two balanced user turns with a tool exchange each:
 *   system, [u1, a(call), result, a], [u2, a(call), result, a]
 */
const conversation = () => [
  system(0),
  user(1),
  assistant(2, 1),
  result(3),
  assistant(4),
  user(5),
  assistant(6, 1),
  result(7),
  assistant(8),
];

describe('selectKeepTail', () => {
  it('reports nothing to compact for an empty surface', () => {
    const plan = selectKeepTail([], 1);
    assert.equal(plan.empty, true);
    assert.equal(plan.reason, CUT_REASON.nothingToCompact);
  });

  it('reports nothing to compact when only the system prompt is visible', () => {
    assert.equal(selectKeepTail([system(0)], 1).empty, true);
  });

  it('keeps the last user turn and summarizes everything before it', () => {
    const plan = selectKeepTail(conversation(), 1);
    assert.equal(plan.empty, false);
    assert.equal(plan.keptUserTurns, 1);
    assert.equal(plan.totalUserTurns, 2);
    assert.equal(plan.endSeq, 4);
    assert.equal(plan.firstKeptEntryId, 5);
    assert.deepEqual(plan.shadowedSeqs, [1, 2, 3, 4]);
    assert.equal(plan.fallbackToAll, false);
    assert.equal(plan.reason, CUT_REASON.keptTail);
    assert.equal(plan.tailGrownForSafety, false);
  });

  it('never starts the span at the system prompt on node 0', () => {
    const plan = selectKeepTail(conversation(), 1);
    assert.equal(plan.startSeq, 1);
    assert.ok(!plan.shadowedSeqs.includes(0));
  });

  it('compacts everything with keep:0, without calling it a fallback', () => {
    const plan = selectKeepTail(conversation(), 0);
    assert.equal(plan.empty, false);
    assert.equal(plan.fallbackToAll, false);
    assert.equal(plan.reason, CUT_REASON.keepZero);
    assert.equal(plan.keptUserTurns, 0);
    assert.equal(plan.firstKeptEntryId, '');
    assert.equal(plan.startSeq, 1);
    assert.equal(plan.endSeq, 8);
  });

  it('refuses rather than dropping the turns the user asked to keep', () => {
    // Two user turns and keep:2 → nothing would precede the tail.
    const plan = selectKeepTail(conversation(), 2);
    assert.equal(plan.empty, true);
    assert.equal(plan.reason, CUT_REASON.noTail);
  });

  it('treats an over-large keep:N like the whole-session case', () => {
    assert.equal(selectKeepTail(conversation(), 9).reason, CUT_REASON.noTail);
  });

  it('ends the span on a tool-pairing-safe boundary', () => {
    const plan = selectKeepTail(conversation(), 1);
    // The call opened at node 2 is closed by the result at node 3, and both
    // stay inside the span, so nothing is left unpaired behind the cut.
    assert.ok(plan.shadowedSeqs.includes(2));
    assert.ok(plan.shadowedSeqs.includes(3));
    assert.equal(plan.shadowedSeqs.at(-1), 4);
  });

  it('grows the tail instead of ending the span right after an unanswered call', () => {
    // keep:1 would cut before user(3), but the node before it (assistant(2))
    // opens a tool call closed at result(5), so the tail grows past it.
    const nodes = [system(0), user(1), assistant(2, 1), user(3), assistant(4, 1), result(5)];
    const plan = selectKeepTail(nodes, 1);
    assert.equal(plan.empty, false);
    assert.equal(plan.fallbackToAll, false);
    assert.equal(plan.tailGrownForSafety, true);
    assert.equal(plan.endSeq, 1);
    assert.equal(plan.firstKeptEntryId, 2);
    assert.equal(plan.keptUserTurns, 1);
  });

  it('falls back to compacting everything when no safe cut remains', () => {
    // Surface head is the system prompt; node 1 opens a tool call that is only
    // closed by the last node, so every cut between them is unbalanced and the
    // only balanced cut is the protected one after the system prompt.
    const nodes = [system(0), assistant(1, 1), user(2), assistant(3), user(4), result(5)];
    const plan = selectKeepTail(nodes, 1);
    assert.equal(plan.empty, false);
    assert.equal(plan.fallbackToAll, true);
    assert.equal(plan.reason, CUT_REASON.noSafeCut);
    assert.equal(plan.firstKeptEntryId, '');
    assert.equal(plan.endSeq, 5);
    assert.equal(plan.keptUserTurns, 0);
  });

  it('reports totalUserTurns even when it refuses', () => {
    assert.equal(selectKeepTail(conversation(), 2).totalUserTurns, 2);
  });
});
