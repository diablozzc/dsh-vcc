/**
 * Automatic Compaction.
 *
 * Watches one agent's turn boundary and compacts when the context pressure is
 * high enough (ADR-0003). It deliberately does not provide, replace, or
 * disable `ctx.compaction`, so it never races the built-in compactor's durable
 * lock — instead it keeps a per-session in-flight mark so it cannot compact
 * twice for one turn.
 *
 * Failure policy: an automatic compaction must never break a turn, so every
 * failure is swallowed. With `debug: true` the reason is recorded so a user can
 * find out why nothing happened.
 */

import { compactSession, isCompactable } from './command.js';
import { DEFAULT_SETTINGS } from './core/settings.js';
import { settingsForSession } from './session-settings.js';
import { AUTO_REASON, DEFAULT_AUTO_THRESHOLD, shouldAutoCompact } from './core/auto-trigger.js';
import { describeSurfaceNode } from './core/keep-tail.js';
import { writeDebugSnapshot } from './core/debug-snapshot.js';
import { COMPACTOR, SUMMARY_VERSION } from './core/build-sections.js';

/** User turns on the visible surface, without reading any message body. */
const countUserTurns = (session) => {
  let count = 0;
  for (const seq of session?.surface?.nodes ?? []) {
    const event = typeof session.eventAt === 'function' ? session.eventAt(seq) : undefined;
    if (event !== undefined && describeSurfaceNode(event).kind === 'user') count += 1;
  }
  return count;
};

/** The host's measured pressure, or null when it cannot be measured. */
const measurePressure = (ctx, session) => {
  const meter = typeof ctx?.get === 'function' ? ctx.get('tokenMeter') : undefined;
  if (meter === undefined || typeof meter.contextPressure !== 'function') return null;
  try {
    const pressure = meter.contextPressure(session);
    if (pressure === undefined || pressure === null) return null;
    return { pressureTokens: pressure.pressureTokens, contextWindow: pressure.contextWindow };
  } catch {
    return null;
  }
};

/**
 * Decide and run one automatic Compaction.
 *
 * Returned rather than thrown so the caller (an event listener) can stay a
 * one-liner, and so tests can assert the decision.
 *
 * @param {object} input
 * @param {object} input.ctx host plugin context (may carry `tokenMeter`)
 * @param {object} input.session DSH session
 * @param {object} [input.settings] resolved plugin Config
 * @param {Set<string>} [input.inFlight] sessions with a compaction in progress
 * @returns {{ compacted: boolean, reason: string, text?: string }}
 */
export const runAutoCompaction = ({ ctx, session, settings = DEFAULT_SETTINGS, inFlight = new Set(), env = process.env } = {}) => {
  const sessionId = session?.id ?? 'unknown';
  if (!isCompactable(session)) return { compacted: false, reason: AUTO_REASON.noMeter, skipped: 'unreadable-session' };

  // The session's own override decides, falling back to the profile Config.
  const effective = settingsForSession(settings, sessionId, env);
  const pressure = measurePressure(ctx, session);
  const keepTailTurns = effective.keepTailTurns ?? DEFAULT_SETTINGS.keepTailTurns;
  const decision = shouldAutoCompact({
    mode: effective.mode,
    enabled: effective.enabled,
    pressureTokens: pressure?.pressureTokens,
    contextWindow: pressure?.contextWindow,
    threshold: effective.autoThreshold ?? DEFAULT_AUTO_THRESHOLD,
    inFlight: inFlight.has(sessionId),
    totalUserTurns: countUserTurns(session),
    keepTailTurns,
  });

  if (decision.compact !== true) {
    recordSkip(effective, decision.reason, pressure);
    return { compacted: false, reason: decision.reason };
  }

  inFlight.add(sessionId);
  try {
    const outcome = compactSession(ctx, { session, settings: effective, trigger: 'auto' });
    return outcome.ok === true
      ? { compacted: true, reason: AUTO_REASON.compact, text: outcome.text }
      : { compacted: false, reason: AUTO_REASON.nothingToCompact };
  } catch (error) {
    // Never let an automatic compaction break the turn it was meant to protect.
    recordSkip(effective, 'error', pressure, String(error?.message ?? error));
    return { compacted: false, reason: 'error' };
  } finally {
    inFlight.delete(sessionId);
  }
};

/** Best-effort debug record of a decision that did not compact. */
const recordSkip = (settings, reason, pressure, error) => {
  if (settings?.debug !== true) return;
  writeDebugSnapshot({
    at: new Date().toISOString(),
    compactor: COMPACTOR,
    version: SUMMARY_VERSION,
    trigger: 'auto',
    autoReason: reason,
    compacted: false,
    ...(pressure === null || pressure === undefined
      ? {}
      : { pressureTokens: pressure.pressureTokens, contextWindow: pressure.contextWindow }),
    ...(error === undefined ? {} : { error }),
  });
};

/**
 * Build the listener the plugin registers on `agent/turn-stopping`.
 *
 * The listener is synchronous-safe: it never rejects, so a failure cannot
 * surface as a turn error.
 *
 * @param {object} ctx host plugin context
 * @param {object} settings resolved plugin Config
 * @returns {(payload: { agent?: { session?: object } }) => void}
 */
export const createAutoCompactor = (ctx, settings) => {
  const inFlight = new Set();
  return (payload) => {
    try {
      runAutoCompaction({ ctx, session: payload?.agent?.session, settings, inFlight });
    } catch {
      // A guard on top of the guard: nothing here may reach the agent loop.
    }
  };
};
