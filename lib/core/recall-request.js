/**
 * Parsing a recall request into exactly one action.
 *
 * The parameters are mutually exclusive by nature — you search, or you read a
 * range, or you expand one entry, or you list files — so a call that supplies
 * several gets the one that names an action and a note naming what it ignored.
 * Nothing is dropped silently: a model that guessed wrong can correct itself
 * from the output alone.
 */

export const SCOPES = Object.freeze(['lineage', 'all']);

/** Actions a request can select. */
export const ACTION = Object.freeze({
  query: 'query',
  range: 'range',
  expand: 'expand',
  touched: 'touched',
  drill: 'drill',
});

/** `#12:auth.ts`, `#12:src/auth.ts:40:20` */
const DRILL_RE = /^#(\d+):(.+?)(?::(\d+)(?::(\d+))?)?$/;

const IGNORE_REASON = {
  [ACTION.query]: '',
  [ACTION.range]: 'range runs alone; send the rest in a separate call',
  [ACTION.expand]: 'expand runs alone; send the rest in a separate call',
  [ACTION.touched]: "mode:'touched' runs alone",
  [ACTION.drill]: 'a #N:path query runs alone',
};

const asPositiveInteger = (value, fallback) => {
  if (value === undefined) return fallback;
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
};

/**
 * @param {object} raw the tool arguments or the parsed command parameters
 * @returns {{ ok: true, action: object, page: number, scope: string, note: string }
 *   | { ok: false, text: string }}
 */
export const parseRecallRequest = (raw = {}) => {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, text: 'vcc_recall takes an object: { query } | { range } | { expand } | { mode: "touched" } | { scope }.' };
  }

  if (raw.scope !== undefined && !SCOPES.includes(raw.scope)) {
    return { ok: false, text: `Invalid scope ${JSON.stringify(raw.scope)}: use "lineage" (default) or "all".` };
  }
  const scope = raw.scope ?? 'lineage';

  const page = asPositiveInteger(raw.page, 1);
  if (page === null) return { ok: false, text: `Invalid page ${JSON.stringify(raw.page)}: use a whole number of 1 or more.` };

  /** Everything the chosen action will not use. */
  const unused = [];
  const note = () => (unused.length === 0 ? '' : `Ignored: ${unused.join(', ')} (${IGNORE_REASON[chosen]}).\n\n`);

  let chosen;

  // A drill is only expressible through a query of the form `#N:path`.
  const drill = typeof raw.query === 'string' ? DRILL_RE.exec(raw.query.trim()) : null;
  if (drill !== null) {
    chosen = ACTION.drill;
    for (const key of ['range', 'expand', 'mode']) if (raw[key] !== undefined) unused.push(key);
    return {
      ok: true,
      scope,
      page: 1,
      note: note(),
      action: {
        kind: ACTION.drill,
        index: Number(drill[1]),
        path: drill[2],
        offset: drill[3] === undefined ? undefined : Number(drill[3]),
        limit: drill[4] === undefined ? undefined : Number(drill[4]),
      },
    };
  }

  if (raw.mode !== undefined) {
    if (raw.mode !== 'touched') {
      return { ok: false, text: `Invalid mode ${JSON.stringify(raw.mode)}: the only mode is "touched".` };
    }
    chosen = ACTION.touched;
    for (const key of ['query', 'range', 'expand']) if (raw[key] !== undefined) unused.push(key);
    return { ok: true, scope, page, note: note(), action: { kind: ACTION.touched } };
  }

  if (raw.range !== undefined) {
    const range = raw.range;
    if (!Array.isArray(range) || range.length !== 2 || !range.every((value) => Number.isInteger(value) && value >= 0)) {
      return { ok: false, text: `Invalid range ${JSON.stringify(range)}: use range:[from, to] with two whole numbers, from <= to.` };
    }
    if (range[0] > range[1]) {
      return { ok: false, text: `Invalid range ${JSON.stringify(range)}: from must be <= to.` };
    }
    chosen = ACTION.range;
    for (const key of ['query', 'expand']) if (raw[key] !== undefined) unused.push(key);
    return { ok: true, scope, page, note: note(), action: { kind: ACTION.range, from: range[0], to: range[1] } };
  }

  if (raw.expand !== undefined) {
    const expand = raw.expand;
    if (!Array.isArray(expand) || expand.length === 0 || !expand.every((value) => Number.isInteger(value) && value >= 0)) {
      return { ok: false, text: `Invalid expand ${JSON.stringify(expand)}: use expand:[#N, ...] with whole numbers.` };
    }
    chosen = ACTION.expand;
    if (raw.query !== undefined) unused.push('query');
    return { ok: true, scope, page: 1, note: note(), action: { kind: ACTION.expand, indices: expand } };
  }

  if (raw.query !== undefined) {
    if (typeof raw.query !== 'string' || raw.query.trim() === '') {
      return { ok: false, text: 'Invalid query: give a non-empty string, a regex, or #N:path for one entry\'s file content.' };
    }
    chosen = ACTION.query;
    return { ok: true, scope, page, note: '', action: { kind: ACTION.query, query: raw.query.trim() } };
  }

  return {
    ok: false,
    text: 'vcc_recall needs one of: query, range:[a, b], expand:[#N], mode:"touched", or scope:"all" with one of those.',
  };
};

/** Parse the free text of `/vcc-recall`. */
export const parseRecallCommandLine = (rawInput) => {
  const text = String(rawInput ?? '').trim();
  if (text === '') {
    return {
      ok: false,
      text: 'Usage: /vcc-recall <query> [page:N] [scope:all] | /vcc-recall range:12-40 [page:N] | /vcc-recall mode:touched',
    };
  }
  const tokens = text.split(/\s+/);
  const request = {};
  const keywords = [];
  for (const token of tokens) {
    const match = /^([a-zA-Z]+):(\S+)$/.exec(token);
    if (match === null) {
      keywords.push(token);
      continue;
    }
    const [, key, value] = match;
    if (key === 'page') request.page = Number(value);
    else if (key === 'scope') request.scope = value;
    else if (key === 'mode') request.mode = value;
    else if (key === 'range') {
      const bounds = value.split('-').map(Number);
      if (bounds.length === 2) request.range = bounds;
    } else if (key === 'expand') {
      request.expand = value.split(',').map(Number);
    } else {
      keywords.push(token);
    }
  }
  if (keywords.length > 0) request.query = keywords.join(' ');
  return parseRecallRequest(request);
};
