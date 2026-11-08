/**
 * dsh-vcc — Host entry.
 *
 * M1 (ticket 01) registers one command: `/dsh-vcc` performs a Compaction
 * immediately by replacing everything before the KeepTail with one Summary.
 * No LLM call, no `ctx.compaction` use (see docs/adr/0002).
 *
 * Later tickets add the Config schema, `vcc_recall` (tool + `/vcc-recall`).
 */

import { runCompactCommand } from './command.js';
import { COMPACTOR } from './core/build-sections.js';

export const name = COMPACTOR;

export const inject = ['commands'];

/** Register the plugin surface; every registration is disposed with this fiber. */
export function apply(ctx) {
  ctx.effect(() => ctx.commands.register({
    name: 'dsh-vcc',
    description: 'Compact older conversation history with a dsh-vcc structured summary',
    input: { hint: 'keep:N [prompt]' },
    handler: (invocation) => runCompactCommand(ctx, invocation),
  }), 'dsh-vcc command');
}
