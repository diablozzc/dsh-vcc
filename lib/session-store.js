/**
 * Durable per-session overrides.
 *
 * One small JSON file in the profile directory, keyed by session id. It is a
 * cache of user intent, not session state: nothing the model sees depends on
 * it, so losing the file only resets sessions to the profile Config. That is
 * why this is not a session event — the session log stays a record of the
 * conversation, and this file stays a record of preferences.
 *
 * The directory comes from `core/host-paths.js`: the profile directory when
 * the environment names one, DSH's default home when the real host process
 * runs without those variables. Reads and writes stay best-effort: when even
 * that write fails, the override still applies in-process through a memory
 * fallback keyed by (directory, session id) — it can never leak into another
 * profile or test directory — and the caller learns it will be lost on
 * restart. An unknown directory degrades to "no overrides" instead of failing
 * a compaction.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { profileDirectory } from './core/host-paths.js';

/** File name inside the profile directory. */
export const SESSIONS_FILE = 'dsh-vcc-sessions.json';

/** Bumped when the stored shape changes; unknown older shapes are ignored. */
const STORE_VERSION = 1;

/**
 * Overrides that could not reach the file, kept for the life of the process.
 * Keyed by store directory as well as session id, so an unwritable directory
 * can never hand its overrides to a different one.
 */
const memoryOverrides = new Map();

const memoryKey = (directory, sessionId) => `${directory}\u0000${sessionId}`;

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
 * The file is consulted first; the in-process fallback covers a session whose
 * override could not be saved.
 * @param {string} sessionId
 * @param {object} [env]
 */
export const readSessionOverride = (sessionId, env = process.env) => {
  if (typeof sessionId !== 'string' || sessionId === '') return undefined;
  const override = readStore(env).sessions[sessionId];
  if (override !== null && typeof override === 'object' && !Array.isArray(override)) return override;
  const directory = profileDirectory(env);
  if (directory === null) return undefined;
  const memo = memoryOverrides.get(memoryKey(directory, sessionId));
  return memo === undefined ? undefined : { ...memo };
};

/**
 * Store (or, with an empty patch, clear) one session's override.
 * @param {string} sessionId
 * @param {object} patch already-validated override values
 * @param {object} [env]
 * @returns {{ ok: boolean, persisted?: boolean, override?: object }} `ok` when
 *   the override applies now; `persisted` when it also reached the file — with
 *   `ok` but no `persisted` it applies only until dsh restarts.
 */
export const writeSessionOverride = (sessionId, patch, env = process.env) => {
  if (typeof sessionId !== 'string' || sessionId === '') return { ok: false };
  const directory = profileDirectory(env);
  const store = readStore(env);
  const next = { ...(store.sessions[sessionId] ?? {}), ...patch };
  const emptied = Object.keys(next).length === 0;
  if (emptied) delete store.sessions[sessionId];
  else store.sessions[sessionId] = next;
  const persisted = writeStore(store, env);
  const key = directory === null ? null : memoryKey(directory, sessionId);
  if (persisted) {
    if (key !== null) memoryOverrides.delete(key);
    return emptied ? { ok: true, persisted } : { ok: true, persisted, override: { ...next } };
  }
  if (key !== null && !emptied) {
    memoryOverrides.set(key, { ...next });
    return { ok: true, persisted, override: { ...next } };
  }
  if (key !== null) memoryOverrides.delete(key);
  return { ok: false, persisted };
};

/**
 * Clear one session's override.
 * @param {string} sessionId
 * @param {object} [env]
 * @returns {boolean} whether the store was written
 */
export const clearSessionOverride = (sessionId, env = process.env) => {
  if (typeof sessionId !== 'string' || sessionId === '') return false;
  const directory = profileDirectory(env);
  if (directory !== null) memoryOverrides.delete(memoryKey(directory, sessionId));
  const store = readStore(env);
  if (!(sessionId in store.sessions)) return true;
  delete store.sessions[sessionId];
  return writeStore(store, env);
};