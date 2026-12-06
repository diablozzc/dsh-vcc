import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { apply } from '../lib/index.js';
import { runRecall, runParsedRecall, entriesForScope, compactionShadowedSeqs } from '../lib/recall.js';
import { runRecallCommand, RECALL_SOURCE_KIND } from '../lib/recall-command.js';
import { parseRecallRequest, parseRecallCommandLine } from '../lib/core/recall-request.js';
import {
  buildEntries,
  searchEntries,
  touchedFiles,
  formatSearch,
  capOutput,
  RECALL_OUTPUT_CHARS,
} from '../lib/core/recall.js';

/** A session with a visible surface and a larger shadowed log. */
const makeSession = ({ surface = [1, 2], all = [], shadow = [] } = {}) => {
  const events = new Map();
  const add = (seq, type, data) => events.set(seq, { seq, type, time: seq, data });
  add(1, 'user/message', { id: 'u1', role: 'user', content: [{ type: 'text', text: 'please fix the auth token refresh' }], source: { kind: 'user' } });
  add(2, 'assistant/message', {
    message: {
      id: 'a2',
      role: 'assistant',
      source: { kind: 'model', provider: 'p', model: 'm' },
      content: [
        { type: 'text', text: 'Reading the auth module.' },
        { type: 'tool-call', id: 'c1', name: 'read', arguments: JSON.stringify({ file_path: '/repo/src/auth.ts' }) },
      ],
    },
    stream: [],
  });
  add(3, 'tool/result', { message: { id: 'r3', role: 'tool', source: { kind: 'tool', callId: 'c1' }, toolCallId: 'c1', content: [{ type: 'text', text: 'export function refresh() { /* token */ }' }] } });
  add(4, 'user/message', { id: 'u4', role: 'user', content: [{ type: 'text', text: 'now run the test suite' }], source: { kind: 'user' } });
  add(5, 'assistant/message', {
    message: {
      id: 'a5', role: 'assistant', source: { kind: 'model', provider: 'p', model: 'm' },
      content: [{ type: 'tool-call', id: 'c2', name: 'edit', arguments: JSON.stringify({ file_path: '/repo/src/auth.ts' }) }],
    },
    stream: [],
  });
  // Summary events carrying Compaction metadata, as real session logs record
  // it: top-level `surfaceOp` (the range replaced — which may run backwards)
  // and `sourceEventSeqs` (the seqs the Summary covers).
  for (const op of shadow) {
    events.set(op.seq, {
      seq: op.seq,
      type: 'session/summary',
      time: op.seq,
      surfaceOp: { op: 'replace', startSeq: op.startSeq, endSeq: op.endSeq },
      sourceEventSeqs: op.sourceEventSeqs ?? [],
    });
  }

  return {
    surface: { nodes: surface },
    eventAt: (seq) => events.get(seq),
    ownEvents: () => [...events.values()].filter((event) => all.length === 0 || all.includes(event.seq)),
    appends: [],
    append(type, data, opts = {}) {
      this.appends.push({ type, data, opts });
      return { seq: 99, type, data };
    },
  };
};

const invocation = (rawInput, session) => ({
  commandId: 'cmd',
  agent: { id: 'sess', session },
  rawInput,
  attachments: [],
  signal: new AbortController().signal,
});

describe('recall request parsing', () => {
  it('rejects an empty request and names the options', () => {
    const parsed = parseRecallRequest({});
    assert.equal(parsed.ok, false);
    assert.match(parsed.text, /query, range/);
  });

  it('rejects an unknown scope', () => {
    const parsed = parseRecallRequest({ query: 'auth', scope: 'everything' });
    assert.equal(parsed.ok, false);
    assert.match(parsed.text, /Invalid scope/);
  });

  it('rejects a reversed range', () => {
    const parsed = parseRecallRequest({ range: [9, 2] });
    assert.equal(parsed.ok, false);
    assert.match(parsed.text, /from must be <= to/);
  });

  it('names the parameters an action cannot use instead of dropping them', () => {
    const parsed = parseRecallRequest({ expand: [3], query: 'auth' });
    assert.equal(parsed.ok, true);
    assert.match(parsed.note, /Ignored: query/);
    assert.match(parsed.note, /expand runs alone/);
  });

  it('treats #N:path as a drill and ignores the rest', () => {
    const parsed = parseRecallRequest({ query: '#12:auth.ts:40:20', page: 2 });
    assert.equal(parsed.action.kind, 'drill');
    assert.equal(parsed.action.index, 12);
    assert.equal(parsed.action.path, 'auth.ts');
    assert.equal(parsed.action.offset, 40);
    assert.equal(parsed.action.limit, 20);
  });

  it('parses the command line keyword syntax', () => {
    const parsed = parseRecallCommandLine('auth token scope:all page:2');
    assert.equal(parsed.ok, true);
    assert.equal(parsed.action.query, 'auth token');
    assert.equal(parsed.scope, 'all');
    assert.equal(parsed.page, 2);
  });

  it('prints usage for an empty command line', () => {
    const parsed = parseRecallCommandLine('   ');
    assert.equal(parsed.ok, false);
    assert.match(parsed.text, /Usage: \/vcc-recall/);
  });
});

describe('recall search', () => {
  const entries = buildEntries([
    { seq: 1, type: 'user/message', data: { content: [{ type: 'text', text: 'fix the auth token' }] } },
    { seq: 2, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'the token refresh is broken' }] } } },
    { seq: 3, type: 'user/message', data: { content: [{ type: 'text', text: 'run the tests' }] } },
  ]);

  it('OR-matches multi-word queries', () => {
    const { hits } = searchEntries(entries, 'auth tests');
    assert.equal(hits.length, 2);
  });

  it('ranks a rarer term above a common one', () => {
    const { hits } = searchEntries(entries, 'token tests');
    // "tests" appears in one entry, "token" in two, so the rarer term wins.
    assert.equal(hits[0].entry.index, 3);
  });

  it('falls back to keywords when the regex matches nothing', () => {
    const { hits, mode } = searchEntries(entries, 'auth|nothing-here');
    assert.equal(mode, 'regex');
    assert.ok(hits.length > 0);
    const fallback = searchEntries(entries, '[[[');
    assert.equal(fallback.mode, 'terms');
  });

  it('aggregates the files an entry named', () => {
    const withFiles = buildEntries([
      { seq: 9, type: 'assistant/message', data: { message: { content: [{ type: 'tool-call', id: 'c', name: 'read', arguments: JSON.stringify({ file_path: '/repo/a.ts' }) }] } } },
    ]);
    assert.deepEqual(touchedFiles(withFiles).map((file) => file.path), ['/repo/a.ts']);
  });
});

describe('recall output', () => {
  it('pages search results five at a time and says so', () => {
    const hits = Array.from({ length: 7 }, (_, index) => ({ entry: { index, role: 'user', summary: `s${index}`, text: `s${index}` }, snippet: `s${index}` }));
    const text = formatSearch(hits, { query: 's', page: 1, scope: 'lineage', mode: 'terms' });
    assert.match(text, /Page 1\/2 \(7 matches\)/);
    assert.match(text, /page:2/);
  });

  it('reports an out-of-range page instead of pretending there are no matches', () => {
    const hits = [{ entry: { index: 1, role: 'user', summary: 'x', text: 'x' }, snippet: 'x' }];
    const text = formatSearch(hits, { query: 'x', page: 5, scope: 'lineage', mode: 'terms' });
    assert.match(text, /outside the available range 1-1/);
  });

  it('clips one result at 50 KB with a warning before the cut', () => {
    const text = capOutput('x'.repeat(RECALL_OUTPUT_CHARS + 100));
    assert.match(text, /^Warning: output clipped/);
    assert.match(text, /\[clipped at 50 KB\]/);
  });

  it('leaves a short result untouched', () => {
    assert.equal(capOutput('short'), 'short');
  });
});

describe('running recall against a session', () => {
  it('searches the visible surface by default', () => {
    const session = makeSession({ surface: [1, 2] });
    const text = runRecall(session, { query: 'auth' });
    assert.match(text, /#1 \[user\]/);
  });

  it('reads the whole log with scope:"all"', () => {
    const session = makeSession({ surface: [1, 2] });
    const text = runRecall(session, { query: 'test suite', scope: 'all' });
    assert.match(text, /#4/);
  });

  it('reads a range in order', () => {
    const session = makeSession({ surface: [1, 2, 3, 4] });
    const text = runRecall(session, { range: [1, 4] });
    assert.match(text, /Range #1\.\.#4/);
    assert.match(text, /#1 \[user\]/);
    assert.match(text, /#4 \[user\]/);
  });

  it('expands one entry to its full text', () => {
    const session = makeSession({ surface: [1, 2, 3] });
    const text = runRecall(session, { expand: [3] });
    assert.match(text, /Expanded #3/);
    assert.match(text, /export function refresh/);
  });

  it('refuses to expand an entry the session does not have', () => {
    const session = makeSession({ surface: [1, 2] });
    assert.match(runRecall(session, { expand: [99] }), /Cannot expand indices outside session history: 99/);
  });

  it('lists touched files with their references', () => {
    const session = makeSession({ surface: [1, 2, 3, 4, 5] });
    const text = runRecall(session, { mode: 'touched' });
    assert.match(text, /files touched/);
    assert.match(text, /\/repo\/src\/auth\.ts/);
    assert.match(text, /#2 \(read\)/);
  });

  it('drills into a file carried by one entry', () => {
    const session = makeSession({ surface: [1, 2, 3, 4, 5] });
    const text = runRecall(session, { query: '#2:auth.ts' });
    assert.match(text, /#2 .*auth\.ts/);
  });

  it('names the files an entry did not carry', () => {
    const session = makeSession({ surface: [1, 2, 3, 4, 5] });
    const text = runRecall(session, { query: '#2:nope.ts' });
    assert.match(text, /does not name "nope\.ts"/);
  });
});

describe('/vcc-recall command', () => {
  it('shows the answer in chat and appends it for the model', () => {
    const session = makeSession({ surface: [1, 2, 3, 4] });
    const result = runRecallCommand(invocation('auth token', session), {});
    assert.equal(result.kind, 'success');
    assert.match(result.text, /#1 \[user\]/);
    assert.equal(session.appends.length, 1);
    assert.equal(session.appends[0].data.source.kind, RECALL_SOURCE_KIND);
  });

  it('returns usage instead of crashing on an empty query', () => {
    const session = makeSession();
    const result = runRecallCommand(invocation('', session), {});
    assert.equal(result.kind, 'error');
    assert.match(result.text, /Usage/);
  });

  it('does not append anything when the plugin is disabled', () => {
    const session = makeSession();
    const result = runRecallCommand(invocation('auth', session), { enabled: false });
    assert.equal(result.kind, 'error');
    assert.equal(session.appends.length, 0);
  });
});

describe('Compaction-aware recall', () => {
  it('reads replaced ranges in either direction and covers recorded seqs', () => {
    const session = makeSession({
      surface: [],
      all: [],
      shadow: [{ seq: 10, startSeq: 8, endSeq: 3, sourceEventSeqs: [9, 11] }],
    });
    const shadowed = compactionShadowedSeqs(session);
    assert.ok(shadowed.has(3) && shadowed.has(8), 'the whole range, forwards or backwards');
    assert.ok(shadowed.has(9) && shadowed.has(11), 'the seqs the Summary records');
    assert.ok(!shadowed.has(2) && !shadowed.has(10), 'neither a seq outside the range nor the Summary itself');
  });

  it('falls back to the whole log when the visible path has no match', () => {
    const session = makeSession({
      surface: [1, 2],
      all: [1, 2, 3, 4, 5, 6],
      shadow: [{ seq: 6, startSeq: 5, endSeq: 3, sourceEventSeqs: [4] }],
    });
    // "test suite" lives only in #4, which the Compaction replaced.
    const text = runRecall(session, { query: 'test suite' });
    assert.match(text, /showing entries a Compaction replaced \(scope:'all'\)/);
    assert.match(text, /#4/);
    assert.doesNotMatch(text, /edited or retried branches/);
  });

  it('says there are no matches anywhere instead of inventing a fallback', () => {
    const session = makeSession({
      surface: [1, 2],
      all: [1, 2, 3, 4, 5, 6],
      shadow: [{ seq: 6, startSeq: 5, endSeq: 3, sourceEventSeqs: [] }],
    });
    const text = runRecall(session, { query: 'zzz-nothing' });
    assert.match(text, /No matches/);
    assert.doesNotMatch(text, /showing entries/);
  });

  it('names both reasons when the range hits Compaction-replaced and branched entries', () => {
    const session = makeSession({
      surface: [1, 2],
      all: [1, 2, 4, 5, 6],
      shadow: [{ seq: 6, startSeq: 5, endSeq: 5, sourceEventSeqs: [] }],
    });
    const text = runRecall(session, { range: [4, 5] });
    assert.match(text, /entries a Compaction replaced and entries from edited or retried branches \(scope:'all'\)/);
  });

  it('splits the expand note between Compaction-replaced and branched entries', () => {
    const session = makeSession({
      surface: [1, 2],
      all: [1, 2, 4, 5, 6],
      shadow: [{ seq: 6, startSeq: 5, endSeq: 5, sourceEventSeqs: [] }],
    });
    const text = runRecall(session, { expand: [4, 5] });
    assert.match(text, /#5 was replaced by a Compaction; #4 is not on the current conversation path \(edited or retried branch\)/);
  });

  it('falls back to the whole log for touched files and says why', () => {
    const session = makeSession({
      surface: [1],
      all: [1, 2, 6],
      shadow: [{ seq: 6, startSeq: 2, endSeq: 2, sourceEventSeqs: [] }],
    });
    const text = runRecall(session, { mode: 'touched' });
    assert.match(text, /No file operations on the current conversation path; showing entries a Compaction replaced \(scope:'all'\)/);
    assert.match(text, /\/repo\/src\/auth\.ts/);
    assert.match(text, /#2 \(read\)/);
  });

  it('leaves the scoped path alone when scope is already all', () => {
    const session = makeSession({
      surface: [1, 2],
      all: [1, 2, 4, 5],
      shadow: [{ seq: 6, startSeq: 5, endSeq: 4, sourceEventSeqs: [] }],
    });
    // Wide search finds nothing on its own path; scope:'all' means no fallback.
    const text = runRecall(session, { query: 'zzz-nothing', scope: 'all' });
    assert.doesNotMatch(text, /showing entries/);
    assert.match(text, /No matches/);
  });
});

describe('plugin registration', () => {
  const recordingCtx = () => {
    const commands = [];
    const tools = [];
    const ctx = {
      commands: { register: (definition) => { commands.push(definition); return () => {}; } },
      tools: { register: (definition) => { tools.push(definition); return () => {}; } },
      sessionProjections: { register: () => {} },
      effect: (factory) => factory(),
    };
    return { ctx, commands, tools };
  };

  it('registers the commands and the recall tool', async () => {
    const { ctx, commands, tools } = recordingCtx();
    await apply(ctx, undefined);
    assert.deepEqual(commands.map((definition) => definition.name), ['dsh-vcc', 'vcc-config', 'vcc-recall']);
    assert.equal(tools.length, 1);
    assert.equal(tools[0].name, 'vcc_recall');
  });

  it('describes the recall tool so a model can discover it', async () => {
    const { ctx, tools } = recordingCtx();
    await apply(ctx, undefined);
    assert.match(tools[0].description, /compaction removed/);
    assert.deepEqual(Object.keys(tools[0].parameters.properties).sort(), ['expand', 'mode', 'page', 'query', 'range', 'scope']);
  });

  it('runs the tool through the session and renders text', async () => {
    const { ctx, tools } = recordingCtx();
    await apply(ctx, undefined);
    const session = makeSession({ surface: [1, 2, 3] });
    const value = await tools[0].execute({ query: 'auth' }, { agent: { id: 's', session } });
    const blocks = tools[0].output.render({}, value);
    assert.equal(blocks[0].type, 'text');
    assert.match(blocks[0].text, /#1 \[user\]/);
  });
});
