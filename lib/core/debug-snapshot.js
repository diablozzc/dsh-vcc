/**
 * Best-effort debug snapshot for `debug: true`.
 *
 * The file lands in the running profile's directory, not the system temp
 * directory, so it sits beside the session log it describes and survives a
 * reboot. When the plugin is loaded outside a profile (a bare host, a test),
 * there is no directory to write to and the snapshot is skipped rather than
 * guessed at.
 *
 * Never throws: a diagnostic that breaks a Compaction is worse than no
 * diagnostic.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** File name inside the profile directory. */
export const DEBUG_FILE = 'dsh-vcc-debug.json';

/**
 * The profile directory this process runs under, or null when unknown.
 * DSH exports `DSH_PROFILE_DIR` to every shell and plugin process it launches.
 */
export const profileDirectory = (env = process.env) => {
  const direct = env.DSH_PROFILE_DIR;
  if (typeof direct === 'string' && direct !== '') return direct;
  const home = env.DSH_HOME;
  const profile = env.DSH_PROFILE;
  if (typeof home === 'string' && home !== '' && typeof profile === 'string' && profile !== '') {
    return join(home, 'profiles', profile);
  }
  return null;
};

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
