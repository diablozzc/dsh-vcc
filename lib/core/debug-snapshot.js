/**
 * Best-effort debug snapshot for `debug: true`.
 *
 * The file lands in the running profile's directory (see `host-paths.js`),
 * not the system temp directory, so it sits beside the session log it
 * describes and survives a reboot. When the environment names no directory —
 * a synthetic env in a test or script — there is nowhere to write and the
 * snapshot is skipped rather than guessed at.
 *
 * Never throws: a diagnostic that breaks a Compaction is worse than no
 * diagnostic.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { profileDirectory } from './host-paths.js';

/** File name inside the profile directory. */
export const DEBUG_FILE = 'dsh-vcc-debug.json';

/**
 * Write one compaction's debug snapshot.
 * @param {object} snapshot JSON-serialisable facts about the compaction
 * @param {object} [env] environment to resolve the profile directory from
 * @returns {string|null} the path written, or null when it could not be written
 */
export const writeDebugSnapshot = (snapshot, env = process.env) => {
  const directory = profileDirectory(env);
  if (directory === null) return null;
  const path = join(directory, DEBUG_FILE);
  try {
    mkdirSync(directory, { recursive: true });
    writeFileSync(path, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
    return path;
  } catch {
    return null;
  }
};
