/**
 * Per-session settings: the values one specific session runs with.
 *
 * A profile-wide Config is the right place for defaults, but compaction is a
 * per-conversation decision — a long refactor wants `auto` while a careful
 * review wants `manual`. Overrides are kept per session id and merged over the
 * base Config on every read, so the base row stays authoritative for anything
 * the session did not override.
 *
 * Only the keys that make sense per session are accepted: what to compact and
 * when. `enabled` and `debug` stay profile-wide, because turning the plugin off
 * or spewing debug files is not a per-conversation concern.
 */

import { DEFAULT_AUTO_THRESHOLD, MODES, DEFAULT_SETTINGS } from './settings.js';
import { resolveSettings } from './settings.js';

/** Keys a session may override. */
export const SESSION_KEYS = Object.freeze(['mode', 'autoThreshold', 'keepTailTurns', 'trackedCommands']);

const MAX_KEEP_TAIL_TURNS = 1000;

/**
 * Validate a partial settings patch without inventing values for keys it omits.
 *
 * @param {object} patch keys among {@link SESSION_KEYS}
 * @returns {{ ok: true, patch: object } | { ok: false, text: string }}
 */
export const parseSettingsPatch = (patch) => {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    return { ok: false, text: 'Settings must be an object.' };
  }
  const out = {};
  for (const key of Object.keys(patch)) {
    if (!SESSION_KEYS.includes(key)) {
      return { ok: false, text: `"${key}" cannot be set per session (allowed: ${SESSION_KEYS.join(', ')}).` };
    }
  }

  if (patch.mode !== undefined) {
    if (typeof patch.mode !== 'string' || !MODES.includes(patch.mode)) {
      return { ok: false, text: `mode must be one of ${MODES.join(' | ')}, got ${JSON.stringify(patch.mode)}.` };
    }
    out.mode = patch.mode;
  }

  if (patch.autoThreshold !== undefined) {
    const value = patch.autoThreshold;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 1) {
      return { ok: false, text: 'autoThreshold must be a fraction between 0 and 1, exclusive of 0.' };
    }
    out.autoThreshold = value;
  }

  if (patch.keepTailTurns !== undefined) {
    const value = patch.keepTailTurns;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_KEEP_TAIL_TURNS) {
      return { ok: false, text: `keepTailTurns must be a whole number from 0 to ${MAX_KEEP_TAIL_TURNS}.` };
    }
    out.keepTailTurns = value;
  }

  if (patch.trackedCommands !== undefined) {
    const value = patch.trackedCommands;
    if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
      return { ok: false, text: 'trackedCommands must be an array of command names.' };
    }
    out.trackedCommands = [...new Set(value.map((entry) => entry.trim()).filter(Boolean))];
  }

  return { ok: true, patch: out };
};

/** Split on a delimiter that is not inside a quote; null when a quote never closes. */
const splitOutsideQuotes = (text, delimiter) => {
  const tokens = [];
  let current = '';
  let quote = null;
  for (const character of text) {
    if (quote !== null) {
      current += character;
      if (character === quote) quote = null;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      current += character;
      continue;
    }
    if (delimiter(character)) {
      tokens.push(current);
      current = '';
      continue;
    }
    current += character;
  }
  if (quote !== null) return null;
  tokens.push(current);
  return tokens;
};

const isSpace = (character) => /\s/.test(character);
const isComma = (character) => character === ',';

/** Remove one layer of matching quotes. */
const unquote = (value) => {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' || first === "'") && last === first) return trimmed.slice(1, -1);
  }
  return trimmed;
};

/** Split a comma list whose items may be quoted, then unquote each item. */
const splitCommandList = (value) => {
  const items = splitOutsideQuotes(value, isComma);
  if (items === null) return null;
  return items.map(unquote).filter((entry) => entry !== '');
};

/**
 * Parse one `/vcc-config` argument list into a patch.
 *
 * Accepted forms: `mode:auto`, `threshold:0.75`, `keep:2`, `tracked:docker,gh pr`,
 * `tracked:"gh pr",docker`, and `/vcc-config reset`.
 *
 * @param {string} rawInput the text after the command name
 * @returns {{ ok: true, reset?: true, patch: object } | { ok: false, text: string }}
 */
export const parseSettingsLine = (rawInput) => {
  const text = String(rawInput ?? '').trim();
  if (text === '') return { ok: true, patch: {} };
  if (text === 'reset') return { ok: true, reset: true, patch: {} };

  const tokens = splitOutsideQuotes(text, isSpace);
  if (tokens === null) return { ok: false, text: 'Unbalanced quote in the settings line.' };

  const patch = {};
  for (const token of tokens) {
    if (token === '') continue;
    const at = token.indexOf(':');
    if (at <= 0) return { ok: false, text: `Cannot read "${token}". Use mode:auto, threshold:0.8, keep:2, tracked:docker.` };
    const key = token.slice(0, at);
    const rawValue = token.slice(at + 1);
    switch (key) {
      case 'mode':
        patch.mode = unquote(rawValue);
        break;
      case 'threshold':
        patch.autoThreshold = Number(unquote(rawValue));
        break;
      case 'keep':
        patch.keepTailTurns = Number(unquote(rawValue));
        break;
      case 'tracked': {
        // Items may be quoted so a command name with a space stays whole.
        const list = splitCommandList(rawValue);
        if (list === null) return { ok: false, text: 'Unbalanced quote in tracked commands.' };
        patch.trackedCommands = list;
        break;
      }
      default:
        return { ok: false, text: `Unknown option "${key}". Use mode, threshold, keep, or tracked.` };
    }
  }
  return parseSettingsPatch(patch);
};

/**
 * Merge one session's overrides over its base Config.
 *
 * Unknown or stale override keys are ignored rather than applied, so an old
 * stored file cannot introduce a value the current version does not understand.
 *
 * @param {object} base resolved profile Config
 * @param {object|undefined} override stored per-session override
 * @returns {object} effective settings
 */
export const effectiveSettings = (base = DEFAULT_SETTINGS, override = undefined) => {
  if (override === undefined || override === null) return base;
  const parsed = parseSettingsPatch(override);
  if (parsed.ok !== true) return base;
  return { ...base, ...parsed.patch };
};

/** A one-line description of what one session will do. */
export const describeSettings = (settings) => {
  const parts = [settings.mode];
  if (settings.mode !== 'manual') parts.push(`threshold ${settings.autoThreshold ?? DEFAULT_AUTO_THRESHOLD}`);
  parts.push(`keep ${settings.keepTailTurns}`);
  if ((settings.trackedCommands ?? []).length > 0) parts.push(`tracked ${settings.trackedCommands.join(',')}`);
  return parts.join(' · ');
};

export { resolveSettings };
