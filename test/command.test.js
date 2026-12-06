import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { runCompactCommand, SUMMARY_SOURCE_KIND } from '../lib/command.js';
import { COMPACTOR } from '../lib/core/build-sections.js';

/**
 * Every value dsh-session's lossless JSON snapshot refuses.
 *
 * `Session.append` validates the event payload before it enters the log, and an
 * object property holding `undefined` is enough to reject the whole event —
 * which is how a Summary with an inapplicable optional field failed to land.
 */
const jsonUnrepresentable = (value) => {
  const problems = [];
  const walk = (current, path, seen) => {
    if (current === undefined) return problems.push(`${path} is undefined`);
    if (typeof current === 'number' && !Number.isFinite(current)) return problems.push(`${path} is not a finite number`);
    if (typeof current === 'bigint' || typeof current === 'function' || typeof current === 'symbol') {
      return problems.push(`${path} is a ${typeof current}`);
    }
    if (current === null || typeof current !== 'object') return;
    if (seen.has(current)) return problems.push(`${path} is circular`);
    seen.add(current);
    if (Array.isArray(current)) {
      for (let index = 0; index < current.length; index += 1) {
        if (Object.hasOwn(current, index)) walk(current[index], `${path}[${index}]`, seen);
        else problems.push(`${path}[${index}] is a sparse hole`);
      }
      return;
    }
    const proto = Object.getPrototypeOf(current);
    if (proto !== Object.prototype && proto !== null) return problems.push(`${path} is an exotic object`);
    for (const key of Object.keys(current)) walk(current[key], `${path}.${key}`, seen);
  };
  walk(value, 'data', new Set());
  return problems;
};

/** A minimal in-memory Session: a log plus the surface fold we care about. */
const createSession = (events) => {
  const log = events.slice();
  const surface = { nodes: log.map((event) => event.seq), replaceGeneration: 0, contentGeneration: 0 };
  const appends = [];
  return {
    surface,
    appends,
    eventAt: (seq) => log.find((event) => event.seq === seq),
    append(type, data, opts) {
      // Mirror DSH's own append-time message validation (dsh-session
      // assertMessageEventShape) so a shape regression fails here, not in the app.
      const message = type === 'user/message' ? data : data?.message;
      assert.equal(typeof message?.id, 'string', 'message must carry an id');
      assert.notEqual(message.id, '', 'message id must not be empty');
      // dsh-session asserts the role per surface event type: user/message must
      // carry the user role, assistant/message the assistant role.
      const expectedRole = type === 'user/message' ? 'user' : type === 'assistant/message' ? 'assistant' : null;
      if (expectedRole !== null) {
        assert.equal(message.role, expectedRole, `a ${type} must carry the ${expectedRole} role`);
      }
      assert.equal(typeof message.source?.kind, 'string', 'message source needs a kind');
      assert.ok(Array.isArray(message.content), 'message content must be an array');
      // Mirror DSH's snapshotJsonValue too: the event must be losslessly
      // JSON-serializable, so a key holding `undefined` rejects it outright.
      assert.deepEqual(jsonUnrepresentable(data), [], 'the event payload must be JSON-serializable');
      if (opts !== undefined) {
        // dsh-session builds the surface metadata from the fields that are
        // actually present, then snapshots it the same way.
        const metadata = {};
        if (opts.surfaceOp !== undefined) metadata.surfaceOp = opts.surfaceOp;
        if (opts.sourceEventSeqs !== undefined) metadata.sourceEventSeqs = opts.sourceEventSeqs;
        assert.deepEqual(jsonUnrepresentable(metadata), [], 'the surface metadata must be JSON-serializable');
      }
      appends.push({ type, data, opts });
      const seq = log.length;
      const op = opts?.surfaceOp;
      if (op !== undefined && op !== 'append') {
        assert.ok(op.startSeq < seq && op.endSeq < seq, 'a replace may only cite earlier events');
        const start = surface.nodes.indexOf(op.startSeq);
        const end = surface.nodes.indexOf(op.endSeq);
        assert.notEqual(start, -1, 'startSeq must be on the surface');
        assert.notEqual(end, -1, 'endSeq must be on the surface');
        assert.ok(start <= end, 'startSeq must not come after endSeq');
        // Node 0 is protected only when it holds the system prompt
        // (dsh-session assertSystemHeadRewrite).
        if (start === 0) {
          assert.notEqual(log[surface.nodes[start]]?.type, 'system/message', 'the span must not rewrite the system prompt');
        }
        if (opts.sourceEventSeqs !== undefined) {
          for (const seqIn of surface.nodes.slice(start, end + 1)) {
            assert.ok(opts.sourceEventSeqs.includes(seqIn), 'every shadowed node must be cited');
          }
        }
        surface.nodes.splice(start, end - start + 1, seq);
      } else if (op === 'append') {
        surface.nodes.push(seq);
      }
      log.push({ type, seq, time: seq, data });
      return { type, seq };
    },
  };
};

const userEvent = (seq, text, sourceKind = 'user') => ({
  type: 'user/message',
  seq,
  time: seq,
  data: { id: `u${seq}`, role: 'user', content: [{ type: 'text', text }], source: { kind: sourceKind } },
});

const assistantEvent = (seq, text) => ({
  type: 'assistant/message',
  seq,
  time: seq,
  data: {
    turn: 1,
    step: 1,
    stream: [],
    message: {
      id: `a${seq}`,
      role: 'assistant',
      source: { kind: 'model', provider: 'p', model: 'm' },
      content: text === '' ? [] : [{ type: 'text', text }],
    },
  },
});

const invocation = (rawInput, session) => ({ commandId: 'c', agent: { id: 's', session }, rawInput, attachments: [], signal: new AbortController().signal });

const twoTurnSession = () =>
  createSession([
    userEvent(0, 'fix the login bug'),
    assistantEvent(1, 'Found it in the auth module.'),
    userEvent(2, 'now run the tests'),
    assistantEvent(3, 'Running them.'),
  ]);

describe('/dsh-vcc command', () => {
  it('runs one surface replace that shadows everything before the KeepTail', () => {
    const session = twoTurnSession();
    const result = runCompactCommand({}, invocation('', session));
    assert.equal(result.kind, 'success');
    assert.equal(session.appends.length, 1);

    const [appended] = session.appends;
    assert.equal(appended.type, 'user/message');
    assert.deepEqual(appended.opts.surfaceOp, { op: 'replace', startSeq: 0, endSeq: 1 });
    assert.deepEqual(appended.opts.sourceEventSeqs, [0, 1]);
    // The last user turn and its answer survive verbatim.
    assert.equal(session.surface.nodes.length, 3);
    assert.equal(session.surface.nodes[1], 2);
    assert.equal(session.surface.nodes[2], 3);
  });

  it('attributes the Summary so it is distinguishable from the built-in one', () => {
    const session = twoTurnSession();
    runCompactCommand({}, invocation('', session));
    const message = session.appends[0].data;
    assert.equal(message.role, 'user');
    assert.equal(message.source.kind, SUMMARY_SOURCE_KIND);
    assert.equal(message.source.compactor, COMPACTOR);
    assert.equal(message.source.dshVcc.compactor, COMPACTOR);
    assert.equal(message.source.dshVcc.firstKeptEntryId, 2);
    assert.equal(typeof message.source.dshVcc.tokensBefore, 'number');
    assert.ok(message.source.dshVcc.tokensBefore > 0);
    assert.equal(typeof message.source.dshVcc.tokensAfter, 'number');
    assert.ok(message.source.dshVcc.tokensAfter > 0);
    assert.equal(message.source.dshVcc.replacedRange.startSeq, 0);
  });

  it('omits inapplicable attribution fields instead of carrying them as undefined', () => {
    const session = twoTurnSession();
    const result = runCompactCommand({}, invocation('', session));
    assert.equal(result.kind, 'success');

    const details = session.appends[0].data.source.dshVcc;
    const undefinedKeys = Object.keys(details).filter((key) => details[key] === undefined);
    assert.deepEqual(undefinedKeys, [], 'an absent optional field must be dropped, not set to undefined');
    assert.equal(Object.hasOwn(details, 'budgetCut'), false, 'this fixture takes no tail-budget cut');
    assert.equal(details.compactor, COMPACTOR);
  });

  it('carries [Early Session Requests] and the Brief transcript in the Summary body', () => {
    const session = twoTurnSession();
    runCompactCommand({}, invocation('', session));
    const text = session.appends[0].data.content[0].text;
    assert.match(text, /\[Early Session Requests\]\n- fix the login bug/);
    assert.match(text, /\[user\]\nfix the login bug/);
    assert.match(text, /Found it in the auth module\./);
  });

  it('reports the kept turns and the token estimate in the result line', () => {
    const session = twoTurnSession();
    const result = runCompactCommand({}, invocation('', session));
    assert.match(result.text, /KeepTail 1\/2 turns/);
    assert.match(result.text, /tok before/);
    assert.match(result.text, /tok after/);
  });

  it('honours keep:0 by compacting the whole surface without a kept boundary', () => {
    const session = twoTurnSession();
    const result = runCompactCommand({}, invocation(' keep:0', session));
    assert.equal(result.kind, 'success');
    const [appended] = session.appends;
    assert.deepEqual(appended.opts.surfaceOp, { op: 'replace', startSeq: 0, endSeq: 3 });
    assert.equal(appended.data.source.dshVcc.firstKeptEntryId, '');
    assert.equal(session.surface.nodes.length, 1);
  });

  it('sends a trailing prompt as a plain user message after the Summary', () => {
    const session = twoTurnSession();
    runCompactCommand({}, invocation(' keep:1 now write the fix', session));
    assert.equal(session.appends.length, 2);
    const [summary, followUp] = session.appends;
    assert.equal(summary.opts.surfaceOp.op, 'replace');
    assert.equal(followUp.opts.surfaceOp, 'append');
    assert.equal(followUp.data.content[0].text, 'now write the fix');
    assert.equal(followUp.data.source.kind, 'user');
  });

  it('answers "nothing to compact" instead of writing an empty Summary', () => {
    const session = createSession([userEvent(0, 'only one request'), assistantEvent(1, 'done')]);
    const result = runCompactCommand({}, invocation('', session));
    assert.equal(result.kind, 'error');
    assert.match(result.text, /Nothing to compact/);
    assert.equal(session.appends.length, 0);
  });

  it('refuses when the KeepTail would consume the whole session', () => {
    const session = twoTurnSession();
    const result = runCompactCommand({}, invocation(' keep:2', session));
    assert.equal(result.kind, 'error');
    assert.equal(session.appends.length, 0);
  });

  it('reports an error rather than throwing when the session cannot be landed on', () => {
    const session = twoTurnSession();
    session.append = () => {
      throw new Error('surface replace: start seq 0 not found in surface');
    };
    const result = runCompactCommand({}, invocation('', session));
    assert.equal(result.kind, 'error');
    assert.match(result.text, /could not land the Summary/);
  });

  it('does not append the follow-up when there is none', () => {
    const session = twoTurnSession();
    runCompactCommand({}, invocation(' keep:1', session));
    assert.equal(session.appends.length, 1);
  });

  it('never replaces the system-prompt node at the head of the surface', () => {
    const systemEvent = (seq) => ({
      type: 'system/message',
      seq,
      time: seq,
      data: { turn: 0, step: 0, message: { id: `s${seq}`, role: 'system', source: { kind: 'system-prompt' }, content: [{ type: 'text', text: 'You are DSH.' }] } },
    });
    const session = createSession([
      systemEvent(0),
      userEvent(1, 'first request'),
      assistantEvent(2, 'on it'),
      userEvent(3, 'second request'),
      assistantEvent(4, 'done'),
    ]);
    const result = runCompactCommand({}, invocation('', session));
    assert.equal(result.kind, 'success');
    const [appended] = session.appends;
    assert.equal(appended.opts.surfaceOp.startSeq, 1);
    // The system prompt is still surface node 0 after the replace.
    assert.ok(session.surface.nodes.length >= 1);
    assert.equal(session.surface.nodes[0], 0);
  });
});

describe('previous Summary detection', () => {
  it('does not adopt a Host checkpoint that quotes the attribution trailer', () => {
    // Issue 05: the Host's compact-checkpoint prose quotes the `[dsh-vcc v1]`
    // trailer verbatim. The trailer fallback must not adopt it as the previous
    // Summary — the merge would degrade (no structured sections, pinned early
    // requests lost, Brief polluted by prose). Before the kind gate this case
    // reported previousSummaryUsed === true.
    const session = createSession([
      userEvent(0, 'first request'),
      assistantEvent(1, 'on it'),
      userEvent(2, 'Session checkpoint.\n\n[dsh-vcc v1] 5 items summarized\n\n- did the thing', 'compact-checkpoint'),
      userEvent(3, 'second request'),
      assistantEvent(4, 'done'),
    ]);
    const result = runCompactCommand({}, invocation('', session));
    assert.equal(result.kind, 'success');
    const [appended] = session.appends;
    assert.equal(appended.data.source.dshVcc.previousSummaryUsed, false);
  });

  it('still merges a markerless old Summary whose source was lost', () => {
    // The fallback's original purpose (issue 05 regression guard): a Summary
    // from a log that dropped the marker — no `source` at all — keeps merging
    // instead of being silently replaced. Passes before and after the fix.
    const markerless = {
      type: 'user/message',
      seq: 0,
      time: 0,
      data: {
        id: 'old-summary',
        role: 'user',
        content: [{ type: 'text', text: '[dsh-vcc v1] 3 items summarized\n\n- earlier work' }],
      },
    };
    const session = createSession([
      markerless,
      userEvent(1, 'second request'),
      assistantEvent(2, 'done'),
    ]);
    const result = runCompactCommand({}, invocation('', session));
    assert.equal(result.kind, 'success');
    const [appended] = session.appends;
    assert.equal(appended.data.source.dshVcc.previousSummaryUsed, true);
  });

  it('stamps a positionally valid replace range when a second Compaction shadows the previous Summary plus later events', () => {
    // Regression guard for the surface-replace contract (ADR-0002). DSH folds
    // `surfaceOp: replace` positionally — `startSeq` must sit on the surface at
    // or before `endSeq` — never numerically. After a Compaction the surface is
    // [Summary(highest seq so far), ...kept events], so a second Compaction can
    // stamp a range whose startSeq is numerically greater than its endSeq
    // (here 8 > 7). The stamp is still valid because positionally 8 precedes 7.
    const session = createSession([
      userEvent(0, 'first request'),
      assistantEvent(1, 'first answer'),
      userEvent(2, 'second request'),
      assistantEvent(3, 'second answer'),
      userEvent(4, 'third request'),
      assistantEvent(5, 'third answer'),
      userEvent(6, 'fourth request'),
      assistantEvent(7, 'fourth answer'),
    ]);
    const first = runCompactCommand({}, invocation('', session));
    assert.equal(first.kind, 'success');
    // The Summary lands at seq 8, replacing seqs 0..5; the fourth turn survives.
    assert.deepEqual(session.appends[0].opts.surfaceOp, { op: 'replace', startSeq: 0, endSeq: 5 });
    assert.deepEqual(session.surface.nodes, [8, 6, 7]);

    // The conversation keeps growing after the Compaction.
    session.append('user/message',
      { id: 'u9', role: 'user', content: [{ type: 'text', text: 'fifth request' }], source: { kind: 'user' } },
      { surfaceOp: 'append' });
    session.append('assistant/message',
      { turn: 2, step: 1, stream: [], message: { id: 'a10', role: 'assistant', source: { kind: 'model', provider: 'p', model: 'm' }, content: [{ type: 'text', text: 'fifth answer' }] } },
      { surfaceOp: 'append' });
    session.append('user/message',
      { id: 'u11', role: 'user', content: [{ type: 'text', text: 'sixth request' }], source: { kind: 'user' } },
      { surfaceOp: 'append' });
    session.append('assistant/message',
      { turn: 2, step: 1, stream: [], message: { id: 'a12', role: 'assistant', source: { kind: 'model', provider: 'p', model: 'm' }, content: [{ type: 'text', text: 'sixth answer' }] } },
      { surfaceOp: 'append' });
    assert.deepEqual(session.surface.nodes, [8, 6, 7, 9, 10, 11, 12]);

    // A second Compaction keeping two turns shadows the Summary (seq 8) plus
    // seqs 6 and 7: startSeq 8 > endSeq 7 numerically, positions 0..2.
    const second = runCompactCommand({}, invocation('keep:2', session));
    assert.equal(second.kind, 'success');
    // The growth appends above are recorded too; the second Summary is the only
    // replace after the first one at appends[0].
    const [secondAppend] = session.appends.slice(1).filter((entry) => typeof entry.opts?.surfaceOp === 'object');
    assert.ok(secondAppend, 'the second Compaction must append exactly one replace');
    assert.deepEqual(secondAppend.opts.surfaceOp, { op: 'replace', startSeq: 8, endSeq: 7 });
    assert.deepEqual(secondAppend.opts.sourceEventSeqs, [8, 6, 7]);
    assert.equal(secondAppend.data.source.dshVcc.previousSummaryUsed, true);
    // The kept tail — the fifth and sixth turns — survives verbatim behind the
    // new Summary at seq 13.
    assert.deepEqual(session.surface.nodes, [13, 9, 10, 11, 12]);
  });
});
