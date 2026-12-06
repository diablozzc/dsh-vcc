/**
 * dsh-vcc — Host entry.
 *
 * Registers three commands, one tool, and two projections:
 *  - `/dsh-vcc`     Compaction now, summarising everything before the KeepTail
 *  - `/vcc-config`  per-session mode, threshold, KeepTail size and tracked commands
 *  - `/vcc-recall`  the recall search, as a command
 *  - `vcc_recall`   the same recall search, as a model tool
 *  - `dsh-vcc-timeline`  the Compaction timeline a Web UI panel reads
 *  - `dsh-vcc-recall`    the newest recall result a Web UI panel reads
 *
 * No LLM call and no `ctx.compaction` use (docs/adr/0002).
 *
 * The Config row is validated at load time: a bad value throws, so the bundle
 * row fails instead of running half-configured.
 */

import { runCompactCommand } from './command.js';
import { createAutoCompactor } from './auto-compact.js';
import { runConfigCommand } from './config-command.js';
import { runRecallCommand } from './recall-command.js';
import { runRecall } from './recall.js';
import { COMPACTOR } from './core/build-sections.js';
import { resolveSettings } from './core/settings.js';
import { timelineProjectionDefinition } from './timeline-projection.js';
import { recallProjectionDefinition } from './recall-projection.js';

export const name = COMPACTOR;

export const inject = ['commands', 'tools', 'sessionProjections'];

// DSH renders the plugin's settings form from this export; without it the
// options could only be edited by hand in a bundle patch.
export { Config } from './config-schema.js';

/** The model-facing shape of a recall request. */
const RECALL_PARAMETERS = {
  type: 'object',
  properties: {
    query: {
      type: 'string',
      description: 'Keywords (multi-word is OR-matched and ranked), a regex, or "#N:path" for one entry\'s file content.',
    },
    range: {
      type: 'array',
      items: { type: 'number' },
      description: 'Read entries #from..#to in order, 20 per page.',
    },
    expand: {
      type: 'array',
      items: { type: 'number' },
      description: 'Full text of these #N entries.',
    },
    mode: {
      type: 'string',
      enum: ['touched'],
      description: 'List the files this session worked on, with their #N references.',
    },
    scope: {
      type: 'string',
      enum: ['lineage', 'all'],
      description: 'lineage (default) reads the visible conversation; all also reads edited or retried branches.',
    },
    page: {
      type: 'number',
      description: 'Page number for query, range or touched results.',
    },
  },
  additionalProperties: false,
};

/** Register the plugin surface; every registration is disposed with this fiber. */
export async function apply(ctx, config) {
  const settings = resolveSettings(config);

  ctx.effect(() => ctx.commands.register({
    name: 'dsh-vcc',
    description: 'Compact older conversation history with a dsh-vcc structured summary',
    input: { hint: 'keep:N [prompt]' },
    handler: (invocation) => runCompactCommand(ctx, invocation, settings),
  }), 'dsh-vcc command');

  ctx.effect(() => ctx.commands.register({
    name: 'vcc-config',
    description: 'Show or change this session\'s compaction settings',
    input: { hint: '[mode:auto] [threshold:0.8] [keep:2] [tracked:a,b] | reset' },
    handler: (invocation) => runConfigCommand(invocation, settings),
  }), 'vcc-config command');

  ctx.effect(() => ctx.commands.register({
    name: 'vcc-recall',
    description: 'Search the history a dsh-vcc compaction removed',
    input: { hint: '<query> [page:N] [scope:all] | range:12-40 | mode:touched' },
    handler: (invocation) => runRecallCommand(invocation, settings),
  }), 'vcc-recall command');

  ctx.effect(() => ctx.tools.register({
    name: 'vcc_recall',
    description:
      'Search this session\'s history, including everything a dsh-vcc compaction removed. '
      + 'Use it before redoing work: query by keyword or regex, read range:[#from, #to], '
      + 'expand:[#N] for one entry, or mode:"touched" for the files already worked on.',
    parameters: RECALL_PARAMETERS,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value ?? '') }],
    },
    execute: async (args, exec) => {
      if (settings.enabled === false) return 'dsh-vcc is disabled.';
      const session = exec?.agent?.session;
      if (session === undefined) return 'vcc_recall could not read this session.';
      return runRecall(session, args ?? {});
    },
  }), 'vcc_recall tool');

  // Registered unconditionally: a per-session override can enable `auto` even
  // when the profile Config says `manual`, and the decision function is the one
  // place that answers "should this session compact now". `ctx.on` is optional
  // so a host without an event hub still loads the plugin's commands and tool.
  if (settings.enabled !== false && typeof ctx.on === 'function') {
    const autoCompact = createAutoCompactor(ctx, settings);
    ctx.effect(() => ctx.on('agent/turn-stopping', autoCompact), 'dsh-vcc auto compaction');
  }

  // The Compaction timeline and the newest recall result the Web UI panel
  // reads. Registration is an effect on this plugin's fiber (the same pattern
  // dsh-session-stats uses), so the keys leave the registry when the plugin
  // unloads.
  await ctx.sessionProjections.register(timelineProjectionDefinition);
  await ctx.sessionProjections.register(recallProjectionDefinition);
}
