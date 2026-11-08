/**
 * Merging a fresh Summary into the one this session already carries.
 *
 * A session compacted twice must not lose what the first Summary recorded. The
 * rules, ported from pi-vcc `src/core/summarize.ts` (MIT, (c) sting8k):
 *
 *  - `[Early Session Requests]` is pinned: the first Summary set it, later ones
 *    only carry it forward.
 *  - categorized sections (`Files And Changes`, `Tracked Commands`) union their
 *    items per category; a re-touched item moves to the tail so the cap keeps
 *    what is being worked on rather than what was first seen.
 *  - `[Commits]` dedupes by subject and keeps the newest 8.
 *  - `[User Messages]` keeps the newest 15 across both.
 *  - the Brief transcript concatenates, and the whole thing is capped so it
 *    cannot grow without bound.
 */

import {
  capItems,
  stripCapMarker,
  wrapLongLines,
  FILES_PER_CATEGORY,
  USER_MESSAGE_CHARS,
  BRIEF_MAX_LINES,
} from './format.js';
import { keepNewestUserMessages, USER_MESSAGES_KEPT } from '../extract/user-messages.js';
import { COMMAND_SEPARATOR, COMMANDS_PER_NAME } from './tracked-commands.js';

/** Separates the header sections from the Brief transcript. */
export const SUMMARY_SEPARATOR = '\n\n---\n\n';

/** Section titles, in their fixed order. */
export const SECTION_TITLES = Object.freeze([
  'Early Session Requests',
  'Files And Changes',
  'Commits',
  'Tracked Commands',
  'User Messages',
]);

/** The attribution line our Summary ends with, e.g. `[dsh-vcc v1] …`. */
const ATTRIBUTION_RE = /^\[dsh-vcc v\d+\][^\n]*$/gm;

/** A header line: `[Title Case]` alone, so `[user]` in the Brief never matches. */
const HEADER_RE = /^\[[A-Z][^\]\n]*\]$/;

/** Commits kept in the section. */
const COMMITS_CAP = 8;

/** `- <hash>: <subject>` */
const COMMIT_LINE_RE = /^- [0-9a-f]{7,12}: /;

/** Strip the attribution trailer so a merge never stacks it. */
export const stripAttribution = (text) => String(text ?? '').replace(ATTRIBUTION_RE, '').trimEnd();

/**
 * Split a Summary into its header area and its Brief transcript.
 * A text that does not open with a header line is all Brief.
 */
export const splitSummary = (text) => {
  const body = stripAttribution(text);
  if (body === '') return { head: '', brief: '' };
  if (!HEADER_RE.test(body.split('\n', 1)[0])) return { head: '', brief: body.trim() };
  const index = body.indexOf(SUMMARY_SEPARATOR);
  if (index < 0) {
    // No Brief: the attribution may have left a trailing rule behind.
    return { head: body.replace(/\n+---\s*$/, '').trim(), brief: '' };
  }
  return { head: body.slice(0, index).trim(), brief: body.slice(index + SUMMARY_SEPARATOR.length).trim() };
};

/** One titled section's body lines, or [] when absent. */
export const sectionLines = (text, title) => {
  const lines = splitSummary(text).head.split('\n');
  const start = lines.indexOf(`[${title}]`);
  if (start < 0) return [];
  const out = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() === '') break;
    if (line.startsWith('- ')) out.push(line);
    else if (out.length > 0) out[out.length - 1] += ` ${line.trim()}`; // rejoin a wrapped item
  }
  return out;
};

/** The Brief transcript, unwrapped and un-attributed. */
export const briefOf = (text) => splitSummary(text).brief;

/**
 * Parse a Summary back into the section data it was formatted from.
 * @returns {{ earlyRequests: string[], filesAndChanges: string[], commits: string[],
 *   trackedCommands: string[], userMessages: string[], briefTranscript: string }}
 */
export const parseSummary = (text) => {
  const strip = (line) => line.slice(2).trim();
  return {
    earlyRequests: sectionLines(text, 'Early Session Requests').map(strip),
    filesAndChanges: sectionLines(text, 'Files And Changes').map(strip),
    commits: sectionLines(text, 'Commits').map(strip),
    trackedCommands: sectionLines(text, 'Tracked Commands').map(strip),
    userMessages: sectionLines(text, 'User Messages').map(strip),
    briefTranscript: briefOf(text),
  };
};

/** Split `Category: a, b, c` into its name and items. */
const parseCategoryLine = (line, splitOn) => {
  const match = /^([^:]+):\s*(.*)$/.exec(line);
  if (match === null) return null;
  const items = stripCapMarker(match[2])
    .split(splitOn)
    .map((item) => item.trim())
    .filter((item) => item !== '');
  return { name: match[1].trim(), items };
};

/**
 * Union categorized lines across two Summaries.
 * A re-touched item moves to the tail when `touchOnDup`, so the cap keeps the
 * most recently used items.
 */
const mergeCategorized = (categories, prevLines, freshLines, splitOn, touchOnDup) => {
  const merged = new Map(categories.map((name) => [name, new Set()]));
  for (const lines of [prevLines, freshLines]) {
    for (const line of lines) {
      const parsed = parseCategoryLine(line, splitOn);
      if (parsed === null) continue;
      if (!merged.has(parsed.name)) merged.set(parsed.name, new Set());
      const set = merged.get(parsed.name);
      for (const item of parsed.items) {
        if (touchOnDup && set.has(item)) set.delete(item);
        set.add(item);
      }
    }
  }
  return merged;
};

const renderCategorized = (merged, joinWith, limit, order) => {
  const names = [...new Set([...order, ...merged.keys()])];
  const lines = [];
  for (const name of names) {
    const set = merged.get(name);
    if (set === undefined || set.size === 0) continue;
    lines.push(`${name}: ${capItems([...set], limit, joinWith)}`);
  }
  return lines;
};

/** A hashless commit line is the same commit as a hashed one with the same subject. */
const bareCommit = (line) => line.replace(COMMIT_LINE_RE, '');

const mergeCommits = (prev, fresh) => {
  const out = [];
  for (const line of [...prev, ...fresh]) {
    const bare = bareCommit(line);
    const hashed = COMMIT_LINE_RE.test(line);
    if (hashed) {
      const hashlessAt = out.findIndex((existing) => existing === bare);
      if (hashlessAt >= 0) out[hashlessAt] = line;
      else if (!out.includes(line)) out.push(line);
    } else if (!out.some((existing) => bareCommit(existing) === bare)) {
      out.push(line);
    }
  }
  return out;
};

/** Cap the Brief to a line budget, keeping whole sections. */
const capBriefToLines = (text, maxLines) => {
  if (text === '' || maxLines <= 0) return '';
  const lines = text.split('\n');
  if (lines.length <= maxLines) return text;
  const kept = lines.slice(-maxLines);
  const firstHeader = kept.findIndex((line) => /^\[.+\]/.test(line));
  const clean = firstHeader > 0 ? kept.slice(firstHeader) : kept;
  const omitted = lines.length - clean.length;
  return `...(${omitted} earlier lines omitted)\n\n${clean.join('\n')}`;
};

/**
 * Merge a fresh Summary's section data into the previous Summary's text.
 *
 * @param {string} previousSummary the Summary this session already carries
 * @param {object} fresh the freshly built section data
 * @returns {object} merged section data, same shape as `fresh`
 */
export const mergeSummaryData = (previousSummary, fresh) => {
  const previous = parseSummary(previousSummary);
  if (previous.briefTranscript === '' && previous.userMessages.length === 0 && previous.filesAndChanges.length === 0
    && previous.commits.length === 0 && previous.trackedCommands.length === 0 && previous.earlyRequests.length === 0) {
    return fresh;
  }

  const fileCategories = ['Modified', 'Created', 'Read'];
  const mergedFiles = mergeCategorized(fileCategories, previous.filesAndChanges, fresh.filesAndChanges ?? [], ',', true);
  // A path that was modified is not also reported as created.
  for (const path of mergedFiles.get('Modified') ?? []) mergedFiles.get('Created')?.delete(path);

  const mergedTracked = mergeCategorized([], previous.trackedCommands, fresh.trackedCommands ?? [], COMMAND_SEPARATOR, true);

  const previousBrief = previous.briefTranscript;
  const freshBrief = fresh.briefTranscript ?? '';
  const freshLines = freshBrief === '' ? 0 : freshBrief.split('\n').length;
  const previousTail = capBriefToLines(previousBrief, Math.max(0, BRIEF_MAX_LINES - freshLines));
  const briefTranscript = previousTail === '' ? freshBrief : `${previousTail}${freshBrief === '' ? '' : `\n\n${freshBrief}`}`;

  return {
    // Pinned: the first Summary set the early requests.
    earlyRequests: previous.earlyRequests.length > 0 ? previous.earlyRequests : (fresh.earlyRequests ?? []),
    filesAndChanges: renderCategorized(mergedFiles, ', ', FILES_PER_CATEGORY, fileCategories),
    commits: mergeCommits(previous.commits, fresh.commits ?? []).slice(-COMMITS_CAP),
    trackedCommands: renderCategorized(mergedTracked, COMMAND_SEPARATOR, COMMANDS_PER_NAME, []),
    userMessages: keepNewestUserMessages([...previous.userMessages, ...(fresh.userMessages ?? [])]),
    briefTranscript: capBriefLines(briefTranscript),
  };
};

/** Final cap: a merged Brief still may not exceed the line budget. */
const capBriefLines = (text) => {
  const capped = capBriefToLines(text, BRIEF_MAX_LINES);
  return capped;
};

export { USER_MESSAGE_CHARS, USER_MESSAGES_KEPT, wrapLongLines };
