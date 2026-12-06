/**
 * Compacting a session into a dsh-vcc Summary.
 *
 * Write path (ADR-0002): DSH models compaction as one primitive — appending a
 * `user/message` carrying `surfaceOp: { op: 'replace', startSeq, endSeq }`.
 * We use that primitive directly, so no LLM call happens and `ctx.compaction`
 * is never touched. DSH additionally requires every shadowed surface node to
 * be cited through `sourceEventSeqs`, and never lets a replacement cover the
 * system-prompt node; both are honoured here.
 *
 * `compactSession` is the single kernel: the `/dsh-vcc` command parses
 * arguments and maps the outcome to a `CommandResult`, and the automatic
 * trigger (see auto-compact.js) calls the same kernel so both paths cannot
 * drift apart.
 *
 * A trailing prompt cannot ride along: `CommandResult` has no field that
 * reaches the model, so it is appended as a second plain `user/message`.
 */

import { randomUUID } from 'node:crypto';

import { filterNoise } from './core/filter-noise.js';
import { normalizeEvents } from './core/normalize.js';
import { buildSummary, COMPACTOR, SUMMARY_VERSION } from './core/build-sections.js';
import { parseKeepAndPrompt } from './core/compact-args.js';
import { describeSurfaceNode, selectKeepTail } from './core/keep-tail.js';
import { applyTailBudget, resolveSmartKeep } from './core/keep-tail-budget.js';
import {
  DEFAULT_CHARS_PER_TOKEN,
  estimateMessageContentChars,
  estimateMessageContentTokens,
  estimateTokensFromChars,
} from './core/token-estimate.js';
import { DEFAULT_SETTINGS } from './core/settings.js';
import { settingsForSession } from './session-settings.js';
import { jsonPayload } from './core/json-payload.js';
import { writeDebugSnapshot } from './core/debug-snapshot.js';
import { readSurfaceEvents } from './session-surface.js';

/** Source kind of the replacement message, so later runs recognise their own Summary. */
export const SUMMARY_SOURCE_KIND = `${COMPACTOR}-summary`;

const NOTHING_TO_COMPACT =
  'Nothing to compact: this session has no history before the KeepTail. Send a few messages first, or use `keep:0`.';

const DISABLED = 'dsh-vcc is disabled: set `enabled: true` in this plugin\'s config to compact.';

const messageOf = (event) => (event?.data && typeof event.data === 'object' ? event.data.message ?? event.data : undefined);

/** Plain text of a message's content blocks. */
const textOf = (content) => {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  let text = '';
  for (const block of content) {
    if (block && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') text += block.text;
  }
  return text;
};

/**
 * The Summary this session already carries, if the compacted span holds one.
 *
 * A previous Compaction leaves exactly one `user/message` marked as ours. The
 * source kind is the primary signal; the attribution trailer is the fallback,
 * so a Summary written before that marker existed (or restored from a log that
 * dropped it) still merges instead of being silently replaced.
 *
 * The fallback only considers an event that declares no source kind of its
 * own: the Host's `compact-checkpoint` prose quotes the trailer verbatim (and
 * a user can paste one into chat), so trailer text alone must never adopt a
 * foreign event as the previous Summary. Every Summary dsh-vcc ever wrote
 * carries the kind — it has been stamped since the first version — so a
 * non-empty foreign kind means "not ours" and skips the event.
 */
const findPreviousSummary = (events) => {
  let fallback;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event?.type !== 'user/message') continue;
    const text = textOf(event.data?.content);
    if (text === '') continue;
    const sourceKind = event.data?.source?.kind;
    if (sourceKind === SUMMARY_SOURCE_KIND) return text;
    if (typeof sourceKind === 'string' && sourceKind !== '') continue;
    if (fallback === undefined && /\[dsh-vcc v\d+\]/.test(text)) fallback = text;
  }
  return fallback;
};

/** Estimate the span's token weight when no token meter is mounted. */
const estimateEventsTokens = (events, charsPerToken = DEFAULT_CHARS_PER_TOKEN) => {
  let chars = 0;
  for (const event of events) {
    const content = messageOf(event)?.content;
    chars += estimateMessageContentChars(content);
  }
  return estimateTokensFromChars(chars, charsPerToken);
};

/** Prefer the host's own measurement; fall back to the plugin's estimator. */
const measureTokensBefore = (ctx, session, spanEvents) => {
  const meter = typeof ctx?.get === 'function' ? ctx.get('tokenMeter') : undefined;
  if (meter && typeof meter.measure === 'function') {
    try {
      const nodes = meter.measure(session)?.nodes;
      if (Array.isArray(nodes) && nodes.length > 0) {
        const wanted = new Set(spanEvents.map((event) => event.seq));
        let total = 0;
        for (const node of nodes) {
          if (wanted.has(node.seq)) total += Number(node.heuristicTokens ?? node.tokens ?? 0) || 0;
        }
        if (total > 0) return total;
      }
    } catch {
      // fall through to the local estimator
    }
  }
  return estimateEventsTokens(spanEvents);
};

const resultText = ({ plan, tokensBefore, tokensAfter, blocks, smart }) => {
  const parts = [
    `Compacted ${plan.shadowedSeqs.length} items (~${tokensBefore} tok before, ~${tokensAfter} tok after)`,
    `KeepTail ${plan.keptUserTurns}/${plan.totalUserTurns} turns`,
    `${blocks.length} items summarized`,
  ];
  if (smart.smartAdjusted === true) parts.push(`smart-keep ${smart.fromKeep}\u2192${smart.keepUserTurns}`);
  if (plan.budgetCut === 'oversized-tail') parts.push('tail too heavy, cut earlier');
  if (plan.budgetCut === 'no-anchor') parts.push('tail too heavy, no safe anchor');
  if (plan.fallbackToAll === true && plan.budgetCut === undefined) parts.push('no safe cut, whole history compacted');
  return `${COMPACTOR}: ${parts.join(' · ')}`;
};

/** True when a session is readable and writable enough to compact. */
export const isCompactable = (session) =>
  Boolean(session) && typeof session.append === 'function' && typeof session.eventAt === 'function';

/**
 * Compact one session. The only difference between the manual and automatic
 * paths is who calls this and how the outcome is surfaced.
 *
 * @param {object} ctx host plugin context (may carry `tokenMeter`)
 * @param {object} options
 * @param {object} options.session DSH session
 * @param {number|null} [options.keepUserTurns] explicit KeepTail, or null
 * @param {boolean} [options.explicit] the user wrote `keep:N`
 * @param {string} [options.followUpPrompt] text to append after the Summary
 * @param {object} [options.settings] resolved plugin Config
 * @param {'manual'|'auto'} [options.trigger] where this compaction came from
 * @returns {{ ok: true, text: string, details: object }
 *   | { ok: false, text: string }}
 */
export const compactSession = (ctx, {
  session,
  keepUserTurns = null,
  explicit = false,
  followUpPrompt = '',
  settings = DEFAULT_SETTINGS,
  trigger = 'manual',
} = {}) => {
  if (!isCompactable(session)) return { ok: false, text: 'dsh-vcc could not read this session.' };

  const surfaceSeqs = session.surface?.nodes ?? [];
  const nodes = readSurfaceEvents(session, surfaceSeqs).map((event) => ({
    seq: event.seq,
    ...describeSurfaceNode(event),
    // Per-node weight feeds the smart-keep band and the tail budget.
    tokens: estimateMessageContentTokens(messageOf(event)?.content),
  }));

  const requestedKeep = keepUserTurns ?? settings.keepTailTurns ?? DEFAULT_SETTINGS.keepTailTurns;
  const smart = resolveSmartKeep({
    nodes,
    requestedKeepUserTurns: requestedKeep,
    explicit,
  });
  let plan = selectKeepTail(nodes, smart.keepUserTurns);
  if (plan.empty === true && smart.smartAdjusted === true) {
    // The grown tail swallowed the range; fall back to the requested KeepTail.
    plan = selectKeepTail(nodes, requestedKeep);
  }
  if (plan.empty === true) return { ok: false, text: NOTHING_TO_COMPACT };
  plan = applyTailBudget(nodes, plan);

  const spanEvents = readSurfaceEvents(session, plan.shadowedSeqs);
  const blocks = filterNoise(normalizeEvents(spanEvents));
  const previousSummary = findPreviousSummary(spanEvents);
  const tokensBefore = measureTokensBefore(ctx, session, spanEvents);
  const summary = buildSummary({
    blocks,
    meta: {
      itemsSummarized: blocks.length,
      keptUserTurns: plan.keptUserTurns,
      totalUserTurns: plan.totalUserTurns,
      tokensBefore,
      fallbackToAll: plan.fallbackToAll,
    },
    trackedCommands: settings.trackedCommands ?? DEFAULT_SETTINGS.trackedCommands,
    previousSummary,
  });
  if (summary.text === '') return { ok: false, text: NOTHING_TO_COMPACT };

  // What the context weighs right after the replacement lands: everything on
  // the surface outside the shadowed range (a previous Summary sits inside the
  // range and is merged into this one), plus the new Summary itself, which is
  // not committed yet and therefore has no meter node.
  const shadowed = new Set(plan.shadowedSeqs);
  const keptEvents = readSurfaceEvents(session, surfaceSeqs.filter((seq) => !shadowed.has(seq)));
  const tokensAfter =
    measureTokensBefore(ctx, session, keptEvents) +
    estimateMessageContentTokens([{ type: 'text', text: summary.text }]);

  const details = {
    ...summary.details,
    firstKeptEntryId: plan.firstKeptEntryId,
    tokensBefore,
    tokensAfter,
    keptUserTurns: plan.keptUserTurns,
    totalUserTurns: plan.totalUserTurns,
    fallbackToAll: plan.fallbackToAll,
    cutReason: plan.reason,
    replacedRange: { startSeq: plan.startSeq, endSeq: plan.endSeq },
    previousSummaryUsed: previousSummary !== undefined,
    requestedKeepUserTurns: requestedKeep,
    requestedKeepExplicit: explicit,
    smartKeepAdjusted: smart.smartAdjusted,
    smartKeepFrom: smart.smartAdjusted === true ? smart.fromKeep : undefined,
    budgetCut: plan.budgetCut,
    trigger,
  };

  // The attribution carries optional fields (`budgetCut`, `smartKeepFrom`) that
  // are `undefined` whenever they do not apply. DSH's append-time JSON snapshot
  // rejects the whole event over exactly those properties, so the payload is
  // normalized before it crosses the boundary.
  const summaryMessage = jsonPayload({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: summary.text }],
    source: { kind: SUMMARY_SOURCE_KIND, compactor: COMPACTOR, version: SUMMARY_VERSION, dshVcc: details },
  });

  try {
    session.append(
      'user/message',
      summaryMessage,
      {
        surfaceOp: { op: 'replace', startSeq: plan.startSeq, endSeq: plan.endSeq },
        sourceEventSeqs: [...plan.shadowedSeqs],
      },
    );
  } catch (error) {
    return { ok: false, text: `dsh-vcc could not land the Summary: ${String(error?.message ?? error)}` };
  }

  if (followUpPrompt !== '') {
    try {
      session.append(
        'user/message',
        { id: randomUUID(), role: 'user', content: [{ type: 'text', text: followUpPrompt }], source: { kind: 'user' } },
        { surfaceOp: 'append' },
      );
    } catch (error) {
      return { ok: false, text: `Compacted, but the follow-up prompt could not be sent: ${String(error?.message ?? error)}` };
    }
  }

  const result = resultText({ plan, tokensBefore, tokensAfter, blocks, smart });

  if (settings.debug === true) {
    writeDebugSnapshot({
      at: new Date().toISOString(),
      compactor: COMPACTOR,
      version: SUMMARY_VERSION,
      trigger,
      sourceMessageCount: blocks.length,
      keptUserTurns: plan.keptUserTurns,
      totalUserTurns: plan.totalUserTurns,
      fallbackToAll: plan.fallbackToAll,
      cutReason: plan.reason,
      budgetCut: plan.budgetCut,
      smartKeepAdjusted: smart.smartAdjusted,
      firstKeptEntryId: plan.firstKeptEntryId,
      replacedRange: { startSeq: plan.startSeq, endSeq: plan.endSeq },
      tokensBefore,
      tokensAfter,
      sections: summary.sections,
      trackedCommands: settings.trackedCommands ?? [],
    });
  }

  return { ok: true, text: result, details };
};

/**
 * Execute one `/dsh-vcc` invocation.
 * @param {object} ctx host plugin context (may carry `tokenMeter`)
 * @param {object} invocation DSH `CommandInvocation`
 * @param {object} [settings] resolved plugin Config
 * @returns {object} DSH `CommandResult`
 */
export const runCompactCommand = (ctx, invocation, settings = DEFAULT_SETTINGS) => {
  if (settings.enabled === false) return { kind: 'error', text: DISABLED };

  const parsed = parseKeepAndPrompt(invocation?.rawInput);
  const session = invocation?.agent?.session;
  if (!isCompactable(session)) return { kind: 'error', text: 'dsh-vcc could not read this session.' };

  const outcome = compactSession(ctx, {
    session,
    keepUserTurns: parsed.keepUserTurns,
    explicit: parsed.keepUserTurnsExplicit,
    followUpPrompt: parsed.followUpPrompt,
    settings: settingsForSession(settings, invocation?.agent?.id),
    trigger: 'manual',
  });
  return outcome.ok ? { kind: 'success', text: outcome.text } : { kind: 'error', text: outcome.text };
};

/** Exported for tests: compile a Summary from a span of events. */
export const summarizeSpan = (spanEvents, meta = {}) =>
  buildSummary({ blocks: filterNoise(normalizeEvents(spanEvents)), meta });
