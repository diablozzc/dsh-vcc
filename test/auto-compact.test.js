import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { apply } from '../lib/index.js';
import { runAutoCompaction, createAutoCompactor } from '../lib/auto-compact.js';
import { shouldAutoCompact, AUTO_REASON, DEFAULT_AUTO_THRESHOLD, AUTO_MODES } from '../lib/core/auto-trigger.js';
import { resolveSettings, DEFAULT_SETTINGS } from '../lib/core/settings.js';

const userEvent = (seq, text) => ({
  type: 'user/message',
  seq,
  time: seq,
  data: { id: `u${seq}`, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } },
});

const assistantEvent = (seq, text) => ({
  type: 'assistant/message',
  seq,
  time: seq,
  data: {
    message: {
      id: `a${seq}`,
      role: 'assistant',
      source: { kind: 'model', provider: 'p', model: 'm' },
      content: [{ type: 'text', text }],
    },
    stream: [],
  },
});

/** Three user turns plus replies, so there is something to compact at keep:1. */
const makeSession = (events = [
  userEvent(1, 'first request about auth'),
  assistantEvent(2, 'looking'),
  userEvent(3, 'second request about tests'),
  assistantEvent(4, 'running'),
  userEvent(5, 'third request about docs'),
  assistantEvent(6, 'writing'),
]) => {
  const bySeq = new Map(events.map((event) => [event.seq, event]));
  const state = {
    id: 'sess-1',
    surface: { nodes: events.map((event) => event.seq) },
    appends: [],
    eventAt: (seq) => bySeq.get(seq),
    append(type, data, opts = {}) {
      state.appends.push({ type, data, opts });
      return { seq: 99, type, data };
    },
  };
  return state;
};

/** A ctx whose token meter reports a fixed pressure. */
const ctxWithPressure = (pressureTokens, contextWindow = 100_000) => ({
  get: (name) => (name === 'tokenMeter' ? { contextPressure: () => ({ pressureTokens, contextWindow }) } : undefined),
});

const ctxWithoutMeter = () => ({ get: () => undefined });

const autoSettings = (overrides = {}) => resolveSettings({ mode: 'auto', ...overrides });

describe('shouldAutoCompact', () => {
  it('compacts above the threshold in auto mode', () => {
    const decision = shouldAutoCompact({ mode: 'auto', pressureTokens: 90_000, contextWindow: 100_000, totalUserTurns: 3 });
    assert.deepEqual(decision, { compact: true, reason: AUTO_REASON.compact });
  });

  it('treats override exactly like auto', () => {
    assert.deepEqual(AUTO_MODES, ['auto', 'override']);
    const decision = shouldAutoCompact({ mode: 'override', pressureTokens: 90_000, contextWindow: 100_000, totalUserTurns: 3 });
    assert.equal(decision.compact, true);
  });

  it('never compacts in manual mode, whatever the pressure', () => {
    const decision = shouldAutoCompact({ mode: 'manual', pressureTokens: 100_000, contextWindow: 100_000, totalUserTurns: 9 });
    assert.equal(decision.compact, false);
    assert.equal(decision.reason, AUTO_REASON.manualMode);
  });

  it('never compacts when disabled', () => {
    assert.equal(shouldAutoCompact({ mode: 'auto', enabled: false, pressureTokens: 1, contextWindow: 1 }).reason, AUTO_REASON.disabled);
  });

  it('refuses to compact twice for one session', () => {
    const decision = shouldAutoCompact({ mode: 'auto', pressureTokens: 99_000, contextWindow: 100_000, inFlight: true, totalUserTurns: 3 });
    assert.equal(decision.reason, AUTO_REASON.inFlight);
  });

  it('does nothing without a measurable pressure', () => {
    assert.equal(shouldAutoCompact({ mode: 'auto', totalUserTurns: 9 }).reason, AUTO_REASON.noMeter);
    assert.equal(shouldAutoCompact({ mode: 'auto', pressureTokens: Number.NaN, contextWindow: 1, totalUserTurns: 9 }).reason, AUTO_REASON.unknownPressure);
    assert.equal(shouldAutoCompact({ mode: 'auto', pressureTokens: 1, contextWindow: 0, totalUserTurns: 9 }).reason, AUTO_REASON.unknownPressure);
  });

  it('stays below the threshold', () => {
    const decision = shouldAutoCompact({ mode: 'auto', pressureTokens: 50_000, contextWindow: 100_000, totalUserTurns: 3 });
    assert.equal(decision.reason, AUTO_REASON.belowThreshold);
  });

  it('does nothing when the KeepTail would consume everything', () => {
    const decision = shouldAutoCompact({ mode: 'auto', pressureTokens: 99_000, contextWindow: 100_000, totalUserTurns: 1, keepTailTurns: 1 });
    assert.equal(decision.reason, AUTO_REASON.nothingToCompact);
  });

  it('honours a custom threshold', () => {
    const args = { mode: 'auto', pressureTokens: 55_000, contextWindow: 100_000, totalUserTurns: 3 };
    assert.equal(shouldAutoCompact({ ...args, threshold: 0.5 }).compact, true);
    assert.equal(shouldAutoCompact({ ...args, threshold: 0.9 }).compact, false);
  });

  it('defaults to 0.8', () => {
    assert.equal(DEFAULT_AUTO_THRESHOLD, 0.8);
  });
});

describe('runAutoCompaction', () => {
  it('compacts once the pressure crosses the threshold', () => {
    const session = makeSession();
    const outcome = runAutoCompaction({ ctx: ctxWithPressure(90_000), session, settings: autoSettings() });
    assert.equal(outcome.compacted, true);
    assert.equal(session.appends.length, 1);
    assert.equal(session.appends[0].opts.surfaceOp.op, 'replace');
  });

  it('writes the automatic trigger into the Summary attribution', () => {
    const session = makeSession();
    runAutoCompaction({ ctx: ctxWithPressure(90_000), session, settings: autoSettings() });
    assert.equal(session.appends[0].data.source.dshVcc.trigger, 'auto');
  });

  it('does nothing below the threshold', () => {
    const session = makeSession();
    const outcome = runAutoCompaction({ ctx: ctxWithPressure(10_000), session, settings: autoSettings() });
    assert.equal(outcome.compacted, false);
    assert.equal(outcome.reason, AUTO_REASON.belowThreshold);
    assert.equal(session.appends.length, 0);
  });

  it('does nothing in manual mode', () => {
    const session = makeSession();
    const outcome = runAutoCompaction({ ctx: ctxWithPressure(99_000), session, settings: DEFAULT_SETTINGS });
    assert.equal(outcome.reason, AUTO_REASON.manualMode);
    assert.equal(session.appends.length, 0);
  });

  it('does nothing when the host cannot measure pressure', () => {
    const session = makeSession();
    const outcome = runAutoCompaction({ ctx: ctxWithoutMeter(), session, settings: autoSettings() });
    assert.equal(outcome.compacted, false);
    assert.equal(session.appends.length, 0);
  });

  it('swallows a failing append instead of raising', () => {
    const session = makeSession();
    session.append = () => {
      throw new Error('surface replace: sourceEventSeqs must include every shadowed surface node');
    };
    const outcome = runAutoCompaction({ ctx: ctxWithPressure(90_000), session, settings: autoSettings() });
    assert.equal(outcome.compacted, false);
    assert.equal(outcome.reason, AUTO_REASON.nothingToCompact);
  });

  it('releases its in-flight mark so a later turn can compact again', () => {
    const inFlight = new Set();
    const session = makeSession();
    runAutoCompaction({ ctx: ctxWithPressure(90_000), session, settings: autoSettings(), inFlight });
    assert.equal(inFlight.size, 0);
  });

  it('refuses while another compaction holds the in-flight mark', () => {
    const inFlight = new Set(['sess-1']);
    const session = makeSession();
    const outcome = runAutoCompaction({ ctx: ctxWithPressure(90_000), session, settings: autoSettings(), inFlight });
    assert.equal(outcome.reason, AUTO_REASON.inFlight);
    assert.equal(session.appends.length, 0);
  });

  it('reports the same Summary shape the manual path produces', () => {
    const session = makeSession();
    runAutoCompaction({ ctx: ctxWithPressure(90_000), session, settings: autoSettings() });
    const text = session.appends[0].data.content[0].text;
    assert.match(text, /\[Early Session Requests\]/);
    assert.match(text, /\[dsh-vcc v\d+\]/);
    assert.equal(session.appends[0].data.source.dshVcc.compactor, 'dsh-vcc');
    assert.equal(session.appends[0].data.source.dshVcc.trigger, 'auto');
  });
});

describe('the registered listener', () => {
  it('never throws, even when the payload is nonsense', () => {
    const listener = createAutoCompactor(ctxWithPressure(90_000), autoSettings());
    assert.doesNotThrow(() => listener(undefined));
    assert.doesNotThrow(() => listener({ agent: {} }));
    assert.doesNotThrow(() => listener({ agent: { session: { surface: { nodes: [1] }, eventAt: () => undefined, append: () => { throw new Error('boom'); } } } }));
  });

  it('compacts the session carried by the event payload', () => {
    const session = makeSession();
    const listener = createAutoCompactor(ctxWithPressure(90_000), autoSettings());
    listener({ agent: { session } });
    assert.equal(session.appends.length, 1);
  });
});

describe('plugin registration with mode: auto', () => {
  const recordingCtx = () => {
    const listeners = [];
    const commands = [];
    const tools = [];
    const ctx = {
      commands: { register: (definition) => { commands.push(definition); return () => {}; } },
      tools: { register: (definition) => { tools.push(definition); return () => {}; } },
      sessionProjections: { register: () => {} },
      on: (event, listener) => {
        listeners.push({ event, listener });
        return () => {
          const at = listeners.indexOf(at);
        };
      },
      effect: (factory) => factory(),
      get: () => undefined,
    };
    return { ctx, listeners, commands, tools };
  };

  it('watches the turn boundary even in manual mode, so a per-session override can enable auto', async () => {
    const { ctx, listeners } = recordingCtx();
    await apply(ctx, undefined);
    assert.equal(listeners.length, 1);
    assert.equal(listeners[0].event, 'agent/turn-stopping');
  });

  it('watches agent/turn-stopping in auto mode', async () => {
    const { ctx, listeners } = recordingCtx();
    await apply(ctx, { mode: 'auto' });
    assert.equal(listeners.length, 1);
    assert.equal(listeners[0].event, 'agent/turn-stopping');
  });

  it('does not watch anything when disabled', async () => {
    const { ctx, listeners } = recordingCtx();
    await apply(ctx, { mode: 'auto', enabled: false });
    assert.equal(listeners.length, 0);
  });
});

describe('autoThreshold config', () => {
  it('defaults to 0.8', () => {
    assert.equal(resolveSettings(undefined).autoThreshold, 0.8);
  });

  it('accepts a fraction', () => {
    assert.equal(resolveSettings({ autoThreshold: 0.55 }).autoThreshold, 0.55);
  });

  it('rejects out-of-range or non-numeric values at load time', () => {
    assert.throws(() => resolveSettings({ autoThreshold: 0 }), /autoThreshold/);
    assert.throws(() => resolveSettings({ autoThreshold: 1.5 }), /autoThreshold/);
    assert.throws(() => resolveSettings({ autoThreshold: '0.9' }), /autoThreshold/);
    assert.throws(() => resolveSettings({ autoThreshold: Number.NaN }), /autoThreshold/);
  });
});
