import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildSummary } from '../lib/core/build-sections.js';
import { normalizeEvents, normalizeMessages } from '../lib/core/normalize.js';
import { filterNoise } from '../lib/core/filter-noise.js';
import { buildRefIndex, refsOf, resolveRef, danglingRefs, refsInText } from '../lib/core/refs.js';

const userEvent = (seq, text) => ({
  type: 'user/message',
  seq,
  time: seq,
  data: { id: `u${seq}`, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } },
});

const assistantEvent = (seq, text, toolCalls = []) => ({
  type: 'assistant/message',
  seq,
  time: seq,
  data: {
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

const blocksOf = (events) => filterNoise(normalizeEvents(events));
const summarize = (events, options = {}) => buildSummary({ blocks: blocksOf(events), ...options });

describe('reference index', () => {
  it('keys every surface event by its seq', () => {
    const events = [userEvent(41, 'a request here'), assistantEvent(42, 'done')];
    const index = buildRefIndex(events);
    assert.equal(index.size, 2);
    assert.equal(index.get(42).type, 'assistant/message');
  });

  it('resolves an emitted reference back to its event', () => {
    const events = [userEvent(41, 'a request here'), assistantEvent(42, 'done')];
    const index = buildRefIndex(events);
    assert.equal(resolveRef(index, 41).data.id, 'u41');
    assert.equal(resolveRef(index, 999), undefined);
  });

  it('lists only blocks whose index is a real session seq', () => {
    const blocks = blocksOf([userEvent(7, 'a request here')]);
    assert.deepEqual(refsOf(blocks), [7]);
  });

  it('never treats a positional index as a reference', () => {
    const blocks = normalizeMessages([{ role: 'user', content: [{ type: 'text', text: 'hi there' }], source: { kind: 'user' } }]);
    assert.deepEqual(refsOf(blocks), []);
  });

  it('finds the refs a Summary text mentions', () => {
    assert.deepEqual(refsInText('a (#7) then (#12) and again (#7)'), [7, 12, 7]);
  });
});

describe('dual evidence encoding', () => {
  it('carries the same refs in the prose and in details', () => {
    const events = [
      userEvent(41, 'reference me here'),
      assistantEvent(42, 'referenced.'),
    ];
    const summary = summarize(events);
    const inText = new Set(refsInText(summary.text));
    for (const ref of summary.details.refs) {
      assert.ok(inText.has(ref), `details ref #${ref} appears in the prose`);
    }
    assert.deepEqual(summary.details.refs, [41, 42]);
  });

  it('every emitted reference resolves against the session index', () => {
    const events = [
      userEvent(41, 'first request here'),
      assistantEvent(42, 'working'),
      userEvent(43, 'second request here'),
    ];
    const summary = summarize(events);
    const index = buildRefIndex(events);
    assert.deepEqual(danglingRefs(blocksOf(events), index), []);
    for (const ref of summary.details.refs) {
      assert.notEqual(resolveRef(index, ref), undefined);
    }
  });

  it('records the Summary version, section list and source count', () => {
    const summary = summarize([userEvent(1, 'do the thing now'), assistantEvent(2, 'Done.')]);
    assert.equal(summary.details.compactor, 'dsh-vcc');
    assert.equal(typeof summary.details.version, 'number');
    assert.ok(Array.isArray(summary.details.sections));
    assert.equal(summary.details.sourceMessageCount, 2);
  });

  it('flags whether a previous Summary was merged in', () => {
    const previous = summarize([userEvent(1, 'earlier request here')]).text;
    const fresh = summarize([userEvent(5, 'later request here')], { previousSummary: previous });
    assert.equal(fresh.details.previousSummaryUsed, true);
    assert.equal(summarize([userEvent(1, 'only request here')]).details.previousSummaryUsed, false);
  });

  it('emits no reference at all when the source index is positional', () => {
    const summary = buildSummary({
      blocks: filterNoise(normalizeMessages([
        { role: 'user', content: [{ type: 'text', text: 'a positional message' }], source: { kind: 'user' } },
      ])),
    });
    assert.deepEqual(summary.details.refs, []);
    assert.doesNotMatch(summary.text, /\(#\d+\)/);
  });

  it('omits a reference rather than inventing one for a block without an index', () => {
    const blocks = filterNoise(normalizeEvents([
      { type: 'user/message', seq: 3, data: { id: 'u3', role: 'user', content: [{ type: 'text', text: 'no seq here' }], source: { kind: 'user' } } },
    ])).map(({ sourceIndex, ...rest }) => rest);
    const summary = buildSummary({ blocks });
    assert.deepEqual(summary.details.refs, []);
    assert.doesNotMatch(summary.text, /\(#\d+\)/);
  });
});
