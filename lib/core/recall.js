/**
 * Recall: the way back into history a Compaction removed.
 *
 * The index a Summary prints (`#N`) is the session event seq, so recall reads
 * the session log directly and answers by that number. Everything here is a
 * pure function of an entry list, which keeps it testable without a session.
 *
 * Scope:
 *  - `lineage` (default) reads the visible surface — the conversation the model
 *    can still see;
 *  - `all` reads the whole session log, including shadowed and edited branches.
 */

/** Results per search page. */
export const SEARCH_PAGE_SIZE = 5;

/** Entries per range page. */
export const RANGE_PAGE_SIZE = 20;

/** Entries per touched-files page. */
export const TOUCHED_PAGE_SIZE = 5;

/** One recall result may not exceed this many characters (50 KB). */
export const RECALL_OUTPUT_CHARS = 50 * 1024;

/** Files recorded per entry, so a result line can name them. */
const MAX_FILES_PER_ENTRY = 4;

/** Characters kept in an entry's one-line summary. */
const SUMMARY_CHARS = 300;

/** A match's snippet length. */
const SNIPPET_CHARS = 240;

const clip = (text, limit) => (text.length <= limit ? text : `${text.slice(0, limit - 1).trimEnd()}\u2026`);

const oneLine = (text, limit) => clip(text.replace(/\s+/g, ' ').trim(), limit);

/** Plain text of a DSH content array (or string). */
export const textOfContent = (content) => {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const block of content) {
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text);
    else if (block.type === 'reasoning' && typeof block.text === 'string') parts.push(block.text);
    else if (block.type === 'tool-call' && typeof block.name === 'string') parts.push(`[tool: ${block.name}]`);
  }
  return parts.join('\n');
};

/** Files a tool-call argument payload names. */
const filesOf = (args) => {
  if (!args || typeof args !== 'object') return [];
  const out = [];
  for (const key of ['path', 'file_path', 'filePath', 'file']) {
    if (typeof args[key] === 'string' && args[key] !== '') out.push(args[key]);
  }
  if (out.length === 0 && Array.isArray(args.paths)) {
    for (const path of args.paths) if (typeof path === 'string' && path !== '') out.push(path);
  }
  return out.slice(0, MAX_FILES_PER_ENTRY);
};

const toolCallNameOf = (block) => (block?.type === 'tool-call' && typeof block.name === 'string' ? block.name : undefined);

/**
 * Turn session events into recall entries, one per message-bearing event.
 * @param {readonly object[]} events session events, already filtered by scope
 * @returns {{ index: number, role: string, summary: string, text: string, toolName?: string, files?: string[] }[]}
 */
export const buildEntries = (events) => {
  const entries = [];
  for (const event of events ?? []) {
    if (typeof event?.seq !== 'number' || typeof event.type !== 'string') continue;
    switch (event.type) {
      case 'user/message': {
        const text = textOfContent(event.data?.content);
        if (text.trim() === '') break;
        entries.push({ index: event.seq, role: 'user', summary: oneLine(text, SUMMARY_CHARS), text });
        break;
      }
      case 'assistant/message': {
        const message = event.data?.message;
        const text = textOfContent(message?.content);
        const calls = Array.isArray(message?.content)
          ? message.content.filter((block) => block?.type === 'tool-call')
          : [];
        const toolName = calls.map(toolCallNameOf).filter(Boolean).join(', ') || undefined;
        const files = calls.flatMap((call) => {
          try {
            return filesOf(JSON.parse(call.arguments));
          } catch {
            return [];
          }
        });
        if (text.trim() === '' && calls.length === 0) break;
        entries.push({
          index: event.seq,
          role: 'assistant',
          summary: oneLine(text === '' ? `[calls: ${toolName ?? 'tool'}]` : text, SUMMARY_CHARS),
          text: text === '' ? `[calls: ${toolName ?? 'tool'}]` : text,
          ...(toolName === undefined ? {} : { toolName }),
          ...(files.length === 0 ? {} : { files: [...new Set(files)].slice(0, MAX_FILES_PER_ENTRY) }),
        });
        break;
      }
      case 'tool/result': {
        const message = event.data?.message;
        const text = textOfContent(message?.content);
        if (text.trim() === '') break;
        entries.push({
          index: event.seq,
          role: 'tool',
          summary: oneLine(text, SUMMARY_CHARS),
          text,
          ...(message?.isError === true ? { toolName: 'error' } : {}),
        });
        break;
      }
      default:
        break;
    }
  }
  return entries;
};

/** True when the query looks like a regular expression the user meant. */
export const looksLikeRegex = (query) => /[|\\[\](){}^$*+?]/.test(query);

const termSnippet = (text, term) => {
  const at = text.toLowerCase().indexOf(term);
  if (at < 0) return oneLine(text, SNIPPET_CHARS);
  const start = Math.max(0, at - Math.floor(SNIPPET_CHARS / 3));
  return clip(text.slice(start, start + SNIPPET_CHARS).replace(/\s+/g, ' ').trim(), SNIPPET_CHARS);
};

const scoreByTerms = (entries, terms) => {
  // A rare term carries more signal than one every entry contains.
  const documentFrequency = new Map();
  for (const term of terms) {
    let count = 0;
    for (const entry of entries) if (entry.text.toLowerCase().includes(term)) count += 1;
    documentFrequency.set(term, count);
  }
  const hits = [];
  for (const entry of entries) {
    const haystack = entry.text.toLowerCase();
    const matched = terms.filter((term) => haystack.includes(term));
    if (matched.length === 0) continue;
    const score = matched.reduce((sum, term) => sum + 1 / Math.max(1, documentFrequency.get(term)), 0);
    hits.push({ entry, score, snippet: termSnippet(entry.text, matched[0]) });
  }
  hits.sort((left, right) => right.score - left.score || left.entry.index - right.entry.index);
  return hits;
};

/**
 * Search one entry list.
 *
 * Multi-word queries are OR-matched and ranked by rarity. A query that looks
 * like a regex is tried as one first and falls back to keywords when it matches
 * nothing, so a mistake never returns an empty result for no reason.
 *
 * @returns {{ hits: {entry: object, snippet: string}[], mode: 'regex'|'terms' }}
 */
export const searchEntries = (entries, query) => {
  const trimmed = String(query ?? '').trim();
  if (trimmed === '') return { hits: [], mode: 'terms' };

  if (looksLikeRegex(trimmed)) {
    try {
      const regex = new RegExp(trimmed, 'i');
      const hits = entries
        .filter((entry) => regex.test(entry.text))
        .map((entry) => ({ entry, snippet: termSnippet(entry.text, trimmed.replace(/[.*+?^${}()|[\]\\]/g, '') || trimmed) }));
      if (hits.length > 0) return { hits, mode: 'regex' };
    } catch {
      // an invalid pattern is just a keyword query
    }
  }

  const terms = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
  return { hits: scoreByTerms(entries, terms), mode: 'terms' };
};

/** Files the session touched, with the entries that touched them. */
export const touchedFiles = (entries) => {
  const byPath = new Map();
  for (const entry of entries) {
    for (const path of entry.files ?? []) {
      const key = path.replace(/\\/g, '/');
      if (!byPath.has(key)) byPath.set(key, []);
      byPath.get(key).push({ index: entry.index, toolName: entry.toolName ?? 'tool' });
    }
  }
  return [...byPath].map(([path, list]) => ({ path, entries: list }));
};

/** Clip one recall result to the output ceiling, warning before the cut. */
export const capOutput = (text) => {
  if (text.length <= RECALL_OUTPUT_CHARS) return text;
  let end = RECALL_OUTPUT_CHARS;
  if (/[\uD800-\uDBFF]/.test(text[end - 1])) end -= 1;
  return `Warning: output clipped at ${end} of ${text.length} chars (one recall result is capped at 50 KB). `
    + `Ask for less at once: fewer expand indices, a narrower query, or a range.\n\n`
    + `${text.slice(0, end)}\n...[clipped at 50 KB]`;
};

const formatEntryLine = (entry, body) => {
  const files = entry.files?.length ? ` files:[${entry.files.join(', ')}]` : '';
  return `#${entry.index} [${entry.role}]${files} ${body}`;
};

/** Render search hits. */
export const formatSearch = (hits, { query, page, scope, mode }) => {
  const totalPages = Math.max(1, Math.ceil(hits.length / SEARCH_PAGE_SIZE));
  const scopeSuffix = scope === 'all' ? ' (scope: all)' : '';
  if (hits.length === 0) return `No matches for "${query}" in session history${scopeSuffix}.`;
  if (page > totalPages) {
    return `Page ${page} is outside the available range 1-${totalPages} (${hits.length} matches${scopeSuffix}).`;
  }
  const start = (page - 1) * SEARCH_PAGE_SIZE;
  const pageHits = hits.slice(start, start + SEARCH_PAGE_SIZE);
  const header = totalPages > 1
    ? `Page ${page}/${totalPages} (${hits.length} matches${scopeSuffix}${mode === 'regex' ? ', regex' : ''})`
    : `${hits.length} matches${scopeSuffix}${mode === 'regex' ? ', regex' : ''}`;
  const lines = pageHits.map((hit) => formatEntryLine(hit.entry, hit.snippet));
  const footer = page < totalPages
    ? `\n--- Use page:${page + 1}${scope === 'all' ? " scope:'all'" : ''} for the next ${SEARCH_PAGE_SIZE} ---`
    : '';
  return `${header}:\n\n${lines.join('\n\n')}${footer}`;
};

/** Render entries #from..#to, one page at a time. */
export const formatRange = (entries, { from, to, page, scope }) => {
  if (entries.length === 0) return `No messages #${from}..#${to} in session history.`;
  const totalPages = Math.max(1, Math.ceil(entries.length / RANGE_PAGE_SIZE));
  if (page > totalPages) {
    return `Page ${page} is outside the available range 1-${totalPages} (#${from}..#${to}).`;
  }
  const start = (page - 1) * RANGE_PAGE_SIZE;
  const pageEntries = entries.slice(start, start + RANGE_PAGE_SIZE);
  const scopeSuffix = scope === 'all' ? ', scope: all' : '';
  const header = totalPages > 1
    ? `Range #${from}..#${to}, page ${page}/${totalPages} (${entries.length} messages${scopeSuffix})`
    : `Range #${from}..#${to} (${entries.length} messages${scopeSuffix})`;
  const lines = pageEntries.map((entry) => formatEntryLine(entry, oneLine(entry.summary, SNIPPET_CHARS)));
  const footer = page < totalPages
    ? `\n--- Use range:[${from}, ${to}] page:${page + 1} for the next ${RANGE_PAGE_SIZE} ---`
    : '';
  return `${header}:\n\n${lines.join('\n\n')}${footer}`;
};

/** Render full text of the requested entries. */
export const formatExpand = (entries, { requested, scope }) => {
  const header = `Expanded ${requested.map((index) => `#${index}`).join(', ')}`;
  const lines = entries.map((entry) => formatEntryLine(entry, entry.text));
  return `${scope === 'all' ? 'Scope: all\n\n' : ''}${header}:\n\n${lines.join('\n\n')}`;
};

/** Render the touched-files list, one page at a time. */
export const formatTouched = (files, { page }) => {
  if (files.length === 0) return 'No file operations found in session history.';
  const totalPages = Math.max(1, Math.ceil(files.length / TOUCHED_PAGE_SIZE));
  const current = Math.max(1, page);
  if (current > totalPages) {
    return `Page ${current} is outside the available range 1-${totalPages} (${files.length} files).`;
  }
  const start = (current - 1) * TOUCHED_PAGE_SIZE;
  const pageFiles = files.slice(start, start + TOUCHED_PAGE_SIZE);
  const header = totalPages > 1
    ? `Page ${current}/${totalPages} (${files.length} total files)`
    : `${files.length} files touched`;
  const lines = pageFiles.map((file) => {
    const refs = file.entries.map((entry) => `#${entry.index} (${entry.toolName})`).join(', ');
    return `  ${file.path}    ${refs}`;
  });
  const footer = current < totalPages ? `\n\n--- Use page:${current + 1} for more results ---` : '';
  return `${header}:\n\n${lines.join('\n')}${footer}`;
};
