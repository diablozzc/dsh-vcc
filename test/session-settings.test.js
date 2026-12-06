import assert from 'node:assert/strict';
import { describe, it, beforeEach, afterEach } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  SESSION_KEYS,
  describeSettings,
  effectiveSettings,
  parseSettingsLine,
  parseSettingsPatch,
} from '../lib/core/session-settings.js';
import {
  SESSIONS_FILE,
  clearSessionOverride,
  readSessionOverride,
  readStore,
  writeSessionOverride,
} from '../lib/session-store.js';
import { defaultHomeDirectory, profileDirectory } from '../lib/core/host-paths.js';
import { settingsForSession } from '../lib/session-settings.js';
import { runConfigCommand } from '../lib/config-command.js';
import { resolveSettings } from '../lib/core/settings.js';
import { apply } from '../lib/index.js';

const invocation = (rawInput, sessionId = 'sess-1') => ({
  commandId: 'c',
  agent: { id: sessionId, session: undefined },
  rawInput,
  attachments: [],
  signal: new AbortController().signal,
});

describe('parseSettingsPatch', () => {
  it('accepts every per-session key', () => {
    assert.deepEqual(SESSION_KEYS, ['mode', 'autoThreshold', 'keepTailTurns', 'trackedCommands']);
    const parsed = parseSettingsPatch({ mode: 'auto', autoThreshold: 0.6, keepTailTurns: 3, trackedCommands: ['docker'] });
    assert.equal(parsed.ok, true);
    assert.deepEqual(parsed.patch, { mode: 'auto', autoThreshold: 0.6, keepTailTurns: 3, trackedCommands: ['docker'] });
  });

  it('refuses a profile-wide key, because it is not a per-session concern', () => {
    const parsed = parseSettingsPatch({ enabled: false });
    assert.equal(parsed.ok, false);
    assert.match(parsed.text, /cannot be set per session/);
  });

  it('validates each value', () => {
    assert.equal(parseSettingsPatch({ mode: 'sometimes' }).ok, false);
    assert.equal(parseSettingsPatch({ autoThreshold: 0 }).ok, false);
    assert.equal(parseSettingsPatch({ autoThreshold: 2 }).ok, false);
    assert.equal(parseSettingsPatch({ keepTailTurns: -1 }).ok, false);
    assert.equal(parseSettingsPatch({ keepTailTurns: 1.5 }).ok, false);
    assert.equal(parseSettingsPatch({ trackedCommands: 'docker' }).ok, false);
  });

  it('trims, dedupes and drops blank tracked commands', () => {
    assert.deepEqual(parseSettingsPatch({ trackedCommands: [' docker ', 'docker', ''] }).patch.trackedCommands, ['docker']);
  });
});

describe('parseSettingsLine', () => {
  it('reads the short option names', () => {
    const parsed = parseSettingsLine('mode:auto threshold:0.75 keep:2 tracked:"gh pr",docker');
    assert.equal(parsed.ok, true);
    assert.deepEqual(parsed.patch, {
      mode: 'auto',
      autoThreshold: 0.75,
      keepTailTurns: 2,
      trackedCommands: ['gh pr', 'docker'],
    });
  });

  it('keeps a spaced command name whole only when it is quoted', () => {
    assert.equal(parseSettingsLine('tracked:gh pr').ok, false, 'unquoted space is not a command name');
    assert.equal(parseSettingsLine("tracked:'gh pr'").ok, true);
  });

  it('reads an empty line as "show me"', () => {
    assert.deepEqual(parseSettingsLine('   '), { ok: true, patch: {} });
  });

  it('reads reset', () => {
    assert.equal(parseSettingsLine('reset').reset, true);
  });

  it('rejects an unknown option instead of ignoring it', () => {
    const parsed = parseSettingsLine('mode:auto nope:1');
    assert.equal(parsed.ok, false);
    assert.match(parsed.text, /Unknown option "nope"/);
  });

  it('rejects free text that is not an option', () => {
    assert.equal(parseSettingsLine('make it faster').ok, false);
  });
});

describe('effectiveSettings', () => {
  const base = resolveSettings({ mode: 'manual', keepTailTurns: 1 });

  it('returns the base Config when there is no override', () => {
    assert.equal(effectiveSettings(base, undefined), base);
  });

  it('merges only the overridden keys', () => {
    const effective = effectiveSettings(base, { mode: 'auto' });
    assert.equal(effective.mode, 'auto');
    assert.equal(effective.keepTailTurns, 1, 'untouched key keeps the base value');
  });

  it('ignores a stored override that no longer validates', () => {
    assert.equal(effectiveSettings(base, { mode: 'bogus' }), base);
  });

  it('describes what a session will do in one line', () => {
    assert.match(describeSettings({ mode: 'auto', autoThreshold: 0.7, keepTailTurns: 2 }), /^auto · threshold 0.7 · keep 2/);
    assert.match(describeSettings({ mode: 'manual', keepTailTurns: 1 }), /^manual · keep 1/);
  });
});

describe('session store', () => {
  let directory;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'dsh-vcc-sessions-'));
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  const env = () => ({ DSH_PROFILE_DIR: directory });

  it('reads as empty when the file does not exist', () => {
    assert.deepEqual(readStore(env()).sessions, {});
    assert.equal(readSessionOverride('sess-1', env()), undefined);
  });

  it('round-trips one session override', () => {
    assert.equal(writeSessionOverride('sess-1', { mode: 'auto' }, env()).ok, true);
    assert.deepEqual(readSessionOverride('sess-1', env()), { mode: 'auto' });
    assert.equal(readSessionOverride('sess-2', env()), undefined, 'other sessions are untouched');
  });

  it('merges a later patch into the stored override', () => {
    writeSessionOverride('sess-1', { mode: 'auto' }, env());
    writeSessionOverride('sess-1', { autoThreshold: 0.5 }, env());
    assert.deepEqual(readSessionOverride('sess-1', env()), { mode: 'auto', autoThreshold: 0.5 });
  });

  it('clears one session and leaves the rest', () => {
    writeSessionOverride('a', { mode: 'auto' }, env());
    writeSessionOverride('b', { mode: 'auto' }, env());
    assert.equal(clearSessionOverride('a', env()), true);
    assert.equal(readSessionOverride('a', env()), undefined);
    assert.deepEqual(readSessionOverride('b', env()), { mode: 'auto' });
  });

  it('ignores a corrupt or unknown-version file instead of failing', () => {
    writeFileSync(join(directory, SESSIONS_FILE), '{ not json', 'utf8');
    assert.deepEqual(readStore(env()).sessions, {});
    writeFileSync(join(directory, SESSIONS_FILE), JSON.stringify({ version: 99, sessions: { a: { mode: 'auto' } } }), 'utf8');
    assert.deepEqual(readStore(env()).sessions, {});
  });

  it('reports failure instead of throwing when the profile directory is unknown', () => {
    assert.equal(writeSessionOverride('sess-1', { mode: 'auto' }, {}).ok, false);
    assert.equal(readSessionOverride('sess-1', {}), undefined);
  });

  it('reports whether the override reached the file', () => {
    const written = writeSessionOverride('sess-1', { mode: 'auto' }, env());
    assert.equal(written.ok, true);
    assert.equal(written.persisted, true);
    assert.deepEqual(written.override, { mode: 'auto' });
  });

  it('keeps the override in memory when the directory cannot be written', () => {
    // A path that can never hold a directory: every write throws, every read
    // finds nothing — the override must survive in-process anyway.
    const blocker = join(directory, 'blocker');
    writeFileSync(blocker, '', 'utf8');
    const blocked = () => ({ DSH_PROFILE_DIR: blocker });
    const written = writeSessionOverride('sess-mem', { mode: 'auto' }, blocked());
    assert.equal(written.ok, true, 'the override still applies to this process');
    assert.equal(written.persisted, false);
    assert.deepEqual(readSessionOverride('sess-mem', blocked()), { mode: 'auto' });
    assert.equal(clearSessionOverride('sess-mem', blocked()), true);
    assert.equal(readSessionOverride('sess-mem', blocked()), undefined);
  });

  it('never hands one directory overrides to another', () => {
    const blockerA = join(directory, 'blocker-a');
    const blockerB = join(directory, 'blocker-b');
    writeFileSync(blockerA, '', 'utf8');
    writeFileSync(blockerB, '', 'utf8');
    writeSessionOverride('sess-x', { mode: 'auto' }, { DSH_PROFILE_DIR: blockerA });
    assert.equal(readSessionOverride('sess-x', { DSH_PROFILE_DIR: blockerB }), undefined);
  });

  it('keeps sessions independent end to end', () => {
    const base = resolveSettings({ mode: 'manual' });
    writeSessionOverride('a', { mode: 'auto' }, env());
    assert.equal(settingsForSession(base, 'a', env()).mode, 'auto');
    assert.equal(settingsForSession(base, 'b', env()).mode, 'manual');
  });
});

describe('/vcc-config command', () => {
  let directory;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'dsh-vcc-config-'));
    process.env.DSH_PROFILE_DIR = directory;
  });

  afterEach(() => {
    delete process.env.DSH_PROFILE_DIR;
    rmSync(directory, { recursive: true, force: true });
  });

  const base = resolveSettings({ mode: 'manual' });

  it('shows the effective settings and where they came from', () => {
    const result = runConfigCommand(invocation(''), base);
    assert.equal(result.kind, 'success');
    assert.match(result.text, /manual · keep 1 — from profile Config/);
  });

  it('explains that this session overrides the profile', () => {
    runConfigCommand(invocation('mode:auto'), base);
    const result = runConfigCommand(invocation(''), base);
    assert.match(result.text, /from this session/);
  });

  it('switches one session to auto and leaves another alone', () => {
    const switched = runConfigCommand(invocation('mode:auto'), base);
    assert.equal(switched.kind, 'success');
    assert.match(switched.text, /auto/);
    assert.equal(settingsForSession(base, 'sess-1').mode, 'auto');
    assert.equal(settingsForSession(base, 'sess-2').mode, 'manual');
  });

  it('accepts several options at once', () => {
    runConfigCommand(invocation('mode:auto threshold:0.6 keep:3'), base);
    const effective = settingsForSession(base, 'sess-1');
    assert.equal(effective.autoThreshold, 0.6);
    assert.equal(effective.keepTailTurns, 3);
  });

  it('resets back to the profile Config', () => {
    runConfigCommand(invocation('mode:auto'), base);
    const result = runConfigCommand(invocation('reset'), base);
    assert.match(result.text, /back on the profile Config/);
    assert.equal(settingsForSession(base, 'sess-1').mode, 'manual');
  });

  it('says so plainly when the environment names no directory', () => {
    // ok:false — nothing applied. The old text claimed the override applied.
    const result = runConfigCommand(invocation('mode:auto'), base, {});
    assert.equal(result.kind, 'success');
    assert.match(result.text, /could not be applied/);
    assert.match(result.text, /cordis\.patch\.yml/);
    assert.doesNotMatch(result.text, /for this session/);
    assert.equal(settingsForSession(base, 'sess-1', {}).mode, 'manual', 'nothing changed');
  });

  it('warns that an unsaved override dies with the process', () => {
    const blocker = join(directory, 'blocker');
    writeFileSync(blocker, '', 'utf8');
    process.env.DSH_PROFILE_DIR = blocker;
    const result = runConfigCommand(invocation('mode:auto'), base);
    assert.equal(result.kind, 'success');
    assert.match(result.text, /could not be saved to disk/);
    assert.match(result.text, /for this session/);
    assert.equal(settingsForSession(base, 'sess-1').mode, 'auto', 'still applies in-process');
  });

  it('prints usage for a bad option', () => {
    const result = runConfigCommand(invocation('nope:1'), base);
    assert.equal(result.kind, 'error');
    assert.match(result.text, /Unknown option "nope"/);
    assert.match(result.text, /\/vcc-config mode:auto/);
  });

  it('refuses to act when the plugin is disabled', () => {
    const result = runConfigCommand(invocation('mode:auto'), resolveSettings({ enabled: false }));
    assert.equal(result.kind, 'error');
    assert.match(result.text, /disabled/);
  });

  it('needs a session to scope the change to', () => {
    const result = runConfigCommand({ rawInput: 'mode:auto', agent: {} }, base);
    assert.equal(result.kind, 'error');
    assert.match(result.text, /could not identify this session/);
  });
});

describe('host paths', () => {
  // The real host process resolves from process.env; a synthetic env must
  // never guess at a real home, or tests would write into ~/.dsh.
  const vars = ['DSH_PROFILE_DIR', 'DSH_HOME', 'DSH_PROFILE'];
  let saved;

  beforeEach(() => {
    saved = vars.map((name) => [name, process.env[name]]);
    for (const name of vars) delete process.env[name];
  });

  afterEach(() => {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('falls back to the DSH default home only for the real process env', () => {
    assert.equal(profileDirectory(process.env), defaultHomeDirectory());
    assert.equal(profileDirectory(process.env), join(homedir(), '.dsh'));
  });

  it('keeps resolving null for a synthetic env', () => {
    assert.equal(profileDirectory({}), null);
    assert.equal(profileDirectory({ DSH_HOME: 'C:/h' }), null, 'DSH_HOME alone is not a profile');
  });
});

describe('registration', () => {
  const recordingCtx = () => {
    const commands = [];
    const events = [];
    const ctx = {
      commands: { register: (definition) => { commands.push(definition); return () => {}; } },
      tools: { register: () => () => {} },
      sessionProjections: { register: () => {} },
      on: (event) => { events.push(event); return () => {}; },
      effect: (factory) => factory(),
      get: () => undefined,
    };
    return { ctx, commands, events };
  };

  it('registers the three commands', async () => {
    const { ctx, commands } = recordingCtx();
    await apply(ctx, undefined);
    assert.deepEqual(commands.map((definition) => definition.name), ['dsh-vcc', 'vcc-config', 'vcc-recall']);
  });

  it('watches the turn boundary even in manual mode, so a per-session override can enable auto', async () => {
    const { ctx, events } = recordingCtx();
    await apply(ctx, { mode: 'manual' });
    assert.deepEqual(events, ['agent/turn-stopping']);
  });
});
