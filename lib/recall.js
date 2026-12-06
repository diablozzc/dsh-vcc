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
 * Sequence numbers a Compaction deliberately took off the visible surface:
 * every range a Summary replaced, plus every seq a Summary records as covered.
 * Entries off the path inside these were "replaced by a Compaction"; the rest
 * are edited or retried branches. A replaced range can run backwards (a merge
 * replacing an older Summary), so min..max is the range either way.
 * @param {object} session DSH session
 * @returns {Set<number>}
 */
export const compactionShadowedSeqs = (session) => {
  const own = typeof session?.ownEvents === 'function' ? session.ownEvents() : [];
  const shadowed = new Set();
  for (const event of Array.isArray(own) ? own : []) {
    const op = event?.surfaceOp ?? event?.data?.surfaceOp;
    if (op?.op === 'replace') {
      const start = Number(op.startSeq);
      const end = Number(op.endSeq);
      if (Number.isFinite(start) && Number.isFinite(end)) {
        for (let seq = Math.min(start, end); seq <= Math.max(start, end); seq += 1) shadowed.add(seq);
      }
    }
    const covered = event?.sourceEventSeqs ?? event?.data?.sourceEventSeqs;
    if (Array.isArray(covered)) {
      for (const seq of covered) {
        const value = Number(seq);
        if (Number.isFinite(value)) shadowed.add(value);
      }
    }
  }
  return shadowed;
};

/**
 * Why a set of off-path entries is off-path, for the note Recall prints:
 * Compaction-shadowed entries and edited/retried branches are told apart, so
 * the reader is not sent looking for a branch that was never there.
 * @param {{ index: number }[]} entries off-path entries
 * @param {Set<number>} shadowed output of `compactionShadowedSeqs`
 */
const offPathReason = (entries, shadowed) => {
  let replaced = 0;
  for (const entry of entries) if (shadowed.has(entry.index)) replaced += 1;
  if (replaced === entries.length) return 'entries a Compaction replaced';
  if (replaced === 0) return 'entries from edited or retried branches';
  return 'entries a Compaction replaced and entries from edited or retried branches';
};

const idsOf = (entries) => entries.map((entry) => `#${entry.index}`).join(', ');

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
        if (hits.length === 0 && scope !== 'all') {
          // Nothing visible matched: answer from the whole log and say why.
          // Scoped entries are a subset of wide ones, so a scoped miss makes
          // every wide hit off-path by construction.
          const wide = entriesForScope(session, 'all');
          const wideSearch = searchEntries(wide, action.query);
          if (wideSearch.hits.length > 0) {
            const reason = offPathReason(wideSearch.hits.map((hit) => hit.entry), compactionShadowedSeqs(session));
            return `Nothing on the current conversation path; showing ${reason} (scope:'all').\n\n`
              + formatSearch(wideSearch.hits, { query: action.query, page, scope: 'all', mode: wideSearch.mode });
          }
        }
        return formatSearch(hits, { query: action.query, page, scope, mode });
      }
      case ACTION.range: {
        const inRange = entries.filter((entry) => entry.index >= action.from && entry.index <= action.to);
        if (inRange.length === 0 && scope !== 'all') {
          // Nothing on the visible path: answer from the whole log and say so.
          const wide = entriesForScope(session, 'all');
          const wideRange = wide.filter((entry) => entry.index >= action.from && entry.index <= action.to);
          if (wideRange.length > 0) {
            const reason = offPathReason(wideRange, compactionShadowedSeqs(session));
            return `Nothing on the current conversation path; showing ${reason} (scope:'all').\n\n`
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
        // Split the off-path hits by why they are off-path: a Compaction that
        // replaced them, or an edited/retried branch. One blanket sentence for
        // both would send the reader looking for a branch that was never there.
        const offPath = found.filter((hit) => hit.offPath).map((hit) => hit.entry);
        const shadowed = compactionShadowedSeqs(session);
        const replaced = offPath.filter((entry) => shadowed.has(entry.index));
        const branched = offPath.filter((entry) => !shadowed.has(entry.index));
        const notes = [];
        if (replaced.length > 0) notes.push(`${idsOf(replaced)} ${replaced.length === 1 ? 'was' : 'were'} replaced by a Compaction`);
        if (branched.length > 0) notes.push(`${idsOf(branched)} ${branched.length === 1 ? 'is' : 'are'} not on the current conversation path (edited or retried branch)`);
        const note = notes.length > 0 ? `${notes.join('; ')}.\n\n` : '';
        return note + formatExpand(found.map((hit) => hit.entry), { requested: action.indices, scope });
      }
      case ACTION.touched: {
        const files = touchedFiles(entries);
        if (files.length === 0 && scope !== 'all') {
          // Same fallback as query and range: file work the Compaction removed
          // is still file work. Entries with files are all off-path here,
          // because a visible entry with files would have filled the scoped list.
          const wide = entriesForScope(session, 'all');
          const wideFiles = touchedFiles(wide);
          if (wideFiles.length > 0) {
            const withFiles = wide.filter((entry) => (entry.files ?? []).length > 0);
            const reason = offPathReason(withFiles, compactionShadowedSeqs(session));
            return `No file operations on the current conversation path; showing ${reason} (scope:'all').\n\n`
              + formatTouched(wideFiles, { page });
          }
        }
        return formatTouched(files, { page });
      }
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
