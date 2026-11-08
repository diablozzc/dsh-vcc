/**
 * `[Tracked Commands]` — a shallow ledger of the shell commands the user asked
 * the plugin to remember across Compactions (e.g. `docker`, `gh pr`, `kubectl`).
 *
 * Ported from pi-vcc `src/extract/tracked-commands.ts` (MIT, (c) sting8k).
 * Deliberately shallow: it records a one-line snapshot per invocation and never
 * parses any CLI's flags, so it does not need updating as tools evolve.
 *
 * Adaptation: pi-vcc scans `tool_call` blocks named `bash` and reads
 * `args.command`; DSH's normalizer already collapses those into `bash` blocks
 * carrying `command`, so the entry point reads that instead.
 */

/** Maximum characters kept per captured entry. */
const MAX_ENTRY_CHARS = 80;

/** How many entries are kept per tracked command name. */
export const COMMANDS_PER_NAME = 10;

/** Separator between entries on one line; " | " because an entry may contain a comma. */
export const COMMAND_SEPARATOR = ' | ';

/**
 * Index of every UNQUOTED shell separator (`;`, `&`, `|`, newline).
 * Quote state tracks ' and " plus backslash escapes; separators inside quotes
 * are not boundaries. `$()` and backticks are deliberately not handled.
 */
export const unquotedSeparators = (cmd) => {
  const seps = [];
  let quote = null;
  for (let i = 0; i < cmd.length; i += 1) {
    const c = cmd[i];
    if (quote) {
      if (c === '\\' && quote === '"') i += 1;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '\\') i += 1;
    else if (c === "'" || c === '"') quote = c;
    else if (c === '#' && (i === 0 || /[\s;&|(]/.test(cmd[i - 1]))) {
      while (i + 1 < cmd.length && cmd[i + 1] !== '\n') i += 1;
    } else if (c === '&' && (cmd[i - 1] === '>' || cmd[i - 1] === '<' || cmd[i + 1] === '>')) continue;
    else if (c === ';' || c === '&' || c === '|' || c === '\n') seps.push(i);
  }
  return seps;
};

/** Cut `text` at the next UNQUOTED separator, keeping quotes balanced. */
const captureEntry = (text) => {
  const seps = unquotedSeparators(text);
  const cut = seps.length > 0 ? text.slice(0, seps[0]) : text;
  return cut.trim();
};

/** Wrappers that hide the real command name; skipped only to find it. */
const WRAPPERS = new Set(['sudo', 'env', 'nohup', 'time', 'command']);
const WRAPPER_VALUE_FLAGS = {
  sudo: /^-[ugpCDRT]$/,
  env: /^-[uS]$/,
};

/** Next token from `pos` on the same line. */
const tokenAt = (cmd, pos) => {
  while (pos < cmd.length && (cmd[pos] === ' ' || cmd[pos] === '\t')) pos += 1;
  const token = cmd.slice(pos).match(/^\S+/)?.[0] ?? '';
  return [token, pos];
};

/** Skip `VAR=val` prefixes and wrapper invocations; return where the real command starts. */
const skipToCommand = (cmd, start) => {
  let pos = start;
  for (;;) {
    const [token, at] = tokenAt(cmd, pos);
    if (token === '') return at;
    if (/^[A-Za-z_]\w*=/.test(token)) {
      pos = at + token.length;
      continue;
    }
    if (!WRAPPERS.has(token)) return at;
    pos = at + token.length;
    for (;;) {
      const [flag, flagAt] = tokenAt(cmd, pos);
      if (!flag.startsWith('-')) break;
      pos = flagAt + flag.length;
      const valueFlags = WRAPPER_VALUE_FLAGS[token];
      if (valueFlags !== undefined && valueFlags.test(flag)) {
        const [value, valueAt] = tokenAt(cmd, pos);
        pos = valueAt + value.length;
      }
    }
  }
};

/** Start positions of every top-level invocation of `name`. */
export const findTopLevelInvocations = (cmd, name) => {
  const bounds = [0, ...unquotedSeparators(cmd).map((i) => i + 1)];
  const starts = [];
  for (const bound of bounds) {
    const pos = skipToCommand(cmd, bound);
    if (!cmd.startsWith(name, pos)) continue;
    const after = cmd[pos + name.length];
    if (after === undefined || /\s/.test(after)) starts.push(bound);
  }
  return starts;
};

/** ssh flags that take no argument; every other leading `-flag` consumes the next token. */
const SSH_BOOL_FLAG = /^-[46ACfGgKkMNTtVvXxYynaq]+$/;

/** Everything after the ssh target, trimmed. */
const sshRemoteCommand = (afterSsh) => {
  const tokens = [...afterSsh.matchAll(/\S+/g)];
  let index = 0;
  while (index < tokens.length && tokens[index][0].startsWith('-')) {
    index += SSH_BOOL_FLAG.test(tokens[index][0]) ? 1 : 2;
  }
  const target = tokens[index];
  if (target === undefined) return undefined;
  const rest = afterSsh.slice(target.index + target[0].length).trim();
  return rest === '' ? undefined : rest;
};

/** Line form of one entry: one line, inner separators escaped, then truncated. */
const renderEntry = (entry) => {
  const line = entry.replace(/\s+/g, ' ').replaceAll(COMMAND_SEPARATOR, ' \\| ');
  return line.length > MAX_ENTRY_CHARS ? `${line.slice(0, MAX_ENTRY_CHARS)}\u2026` : line;
};

/** Keep the newest `limit`, marking the overflow. */
const capItems = (items, limit, joinWith) => {
  if (items.length <= limit) return items.join(joinWith);
  return `(+${items.length - limit} earlier) ` + items.slice(-limit).join(joinWith);
};

/**
 * Scan the session's shell activity for tracked command names.
 *
 * Only the command text is matched, never tool output. Running a tracked
 * command over `ssh` counts, because a top-level-only scan would miss it.
 *
 * @param {readonly object[]} blocks normalized, noise-filtered blocks
 * @param {readonly string[]} trackedCommands configured names (may be empty)
 * @returns {Map<string, Set<string>>} name → entries, newest last
 */
export const extractTrackedCommands = (blocks, trackedCommands) => {
  const names = (trackedCommands ?? []).filter((name) => typeof name === 'string' && name.trim() !== '');
  const byCommand = new Map();
  for (const name of names) byCommand.set(name, new Set());
  if (byCommand.size === 0) return byCommand;

  const trackSsh = byCommand.has('ssh');

  const record = (name, entry) => {
    const set = byCommand.get(name);
    if (set === undefined || entry === '') return;
    // Re-running the same command refreshes it to the tail, so the cap keeps
    // the most recently USED entries rather than the first seen.
    if (set.has(entry)) set.delete(entry);
    set.add(entry);
  };

  for (const block of blocks ?? []) {
    if (block.kind !== 'bash') continue;
    const cmd = typeof block.command === 'string' ? block.command : '';
    if (cmd === '') continue;

    for (const name of names) {
      for (const startAt of findTopLevelInvocations(cmd, name)) {
        record(name, captureEntry(cmd.slice(startAt).trim()));
      }
    }

    if (trackSsh) {
      for (const bound of findTopLevelInvocations(cmd, 'ssh')) {
        const segment = cmd.slice(bound);
        const remote = sshRemoteCommand(segment.slice(skipToCommand(segment, 0) + 3));
        if (remote === undefined) continue;
        // The remote string's quotes were the LOCAL shell's syntax; a stray one
        // would open a phantom quote in the rescanner.
        const unquoted = remote.replace(/['"]/g, '');
        for (const name of names) {
          if (name === 'ssh') continue;
          for (const startAt of findTopLevelInvocations(unquoted, name)) {
            record(name, captureEntry(unquoted.slice(startAt).trim()));
          }
        }
      }
    }
  }
  return byCommand;
};

/** Render `[Tracked Commands]` body lines, one per name that had a match. */
export const formatTrackedCommands = (byCommand) => {
  const lines = [];
  for (const [name, entries] of byCommand) {
    if (entries.size === 0) continue;
    lines.push(`${name}: ${capItems([...entries].map(renderEntry), COMMANDS_PER_NAME, COMMAND_SEPARATOR)}`);
  }
  return lines;
};
