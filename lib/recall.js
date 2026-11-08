/**
 * Running a parsed recall request against a session.
 *
 * The only impure part of recall: it picks the event list the request's scope
 * names and hands the rest to the pure formatter.
 */

import { ACTION, parseRecallRequest } from './core/recall-request.js';
import {
  buildEntries,
  capOutput,
  formatExpand,
  formatRange,
  formatSearch,
  formatTouched,
  searchEntries,
  touchedFiles,
} from './core/recall.js';

/** The entries a scope can see: the visible surface, or the whole session log. */
export const entriesForScope = (session, scope) => {
  const surface = session?.surface?.nodes ?? [];
  const visible = [];
  for (const seq of surface) {
    const event = typeof session.eventAt === 'function' ? session.eventAt(seq) : undefined;
    if (event !== undefined) visible.push(event);
  }
  if (scope !== 'all') return buildEntries(visible);
  // Everything this session ever appended, shadowed ranges included.
  const own = typeof session.ownEvents === 'function' ? session.ownEvents() : visible;
  return buildEntries(Array.isArray(own) && own.length > 0 ? own : visible);
};

/** The entry a `#N` names in the requested scope, falling back to the whole log. */
const findEntry = (session, index, scope) => {
  const scoped = entriesForScope(session, scope).find((entry) => entry.index === index);
  if (scoped !== undefined) return { entry: scoped, offPath: false };
  const wide = entriesForScope(session, 'all').find((entry) => entry.index === index);
  return wide === undefined ? undefined : { entry: wide, offPath: true };
};

/**
 * Execute one recall request.
 * @param {object} session DSH session
 * @param {object} rawRequest tool arguments or parsed command parameters
 * @returns {string} the text to show / hand the model
 */
export const runRecall = (session, rawRequest) => {
  const parsed = parseRecallRequest(rawRequest);
  if (parsed.ok !== true) return parsed.text;
  return runParsedRecall(session, parsed);
};

/**
 * Execute an already-parsed recall request.
 * @param {object} session DSH session
 * @param {object} parsed output of `parseRecallRequest` / `parseRecallCommandLine`
 * @returns {string}
 */
export const runParsedRecall = (session, parsed) => {
  const { action, page, scope } = parsed;
  const entries = entriesForScope(session, scope);
  const body = (() => {
    switch (action.kind) {
      case ACTION.query: {
        const { hits, mode } = searchEntries(entries, action.query);
        return formatSearch(hits, { query: action.query, page, scope, mode });
      }
      case ACTION.range: {
        const inRange = entries.filter((entry) => entry.index >= action.from && entry.index <= action.to);
        if (inRange.length === 0 && scope !== 'all') {
          // Nothing on the visible path: answer from the whole log and say so.
          const wide = entriesForScope(session, 'all');
          const wideRange = wide.filter((entry) => entry.index >= action.from && entry.index <= action.to);
          if (wideRange.length > 0) {
            return `Nothing on the current conversation path; showing edited or retried branches (scope:'all').\n\n`
              + formatRange(wideRange, { from: action.from, to: action.to, page, scope: 'all' });
          }
        }
        return formatRange(inRange, { from: action.from, to: action.to, page, scope });
      }
      case ACTION.expand: {
        const found = [];
        const missing = [];
        for (const index of action.indices) {
          const hit = findEntry(session, index, scope);
          if (hit === undefined) missing.push(index);
          else found.push(hit);
        }
        if (missing.length > 0) {
          return `Cannot expand indices outside session history: ${missing.join(', ')}`;
        }
        const offPath = found.filter((hit) => hit.offPath).map((hit) => `#${hit.entry.index}`);
        const note = offPath.length > 0
          ? `${offPath.join(', ')} ${offPath.length === 1 ? 'is' : 'are'} not on the current conversation path (edited or retried branch).\n\n`
          : '';
        return note + formatExpand(found.map((hit) => hit.entry), { requested: action.indices, scope });
      }
      case ACTION.touched:
        return formatTouched(touchedFiles(entries), { page });
      case ACTION.drill: {
        const hit = findEntry(session, action.index, scope);
        if (hit === undefined) return `No entry #${action.index} in session history.`;
        return drillEntry(hit.entry, action);
      }
      default:
        return 'vcc_recall: unsupported request.';
    }
  })();

  return capOutput(parsed.note + body);
};

/**
 * `#N:path` — the file content carried by one entry.
 *
 * The path is matched against the entry's recorded file arguments: a suffix
 * match is accepted so `#12:auth.ts` finds `/repo/src/auth.ts` without the
 * caller having to reproduce the full path.
 */
export const drillEntry = (entry, { path, offset, limit }) => {
  const candidates = entry.files ?? [];
  const wanted = path.replace(/\\/g, '/').toLowerCase();
  const match = candidates.find((candidate) => {
    const normalized = candidate.replace(/\\/g, '/').toLowerCase();
    return normalized === wanted || normalized.endsWith(`/${wanted}`) || normalized.endsWith(wanted);
  });
  if (match === undefined) {
    return candidates.length === 0
      ? `#${entry.index} named no file.`
      : `#${entry.index} does not name "${path}". It named: ${candidates.join(', ')}`;
  }
  const body = entry.text;
  if (offset === undefined) return `#${entry.index} ${match}\n\n${body}`;
  const lines = body.split('\n');
  const start = Math.max(0, offset - 1);
  const end = limit === undefined ? lines.length : start + limit;
  return `#${entry.index} ${match} lines ${start + 1}-${Math.min(end, lines.length)} of ${lines.length}\n\n`
    + lines.slice(start, end).join('\n');
};
