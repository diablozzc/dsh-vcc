/**
 * Durable per-session overrides.
 *
 * One small JSON file in the profile directory, keyed by session id. It is a
 * cache of user intent, not session state: nothing the model sees depends on
 * it, so losing the file only resets sessions to the profile Config. That is
 * why this is not a session event — the session log stays a record of the
 * conversation, and this file stays a record of preferences.
 *
 * Reads and writes are best-effort: a read-only or missing profile directory
 * degrades to "no overrides" instead of failing a compaction.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { profileDirectory } from './core/debug-snapshot.js';

/** File name inside the profile directory. */
export const SESSIONS_FILE = 'dsh-vcc-sessions.json';

/** Bumped when the stored shape changes; unknown older shapes are ignored. */
const STORE_VERSION = 1;

const storePath = (env) => {
  const directory = profileDirectory(env);
  return directory === null ? null : join(directory, SESSIONS_FILE);
};

/** Read the whole store; an unreadable or unknown-shape file reads as empty. */
export const readStore = (env = process.env) => {
  const path = storePath(env);
  if (path === null || !existsSync(path)) return { version: STORE_VERSION, sessions: {} };
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    if (parsed === null || typeof parsed !== 'object') return { version: STORE_VERSION, sessions: {} };
    if (parsed.version !== STORE_VERSION) return { version: STORE_VERSION, sessions: {} };
    const sessions = parsed.sessions !== null && typeof parsed.sessions === 'object' && !Array.isArray(parsed.sessions)
      ? parsed.sessions
      : {};
    return { version: STORE_VERSION, sessions };
  } catch {
    return { version: STORE_VERSION, sessions: {} };
  }
};

/** Persist the whole store; returns false when it could not be written. */
const writeStore = (store, env) => {
  const path = storePath(env);
  if (path === null) return false;
  try {
    mkdirSync(profileDirectory(env), { recursive: true });
    writeFileSync(path, `${JSON.stringify(store, null, 2)}\n`, 'utf8');
    return true;
  } catch {
    return false;
  }
};

/**
 * One session's stored override, or undefined.
 * @param {string} sessionId
 * @param {object} [env]
 */
export const readSessionOverride = (sessionId, env = process.env) => {
  if (typeof sessionId !== 'string' || sessionId === '') return undefined;
  const override = readStore(env).sessions[sessionId];
  return override !== null && typeof override === 'object' && !Array.isArray(override) ? override : undefined;
};

/**
 * Store (or, with an empty patch, clear) one session's override.
 * @param {string} sessionId
 * @param {object} patch already-validated override values
 * @param {object} [env]
 * @returns {{ ok: boolean, override?: object }}
 */
export const writeSessionOverride = (sessionId, patch, env = process.env) => {
  if (typeof sessionId !== 'string' || sessionId === '') return { ok: false };
  const store = readStore(env);
  const next = { ...(store.sessions[sessionId] ?? {}), ...patch };
  if (Object.keys(next).length === 0) delete store.sessions[sessionId];
  else store.sessions[sessionId] = next;
  if (!writeStore(store, env)) return { ok: false };
  return { ok: true, override: Object.keys(next).length === 0 ? undefined : next };
};

/**
 * Clear one session's override.
 * @param {string} sessionId
 * @param {object} [env]
 * @returns {boolean} whether the store was written
 */
export const clearSessionOverride = (sessionId, env = process.env) => {
  if (typeof sessionId !== 'string' || sessionId === '') return false;
  const store = readStore(env);
  if (!(sessionId in store.sessions)) return true;
  delete store.sessions[sessionId];
  return writeStore(store, env);
};
