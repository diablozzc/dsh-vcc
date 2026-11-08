/**
 * Command-argument parsing for `/dsh-vcc`.
 *
 * Ported from pi-vcc `src/core/compact-args.ts` (MIT, (c) sting8k). The Pi
 * sentinel constant is dropped: DSH delivers the arguments to the handler
 * directly, so there is no out-of-band instruction to smuggle through a
 * custom-instructions field.
 */

const KEEP_TOKEN_RE = /^keep:(\d+)$/;

/** The largest KeepTail the plugin accepts; a huge safe integer would be read as "keep everything". */
const MAX_KEEP_USER_TURNS = 1000;

/** Default KeepTail when the user does not type `keep:N` (ticket 01: one user turn). */
export const DEFAULT_KEEP_USER_TURNS = 1;

/**
 * @typedef {object} ParsedCompactionArgs
 * @property {string} followUpPrompt  text after `keep:N`, sent to the agent after the Compaction
 * @property {number|null} keepUserTurns  explicit KeepTail, or null when the user wrote none
 * @property {boolean} keepUserTurnsExplicit
 */

const parseKeepUserTurns = (raw) => {
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) return null;
  return Math.min(value, MAX_KEEP_USER_TURNS);
};

/**
 * Parse `keep:N [prompt]` / `[prompt] keep:N` / `[prompt]`.
 * `keep:N` is recognised at the start or as the last whitespace-separated
 * token, exactly as pi-vcc does.
 *
 * @param {string|undefined} args raw command input (DSH includes a leading space)
 * @returns {ParsedCompactionArgs}
 */
export const parseKeepAndPrompt = (args) => {
  const trimmed = typeof args === 'string' ? args.trim() : '';
  if (!trimmed) return { followUpPrompt: '', keepUserTurns: null, keepUserTurnsExplicit: false };

  const startMatch = trimmed.match(/^keep:(\d+)(?:\s+|$)([\s\S]*)$/);
  if (startMatch) {
    const keep = parseKeepUserTurns(startMatch[1]);
    if (keep !== null) {
      return { followUpPrompt: startMatch[2].trim(), keepUserTurns: keep, keepUserTurnsExplicit: true };
    }
  }

  const parts = trimmed.split(/\s+/);
  const last = parts[parts.length - 1];
  const endMatch = KEEP_TOKEN_RE.exec(last ?? '');
  if (endMatch) {
    const keep = parseKeepUserTurns(endMatch[1]);
    if (keep !== null) {
      return {
        followUpPrompt: trimmed.slice(0, trimmed.length - last.length).trim(),
        keepUserTurns: keep,
        keepUserTurnsExplicit: true,
      };
    }
  }

  return { followUpPrompt: trimmed, keepUserTurns: null, keepUserTurnsExplicit: false };
};
