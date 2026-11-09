/**
 * The plugin's Config schema, in the form DSH can project into a settings form.
 *
 * DSH renders plugin settings from this export: a schema here is what turns the
 * plugin's options into a form in the UI, instead of a hand-edited YAML row.
 * `resolveSettings` still runs in `apply` as the runtime guard, so a bad value
 * fails the load with a readable message either way.
 *
 * `@deepseek-ai/schemastery` is the harness's own schema dialect; the range is
 * deliberately wide because the host supplies its own copy.
 */

import z from '@deepseek-ai/schemastery';

import { DEFAULT_AUTO_THRESHOLD, MODES } from './core/settings.js';

/** KeepTail bounds, matching the command's own clamp. */
const MAX_KEEP_TAIL_TURNS = 1000;

/**
 * @type {import('@deepseek-ai/schemastery').Schema<{
 *   enabled: boolean,
 *   mode: 'manual'|'auto'|'override',
 *   autoThreshold: number,
 *   keepTailTurns: number,
 *   trackedCommands: string[],
 *   debug: boolean,
 * }>}
 */
export const Config = z.object({
  enabled: z.boolean()
    .default(true)
    .description('Compact at all. Off keeps the commands registered but inert.'),

  mode: z.union([...MODES])
    .default('manual')
    .description('manual: only /dsh-vcc. auto: also compact when context pressure is high. override: same as auto.'),

  autoThreshold: z.number()
    .min(0.01)
    .max(1)
    .default(DEFAULT_AUTO_THRESHOLD)
    .description('Fraction of the context window at which automatic compaction fires (auto mode only).'),

  keepTailTurns: z.number()
    .min(0)
    .max(MAX_KEEP_TAIL_TURNS)
    .step(1)
    .default(1)
    .description('User turns kept verbatim when an invocation does not write keep:N.'),

  trackedCommands: z.array(z.string())
    .default([])
    .description('Command prefixes whose recent runs are kept in [Tracked Commands] across compactions.'),

  debug: z.boolean()
    .default(false)
    .description('Write dsh-vcc-debug.json into the profile directory on every compaction.'),
});

export default Config;
