import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildSummary } from '../lib/core/build-sections.js';
import { normalizeEvents } from '../lib/core/normalize.js';
import { filterNoise } from '../lib/core/filter-noise.js';
import { parseSummary, mergeSummaryData, splitSummary, stripAttribution } from '../lib/core/merge-summary.js';

const userEvent = (seq, text) => ({
  type: 'user/message',
  seq,
  time: seq,
  data: { id: `u${seq}`, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } },
});

const assistantEvent = (seq, text) => ({
  type: 'assistant/message',
  seq,
  time: seq,
  data: {
    message: {
      id: `a${seq}`,
      role: 'assistant',
      source: { kind: 'model', provider: 'p', model: 'm' },
      content: [{ type: 'text', text }],
    },
    stream: [],
  },
});

const bashEvent = (seq, command) => ({
  type: 'assistant/message',
  seq,
  time: seq,
  data: {
    message: {
      id: `a${seq}`,
      role: 'assistant',
      source: { kind: 'model', provider: 'p', model: 'm' },
      content: [{ type: 'tool-call', id: `c${seq}`, name: 'bash', arguments: JSON.stringify({ command }) }],
    },
    stream: [],
  },
});

const summarize = (events, options = {}) =>
  buildSummary({ blocks: filterNoise(normalizeEvents(events)), ...options });

const sectionOf = (text, title) => {
  const match = text.match(new RegExp(`\\[${title}\\]\\n([\\s\\S]*?)(?:\\n\\n|$)`));
  return match === null ? null : match[1];
};

/** A realistic first Summary produced from a first window. */
const firstSummary = () => {
  const events = [
    userEvent(1, 'please fix the login token refresh'),
    userEvent(2, 'second request about auth'),
    assistantEvent(3, 'On it.'),
    bashEvent(4, 'git commit -m "fix: refresh token"'),
    userEvent(5, 'and run the tests'),
  ];
  return summarize(events).text;
};

describe('parseSummary', () => {
  it('round-trips the sections it formatted', () => {
    const text = firstSummary();
    const parsed = parseSummary(text);
    assert.deepEqual(parsed.earlyRequests, [
      'please fix the login token refresh',
      'second request about auth',
      'and run the tests',
    ]);
    assert.match(parsed.commits[0], /^[0-9a-f]{7}: fix: refresh token$/);
    assert.ok(parsed.briefTranscript.length > 0);
  });

  it('strips the attribution trailer so it can never stack', () => {
    const text = firstSummary();
    assert.match(text, /\[dsh-vcc v\d+\]/);
    assert.equal(stripAttribution(text).includes('[dsh-vcc v'), false);
  });

  it('does not mistake a Brief line for a header section', () => {
    const { head, brief } = splitSummary(firstSummary());
    assert.match(head, /\[Early Session Requests\]/);
    assert.match(brief, /\[user\]/);
  });
});

describe('merging a second Compaction', () => {
  it('keeps the first Summary body instead of replacing it', () => {
    const previous = firstSummary();
    const second = summarize([userEvent(10, 'now handle the logout path')], { previousSummary: previous });
    assert.match(second.text, /please fix the login token refresh/);
    assert.match(second.text, /now handle the logout path/);
  });

  it('pins [Early Session Requests] to the original three, even after a merge', () => {
    const previous = firstSummary();
    const second = summarize([
      userEvent(10, 'a much later request one'),
      userEvent(11, 'a much later request two'),
      userEvent(12, 'a much later request three'),
    ], { previousSummary: previous });
    const early = sectionOf(second.text, 'Early Session Requests');
    assert.match(early, /please fix the login token refresh/);
    assert.doesNotMatch(early, /a much later request one/);
  });

  it('does not lose later requests from [User Messages] when a Summary exists', () => {
    const previous = firstSummary();
    const second = summarize([
      userEvent(10, 'a much later request one'),
      userEvent(11, 'a much later request two'),
    ], { previousSummary: previous });
    // The new window's first messages are ordinary messages, not early requests.
    assert.match(sectionOf(second.text, 'User Messages') ?? '', /a much later request one/);
  });

  it('unions files across compactions and drops a modified file from Created', () => {
    const previous = [
      '[Files And Changes]',
      '- Read: src/a.ts',
      '- Modified: src/b.ts',
      '',
      '---',
      '',
      '[user]',
      'old',
      '',
      '[dsh-vcc v1] 1 items summarized',
    ].join('\n');
    const merged = mergeSummaryData(previous, {
      earlyRequests: [],
      filesAndChanges: ['Read: src/a.ts', 'Created: src/c.ts'],
      commits: [],
      trackedCommands: [],
      userMessages: [],
      briefTranscript: '[user]\nnew',
    });
    const joined = merged.filesAndChanges.join('\n');
    assert.match(joined, /Read: .*src\/a\.ts/);
    assert.match(joined, /Modified: .*src\/b\.ts/);
    assert.match(joined, /Created: .*src\/c\.ts/);
  });

  it('dedupes a commit that appears in both Summaries', () => {
    const previous = ['[Commits]', '- abc1234: fix: same thing', '', '---', '', '[user]', 'x', ''].join('\n');
    const merged = mergeSummaryData(previous, {
      earlyRequests: [],
      filesAndChanges: [],
      commits: ['abc1234: fix: same thing'],
      trackedCommands: [],
      userMessages: [],
      briefTranscript: '',
    });
    assert.equal(merged.commits.length, 1);
  });

  it('keeps the newest commits only', () => {
    const previous = ['[Commits]', ...Array.from({ length: 6 }, (_, i) => `- aaa000${i}: older ${i}`), '', '---', '', '[user]', 'x', ''].join('\n');
    const merged = mergeSummaryData(previous, {
      earlyRequests: [],
      filesAndChanges: [],
      commits: Array.from({ length: 6 }, (_, i) => `bbb000${i}: newer ${i}`),
      trackedCommands: [],
      userMessages: [],
      briefTranscript: '',
    });
    assert.equal(merged.commits.length, 8);
    assert.ok(merged.commits.at(-1).includes('newer 5'));
  });

  it('rolls the Brief transcript forward instead of dropping the old one', () => {
    const previous = firstSummary();
    const second = summarize([userEvent(10, 'now handle the logout path')], { previousSummary: previous });
    const brief = splitSummary(second.text).brief;
    assert.match(brief, /\[user\]\nplease fix the login token refresh/);
    assert.ok(brief.indexOf('please fix the login token refresh') < brief.indexOf('now handle the logout path'));
  });

  it('refuses to nest a second attribution trailer', () => {
    const previous = firstSummary();
    const second = summarize([userEvent(10, 'one more request here')], { previousSummary: previous });
    assert.equal(second.text.match(/\[dsh-vcc v\d+\]/g).length, 1);
  });

  it('behaves like a first Compaction when there is no previous Summary', () => {
    const withNone = summarize([userEvent(1, 'only request here')], { previousSummary: undefined });
    const empty = summarize([userEvent(1, 'only request here')], { previousSummary: '' });
    assert.equal(withNone.text, empty.text);
  });
});
