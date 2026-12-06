import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildSummary } from '../lib/core/build-sections.js';
import { normalizeEvents } from '../lib/core/normalize.js';
import { filterNoise } from '../lib/core/filter-noise.js';
import { commonRoot, extractFileOps, relativeTo, redirectedPaths } from '../lib/core/extract-file-ops.js';
import { commitSubject, extractCommits, formatCommits, COMMITS_KEPT } from '../lib/core/extract-commits.js';
import { FILES_PER_CATEGORY } from '../lib/core/format.js';

const userEvent = (seq, text) => ({
  type: 'user/message',
  seq,
  time: seq,
  data: { id: `u${seq}`, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } },
});

/** An assistant event carrying tool calls, in DSH's JSON-string argument form. */
const toolCalls = (seq, calls) => ({
  type: 'assistant/message',
  seq,
  time: seq,
  data: {
    message: {
      id: `a${seq}`,
      role: 'assistant',
      source: { kind: 'model', provider: 'p', model: 'm' },
      content: calls.map((call, index) => ({
        type: 'tool-call',
        // Call ids must be unique: a repeated id is one call, not two.
        id: `${call.name}-${seq}-${index}`,
        name: call.name,
        arguments: JSON.stringify(call.args),
      })),
    },
    stream: [],
  },
});

const blocksOf = (events) => filterNoise(normalizeEvents(events));
const summarize = (events) => buildSummary({ blocks: blocksOf(events) });

const sectionOf = (summary, title) => {
  const match = summary.text.match(new RegExp(`\\[${title}\\]\\n([\\s\\S]*?)(?:\\n\\n|$)`));
  return match === null ? null : match[1];
};

describe('extractFileOps', () => {
  it('classifies a read-shaped tool call as a read', () => {
    const ops = extractFileOps(blocksOf([toolCalls(2, [{ name: 'read', args: { file_path: '/repo/src/a.ts' } }])]));
    assert.deepEqual([...ops.read], ['/repo/src/a.ts']);
    assert.equal(ops.modified.size, 0);
  });

  it('classifies a write to an unseen path as created, and to a read path as modified', () => {
    const ops = extractFileOps(blocksOf([
      toolCalls(2, [{ name: 'read', args: { file_path: '/repo/src/a.ts' } }]),
      toolCalls(3, [{ name: 'edit', args: { file_path: '/repo/src/a.ts' } }]),
      toolCalls(4, [{ name: 'write', args: { file_path: '/repo/src/b.ts' } }]),
    ]));
    assert.deepEqual([...ops.modified], ['/repo/src/a.ts']);
    assert.deepEqual([...ops.created], ['/repo/src/b.ts']);
  });

  it('treats an unknown tool that names a path as a read', () => {
    const ops = extractFileOps(blocksOf([toolCalls(2, [{ name: 'custom_inspect', args: { path: '/repo/x.ts' } }])]));
    assert.deepEqual([...ops.read], ['/repo/x.ts']);
  });

  it('reads write targets out of shell redirections', () => {
    assert.deepEqual(redirectedPaths('npm test > out.log 2> err.log'), ['out.log', 'err.log']);
    assert.deepEqual(redirectedPaths('echo hi >> "build/report.txt"'), ['build/report.txt']);
    assert.deepEqual(redirectedPaths('ls -la'), []);
  });

  it('does not confuse a comparison operator with a redirect', () => {
    assert.deepEqual(redirectedPaths('if [ 1 -gt 0 ]; then echo ok; fi'), []);
  });

  it('does not read arrows, comparisons, or $null in an inline script as redirects', () => {
    // Issue 04: the live #1346 pollution — a `node -e` one-liner whose script
    // body contains `=>`, `>=` and `2>$null`. The old regex captured script
    // fragments (`d+=c).on('end',`, `=1215`, `$null`) as file paths.
    const command = `& 'D:\\miniconda3\\Library\\bin\\zstd.exe' -dc 'session.v4.jsonl.zstd' 2>$null | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{for(const l of d.split('\\n')){const e=JSON.parse(l);if(e.seq>=1215&&e.type!=='system/step'){console.log(e.seq,e.type)}}})"`;
    assert.deepEqual(redirectedPaths(command), []);
  });

  it('drops shell-variable redirect targets', () => {
    assert.deepEqual(redirectedPaths('cmd > $null 2>&1'), []);
  });

  it('drops code-fragment targets that carry code punctuation', () => {
    // A bare comparison without spaces (`x>y`) is a documented residual;
    // fragments carrying code punctuation are filtered out instead.
    assert.deepEqual(redirectedPaths(`echo a>b?'yes':'no'`), []);
  });

  it('keeps real redirect targets: Windows paths, /dev/null, quoted names', () => {
    assert.deepEqual(
      redirectedPaths('cmd > C:\\Users\\x\\out.log 2> /dev/null && echo hi >> "my file.txt"'),
      ['C:\\Users\\x\\out.log', '/dev/null', 'my file.txt'],
    );
  });
});

describe('commonRoot / relativeTo', () => {
  it('cropping keeps only the part below the shared directory', () => {
    const root = commonRoot(['/repo/src/a.ts', '/repo/src/core/b.ts']);
    assert.equal(root, '/repo/src/');
    assert.equal(relativeTo('/repo/src/core/b.ts', root), 'core/b.ts');
  });

  it('normalizes Windows separators', () => {
    const root = commonRoot(['C:\\repo\\src\\a.ts', 'C:\\repo\\src\\b.ts']);
    assert.equal(root, 'C:/repo/src/');
    assert.equal(relativeTo('C:\\repo\\src\\b.ts', root), 'b.ts');
  });

  it('crops a single path to its own directory', () => {
    assert.equal(commonRoot(['/repo/src/deep/a.ts']), '/repo/src/deep/');
  });
});

describe('commits', () => {
  it('reads the subject out of every common -m spelling', () => {
    assert.equal(commitSubject('git commit -m "fix: auth refresh"'), 'fix: auth refresh');
    assert.equal(commitSubject("git commit -m 'fix: auth refresh'"), 'fix: auth refresh');
    assert.equal(commitSubject('git commit -m"fix: auth refresh"'), 'fix: auth refresh');
    assert.equal(commitSubject('git commit --message="fix: auth refresh"'), 'fix: auth refresh');
  });

  it('reports a commit without -m as having no subject', () => {
    assert.equal(commitSubject('git commit -am'), '(no subject)');
  });

  it('ignores commands that are not commits', () => {
    assert.equal(commitSubject('git status'), null);
    assert.equal(commitSubject('npm test'), null);
  });

  it('gives the same command the same id across runs', () => {
    const once = extractCommits(blocksOf([toolCalls(2, [{ name: 'bash', args: { command: 'git commit -m "a b"' } }])]));
    const twice = extractCommits(blocksOf([toolCalls(2, [{ name: 'bash', args: { command: 'git commit -m "a b"' } }])]));
    assert.equal(once[0].id, twice[0].id);
    assert.equal(once[0].id.length, 7);
  });

  it('keeps only the newest commits', () => {
    const commits = Array.from({ length: COMMITS_KEPT + 4 }, (_, index) => ({ id: `id${index}`, subject: `s${index}` }));
    const formatted = formatCommits(commits);
    assert.equal(formatted.length, COMMITS_KEPT);
    assert.equal(formatted.at(-1), `id${COMMITS_KEPT + 3}: s${COMMITS_KEPT + 3}`);
  });
});

describe('Summary — Files And Changes', () => {
  it('lists modified, created and read files relative to their shared root', () => {
    const summary = summarize([
      userEvent(1, 'touch the auth module'),
      toolCalls(2, [
        { name: 'read', args: { file_path: '/repo/src/auth.ts' } },
        { name: 'edit', args: { file_path: '/repo/src/auth.ts' } },
        { name: 'write', args: { file_path: '/repo/src/new.ts' } },
      ]),
    ]);
    const section = sectionOf(summary, 'Files And Changes');
    assert.match(section, /Modified: auth\.ts/);
    assert.match(section, /Created: new\.ts/);
    assert.doesNotMatch(section, /Read:/, 'a modified file is not also listed as read');
  });

  it('omits the section when no file activity exists', () => {
    const summary = summarize([userEvent(1, 'just talk to me'), toolCalls(2, [{ name: 'bash', args: { command: 'ls' } }])]);
    assert.equal(sectionOf(summary, 'Files And Changes'), null);
  });

  it('caps each category and marks the overflow', () => {
    const calls = Array.from({ length: FILES_PER_CATEGORY + 3 }, (_, index) => ({
      name: 'read',
      args: { file_path: `/repo/src/f${index}.ts` },
    }));
    const summary = summarize([userEvent(1, 'read them all'), toolCalls(2, calls)]);
    const section = sectionOf(summary, 'Files And Changes');
    assert.match(section, /\(\+3 earlier\)/);
  });
});

describe('Summary — Commits', () => {
  it('lists commits as hash plus subject', () => {
    const summary = summarize([
      userEvent(1, 'commit the work'),
      toolCalls(2, [{ name: 'bash', args: { command: 'git commit -m "fix: refresh token"' } }]),
    ]);
    const section = sectionOf(summary, 'Commits');
    assert.match(section, /- [0-9a-f]{7}: fix: refresh token/);
  });

  it('omits the section when the session made no commits', () => {
    const summary = summarize([
      userEvent(1, 'run it'),
      toolCalls(2, [{ name: 'bash', args: { command: 'npm test' } }]),
    ]);
    assert.equal(sectionOf(summary, 'Commits'), null);
  });

  it('keeps the section in its fixed place before Tracked Commands and User Messages', () => {
    const summary = summarize([
      userEvent(1, 'first request please'),
      userEvent(2, 'second request please'),
      userEvent(3, 'third request please'),
      userEvent(4, 'fourth request please'),
      toolCalls(5, [{ name: 'bash', args: { command: 'git commit -m "x"' } }]),
    ]);
    assert.ok(summary.sections.indexOf('Files And Changes') < summary.sections.indexOf('Commits'));
    assert.ok(summary.sections.indexOf('Commits') < summary.sections.indexOf('User Messages'));
  });
});
