/**
 * dsh-vcc — Host shell (M0).
 *
 * Registers the plugin surface; registers nothing else yet.
 * Compression core lands in M1 (see docs/adr/0001-own-compaction-surface.md).
 */

export function apply() {
  // M1: ctx.commands.register(/dsh-vcc, /vcc-recall)
  // M1: ctx.tools.register(vcc_recall)
  // M1: compaction hooks via agent/pre-step + compaction/summary-error recovery
}
