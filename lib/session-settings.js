/**
 * The settings one session actually runs with.
 *
 * Combines the profile Config with this session's stored override. Every caller
 * that needs settings per invocation goes through here, so a session's choice
 * cannot apply on one code path and not another.
 */

import { effectiveSettings } from './core/session-settings.js';
import { readSessionOverride } from './session-store.js';
import { DEFAULT_SETTINGS } from './core/settings.js';

/**
 * @param {object} [base] resolved profile Config
 * @param {string} [sessionId] session whose override applies
 * @param {object} [env] environment used to locate the profile directory
 * @returns {object} effective settings for this session
 */
export const settingsForSession = (base = DEFAULT_SETTINGS, sessionId, env = process.env) =>
  effectiveSettings(base, readSessionOverride(sessionId, env));
