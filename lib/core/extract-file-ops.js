/**
 * File activity: which files this session read, modified or created.
 *
 * DSH has no file-observation hook that hands a compactor the exact sets
 * pi-vcc receives from Pi's `fileOps`, so this is a deterministic scan of the
 * normalized blocks instead:
 *
 *  - a tool call naming a path is an activity on that path;
 *  - the tool's name decides the category (a write-shaped tool modifies, a
 *    read-shaped one reads, an unknown tool counts as a read);
 *  - a shell command that redirects into a path modifies it.
 *
 * The scan is conservative: when a call cannot be classified it is left out
 * rather than guessed, so the section never claims work that did not happen.
 */

/** Tool names that write their path argument. */
const WRITE_TOOL_NAMES = new Set([
  'write', 'edit', 'write_file', 'edit_file', 'apply_patch', 'multi_edit',
  'str_replace_editor', 'create_file', 'notebook_edit', 'delete_file',
]);

/** Tool names that only read their path argument. */
const READ_TOOL_NAMES = new Set(['read', 'read_file', 'view_file', 'glob', 'grep', 'search', 'list_dir']);

/**
 * Shell redirections that write into a file: `> out`, `>> out`, `2> out`.
 *
 * The scan runs over the whole command text, inline script bodies included
 * (`node -e "…"`), so the operator itself must not be a comparison or an
 * arrow: the `[^><=]` prefix rules out the `>` of `=>` and `<=`, and the
 * `(?![=>])` lookahead rules out `>=` and `>>>`.
 */
const REDIRECT_RE = /(?:^|[^><=])>>?(?![=>])\s*(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g;

/** A redirect target that reads like a file path rather than code or a variable. */
const looksLikePath = (token) =>
  !token.startsWith('$') && !/[(){}[\]<>?!=`'"]/.test(token);

/** Strip a trailing punctuation that a shell token can carry. */
const trimToken = (token) => token.replace(/[),;]+$/, '');

/** Normalize a path for comparison: forward slashes, no trailing separator. */
const normalizePath = (path) => path.replace(/\\/g, '/').replace(/\/+$/, '');

/** Every path a tool call names, from the ported path-key scan. */
const pathsOf = (block) => {
  const args = block.args;
  if (!args || typeof args !== 'object') return [];
  const one = typeof args.path === 'string' ? args.path
    : typeof args.file_path === 'string' ? args.file_path
      : typeof args.filePath === 'string' ? args.filePath
        : typeof args.file === 'string' ? args.file
          : null;
  if (one !== null && one !== '') return [one];
  return Array.isArray(args.paths) ? args.paths.filter((path) => typeof path === 'string' && path !== '') : [];
};

/** Paths a shell command writes into. */
export const redirectedPaths = (command) => {
  const out = [];
  for (const match of String(command ?? '').matchAll(REDIRECT_RE)) {
    const path = match[1] ?? match[2] ?? match[3];
    if (path === undefined) continue;
    const cleaned = trimToken(path);
    if (cleaned !== '' && !cleaned.startsWith('&') && looksLikePath(cleaned)) out.push(cleaned);
  }
  return out;
};

/**
 * @param {readonly object[]} blocks normalized, noise-filtered blocks
 * @returns {{ read: Set<string>, modified: Set<string>, created: Set<string> }}
 *   activity sets in encounter order
 */
export const extractFileOps = (blocks) => {
  const read = new Set();
  const modified = new Set();
  const created = new Set();

  for (const block of blocks ?? []) {
    if (block.kind === 'tool_call') {
      const paths = pathsOf(block);
      if (paths.length === 0) continue;
      const isWrite = typeof block.name === 'string' && WRITE_TOOL_NAMES.has(block.name);
      const isRead = typeof block.name === 'string' && READ_TOOL_NAMES.has(block.name);
      // A write tool creates when the same path was never read first; both are
      // guesses, so "created" is only claimed for an explicit write with no
      // prior read, which is the one case a reader would expect.
      for (const path of paths) {
        const key = normalizePath(path);
        if (isWrite) {
          (read.has(key) ? modified : created).add(key);
        } else if (isRead) {
          read.add(key);
        } else {
          read.add(key);
        }
      }
      continue;
    }
    if (block.kind === 'bash') {
      for (const path of redirectedPaths(block.command)) {
        const key = normalizePath(path);
        (read.has(key) ? modified : created).add(key);
      }
    }
  }
  return { read, modified, created };
};

/**
 * The shortest directory prefix shared by every path, so the section lists
 * `src/core/x.js` instead of the whole absolute path. A single path crops to
 * its own directory, which is the closest thing to a "common root" it has.
 */
export const commonRoot = (paths) => {
  const list = [...paths];
  if (list.length === 0) return '';
  if (list.length === 1) {
    const normalized = normalizePath(list[0]);
    const cut = normalized.lastIndexOf('/');
    return cut <= 0 ? '' : `${normalized.slice(0, cut)}/`;
  }
  const segments = list.map((path) => normalizePath(path).split('/'));
  const first = segments[0];
  let length = 0;
  // Never consume the last segment: it is the file name, not a directory.
  while (length < first.length - 1) {
    const segment = first[length];
    if (segments.every((parts) => parts[length] === segment)) length += 1;
    else break;
  }
  return length === 0 ? '' : `${first.slice(0, length).join('/')}/`;
};

/** Strip the shared root from a path for display. */
export const relativeTo = (path, root) => {
  const normalized = normalizePath(path);
  return root !== '' && normalized.startsWith(root) ? normalized.slice(root.length) : normalized;
};
