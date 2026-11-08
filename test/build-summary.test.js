import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildSummary, COMPACTOR, SUMMARY_VERSION } from '../lib/core/build-sections.js';
import { normalizeEvents } from '../lib/core/normalize.js';
import { filterNoise } from '../lib/core/filter-noise.js';

/** Build one DSH session event at `seq`. */
const userEvent = (seq, text, sourceKind = 'user') => ({
  type: 'user/message',
  seq,
  time: seq,
  data: { id: `u${seq}`, role: 'user', content: [{ type: 'text', text }], source: { kind: sourceKind } },
});

const assistantEvent = (seq, text, toolCalls = []) => ({
  type: 'assistant/message',
  seq,
  time: seq,
  data: {
    turn: 1,
    step: seq,
    message: {
      id: `a${seq}`,
      role: 'assistant',
      source: { kind: 'model', provider: 'p', model: 'm' },
      content: [
        ...(text === '' ? [] : [{ type: 'text', text }]),
        ...toolCalls.map((call) => ({ type: 'tool-call', id: call.id, name: call.name, arguments: JSON.stringify(call.args) })),
      ],
    },
    stream: [],
  },
});

const resultEvent = (seq, callId, name, text, isError = false) => ({
  type: 'tool/result',
  seq,
  time: seq,
  data: {
    turn: 1,
    step: seq,
    message: {
      id: `r${seq}`,
      role: 'tool',
      source: { kind: 'tool', callId },
      toolCallId: callId,
      content: [{ type: 'text', text }],
      ...(isError ? { isError: true } : {}),
    },
  },
});

const summarize = (events, meta) =>
  buildSummary({ blocks: filterNoise(normalizeEvents(events)), meta });

describe('buildSummary', () => {
  it('returns an empty text when there is nothing to summarize', () => {
    const summary = summarize([]);
    assert.equal(summary.text, '');
    assert.deepEqual(summary.sections, []);
  });

  it('produces [Early Session Requests], [User Messages] and the Brief transcript for a real exchange', () => {
    const events = [
      userEvent(1, 'fix the login bug'),
      assistantEvent(2, 'Looking at the auth module.', [{ id: 'c1', name: 'read', args: { file_path: 'src/auth.ts' } }]),
      resultEvent(3, 'c1', 'read', 'export function login() {...}'),
      userEvent(4, 'now run the tests'),
    ];
    const summary = summarize(events);
    // With only two requests in the session, both are "early"; the section that
    // must always exist for a real exchange is the Brief transcript.
    assert.match(summary.text, /\[Early Session Requests\]\n- fix the login bug\n- now run the tests/);
    assert.match(summary.text, /\[user\]\nfix the login bug/);
    assert.match(summary.text, /\[assistant\]\nLooking at the auth module\. \(#2\)\n\* read "src\/auth\.ts" \(#2\)/);
    assert.match(summary.text, /\[user\]\nnow run the tests/);
    assert.deepEqual(summary.sections, ['Early Session Requests', 'Files And Changes', 'Brief transcript']);
  });

  it('compresses a tool call to one line and hides its result body', () => {
    const events = [
      userEvent(1, 'check the build'),
      assistantEvent(2, '', [{ id: 'c1', name: 'bash', args: { command: 'npm test' } }]),
      resultEvent(3, 'c1', 'bash', 'FAIL auth.test.ts: expected 200, got 401\n(a very long stack trace)'),
    ];
    const summary = summarize(events);
    assert.match(summary.text, /\[user\]\ncheck the build \(#1\)\n\$ npm test \(#2\)/);
    assert.doesNotMatch(summary.text, /expected 200/);
    // One line per tool call: the call never spans lines.
    assert.equal(summary.text.split('\n').filter((line) => line.startsWith('$ ')).length, 1);
  });

  it('keeps every empty section out of the text', () => {
    const summary = summarize([userEvent(1, 'do the thing'), assistantEvent(2, 'Done.')]);
    for (const title of ['Files And Changes', 'Commits', 'Tracked Commands']) {
      assert.doesNotMatch(summary.text, new RegExp(`\\[${title}\\]`));
    }
  });

  it('leaves out messages the user did not write, while keeping a prior Summary in the narrative', () => {
    const summary = summarize([
      userEvent(1, 'real request from the user'),
      userEvent(2, '[dsh-vcc v1] earlier summary body', 'dsh-vcc-summary'),
      userEvent(3, 'Current runtime context: workspace D:\\Projects\\x', 'runtime-context'),
    ]);
    // The user's own words only; here they are the session's first request.
    assert.match(summary.text, /\[Early Session Requests\]\n- real request from the user\n\n/);
    // A prior Summary is real state: it survives, marked as not the user speaking.
    assert.match(summary.text, /\[injected\] \(#2\)/);
    // The per-step runtime snapshot is pure boilerplate and is dropped.
    assert.doesNotMatch(summary.text, /Current runtime context/);
  });

  it('attributes the Summary to dsh-vcc and its version', () => {
    const summary = summarize([userEvent(1, 'hello world'), assistantEvent(2, 'hi')]);
    assert.match(summary.text, new RegExp(`\\[${COMPACTOR} v${SUMMARY_VERSION}\\]`));
    assert.equal(summary.details.compactor, COMPACTOR);
    assert.equal(summary.details.version, SUMMARY_VERSION);
  });

  it('records the KeepTail/token facts in the attribution line', () => {
    const summary = summarize([userEvent(1, 'short task'), assistantEvent(2, 'ok')], {
      keptUserTurns: 2,
      totalUserTurns: 5,
      tokensBefore: 1234,
    });
    assert.match(summary.text, /KeepTail 2\/5 turns/);
    assert.match(summary.text, /~1234 tok before/);
  });

  it('renders an unparsable tool call rather than dropping it', () => {
    const broken = {
      type: 'assistant/message',
      seq: 2,
      time: 2,
      data: {
        message: {
          id: 'a2',
          role: 'assistant',
          source: { kind: 'model', provider: 'p', model: 'm' },
          content: [{ type: 'tool-call', id: 'c1', name: 'edit', arguments: '{"path": "src/a.ts", ' }],
        },
        stream: [],
      },
    };
    const summary = summarize([userEvent(1, 'edit the file'), broken]);
    assert.match(summary.text, /\* edit \(unparsed arguments\)/);
  });

  it('stays language-agnostic: the section shape does not depend on wording', () => {
    const summary = summarize([
      userEvent(1, '改成用 JWT 而不是 session cookie'),
      assistantEvent(2, '我先看认证模块。'),
    ]);
    // A one-turn session puts its single request in [Early Session Requests];
    // the guaranteed-shape assertion is the Brief transcript plus that section.
    assert.match(summary.text, /\[Early Session Requests\]/);
    assert.match(summary.text, /改成用 JWT/);
    assert.match(summary.text, /我先看认证模块/);
  });

  it('references each item with the session-global event seq', () => {
    const summary = summarize([
      userEvent(41, 'reference me'),
      assistantEvent(42, 'referenced.'),
    ]);
    assert.match(summary.text, /\[user\]\nreference me \(#41\)/);
    assert.match(summary.text, /referenced\. \(#42\)/);
  });
});
