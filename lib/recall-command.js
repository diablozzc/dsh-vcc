/**
 * `/vcc-recall` — the command form of `vcc_recall`.
 *
 * DSH's `CommandResult` only renders in the chat; it does not reach the model.
 * So the command both returns the text (the user sees it) and appends it as a
 * context message (the agent sees it next turn), marked with its own source
 * kind so it is never mistaken for something the user typed.
 */

import { randomUUID } from 'node:crypto';

import { parseRecallCommandLine } from './core/recall-request.js';
import { runParsedRecall } from './recall.js';
import { COMPACTOR } from './core/build-sections.js';

/** Source kind of a recall result appended for the model. */
export const RECALL_SOURCE_KIND = `${COMPACTOR}-recall`;

/**
 * Execute one `/vcc-recall` invocation.
 * @param {object} invocation DSH `CommandInvocation`
 * @param {object} [settings] resolved plugin Config
 * @returns {object} DSH `CommandResult`
 */
export const runRecallCommand = (invocation, settings = {}) => {
  if (settings.enabled === false) return { kind: 'error', text: 'dsh-vcc is disabled.' };

  const parsed = parseRecallCommandLine(invocation?.rawInput);
  if (parsed.ok !== true) return { kind: 'error', text: parsed.text };

  const session = invocation?.agent?.session;
  if (!session || typeof session.append !== 'function') {
    return { kind: 'error', text: 'dsh-vcc could not read this session.' };
  }

  let text;
  try {
    text = runParsedRecall(session, parsed);
  } catch (error) {
    return { kind: 'error', text: `vcc-recall failed: ${String(error?.message ?? error)}` };
  }

  // Hand the same answer to the model, unless there was nothing to say.
  if (text.trim() !== '') {
    try {
      session.append(
        'user/message',
        {
          id: randomUUID(),
          role: 'user',
          content: [{ type: 'text', text: `[${COMPACTOR} recall]\n\n${text}` }],
          source: { kind: RECALL_SOURCE_KIND },
        },
        { surfaceOp: 'append' },
      );
    } catch {
      // The chat answer still stands; losing the model-facing copy is not fatal.
    }
  }

  return { kind: 'success', text };
};
