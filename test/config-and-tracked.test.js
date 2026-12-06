import assert from 'node:assert/strict';
import { describe, it, beforeEach, afterEach } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { resolveSettings, DEFAULT_SETTINGS, MODES } from '../lib/core/settings.js';
import { apply } from '../lib/index.js';
import { runCompactCommand } from '../lib/command.js';
import {
  extractTrackedCommands,
  formatTrackedCommands,
  findTopLevelInvocations,
  unquotedSeparators,
  COMMANDS_PER_NAME,
} from '../lib/core/tracked-commands.js';
import { normalizeEvents } from '../lib/core/normalize.js';
import { filterNoise } from '../lib/core/filter-noise.js';
import { buildSummary } from '../lib/core/build-sections.js';
import { writeDebugSnapshot, DEBUG_FILE } from '../lib/core/debug-snapshot.js';
import { profileDirectory } from '../lib/core/host-paths.js';

const userEvent = (seq, text) => ({
  type: 'user/message',
  seq,
  time: seq,
  data: { id: `u${seq}`, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } },
});

const bashEvent = (seq, command) => ({
  type: 'assistant/message',
  seq,
  time: seq,
  data: {
    message: {
      id: `a${seq}`,
      role: 'assistant',
      source: { kind: 'model', provider: 'p', model: 'm' },
      content: [{ type: 'tool-call', id: `c${seq}`, name: 'bash', arguments: JSON.stringify({ command }) }],
    },
    stream: [],
  },
});

const blocksOf = (events) => filterNoise(normalizeEvents(events));
const sectionOf = (summary, title) => {
  const match = summary.text.match(new RegExp(`\\[${title}\\]\\n([\\s\\S]*?)(?:\\n\\n|$)`));
  return match === null ? null : match[1];
};

describe('resolveSettings', () => {
  it('returns the documented defaults when no Config is supplied', () => {
    assert.deepEqual(resolveSettings(undefined), {
      enabled: true,
      mode: 'manual',
      keepTailTurns: 1,
      trackedCommands: [],
      debug: false,
      autoThreshold: 0.8,
    });
  });

  it('accepts every documented mode', () => {
    for (const mode of MODES) assert.equal(resolveSettings({ mode }).mode, mode);
  });

  it('rejects an unknown mode with a readable error', () => {
    assert.throws(() => resolveSettings({ mode: 'sometimes' }), /"mode" must be one of manual \| auto \| override/);
  });

  it('rejects a non-boolean switch', () => {
    assert.throws(() => resolveSettings({ enabled: 'yes' }), /"enabled" must be a boolean/);
  });

  it('rejects a negative or fractional KeepTail', () => {
    assert.throws(() => resolveSettings({ keepTailTurns: -1 }), /keepTailTurns/);
    assert.throws(() => resolveSettings({ keepTailTurns: 1.5 }), /keepTailTurns/);
  });

  it('trims, dedupes and drops blank tracked command names', () => {
    assert.deepEqual(resolveSettings({ trackedCommands: [' docker ', 'docker', '', '  '] }).trackedCommands, ['docker']);
  });

  it('rejects a tracked command that is not a string', () => {
    assert.throws(() => resolveSettings({ trackedCommands: ['ok', 7] }), /trackedCommands/);
  });

  it('ignores unknown keys instead of failing', () => {
    assert.equal(resolveSettings({ somethingNew: true }).mode, DEFAULT_SETTINGS.mode);
  });
});

describe('shell command scanning', () => {
  it('finds top-level invocations but not a quoted one', () => {
    assert.deepEqual(findTopLevelInvocations('docker ps && echo "a; docker rm"', 'docker'), [0]);
  });

  it('does not match a longer command that merely starts with the name', () => {
    assert.deepEqual(findTopLevelInvocations('docker-compose up', 'docker'), []);
  });

  it('skips VAR= prefixes and sudo to find the real command', () => {
    assert.deepEqual(findTopLevelInvocations('FOO=1 sudo -u root kubectl get pods', 'kubectl'), [0]);
  });

  it('tracks only unquoted separators', () => {
    assert.equal(unquotedSeparators('a "b;c" d;e').length, 1);
  });
});

describe('Tracked Commands', () => {
  it('records an invocation of a tracked name', () => {
    const byCommand = extractTrackedCommands(blocksOf([bashEvent(2, 'docker compose up -d')]), ['docker']);
    assert.deepEqual([...byCommand.get('docker')], ['docker compose up -d']);
  });

  it('ignores an untracked command', () => {
    const byCommand = extractTrackedCommands(blocksOf([bashEvent(2, 'npm test')]), ['docker']);
    assert.equal(byCommand.get('docker').size, 0);
  });

  it('also finds a tracked command run over ssh', () => {
    const byCommand = extractTrackedCommands(blocksOf([bashEvent(2, 'ssh prod "kubectl get pods"')]), ['ssh', 'kubectl']);
    assert.equal(byCommand.get('kubectl').size, 1);
  });

  it('renders one line per name with entries joined by a pipe', () => {
    const byCommand = extractTrackedCommands(
      blocksOf([bashEvent(2, 'docker ps'), bashEvent(3, 'docker images')]),
      ['docker'],
    );
    assert.deepEqual(formatTrackedCommands(byCommand), ['docker: docker ps | docker images']);
  });

  it('keeps only the newest entries per name', () => {
    const events = Array.from({ length: COMMANDS_PER_NAME + 3 }, (_, index) => bashEvent(index + 2, `docker run img${index}`));
    const lines = formatTrackedCommands(extractTrackedCommands(blocksOf(events), ['docker']));
    assert.match(lines[0], /^docker: \(\+3 earlier\) /);
    assert.ok(lines[0].endsWith(`img${COMMANDS_PER_NAME + 2}`), 'the newest entry is last');
  });

  it('renders no section when nothing is configured or nothing matched', () => {
    const none = buildSummary({ blocks: blocksOf([bashEvent(2, 'docker ps')]), trackedCommands: [] });
    assert.equal(sectionOf(none, 'Tracked Commands'), null);

    const unmatched = buildSummary({ blocks: blocksOf([bashEvent(2, 'ls')]), trackedCommands: ['docker'] });
    assert.equal(sectionOf(unmatched, 'Tracked Commands'), null);
  });

  it('renders the section when a tracked command ran', () => {
    const summary = buildSummary({ blocks: blocksOf([bashEvent(2, 'docker ps')]), trackedCommands: ['docker'] });
    assert.match(sectionOf(summary, 'Tracked Commands'), /- docker: docker ps/);
  });
});

describe('plugin registration and Config', () => {
  const recordingCtx = () => {
    const registered = [];
    const registeredTools = [];
    const ctx = {
      commands: { register: (definition) => { registered.push(definition); return () => {}; } },
      tools: { register: (definition) => { registeredTools.push(definition); return () => {}; } },
      sessionProjections: { register: () => {} },
      effect: (factory) => factory(),
    };
    return { ctx, registered, registeredTools };
  };

  it('fails to load on an invalid Config instead of running half-configured', async () => {
    const { ctx } = recordingCtx();
    // apply is async (it awaits the projection registration), so the guard
    // surfaces as a rejection rather than a synchronous throw.
    await assert.rejects(() => apply(ctx, { mode: 'nope' }), /"mode"/);
  });

  it('passes the resolved settings to the handler', async () => {
    const { ctx, registered } = recordingCtx();
    await apply(ctx, { enabled: false });
    const result = registered[0].handler({ rawInput: '', agent: {} });
    assert.equal(result.kind, 'error');
    assert.match(result.text, /disabled/);
  });

  it('uses keepTailTurns as the KeepTail default', () => {
    const session = makeSession();
    const result = runCompactCommand({}, invocation('', session), { ...DEFAULT_SETTINGS, keepTailTurns: 2 });
    // Two user turns and a KeepTail of 2 → nothing precedes the tail.
    assert.equal(result.kind, 'error');
    assert.match(result.text, /Nothing to compact/);
  });
});

describe('debug snapshot', () => {
  let directory;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'dsh-vcc-'));
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it('resolves the profile directory from the environment', () => {
    assert.equal(profileDirectory({ DSH_PROFILE_DIR: 'C:/p' }), 'C:/p');
    assert.equal(profileDirectory({ DSH_HOME: 'C:/h', DSH_PROFILE: 'desktop' }), join('C:/h', 'profiles', 'desktop'));
    assert.equal(profileDirectory({}), null);
  });

  it('writes into the profile directory, not the system temp directory', () => {
    const path = writeDebugSnapshot({ ok: true }, { DSH_PROFILE_DIR: directory });
    assert.equal(path, join(directory, DEBUG_FILE));
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { ok: true });
  });

  it('returns null instead of throwing when there is nowhere to write', () => {
    assert.equal(writeDebugSnapshot({ ok: true }, {}), null);
  });
});

// --- minimal fake Session, mirroring DSH's append-time validation ------------

const MESSAGE_SOURCE_KINDS = new Set(['user', 'model', 'tool', 'system-prompt']);

const makeSession = (events = [
  { seq: 0, type: 'user/message', data: { id: 'u0', role: 'user', content: [{ type: 'text', text: 'fix the login bug in auth' }], source: { kind: 'user' } } },
  { seq: 1, type: 'assistant/message', data: { message: { id: 'a1', role: 'assistant', source: { kind: 'model', provider: 'p', model: 'm' }, content: [{ type: 'text', text: 'On it.' }] }, stream: [] } },
  { seq: 2, type: 'user/message', data: { id: 'u2', role: 'user', content: [{ type: 'text', text: 'now run the tests please' }], source: { kind: 'user' } } },
]) => {
  const bySeq = new Map(events.map((event) => [event.seq, event]));
  const session = {
    surface: { nodes: events.map((event) => event.seq), replaceGeneration: 0, contentGeneration: 0 },
    appends: [],
    returned: undefined,
    eventAt: (seq) => bySeq.get(seq),
    append(type, data, opts = {}) {
      if (typeof data.id !== 'string' || data.id === '') throw new TypeError('message id is required');
      if (data.role === undefined) throw new TypeError('role is required');
      if (!MESSAGE_SOURCE_KINDS.has(data.source?.kind) && !String(data.source?.kind).endsWith('-summary')) {
        throw new TypeError(`unknown message source kind ${data.source?.kind}`);
      }
      if (!Array.isArray(data.content)) throw new TypeError('content must be an array');
      if (opts.surfaceOp?.op === 'replace') {
        const wanted = opts.sourceEventSeqs ?? [];
        if (wanted.length !== session.surface.nodes.length - 1) {
          throw new Error('surface replace: sourceEventSeqs must include every shadowed surface node');
        }
      }
      session.appends.push({ type, data, opts });
      return { seq: 99, type, data };
    },
  };
  return session;
};

const invocation = (rawInput, session) => ({
  commandId: 'cmd',
  agent: { id: 'sess', session },
  rawInput,
  attachments: [],
  signal: new AbortController().signal,
});
