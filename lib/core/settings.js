/**
 * Plugin Config: defaults, coercion and validation.
 *
 * Cordis hands the row's Config to `apply(ctx, config)`. A bad value is
 * rejected here with a plain `Error`, so the row fails to load instead of
 * running half-configured — the failure is visible at startup, not as a
 * silently inert plugin.
 *
 * Only five keys are recognised. Unknown keys are ignored rather than
 * rejected, because a Config row may carry forward-compatible additions from a
 * newer version of the bundle.
 */

/** The compaction modes the schema accepts. Only `manual` is implemented in M1. */
export const MODES = Object.freeze(['manual', 'auto', 'override']);

/** Every key the plugin reads, with its default. */
export const DEFAULT_SETTINGS = Object.freeze({
  /** Master switch: false stops the command from compacting. */
  enabled: true,
  /** Accepted and stored in M1; auto/override are M2. */
  mode: 'manual',
  /** KeepTail used when the invocation does not write `keep:N`. */
  keepTailTurns: 1,
  /** Command names whose recent runs survive a Compaction. Empty = section off. */
  trackedCommands: Object.freeze([]),
  /** Write a per-compaction debug snapshot into the profile directory. */
  debug: false,
});

/** Largest KeepTail accepted, mirroring the command's own clamp. */
const MAX_KEEP_TAIL_TURNS = 1000;

const fail = (key, expected, got) => {
  throw new Error(`dsh-vcc: config "${key}" must be ${expected}, got ${describe(got)}`);
};

const describe = (value) => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  return `${typeof value} ${JSON.stringify(value)}`;
};

const coerceTrackedCommands = (value) => {
  if (value === undefined) return [...DEFAULT_SETTINGS.trackedCommands];
  if (!Array.isArray(value)) fail('trackedCommands', 'an array of command names', value);
  const seen = new Set();
  for (const entry of value) {
    if (typeof entry !== 'string') fail('trackedCommands', 'an array of command names', entry);
    const name = entry.trim();
    // A blank name would match every command.
    if (name !== '') seen.add(name);
  }
  return [...seen];
};

/**
 * Resolve one Config row into the settings the plugin runs with.
 * @param {unknown} raw the Config object cordis passed to `apply`
 * @returns {typeof DEFAULT_SETTINGS & { trackedCommands: string[] }}
 * @throws {Error} when a recognised key has the wrong type or value
 */
export const resolveSettings = (raw) => {
  if (raw === undefined || raw === null) return { ...DEFAULT_SETTINGS, trackedCommands: [] };
  if (typeof raw !== 'object' || Array.isArray(raw)) fail('config', 'an object', raw);

  const settings = { ...DEFAULT_SETTINGS, trackedCommands: coerceTrackedCommands(undefined) };

  if (raw.enabled !== undefined) {
    if (typeof raw.enabled !== 'boolean') fail('enabled', 'a boolean', raw.enabled);
    settings.enabled = raw.enabled;
  }

  if (raw.mode !== undefined) {
    if (typeof raw.mode !== 'string' || !MODES.includes(raw.mode)) {
      fail('mode', `one of ${MODES.join(' | ')}`, raw.mode);
    }
    settings.mode = raw.mode;
  }

  if (raw.keepTailTurns !== undefined) {
    const value = raw.keepTailTurns;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      fail('keepTailTurns', 'a whole number of user turns (0 or more)', value);
    }
    settings.keepTailTurns = Math.min(value, MAX_KEEP_TAIL_TURNS);
  }

  if (raw.trackedCommands !== undefined) {
    settings.trackedCommands = coerceTrackedCommands(raw.trackedCommands);
  }

  if (raw.debug !== undefined) {
    if (typeof raw.debug !== 'boolean') fail('debug', 'a boolean', raw.debug);
    settings.debug = raw.debug;
  }

  return settings;
};
