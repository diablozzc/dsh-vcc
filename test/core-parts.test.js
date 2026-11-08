import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { filterNoise } from '../lib/core/filter-noise.js';
import { normalize, normalizeEvents } from '../lib/core/normalize.js';
import {
  calibrateCharsPerToken,
  DEFAULT_CHARS_PER_TOKEN,
  estimateMessageContentChars,
  estimateTokensFromChars,
  MAX_CHARS_PER_TOKEN,
  MIN_CHARS_PER_TOKEN,
} from '../lib/core/token-estimate.js';
import { extractUserMessages, keepNewestUserMessages, EARLY_REQUESTS_KEPT, USER_MESSAGES_KEPT } from '../lib/extract/user-messages.js';

describe('normalize', () => {
  it('reads DSH events and parses tool-call arguments from their JSON string', () => {
    const blocks = normalize([
      {
        type: 'assistant/message',
        seq: 5,
        time: 5,
        data: {
          turn: 1,
          step: 1,
          stream: [],
          message: {
            id: 'a5',
            role: 'assistant',
            source: { kind: 'model', provider: 'p', model: 'm' },
            content: [{ type: 'tool-call', id: 'c1', name: 'read', arguments: '{"file_path":"b.ts"}' }],
          },
        },
      },
    ]);
    assert.deepEqual(blocks.map((block) => block.kind), ['tool_call']);
    assert.deepEqual(blocks[0].args, { file_path: 'b.ts' });
    assert.equal(blocks[0].sourceIndex, 5);
  });

  it('keeps an unparsable call as a marked block rather than dropping it', () => {
    const blocks = normalizeEvents([
      {
        type: 'assistant/message',
        seq: 6,
        time: 6,
        data: {
          message: {
            id: 'a6',
            role: 'assistant',
            source: { kind: 'model', provider: 'p', model: 'm' },
            content: [{ type: 'tool-call', id: 'c2', name: 'edit', arguments: '{oops' }],
          },
          stream: [],
        },
      },
    ]);
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].kind, 'tool_call');
    assert.equal(blocks[0].malformed, true);
    assert.equal(blocks[0].argsRaw, '{oops');
  });

  it('reads plain messages too, with positional references', () => {
    const blocks = normalize([
      { role: 'user', content: [{ type: 'text', text: 'do it' }], source: { kind: 'user' } },
      { role: 'assistant', content: [{ type: 'text', text: 'ok' }], source: { kind: 'model', provider: 'p', model: 'm' } },
    ]);
    assert.deepEqual(blocks.map((block) => block.kind), ['user', 'assistant']);
    assert.equal(blocks[0].sourceIndex, 0);
    assert.equal(blocks[1].sourceIndex, 1);
  });

  it('marks a user message the user did not write as injected', () => {
    const [block] = normalizeEvents([
      {
        type: 'user/message',
        seq: 9,
        time: 9,
        data: { id: 'u9', role: 'user', content: [{ type: 'text', text: 'relayed' }], source: { kind: 'agent-message' } },
      },
    ]);
    assert.equal(block.injected, true);
    assert.equal(block.sourceKind, 'agent-message');
  });
});

describe('filterNoise', () => {
  it('drops noise tool calls and their results', () => {
    const blocks = [
      { kind: 'tool_call', name: 'TodoWrite', args: {} },
      { kind: 'tool_result', name: 'TodoWrite', text: 'ok' },
      { kind: 'tool_call', name: 'read', args: { path: 'a.ts' } },
    ];
    const kept = filterNoise(blocks);
    assert.deepEqual(kept.map((block) => block.name), ['read']);
  });

  it('drops continuation boilerplate and non-user wrappers', () => {
    const blocks = [
      { kind: 'user', text: 'Continue from where you left off.' },
      { kind: 'user', text: '<system-reminder>be careful</system-reminder>' },
      { kind: 'user', text: '<system-reminder>x</system-reminder> real request' },
    ];
    const kept = filterNoise(blocks);
    assert.equal(kept.length, 1);
    assert.equal(kept[0].text, 'real request');
  });

  it('preserves the injected marker while cleaning text', () => {
    const kept = filterNoise([{ kind: 'user', text: 'context <ide_opened_file>a.ts</ide_opened_file> body', injected: true }]);
    assert.equal(kept.length, 1);
    assert.equal(kept[0].injected, true);
    assert.doesNotMatch(kept[0].text, /ide_opened_file/);
  });
});

describe('token-estimate', () => {
  it('falls back to the heuristic without usable usage numbers', () => {
    assert.deepEqual(calibrateCharsPerToken(1000, 0), { mode: 'heuristic', charsPerToken: DEFAULT_CHARS_PER_TOKEN });
    assert.deepEqual(calibrateCharsPerToken(0, 100), { mode: 'heuristic', charsPerToken: DEFAULT_CHARS_PER_TOKEN });
  });

  it('calibrates from real numbers and clamps absurd ratios', () => {
    assert.equal(calibrateCharsPerToken(4000, 1000).charsPerToken, 4);
    assert.equal(calibrateCharsPerToken(1000, 1000).charsPerToken, MIN_CHARS_PER_TOKEN);
    assert.equal(calibrateCharsPerToken(100000, 1000).charsPerToken, MAX_CHARS_PER_TOKEN);
  });

  it('counts text, reasoning, tool arguments and images', () => {
    const chars = estimateMessageContentChars([
      { type: 'text', text: 'abcd' },
      { type: 'reasoning', text: 'ef' },
      { type: 'tool-call', name: 'read', arguments: '{}' },
      { type: 'image', attachment: {} },
    ]);
    assert.equal(chars, 4 + 2 + 'read'.length + 2 + 4800);
  });

  it('estimates whole tokens by ceiling', () => {
    assert.equal(estimateTokensFromChars(0), 0);
    assert.equal(estimateTokensFromChars(4), 1);
    assert.equal(estimateTokensFromChars(5), 2);
    assert.equal(estimateTokensFromChars(5, 2), 3);
  });
});

describe('user message extraction', () => {
  it('keeps constants aligned with the spec', () => {
    assert.equal(EARLY_REQUESTS_KEPT, 3);
    assert.equal(USER_MESSAGES_KEPT, 15);
  });

  it('skips injected blocks and one-word replies', () => {
    const lines = extractUserMessages([
      { kind: 'user', text: 'fix the auth bug' },
      { kind: 'user', text: 'ok' },
      { kind: 'user', text: 'relayed note', injected: true },
      { kind: 'assistant', text: 'not a user message' },
    ]);
    assert.deepEqual(lines, ['fix the auth bug']);
  });

  it('clips to 300 characters and flattens whitespace', () => {
    const long = `${'word '.repeat(120)}end`;
    const [line] = extractUserMessages([{ kind: 'user', text: long }]);
    assert.ok(line.length <= 300);
    assert.match(line, /\u2026/);
  });

  it('names an expanded skill instead of dumping its body', () => {
    const [line] = extractUserMessages([
      { kind: 'user', text: '<skill name="tdd" location="x">steps</skill>\n\nwrite the\n  failing test first' },
    ]);
    assert.equal(line, '[skill: tdd] write the failing test first');
  });

  it('keeps the newest 15 and moves a repeated line to the end', () => {
    const lines = Array.from({ length: 20 }, (_, index) => `step ${index}`);
    const kept = keepNewestUserMessages([...lines, 'step 5']);
    assert.equal(kept.length, 15);
    assert.equal(kept.at(-1), 'step 5');
    assert.equal(kept.at(-2), 'step 19');
  });
});
