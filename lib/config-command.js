/**
 * `/vcc-config` — inspect and change this session's compaction settings.
 *
 * The profile Config stays the default; an override here applies to the current
 * session only, which is what a per-conversation decision needs. Because
 * `CommandResult` cannot reach the model, nothing here is appended to the
 * session: a settings change is not conversation.
 */

import {
  describeSettings,
  effectiveSettings,
  parseSettingsLine,
} from './core/session-settings.js';
import { clearSessionOverride, readSessionOverride, writeSessionOverride } from './session-store.js';
import { DEFAULT_SETTINGS } from './core/settings.js';
import { COMPACTOR } from './core/build-sections.js';

const DISABLED = 'dsh-vcc is disabled: set `enabled: true` in this plugin\'s config.';

const usage = () =>
  [
    `${COMPACTOR} settings for this session:`,
    '',
    '  /vcc-config                       show the effective settings',
    '  /vcc-config mode:auto             compact automatically on pressure',
    '  /vcc-config mode:manual           only /dsh-vcc',
    '  /vcc-config threshold:0.75        where automatic compaction fires',
    '  /vcc-config keep:2                user turns kept verbatim',
    '  /vcc-config tracked:docker,gh pr  commands remembered across compactions',
    '  /vcc-config reset                 fall back to the profile Config',
  ].join('\n');

/**
 * Execute one `/vcc-config` invocation.
 * @param {object} invocation DSH `CommandInvocation`
 * @param {object} [settings] resolved profile Config
 * @param {object} [env] environment used to locate the profile directory
 * @returns {object} DSH `CommandResult`
 */
export const runConfigCommand = (invocation, settings = DEFAULT_SETTINGS, env = process.env) => {
  if (settings.enabled === false) return { kind: 'error', text: DISABLED };

  const sessionId = invocation?.agent?.id;
  if (typeof sessionId !== 'string' || sessionId === '') {
    return { kind: 'error', text: 'dsh-vcc could not identify this session.' };
  }

  const parsed = parseSettingsLine(invocation?.rawInput);
  if (parsed.ok !== true) return { kind: 'error', text: `${parsed.text}\n\n${usage()}` };

  // Bare invocation: report what this session will actually do.
  if (parsed.reset !== true && Object.keys(parsed.patch).length === 0) {
    const override = readSessionOverride(sessionId, env);
    const effective = effectiveSettings(settings, override);
    const scope = override === undefined ? 'profile Config' : `this session (override: ${describeSettings({ ...DEFAULT_SETTINGS, ...override })})`;
    return {
      kind: 'success',
      text: `${COMPACTOR}: ${describeSettings(effective)} — from ${scope}.\n\n${usage()}`,
    };
  }

  if (parsed.reset === true) {
    clearSessionOverride(sessionId, env);
    return { kind: 'success', text: `${COMPACTOR}: this session is back on the profile Config (${describeSettings(settings)}).` };
  }

  const written = writeSessionOverride(sessionId, parsed.patch, env);
  const effective = effectiveSettings(settings, readSessionOverride(sessionId, env));
  // Three outcomes, three honest sentences. The old text claimed "applies"
  // even when nothing could be read back — the very case it was meant to
  // warn about — because the failure flag only covered the file write.
  let suffix = '';
  let scope = 'for this session';
  if (written.ok !== true) {
    suffix = '\n\nNote: this could not be applied — dsh-vcc found no directory it could write to. Put the value in the plugin config (cordis.patch.yml) instead.';
    scope = 'unchanged (still the profile Config)';
  } else if (written.persisted === false) {
    suffix = '\n\nNote: the override applies to this session but could not be saved to disk; it will be lost when dsh restarts.';
  }
  return { kind: 'success', text: `${COMPACTOR}: ${describeSettings(effective)} ${scope}.${suffix}` };
};
