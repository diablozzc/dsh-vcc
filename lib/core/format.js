/**
 * Content shaping helpers shared by the sections and the Brief transcript:
 * clipping, wrapping, capping and the one-line rules.
 *
 * Portions ported from pi-vcc `src/core/format.ts`
 * (MIT, (c) sting8k).
 */

/** Characters kept when a single user message is reduced to one line. */
export const USER_MESSAGE_CHARS = 300;

/** Files listed per Files And Changes category; the newest are kept. */
export const FILES_PER_CATEGORY = 10;

/**
 * Join a categorized line's items (oldest first), keeping the newest `limit`
 * behind a leading "(+N earlier)". {@link stripCapMarker} is its inverse, used
 * when a merge re-reads the line.
 */
export const capItems = (items, limit, joinWith) => {
  if (items.length <= limit) return items.join(joinWith);
  return `(+${items.length - limit} earlier) ` + items.slice(-limit).join(joinWith);
};

/** Remove the overflow marker so it never merges back in as an item. */
export const stripCapMarker = (text) =>
  text.replace(/^\s*\(\+\d+ earlier\)\s*/, '').replace(/\s*\(\+\d+ (?:more|earlier)\)\s*$/, '');

/** A Brief transcript past this many lines drops its oldest lines. */
export const BRIEF_MAX_LINES = 120;

/** Soft width: a longer line is wrapped so the Summary stays readable. */
const SAFE_LINE_CHARS = 120;

/** Clip one string to `limit` characters, marking the cut. */
export const clip = (text, limit) =>
  text.length <= limit ? text : `${text.slice(0, Math.max(0, limit - 1)).trimEnd()}\u2026`;

const wrapLine = (line, maxChars) => {
  if (line.length <= maxChars) return [line];
  const indent = line.match(/^\s*(?:[-*]\s+|\d+\.\s+)?/)?.[0] ?? '';
  const continuationIndent = indent ? ' '.repeat(Math.min(indent.length, 8)) : '';
  const wrapped = [];
  let remaining = line;
  let prefix = '';
  while (prefix.length + remaining.length > maxChars) {
    const available = Math.max(20, maxChars - prefix.length);
    let splitAt = remaining.lastIndexOf(' ', available);
    if (splitAt < Math.floor(available * 0.5)) splitAt = available;
    wrapped.push(prefix + remaining.slice(0, splitAt).trimEnd());
    remaining = remaining.slice(splitAt).trimStart();
    prefix = continuationIndent;
  }
  if (remaining) wrapped.push(prefix + remaining);
  return wrapped;
};

/** Wrap over-long lines without changing their words. */
export const wrapLongLines = (text, maxChars = SAFE_LINE_CHARS) =>
  text.split('\n').flatMap((line) => wrapLine(line, maxChars)).join('\n');

/** Trim a Brief transcript to its newest `BRIEF_MAX_LINES` lines, keeping whole sections. */
export const capBrief = (text, maxLines = BRIEF_MAX_LINES) => {
  const lines = text.split('\n');
  if (lines.length <= maxLines) return text;
  const omitted = lines.length - maxLines;
  const kept = lines.slice(-maxLines);
  const firstHeader = kept.findIndex((line) => /^\[.+\]/.test(line));
  const clean = firstHeader > 0 ? kept.slice(firstHeader) : kept;
  return `...(${omitted} earlier lines omitted)\n\n${clean.join('\n')}`;
};
