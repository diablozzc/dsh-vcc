/**
 * Drop blocks that say nothing about the work.
 *
 * Ported nearly verbatim from pi-vcc `src/core/filter-noise.ts`
 * (MIT, (c) sting8k).
 */

const NOISE_TOOLS = new Set([
  'TodoWrite', 'TodoRead', 'ToolSearch', 'WebSearch',
  'AskUser', 'ExitSpecMode', 'GenerateDroid',
]);

const NOISE_STRINGS = [
  'Continue from where you left off.',
  'No response requested.',
  'IMPORTANT: TodoWrite was not called yet.',
];

const XML_WRAPPER_RE = /<(system-reminder|ide_opened_file|command-message|context-window-usage)[^>]*>[\s\S]*?<\/\1>/g;

const isNoiseUserBlock = (text) => {
  const trimmed = text.trim();
  if (NOISE_STRINGS.some((needle) => trimmed.includes(needle))) return true;
  const stripped = trimmed.replace(XML_WRAPPER_RE, '').trim();
  return stripped.length === 0;
};

const cleanUserText = (text) => text.replace(XML_WRAPPER_RE, '').trim();

/**
 * @param {readonly object[]} blocks normalized blocks
 * @returns {object[]} blocks worth keeping, in order
 */
export const filterNoise = (blocks) => {
  const out = [];
  for (const block of blocks ?? []) {
    if (block.kind === 'tool_call' && NOISE_TOOLS.has(block.name)) continue;
    if (block.kind === 'tool_result' && NOISE_TOOLS.has(block.name)) continue;
    if (block.kind === 'user') {
      if (isNoiseUserBlock(block.text)) continue;
      const cleaned = cleanUserText(block.text);
      if (!cleaned) continue;
      out.push({
        kind: 'user',
        text: cleaned,
        ...(block.injected === true ? { injected: true } : {}),
        ...(typeof block.sourceKind === 'string' ? { sourceKind: block.sourceKind } : {}),
        ...(block.refKind === undefined ? {} : { refKind: block.refKind }),
        ...(typeof block.sourceIndex === 'number' ? { sourceIndex: block.sourceIndex } : {}),
      });
      continue;
    }
    out.push(block);
  }
  return out;
};
