import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { parseKeepAndPrompt, DEFAULT_KEEP_USER_TURNS } from '../lib/core/compact-args.js';

describe('parseKeepAndPrompt', () => {
  it('treats empty or blank input as "no explicit keep, no prompt"', () => {
    for (const raw of [undefined, '', ' ', '   ']) {
      assert.deepEqual(parseKeepAndPrompt(raw), {
        followUpPrompt: '',
        keepUserTurns: null,
        keepUserTurnsExplicit: false,
      });
    }
  });

  it('reads keep:N as DSH delivers it, with the verbatim leading space', () => {
    assert.deepEqual(parseKeepAndPrompt(' keep:3'), {
      followUpPrompt: '',
      keepUserTurns: 3,
      keepUserTurnsExplicit: true,
    });
  });

  it('reads the free-text prompt after keep:N', () => {
    assert.deepEqual(parseKeepAndPrompt(' keep:2 接着把测试补完'), {
      followUpPrompt: '接着把测试补完',
      keepUserTurns: 2,
      keepUserTurnsExplicit: true,
    });
  });

  it('reads keep:N written as the last token after the prompt', () => {
    assert.deepEqual(parseKeepAndPrompt(' finish the tests keep:4'), {
      followUpPrompt: 'finish the tests',
      keepUserTurns: 4,
      keepUserTurnsExplicit: true,
    });
  });

  it('treats keep:0 as explicit and meaningful (compact everything)', () => {
    assert.deepEqual(parseKeepAndPrompt('keep:0'), {
      followUpPrompt: '',
      keepUserTurns: 0,
      keepUserTurnsExplicit: true,
    });
  });

  it('keeps the whole input as the prompt when no keep token is present', () => {
    assert.deepEqual(parseKeepAndPrompt(' keep my wording exactly'), {
      followUpPrompt: 'keep my wording exactly',
      keepUserTurns: null,
      keepUserTurnsExplicit: false,
    });
  });

  it('does not treat a mid-sentence keep: as an argument', () => {
    const parsed = parseKeepAndPrompt(' explain what keep:3 means');
    assert.equal(parsed.keepUserTurnsExplicit, false);
    assert.equal(parsed.followUpPrompt, 'explain what keep:3 means');
  });

  it('ignores a trailing keep: without a number', () => {
    const parsed = parseKeepAndPrompt(' please keep:');
    assert.equal(parsed.keepUserTurnsExplicit, false);
  });

  it('defaults the KeepTail to one user turn', () => {
    assert.equal(DEFAULT_KEEP_USER_TURNS, 1);
  });
});
