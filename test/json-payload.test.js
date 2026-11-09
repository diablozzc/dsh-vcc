import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { jsonPayload } from '../lib/core/json-payload.js';

describe('jsonPayload', () => {
  it('drops undefined properties at every depth', () => {
    const payload = jsonPayload({
      kept: 'value',
      absent: undefined,
      nested: { kept: 1, absent: undefined, deeper: { absent: undefined } },
    });
    assert.deepEqual(payload, { kept: 'value', nested: { kept: 1, deeper: {} } });
    assert.equal(Object.hasOwn(payload.nested, 'absent'), false);
  });

  it('keeps values that mean something: null, 0, false and the empty string', () => {
    const payload = jsonPayload({ nil: null, zero: 0, off: false, empty: '' });
    assert.deepEqual(payload, { nil: null, zero: 0, off: false, empty: '' });
  });

  it('keeps arrays dense when an entry is undefined', () => {
    assert.deepEqual(jsonPayload(['a', undefined, 'c']), ['a', 'c']);
  });

  it('leaves exotic objects for the host to reject rather than reshaping them', () => {
    const map = new Map([['a', 1]]);
    const payload = jsonPayload({ map, kept: 'value' });
    assert.equal(payload.map, map);
    assert.equal(payload.kept, 'value');
  });

  it('does not mutate its input', () => {
    const input = { absent: undefined, nested: { absent: undefined } };
    jsonPayload(input);
    assert.equal(Object.hasOwn(input, 'absent'), true);
    assert.equal(Object.hasOwn(input.nested, 'absent'), true);
  });

  it('produces a payload equal to its own JSON round-trip', () => {
    const payload = jsonPayload({ a: [1, undefined, { b: undefined, c: 'd' }], e: undefined });
    assert.deepEqual(JSON.parse(JSON.stringify(payload)), payload);
  });

  it('terminates on a circular reference instead of recursing forever', () => {
    const node = { name: 'root' };
    node.self = node;
    const payload = jsonPayload({ node });
    assert.equal(payload.node.name, 'root');
  });
});
