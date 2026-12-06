/**
 * Where plugin-owned files live: the profile directory of the running profile.
 *
 * Resolution order:
 *  1. `DSH_PROFILE_DIR` — the exact directory DSH resolved for this profile.
 *  2. `DSH_HOME` + `DSH_PROFILE` — the layout DSH itself uses.
 *  3. DSH's default home (`~/.dsh`), and only for the real host process.
 *
 * Step 3 exists because DSH injects `DSH_*` variables only into the shell
 * calls it launches (dsh-shell-env leaves `process.env` untouched): the host
 * process's own environment never carries them, so an in-process plugin
 * cannot see the profile it runs under through the environment alone. Session
 * ids are globally unique, so a home-level store is safe; the cost is that a
 * non-default `DSH_HOME` is invisible in-process.
 *
 * A synthetic environment (a test, a script) gets no fallback: an unknown
 * directory stays unknown rather than guessing at a real home.
 */

import { homedir } from 'node:os';
import { join } from 'node:path';

/** DSH's default home directory: where per-user state lives when nothing overrides it. */
export const defaultHomeDirectory = () => join(homedir(), '.dsh');

/**
 * The profile directory this process runs under, or null when unknown.
 * @param {object} [env] environment to resolve from; only the real `process.env` gets the default-home fallback
 * @returns {string | null}
 */
export const profileDirectory = (env = process.env) => {
  const direct = env.DSH_PROFILE_DIR;
  if (typeof direct === 'string' && direct !== '') return direct;
  const home = env.DSH_HOME;
  const profile = env.DSH_PROFILE;
  if (typeof home === 'string' && home !== '' && typeof profile === 'string' && profile !== '') {
    return join(home, 'profiles', profile);
  }
  return env === process.env ? defaultHomeDirectory() : null;
};