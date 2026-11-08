import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildSummary } from '../lib/core/build-sections.js';
import { normalizeEvents } from '../lib/core/normalize.js';
import { filterNoise } from '../lib/core/filter-noise.js';
import { EARLY_REQUESTS_KEPT, USER_MESSAGES_KEPT } from '../lib/extract/user-messages.js';
import { USER_MESSAGE_CHARS } from '../lib/core/format.js';

/** One DSH `user/message` event; `sourceKind` other than 'user' marks it injected. */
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
    message: {
      id: `a${seq}`,
      role: 'assistant',
      source: { kind: 'model', provider: 'p', model: 'm' },
      content: [{ type: 'text', text }],
    },
    stream: [],
  },
});

const summarize = (events, options = {}) =>
  buildSummary({ blocks: filterNoise(normalizeEvents(events)), ...options });

/** Every user message of a long session, oldest first. */
const manyRequests = (count) =>
  Array.from({ length: count }, (_, index) => userEvent(index + 1, `request number ${index + 1} please`));

describe('Summary — Early Session Requests', () => {
  it('keeps the first three user messages, in their original order', () => {
    const summary = summarize(manyRequests(6));
    const match = summary.text.match(/\[Early Session Requests\]\n([\s\S]*?)\n\n/);
    assert.ok(match, 'the section is present');
    const lines = match[1].split('\n').map((line) => line.replace(/^- /, ''));
    assert.deepEqual(lines, ['request number 1 please', 'request number 2 please', 'request number 3 please']);
  });

  it('keeps fewer than three when the session only has that many', () => {
    const summary = summarize([userEvent(1, 'only request here')]);
    assert.match(summary.text, /\[Early Session Requests\]\n- only request here/);
  });

  it('never repeats an early request inside [User Messages]', () => {
    const summary = summarize(manyRequests(6));
    const early = summary.text.match(/\[Early Session Requests\]\n([\s\S]*?)\n\n/)[1];
    const later = summary.text.match(/\[User Messages\]\n([\s\S]*?)(?:\n\n|$)/)[1];
    for (const line of early.split('\n')) {
      assert.ok(!later.includes(line.replace(/^- /, '')), `${line} must not appear twice`);
    }
  });

  it('drops the section entirely when the previous Summary already holds it', () => {
    const summary = summarize(manyRequests(6), { hasEarlyRequests: true });
    assert.doesNotMatch(summary.text, /\[Early Session Requests\]/);
    assert.match(summary.text, /\[User Messages\]/);
  });

  it('lists at most three early requests no matter how many the session has', () => {
    assert.equal(EARLY_REQUESTS_KEPT, 3);
    const summary = summarize(manyRequests(20));
    const early = summary.text.match(/\[Early Session Requests\]\n([\s\S]*?)\n\n/)[1];
    assert.equal(early.split('\n').length, 3);
  });
});

describe('Summary — User Messages', () => {
  it('keeps the newest fifteen later messages, oldest first', () => {
    assert.equal(USER_MESSAGES_KEPT, 15);
    const summary = summarize(manyRequests(25));
    const later = summary.text.match(/\[User Messages\]\n([\s\S]*?)(?:\n\n|$)/)[1];
    const lines = later.split('\n').map((line) => line.replace(/^- /, ''));
    assert.equal(lines.length, 15);
    assert.equal(lines[0], 'request number 11 please');
    assert.equal(lines[14], 'request number 25 please');
  });

  it('renders one bullet per message and caps a long one', () => {
    const long = 'word '.repeat(Math.ceil((USER_MESSAGE_CHARS * 3) / 5));
    const summary = summarize([userEvent(1, long)]);
    const early = summary.text.match(/\[Early Session Requests\]\n([\s\S]*?)(?:\n\n|$)/)[1];
    // One bullet; the soft line-wrap folds the long text without adding bullets.
    assert.equal(early.split('\n').filter((line) => line.startsWith('- ')).length, 1);
    // The stored message is clipped to the cap before wrapping.
    const flattened = early.replace(/^- /, '').replace(/\n\s*/g, ' ').trimEnd();
    assert.ok(flattened.length <= USER_MESSAGE_CHARS + 2, `clipped, got ${flattened.length}`);
  });

  it('collapses multi-line messages onto a single line', () => {
    const summary = summarize([userEvent(1, 'first line\nsecond line\nthird line')]);
    const early = summary.text.match(/\[Early Session Requests\]\n([\s\S]*?)(?:\n\n|$)/)[1];
    assert.equal(early.split('\n').filter((line) => line.startsWith('- ')).length, 1);
    assert.match(early, /first line second line third line/);
  });

  it('moves a repeated message to the newest position instead of repeating it', () => {
    const summary = summarize([
      userEvent(1, 'first request please'),
      userEvent(2, 'second request please'),
      userEvent(3, 'third request please'),
      userEvent(4, 'run the tests please'),
      userEvent(5, 'something unrelated here'),
      userEvent(6, 'run the tests please'),
    ]);
    const later = summary.text.match(/\[User Messages\]\n([\s\S]*?)(?:\n\n|$)/)[1];
    assert.equal(later.match(/run the tests please/g).length, 1);
    assert.ok(later.trimEnd().endsWith('run the tests please'), 'the repeat is last');
  });

  it('leaves injected messages out of both sections', () => {
    const summary = summarize([
      userEvent(1, 'real request from the user'),
      userEvent(2, 'Current runtime context: workspace X', 'runtime-context'),
    ]);
    assert.doesNotMatch(summary.text, /Current runtime context/);
    assert.match(summary.text, /real request from the user/);
  });

  it('does not render the same message in both header sections', () => {
    const summary = summarize([userEvent(1, 'the only thing I asked for')]);
    const headers = summary.text.split('\n\n---\n\n')[0];
    assert.equal(headers.match(/the only thing I asked for/g).length, 1);
    assert.match(headers, /\[Early Session Requests\]\n- the only thing I asked for/);
    assert.doesNotMatch(headers, /\[User Messages\]/);
  });

  it('omits [User Messages] when there is nothing after the early requests', () => {
    const summary = summarize([
      userEvent(1, 'first request please'),
      userEvent(2, 'second request please'),
      userEvent(3, 'third request please'),
      assistantEvent(4, 'ok'),
    ]);
    assert.match(summary.text, /\[Early Session Requests\]/);
    assert.doesNotMatch(summary.text, /\[User Messages\]/);
  });

  // DSH has no user-authored shell event (no pi-style `bashExecution` role), so
  // a user-typed command is just a user message here and needs no `$ ` prefix.
  it('has no user-authored shell entry to render, because DSH models none', () => {
    const summary = summarize([userEvent(1, 'docker compose up please')]);
    assert.doesNotMatch(summary.text, /^\$ /m);
  });
});
