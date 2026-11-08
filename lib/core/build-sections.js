/**
 * The six-section Summary: assemble the sections in their fixed order and
 * format them, omitting any section that has nothing to say.
 *
 * Section order (GLOSSARY, "Summary"):
 *   1. Early Session Requests
 *   2. Files And Changes
 *   3. Commits
 *   4. Tracked Commands
 *   5. User Messages
 *   6. Brief transcript
 *
 * Filled so far: [Early Session Requests], [User Messages] and the Brief
 * transcript. The remaining three sections are still produced as empty arrays;
 * later tickets fill them so the Summary shape never changes in between.
 */

import { buildBriefTranscript } from './brief.js';
import { wrapLongLines } from './format.js';
import { formatFileActivity } from './format-files.js';
import { extractCommits, formatCommits } from './extract-commits.js';
import { extractTrackedCommands, formatTrackedCommands } from './tracked-commands.js';
import { mergeSummaryData, parseSummary } from './merge-summary.js';
import { refsOf } from './refs.js';
import {
  EARLY_REQUESTS_KEPT,
  extractUserMessages,
  keepNewestUserMessages,
} from '../extract/user-messages.js';

/** Machine-readable attribution: distinguishes our Summary from DSH's built-in one. */
export const COMPACTOR = 'dsh-vcc';

/** Summary format version; bump when the section shape changes. */
export const SUMMARY_VERSION = 1;

/** Separates the header sections from the Brief transcript. */
export const SUMMARY_SEPARATOR = '\n\n---\n\n';

/** Marks the Summary's attribution line; lowercase so it never reads as a section header. */
const ATTRIBUTION_PREFIX = `[${COMPACTOR} v${SUMMARY_VERSION}]`;

const section = (title, items) => {
  if (items.length === 0) return '';
  return `[${title}]\n${items.map((item) => `- ${item}`).join('\n')}`;
};

/** The attribution/trailer paragraph that makes a Summary attributable. */
export const attributionLine = (meta = {}) => {
  const parts = [];
  if (typeof meta.itemsSummarized === 'number') parts.push(`${meta.itemsSummarized} items summarized`);
  if (typeof meta.keptUserTurns === 'number' && typeof meta.totalUserTurns === 'number') {
    parts.push(`KeepTail ${meta.keptUserTurns}/${meta.totalUserTurns} turns`);
  }
  if (typeof meta.tokensBefore === 'number') parts.push(`~${meta.tokensBefore} tok before`);
  if (meta.fallbackToAll === true) parts.push('compacted all (no safe cut)');
  return `${ATTRIBUTION_PREFIX} ${parts.join(' · ')}`;
};

/**
 * @param {object} data
 * @param {readonly string[]} data.earlyRequests
 * @param {readonly string[]} data.filesAndChanges
 * @param {readonly string[]} data.commits
 * @param {readonly string[]} data.trackedCommands
 * @param {readonly string[]} data.userMessages
 * @param {string} data.briefTranscript
 * @returns {string} the Summary text, or '' when every section is empty
 */
export const formatSummary = (data) => {
  const headerSections = [
    section('Early Session Requests', data.earlyRequests ?? []),
    section('Files And Changes', data.filesAndChanges ?? []),
    section('Commits', data.commits ?? []),
    section('Tracked Commands', data.trackedCommands ?? []),
    section('User Messages', data.userMessages ?? []),
  ].filter(Boolean);

  const parts = [];
  if (headerSections.length > 0) parts.push(headerSections.join('\n\n'));
  if (data.briefTranscript) parts.push(data.briefTranscript);
  if (parts.length === 0) return '';
  return wrapLongLines(parts.join(SUMMARY_SEPARATOR));
};

/**
 * Assemble the sections from normalized blocks.
 *
 * @param {object} input
 * @param {readonly object[]} input.blocks  normalized, noise-filtered blocks
 * @param {object} [input.meta]  KeepTail/token facts, used for the attribution line
 * @param {boolean} [input.hasEarlyRequests]  the previous Summary already holds
 *   the early requests, so this compaction's first messages are ordinary ones
 * @param {readonly string[]} [input.trackedCommands]  command names whose recent
 *   runs belong in [Tracked Commands]; empty turns the section off
 * @param {string} [input.previousSummary]  the Summary this session already
 *   carries; when given, the new sections are merged into it
 * @returns {{ text: string, sections: string[], details: object }}
 */
export const buildSummary = ({
  blocks,
  meta = {},
  hasEarlyRequests = false,
  trackedCommands = [],
  previousSummary,
}) => {
  const messages = extractUserMessages(blocks);
  // A previous Summary owns the early requests, so this window's first messages
  // are ordinary ones and must stay in [User Messages] instead of being pinned.
  const previous = typeof previousSummary === 'string' && previousSummary !== ''
    ? parseSummary(previousSummary)
    : null;
  const carriesEarlyRequests = hasEarlyRequests === true || (previous !== null && previous.earlyRequests.length > 0);

  const earlyRequests = carriesEarlyRequests ? [] : messages.slice(0, EARLY_REQUESTS_KEPT);
  const userMessages = keepNewestUserMessages(messages.slice(earlyRequests.length));

  const fresh = {
    earlyRequests,
    filesAndChanges: formatFileActivity(blocks),
    commits: formatCommits(extractCommits(blocks)),
    trackedCommands: formatTrackedCommands(extractTrackedCommands(blocks, trackedCommands)),
    userMessages,
    briefTranscript: buildBriefTranscript(blocks),
  };
  const data = previous === null ? fresh : mergeSummaryData(previousSummary, fresh);
  const body = formatSummary(data);
  // The refs are taken from the SAME blocks the prose was rendered from, so the
  // `#N` values in the text and the `details.refs` list cannot diverge.
  const refs = refsOf(blocks);
  const previousSummaryUsed = previous !== null;
  if (body === '') {
    return {
      text: '',
      sections: [],
      details: {
        compactor: COMPACTOR,
        version: SUMMARY_VERSION,
        sections: [],
        sourceMessageCount: (blocks ?? []).length,
        refs,
        previousSummaryUsed,
      },
    };
  }

  const sections = [];
  if (data.earlyRequests.length > 0) sections.push('Early Session Requests');
  if (data.filesAndChanges.length > 0) sections.push('Files And Changes');
  if (data.commits.length > 0) sections.push('Commits');
  if (data.trackedCommands.length > 0) sections.push('Tracked Commands');
  if (data.userMessages.length > 0) sections.push('User Messages');
  if (data.briefTranscript !== '') sections.push('Brief transcript');

  return {
    text: `${body}${SUMMARY_SEPARATOR}${attributionLine(meta)}`,
    sections,
    details: {
      compactor: COMPACTOR,
      version: SUMMARY_VERSION,
      sections,
      sourceMessageCount: (blocks ?? []).length,
      refs,
      previousSummaryUsed,
    },
  };
};
