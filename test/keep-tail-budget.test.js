import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { selectKeepTail, CUT_REASON } from '../lib/core/keep-tail.js';
import {
  applyTailBudget,
  resolveSmartKeep,
  tailTokensFrom,
  SMART_TAIL_MIN_TOKENS,
  SMART_TAIL_MAX_TOKENS,
} from '../lib/core/keep-tail-budget.js';
import { runCompactCommand } from '../lib/command.js';

/** A surface node with an explicit weight. */
const node = (seq, kind, tokens = 100, toolCalls = 0) => ({ seq, kind, tokens, toolCalls });

/**
 * Three user turns, each followed by a small assistant reply, plus a system
 * prompt on node 0. `weights` sets the per-user-turn node weights.
 */
const conversation = (weights = [100, 100, 100]) => {
  const nodes = [node(0, 'system', 50)];
  let seq = 1;
  weights.forEach((weight) => {
    nodes.push(node(seq++, 'user', weight));
    nodes.push(node(seq++, 'assistant', 100));
  });
  return nodes;
};

describe('smart keep', () => {
  it('never adjusts an explicit keep:N', () => {
    const result = resolveSmartKeep({
      nodes: conversation(),
      requestedKeepUserTurns: 1,
      explicit: true,
    });
    assert.deepEqual(result, { keepUserTurns: 1, smartAdjusted: false, fromKeep: 1 });
  });

  it('leaves a tail that is already heavy enough alone', () => {
    const heavy = SMART_TAIL_MIN_TOKENS + 1;
    const result = resolveSmartKeep({
      nodes: conversation([10, 10, heavy]),
      requestedKeepUserTurns: 1,
      explicit: false,
    });
    assert.equal(result.smartAdjusted, false);
  });

  it('grows a thin default tail up to the upper band', () => {
    const result = resolveSmartKeep({
      nodes: conversation([10, 10, 10]),
      requestedKeepUserTurns: 1,
      explicit: false,
    });
    assert.equal(result.smartAdjusted, true);
    assert.equal(result.fromKeep, 1);
    assert.ok(result.keepUserTurns > 1, 'kept more turns');
  });

  it('stops growing before the tail exceeds the ceiling', () => {
    const nodes = [node(0, 'system', 10)];
    nodes.push(node(1, 'user', 10), node(2, 'assistant', 10));
    nodes.push(node(3, 'user', 10), node(4, 'assistant', 10));
    nodes.push(node(5, 'user', SMART_TAIL_MAX_TOKENS), node(6, 'assistant', 10));
    const result = resolveSmartKeep({ nodes, requestedKeepUserTurns: 1, explicit: false });
    // Keeping the newest turn alone already exceeds the ceiling, so no growth.
    assert.equal(result.keepUserTurns, 1);
    assert.equal(result.smartAdjusted, false);
  });

  it('does not grow when node weights are unknown', () => {
    const nodes = conversation().map(({ tokens, ...rest }) => rest);
    const result = resolveSmartKeep({ nodes, requestedKeepUserTurns: 1, explicit: false });
    assert.equal(result.smartAdjusted, false);
  });

  it('reports an unknown tail as null rather than zero', () => {
    const nodes = conversation().map(({ tokens, ...rest }) => rest);
    assert.equal(tailTokensFrom(nodes, 0), null);
  });
});

describe('tail budget', () => {
  it('leaves a tail that fits untouched', () => {
    const nodes = conversation([10, 10, 10]);
    const plan = selectKeepTail(nodes, 1);
    const adjusted = applyTailBudget(nodes, plan, { maxTailTokens: 1000 });
    assert.equal(adjusted, plan);
  });

  it('compacts everything when no affordable anchor keeps a tail', () => {
    const nodes = [
      node(0, 'system', 10),
      node(1, 'user', 10),
      node(2, 'assistant', 400),
      node(3, 'user', 10),
      node(4, 'assistant', 400),
    ];
    const plan = selectKeepTail(nodes, 1);
    const adjusted = applyTailBudget(nodes, plan, { maxTailTokens: 100 });
    assert.equal(adjusted.budgetCut, 'no-anchor');
    assert.equal(adjusted.fallbackToAll, true);
    assert.equal(adjusted.keptUserTurns, 0);
  });

  it('keeps a smaller tail rather than dropping the whole request', () => {
    // Three turns; the middle turn is heavy, the last one is light.
    const nodes = [
      node(0, 'system', 10),
      node(1, 'user', 10),
      node(2, 'assistant', 10),
      node(3, 'user', 5000),
      node(4, 'assistant', 10),
      node(5, 'user', 10),
      node(6, 'assistant', 10),
    ];
    const plan = selectKeepTail(nodes, 2);
    // Keeping the last two turns carries the heavy middle turn in the tail.
    assert.equal(plan.keptUserTurns, 2);
    const adjusted = applyTailBudget(nodes, plan, { maxTailTokens: 100 });
    assert.equal(adjusted.budgetCut, 'oversized-tail');
    assert.equal(adjusted.reason, CUT_REASON.oversizedTail);
    assert.ok(adjusted.endIdx > plan.endIdx, 'the span compacts more');
    assert.equal(adjusted.keptUserTurns, 1);
  });

  it('only lands the cut on a tool-pairing-safe boundary', () => {
    const nodes = [
      node(0, 'system', 10),
      node(1, 'user', 10),
      node(2, 'assistant', 10, 1), // opens a call closed at node 3
      node(3, 'tool_result', 10),
      node(4, 'user', 10),
      node(5, 'user', 10),
      node(6, 'assistant', 10),
    ];
    const plan = selectKeepTail(nodes, 2);
    const adjusted = applyTailBudget(nodes, plan, { maxTailTokens: 15 });
    // A cut between node 2 and node 3 is unbalanced and must be skipped.
    assert.ok(!(adjusted.endIdx === 2), 'never cuts between a call and its result');
    assert.equal(adjusted.budgetCut, 'oversized-tail');
  });

  it('leaves an already-impossible plan alone instead of compacting for nothing', () => {
    // One user turn only: there is nothing before the KeepTail to compact.
    const nodes = [node(0, 'system', 10), node(1, 'user', 10), node(2, 'assistant', 10_000)];
    const plan = selectKeepTail(nodes, 1);
    assert.equal(plan.empty, true);
    assert.equal(applyTailBudget(nodes, plan, { maxTailTokens: 1 }), plan);
  });
});

describe('/dsh-vcc reports the KeepTail statistics', () => {
  const session = (events) => {
    const bySeq = new Map(events.map((event) => [event.seq, event]));
    const state = {
      surface: { nodes: events.map((event) => event.seq) },
      appends: [],
      eventAt: (seq) => bySeq.get(seq),
      append(type, data, opts = {}) {
        state.appends.push({ type, data, opts });
        return { seq: 99, type, data };
      },
    };
    return state;
  };

  const userEvent = (seq, text) => ({
    seq, type: 'user/message', data: { id: `u${seq}`, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } },
  });
  const assistantEvent = (seq, text) => ({
    seq, type: 'assistant/message', data: { message: { id: `a${seq}`, role: 'assistant', source: { kind: 'model', provider: 'p', model: 'm' }, content: [{ type: 'text', text }] }, stream: [] },
  });

  const invocation = (rawInput, sessionValue) => ({
    commandId: 'cmd', agent: { id: 'sess', session: sessionValue }, rawInput, attachments: [], signal: new AbortController().signal,
  });

  it('names the kept turns and the token estimate', () => {
    const value = session([
      userEvent(0, 'first request here'),
      assistantEvent(1, 'ok'),
      userEvent(2, 'second request here'),
      assistantEvent(3, 'ok'),
    ]);
    const result = runCompactCommand({}, invocation('', value));
    assert.equal(result.kind, 'success');
    assert.match(result.text, /KeepTail 1\/2 turns/);
    assert.match(result.text, /tok before/);
  });

  it('marks a smart-keep adjustment', () => {
    const value = session([
      userEvent(0, 'first request here'),
      assistantEvent(1, 'ok'),
      userEvent(2, 'second request here'),
      assistantEvent(3, 'ok'),
      userEvent(4, 'third request here'),
      assistantEvent(5, 'ok'),
    ]);
    const result = runCompactCommand({}, invocation('', value));
    assert.match(result.text, /smart-keep 1\u2192\d/);
  });

  it('respects an explicit keep:N over the smart-keep band', () => {
    const value = session([
      userEvent(0, 'first request here'),
      assistantEvent(1, 'ok'),
      userEvent(2, 'second request here'),
      assistantEvent(3, 'ok'),
      userEvent(4, 'third request here'),
      assistantEvent(5, 'ok'),
    ]);
    const result = runCompactCommand({}, invocation(' keep:1', value));
    assert.doesNotMatch(result.text, /smart-keep/);
    assert.match(result.text, /KeepTail 1\/3 turns/);
  });
});
