/**
 * dsh-vcc — Host entry.
 *
 * Registers one command: `/dsh-vcc` performs a Compaction immediately by
 * replacing everything before the KeepTail with one Summary. No LLM call and
 * no `ctx.compaction` use (see docs/adr/0002).
 *
 * The Config row is validated here, at load time: a bad value throws so the
 * bundle row fails instead of running half-configured.
 */

import { runCompactCommand } from './command.js';
import { COMPACTOR } from './core/build-sections.js';
import { resolveSettings } from './core/settings.js';

export const name = COMPACTOR;

export const inject = ['commands'];

/** Register the plugin surface; every registration is disposed with this fiber. */
export function apply(ctx, config) {
  const settings = resolveSettings(config);

  ctx.effect(() => ctx.commands.register({
    name: 'dsh-vcc',
    description: 'Compact older conversation history with a dsh-vcc structured summary',
    input: { hint: 'keep:N [prompt]' },
    handler: (invocation) => runCompactCommand(ctx, invocation, settings),
  }), 'dsh-vcc command');
}
