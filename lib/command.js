/**
 * `/dsh-vcc` — compact the current session into a dsh-vcc Summary now.
 *
 * Write path (ADR-0002): DSH models compaction as one primitive — appending a
 * `user/message` carrying `surfaceOp: { op: 'replace', startSeq, endSeq }`.
 * We use that primitive directly, so no LLM call happens and `ctx.compaction`
 * is never touched. DSH additionally requires every shadowed surface node to
 * be cited through `sourceEventSeqs`, and never lets a replacement cover the
 * system-prompt node; both are honoured below.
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
import { estimateMessageContentChars, estimateTokensFromChars, DEFAULT_CHARS_PER_TOKEN } from './core/token-estimate.js';
import { DEFAULT_SETTINGS } from './core/settings.js';
import { writeDebugSnapshot } from './core/debug-snapshot.js';
import { readSurfaceEvents } from './session-surface.js';

/** Source kind of the replacement message, so later runs recognise their own Summary. */
export const SUMMARY_SOURCE_KIND = `${COMPACTOR}-summary`;

const NOTHING_TO_COMPACT =
  'Nothing to compact: this session has no history before the KeepTail. Send a few messages first, or use `keep:0`.';

const DISABLED = 'dsh-vcc is disabled: set `enabled: true` in this plugin\'s config to compact.';

const messageOf = (event) => (event?.data && typeof event.data === 'object' ? event.data.message ?? event.data : undefined);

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

const resultText = ({ plan, tokensBefore, blocks }) => {
  const parts = [
    `Compacted ${plan.shadowedSeqs.length} items (~${tokensBefore} tok before)`,
    `KeepTail ${plan.keptUserTurns}/${plan.totalUserTurns} turns`,
    `${blocks.length} items summarized`,
  ];
  if (plan.fallbackToAll === true) parts.push('no safe cut, whole history compacted');
  return `${COMPACTOR}: ${parts.join(' · ')}`;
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
  if (!session || typeof session.append !== 'function' || typeof session.eventAt !== 'function') {
    return { kind: 'error', text: 'dsh-vcc could not read this session.' };
  }

  const surfaceSeqs = session.surface?.nodes ?? [];
  const nodes = readSurfaceEvents(session, surfaceSeqs).map((event) => ({
    seq: event.seq,
    ...describeSurfaceNode(event),
  }));

  const keepUserTurns = parsed.keepUserTurns ?? settings.keepTailTurns ?? DEFAULT_SETTINGS.keepTailTurns;
  const plan = selectKeepTail(nodes, keepUserTurns);
  if (plan.empty === true) return { kind: 'error', text: NOTHING_TO_COMPACT };

  const spanEvents = readSurfaceEvents(session, plan.shadowedSeqs);
  const blocks = filterNoise(normalizeEvents(spanEvents));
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
  });
  if (summary.text === '') return { kind: 'error', text: NOTHING_TO_COMPACT };

  const details = {
    ...summary.details,
    firstKeptEntryId: plan.firstKeptEntryId,
    tokensBefore,
    keptUserTurns: plan.keptUserTurns,
    totalUserTurns: plan.totalUserTurns,
    fallbackToAll: plan.fallbackToAll,
    cutReason: plan.reason,
    replacedRange: { startSeq: plan.startSeq, endSeq: plan.endSeq },
  };

  try {
    session.append(
      'user/message',
      {
        id: randomUUID(),
        role: 'user',
        content: [{ type: 'text', text: summary.text }],
        source: { kind: SUMMARY_SOURCE_KIND, compactor: COMPACTOR, version: SUMMARY_VERSION, dshVcc: details },
      },
      {
        surfaceOp: { op: 'replace', startSeq: plan.startSeq, endSeq: plan.endSeq },
        sourceEventSeqs: [...plan.shadowedSeqs],
      },
    );
  } catch (error) {
    return { kind: 'error', text: `dsh-vcc could not land the Summary: ${String(error?.message ?? error)}` };
  }

  if (parsed.followUpPrompt !== '') {
    try {
      session.append(
        'user/message',
        { id: randomUUID(), role: 'user', content: [{ type: 'text', text: parsed.followUpPrompt }], source: { kind: 'user' } },
        { surfaceOp: 'append' },
      );
    } catch (error) {
      return { kind: 'error', text: `Compacted, but the follow-up prompt could not be sent: ${String(error?.message ?? error)}` };
    }
  }

  const result = resultText({ plan, tokensBefore, blocks });

  if (settings.debug === true) {
    writeDebugSnapshot({
      at: new Date().toISOString(),
      compactor: COMPACTOR,
      version: SUMMARY_VERSION,
      sourceMessageCount: blocks.length,
      keptUserTurns: plan.keptUserTurns,
      totalUserTurns: plan.totalUserTurns,
      fallbackToAll: plan.fallbackToAll,
      cutReason: plan.reason,
      firstKeptEntryId: plan.firstKeptEntryId,
      replacedRange: { startSeq: plan.startSeq, endSeq: plan.endSeq },
      tokensBefore,
      sections: summary.sections,
      trackedCommands: settings.trackedCommands ?? [],
    });
  }

  return { kind: 'success', text: result };
};
