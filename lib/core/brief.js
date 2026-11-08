/**
 * Brief transcript — the conversation in order, one line per item, with every
 * tool call shortened to a single `* name "target" (#N)` line.
 *
 * This is the segment that makes the Summary readable: it keeps the
 * narrative line of the session (who asked what, what the agent decided, what
 * it ran) instead of reducing the work to bare lists.
 *
 * Written from the spec + the shipping pi-vcc README's Summary shape;
 * pi-vcc's own `src/core/brief.ts` was not available for porting.
 */

import { clip, capBrief } from '../core/format.js';
import { extractPaths } from '../core/tool-args.js';

/** Longest single user/Brief line before it is clipped. */
const BRIEF_USER_CHARS = 300;

/** Assistant text longer than this keeps its head and tail with a marker. */
const BRIEF_ASSISTANT_CHARS = 600;

/** A tool call whose argument payload could not be parsed renders this. */
const UNPARSED_ARGS = '(unparsed arguments)';

/** Collapse whitespace to single spaces and clip, marking the cut. */
const oneLine = (text, limit) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= limit) return flat;
  return `${clip(flat, limit - 12).trimEnd()} (truncated)`;
};

/**
 * Keep the head and tail of a long multi-line text so both the opening
 * statement and the closing conclusion survive; mark the gap.
 */
const headTail = (text, limit) => {
  if (text.length <= limit) return text;
  const headChars = Math.ceil(limit * 0.6);
  const tailChars = Math.floor(limit * 0.4);
  const head = text.slice(0, headChars);
  const tail = text.slice(text.length - tailChars);
  return `${head.trimEnd()}\n...(middle truncated)...\n${tail.trimStart()}`;
};

/**
 * A `#N` reference, or nothing.
 *
 * Only a block whose `sourceIndex` is a real session `seq` may carry one: the
 * positional index used when normalizing a bare message list is not a
 * session-global number, so citing it would produce a reference Recall cannot
 * resolve. Failing closed here is the whole rule.
 */
const refSuffix = (block) =>
  (block.refKind === 'seq' && typeof block.sourceIndex === 'number' ? ` (#${block.sourceIndex})` : '');

/** One shortened line for a tool call. */
export const toolCallLine = (block) => {
  const name = block.name || 'tool';
  if (block.malformed === true) return `* ${name} ${UNPARSED_ARGS}`;
  const paths = extractPaths(block.args);
  if (paths.length > 0) {
    const [first, ...more] = paths;
    return `* ${name} "${first}"${more.length ? ` +${more.length}` : ''}`;
  }
  const args = block.args ?? {};
  if (typeof args.command === 'string' && args.command.trim() !== '') return `* ${name} "${oneLine(args.command, 120)}"`;
  if (typeof args.query === 'string' && args.query.trim() !== '') return `* ${name} "${oneLine(args.query, 120)}"`;
  return `* ${name}`;
};

/**
 * Sections in order. Adjacent sections of the same kind merge, so one
 * assistant turn (text, tool calls, more text) reads as one block.
 */
const appendSection = (sections, kind) => {
  const last = sections[sections.length - 1];
  if (last !== undefined && last.kind === kind) return last;
  const created = { kind, lines: [] };
  sections.push(created);
  return created;
};

const renderSection = (section) => `[${section.kind}]\n${section.lines.join('\n')}`;

/**
 * Source kinds that are pure boilerplate, repeated on every model step: DSH's
 * runtime-context snapshot. They are not part of the narrative and would
 * otherwise appear once per step. Other injected blocks (a relayed message, a
 * previous dsh-vcc Summary) stay, because dropping them loses real state.
 */
const BOILERPLATE_SOURCE_KINDS = new Set(['runtime-context']);

/** One line for a user-role block, labelled when it is not the user speaking. */
const userBlockLine = (block) => {
  if (BOILERPLATE_SOURCE_KINDS.has(block.sourceKind)) return '';
  const text = oneLine(block.text, BRIEF_USER_CHARS);
  if (text === '') return '';
  return block.injected === true ? `${text} [injected]` : text;
};

/**
 * Build the Brief transcript.
 *
 * @param {readonly object[]} blocks normalized, noise-filtered blocks
 * @returns {string} the transcript, or '' when nothing worth narrating remains
 */
export const buildBriefTranscript = (blocks) => {
  const sections = [];
  for (const block of blocks ?? []) {
    switch (block.kind) {
      case 'user': {
        // An `injected` user block is context, not the user speaking: a relayed
        // subagent message or a previous dsh-vcc Summary. It stays out of
        // [Early Session Requests]/[User Messages] (that is what `injected`
        // means) but keeps its place in the narrative, so a prior Summary
        // survives a later Compaction instead of silently vanishing.
        const text = userBlockLine(block);
        if (text === '') break;
        appendSection(sections, 'user').lines.push(`${text}${refSuffix(block)}`);
        break;
      }
      case 'bash': {
        const command = oneLine(block.command, 300);
        if (command === '') break;
        appendSection(sections, 'user').lines.push(`$ ${command}${refSuffix(block)}`);
        break;
      }
      case 'assistant': {
        const section = appendSection(sections, 'assistant');
        const text = headTail(block.text.trim(), BRIEF_ASSISTANT_CHARS);
        if (text === '') break;
        section.lines.push(`${text}${refSuffix(block)}`);
        break;
      }
      case 'tool_call': {
        appendSection(sections, 'assistant').lines.push(`${toolCallLine(block)}${refSuffix(block)}`);
        break;
      }
      case 'tool_result':
        // Hidden: the result body is recall material, not narrative.
        break;
      default:
        break;
    }
  }
  const rendered = sections
    .filter((section) => section.lines.length > 0)
    .map(renderSection)
    .join('\n\n');
  return rendered === '' ? '' : capBrief(rendered);
};
