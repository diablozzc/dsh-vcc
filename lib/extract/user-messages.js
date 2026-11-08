/**
 * What the user actually asked for, one line per message.
 *
 * Ported from pi-vcc `src/extract/user-messages.ts` (MIT, (c) sting8k).
 * No wording is interpreted, so this works the same in every language.
 */

import { clip, USER_MESSAGE_CHARS } from '../core/format.js';

/** `[Early Session Requests]` keeps this many of the first messages. */
export const EARLY_REQUESTS_KEPT = 3;

/** `[User Messages]` keeps this many of the newest messages. */
export const USER_MESSAGES_KEPT = 15;

/** An expanded skill card's markup: not the user's words, but its name is worth keeping. */
const SKILL_BLOCK_RE = /<skill\b[^>]*\bname="([^"]*)"[^>]*>[\s\S]*?<\/skill>/g;

const segmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'word' })
  : null;

/** Words in any script: Intl.Segmenter splits CJK and Thai too. */
const wordCount = (text) => {
  if (segmenter === null) return text.split(/\s+/).filter(Boolean).length;
  let count = 0;
  for (const segment of segmenter.segment(text)) {
    if (/[\p{L}\p{N}]/u.test(segment.segment)) count += 1;
  }
  return count;
};

/**
 * The user's own words in a message, on one line. An expanded skill alone is
 * not the user's words: a skill with text behind it keeps that text tagged.
 * Text that opens with `<` was put there by a tool and is dropped, as are
 * one-word replies ("ok", "好的").
 */
const userLine = (text) => {
  const skills = [];
  const rest = text
    .replace(SKILL_BLOCK_RE, (_, name) => {
      if (name) skills.push(name);
      return ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
  if (rest.startsWith('<') || wordCount(rest) < 2) return '';
  return clip(skills.length > 0 ? `[skill: ${skills.join(', ')}] ${rest}` : rest, USER_MESSAGE_CHARS);
};

/**
 * The newest {@link USER_MESSAGES_KEPT} lines, oldest first. A repeated line
 * counts as new: it moves to the end.
 */
export const keepNewestUserMessages = (lines) => {
  const seq = [];
  for (const line of lines) {
    const at = seq.indexOf(line);
    if (at >= 0) seq.splice(at, 1);
    seq.push(line);
  }
  return seq.slice(-USER_MESSAGES_KEPT);
};

/**
 * What the user wrote, oldest first, verbatim and clipped. Blocks the user did
 * not write (`injected`) are left out.
 */
export const extractUserMessages = (blocks) => {
  const lines = [];
  for (const block of blocks ?? []) {
    if (block.kind !== 'user' || block.injected) continue;
    const line = userLine(block.text);
    if (line) lines.push(line);
  }
  return lines;
};
