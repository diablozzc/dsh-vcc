/**
 * Deterministic synthetic sessions for the benchmark.
 *
 * The event structure mirrors `test/command.test.js` exactly — the same
 * `user/message` / `assistant/message` / `tool/result` shapes DSH appends — so
 * the bench exercises the same code paths the test suite does. Every random
 * choice comes from a seeded PRNG (mulberry32), so the same seed always
 * produces the same session, byte for byte. No clock, no network, no model:
 * the benchmark is reproducible offline.
 *
 * Why tool-heavy turns: a real DSH session is dominated by tool calls and
 * their bulky results, and the Summary deliberately drops result bodies
 * ("the result body is recall material, not narrative"). A text-only session
 * is therefore the worst case for a transcript-preserving summarizer — the
 * benchmark models the session shape the plugin actually targets.
 *
 * Each user turn embeds a unique lowercase "needle" token plus a file path and
 * a command, echoed back in the closing assistant reply, so Recall probes have
 * something concrete to look for on both the visible surface and the full log.
 * Every turn is five surface events:
 *
 *   1. user/message        — the request, carrying the needle token
 *   2. assistant/message   — two tool calls (a `read` and a `bash`), no text
 *   3. tool/result         — bulky simulated file content for the read
 *   4. tool/result         — bulky simulated test output for the bash
 *   5. assistant/message   — the closing reply, echoing the needle token
 *
 * The turn is tool-pairing balanced (two calls, two results), so every user
 * turn boundary is a safe KeepTail cut.
 */

/** mulberry32: a tiny, fast, well-distributed seeded PRNG. @param {number} seed */
export const mulberry32 = (seed) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const TOPICS = [
  'login flow',
  'billing webhook',
  'search index',
  'session store',
  'retry policy',
  'export pipeline',
  'rate limiter',
  'audit log',
];

const PATHS = [
  'src/auth/login.ts',
  'src/billing/webhook.ts',
  'src/search/index.ts',
  'src/store/session.ts',
  'src/net/retry.ts',
  'src/export/pipeline.ts',
  'src/limits/rate.ts',
  'src/audit/log.ts',
];

const COMMANDS = [
  'npm test',
  'npm run build',
  'git commit -m "wire it up"',
  'git rebase main',
  'pnpm lint',
  'node --test',
];

const FILLER = [
  'The staging logs show a intermittent timeout that only appears under load.',
  'We agreed last week to keep the public surface unchanged for now.',
  'A teammate hit this on the review branch and could not reproduce it locally.',
  'The numbers shifted after the last deploy, so please double-check the baseline.',
  'This came up again in triage; the workaround is fragile and worth replacing.',
  'Design asked for the same behaviour on both platforms before shipping.',
];

/** Pools for the bulky, deterministic tool outputs. */
const CODE_LINES = [
  'export function handleRequest(ctx) {',
  '  const parsed = parsePayload(ctx.body);',
  '  if (!parsed.ok) return ctx.fail(parsed.error);',
  '  const scoped = await resolveScope(ctx.auth, parsed.resource);',
  '  for (const item of scoped.items) {',
  '    await applyRule(item, ctx.policy);',
  '  }',
  '  ctx.metrics.observe("handled", scoped.items.length);',
  '  return ctx.ok({ count: scoped.items.length });',
  '}',
  'const CACHE_TTL_MS = 30_000;',
  'let cache = new Map();',
  'export function cached(key, load) {',
  '  const hit = cache.get(key);',
  '  if (hit !== undefined && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;',
  '  const value = load();',
  '  cache.set(key, { at: Date.now(), value });',
  '  return value;',
  '}',
  'function normalize(value) {',
  '  return String(value).trim().toLowerCase();',
  '}',
];

const TEST_LINES = [
  'PASS  src/auth/login.test.ts',
  'PASS  src/billing/webhook.test.ts',
  'PASS  src/search/index.test.ts',
  'PASS  src/store/session.test.ts',
  'PASS  src/net/retry.test.ts',
  '  ✓ rejects an expired token (3 ms)',
  '  ✓ retries idempotent calls twice (11 ms)',
  '  ✓ emits one audit entry per write (7 ms)',
  'Tests: 48 passed, 0 failed, 2 skipped',
  'Snapshots: 6 written',
  'Time: 4.21 s',
];

/** Deterministic bulky file content for a `read` result. */
const fileContent = (rand, path) => {
  const lines = [`// ${path} — generated benchmark fixture, ${Math.floor(rand() * 900) + 100} lines`];
  const length = Math.floor(rand() * 20) + 16;
  for (let index = 0; index < length; index += 1) {
    lines.push(CODE_LINES[Math.floor(rand() * CODE_LINES.length)]);
  }
  return lines.join('\n');
};

/** Deterministic bulky runner output for a `bash` result. */
const testOutput = (rand) => {
  const lines = [];
  const length = Math.floor(rand() * 8) + 6;
  for (let index = 0; index < length; index += 1) {
    lines.push(TEST_LINES[Math.floor(rand() * TEST_LINES.length)]);
  }
  return lines.join('\n');
};

/**
 * Build one synthetic session.
 * @param {object} [options]
 * @param {number} [options.seed=1] PRNG seed; the same seed rebuilds the same session
 * @param {number} [options.turns=12] number of user turns (each followed by its tool exchange)
 * @returns {{
 *   session: object,
 *   needles: {
 *     turn: number, token: string, path: string, command: string,
 *     userSeq: number, assistantSeq: number, seqs: number[]
 *   }[]
 * }}
 *   `seqs` lists every surface seq of the turn, in order, for KeepTail checks.
 */
export const makeSyntheticSession = ({ seed = 1, turns = 12 } = {}) => {
  const rand = mulberry32(seed);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const hex = () => Math.floor(rand() * 0x1000000).toString(16).padStart(6, '0');

  const log = [];
  const needles = [];
  let seq = 0;
  const push = (type, data) => {
    const event = { type, seq, time: seq, data };
    seq += 1;
    log.push(event);
    return event;
  };

  for (let turn = 0; turn < turns; turn += 1) {
    const token = `vcc${hex()}t${turn}`;
    const path = pick(PATHS);
    const command = pick(COMMANDS);
    const topic = pick(TOPICS);
    const readCallId = `call-a${seq}-read`;
    const bashCallId = `call-a${seq}-bash`;

    // 1. The user request, carrying the needle token.
    const userSeq = seq;
    push('user/message', {
      id: `u${userSeq}`,
      role: 'user',
      content: [
        {
          type: 'text',
          text: `Turn ${turn}: ${pick(FILLER)} Please wire up ${path} for the ${topic} work; `
            + `the magic reference is ${token}. Also run \`${command}\` and confirm the result.`,
        },
      ],
      source: { kind: 'user' },
    });

    // 2. The assistant's tool calls: a read of the path, a bash run.
    const assistantSeq = seq;
    push('assistant/message', {
      turn: turn + 1,
      step: 1,
      stream: [],
      message: {
        id: `a${assistantSeq}`,
        role: 'assistant',
        source: { kind: 'model', provider: 'bench', model: 'synthetic' },
        content: [
          { type: 'tool-call', id: readCallId, name: 'read', arguments: JSON.stringify({ path }) },
          { type: 'tool-call', id: bashCallId, name: 'bash', arguments: JSON.stringify({ command }) },
        ],
      },
    });

    // 3+4. The two bulky results, paired with their calls.
    push('tool/result', {
      message: {
        id: `r${seq}-read`,
        role: 'tool',
        toolCallId: readCallId,
        content: [{ type: 'text', text: fileContent(rand, path) }],
        isError: false,
      },
    });
    push('tool/result', {
      message: {
        id: `r${seq}-bash`,
        role: 'tool',
        toolCallId: bashCallId,
        content: [{ type: 'text', text: testOutput(rand) }],
        isError: false,
      },
    });

    // 5. The closing reply, echoing the needle token.
    const closingSeq = seq;
    push('assistant/message', {
      turn: turn + 1,
      step: 2,
      stream: [],
      message: {
        id: `a${closingSeq}`,
        role: 'assistant',
        source: { kind: 'model', provider: 'bench', model: 'synthetic' },
        content: [
          {
            type: 'text',
            text: `Done — ${path} now covers the ${topic} path (${token}). Ran \`${command}\`; ${pick(FILLER)}`,
          },
        ],
      },
    });

    needles.push({
      turn, token, path, command,
      userSeq, assistantSeq,
      seqs: [userSeq, assistantSeq, userSeq + 2, userSeq + 3, closingSeq],
    });
  }

  /**
   * In-memory Session mirroring the one in `test/command.test.js`: a log plus
   * the surface fold `compactSession` reads. `append` honours `surfaceOp`
   * (replace splices the cited span out of the surface and lands the new event
   * in its place; append pushes) and records the surface metadata on the log
   * event so Recall's `compactionShadowedSeqs` can see what a Summary covered.
   */
  const surface = { nodes: log.map((event) => event.seq), replaceGeneration: 0, contentGeneration: 0 };
  const appends = [];
  const session = {
    surface,
    appends,
    eventAt: (target) => log.find((event) => event.seq === target),
    ownEvents: () => log,
    append(type, data, opts) {
      appends.push({ type, data, opts });
      const newSeq = log.length;
      const op = opts?.surfaceOp;
      if (op !== undefined && op !== 'append') {
        const start = surface.nodes.indexOf(op.startSeq);
        const end = surface.nodes.indexOf(op.endSeq);
        if (start === -1 || end === -1) {
          throw new Error(`replace cites off-surface seqs ${op.startSeq}..${op.endSeq}`);
        }
        if (start > end) throw new Error(`replace start ${op.startSeq} comes after end ${op.endSeq}`);
        surface.nodes.splice(start, end - start + 1, newSeq);
      } else {
        surface.nodes.push(newSeq);
      }
      const event = { type, seq: newSeq, time: newSeq, data };
      if (opts?.surfaceOp !== undefined) event.surfaceOp = opts.surfaceOp;
      if (opts?.sourceEventSeqs !== undefined) event.sourceEventSeqs = opts.sourceEventSeqs;
      log.push(event);
      return { type, seq: newSeq };
    },
  };

  return { session, needles };
};