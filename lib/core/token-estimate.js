/**
 * Token estimation from character counts, with a calibratable chars/token
 * ratio. Ported nearly verbatim from pi-vcc `src/core/token-estimate.ts`
 * (MIT, (c) sting8k), with DSH content-block names (`reasoning` instead of
 * `thinking`) kept alongside the Pi aliases.
 */

export const DEFAULT_CHARS_PER_TOKEN = 4;
export const MIN_CHARS_PER_TOKEN = 2;
export const MAX_CHARS_PER_TOKEN = 6;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * Derive a chars/token ratio from a session's own reported numbers.
 * @param {number} sourceChars characters the provider actually charged for
 * @param {number|undefined} sourceTokens tokens the provider reported
 */
export const calibrateCharsPerToken = (sourceChars, sourceTokens) => {
  if (!sourceTokens || sourceTokens <= 0 || sourceChars <= 0) {
    return { mode: 'heuristic', charsPerToken: DEFAULT_CHARS_PER_TOKEN };
  }
  const rawCharsPerToken = sourceChars / sourceTokens;
  if (!Number.isFinite(rawCharsPerToken) || rawCharsPerToken <= 0) {
    return { mode: 'heuristic', charsPerToken: DEFAULT_CHARS_PER_TOKEN };
  }
  return {
    mode: 'calibrated',
    charsPerToken: clamp(rawCharsPerToken, MIN_CHARS_PER_TOKEN, MAX_CHARS_PER_TOKEN),
    sourceChars,
    sourceTokens,
    rawCharsPerToken,
  };
};

/** @param {number} chars @param {number} [charsPerToken] */
export const estimateTokensFromChars = (chars, charsPerToken = DEFAULT_CHARS_PER_TOKEN) =>
  Math.ceil(chars / charsPerToken);

/**
 * Chars attributed to one image block, mirroring pi-agent-core's own
 * estimateTokens heuristic (4800 chars ≈ 1200 tokens at 4 chars/token).
 */
export const IMAGE_CONTENT_CHARS = 4800;

const safeJsonStringify = (value) => {
  try {
    return JSON.stringify(value ?? '') ?? '';
  } catch {
    return '';
  }
};

/**
 * Estimate the char length of a message's content (string or content-part
 * array), counting every token-bearing part so the calibrated ratio is not
 * deflated: text, reasoning, tool calls (name + argument payload), images.
 */
export const estimateMessageContentChars = (content) => {
  if (typeof content === 'string') return content.length;
  if (!Array.isArray(content)) return 0;
  return content.reduce((sum, part) => {
    if (!part || typeof part !== 'object') return sum;
    switch (part.type) {
      case 'text':
        return sum + (typeof part.text === 'string' ? part.text.length : 0);
      case 'reasoning':
      case 'thinking':
        return sum + (typeof part.text === 'string' ? part.text.length : 0);
      case 'tool-call':
      case 'toolCall': {
        const args = part.arguments ?? part.input;
        const argLength = typeof args === 'string' ? args.length : safeJsonStringify(args).length;
        return sum + (part.name?.length ?? 0) + argLength;
      }
      case 'toolResult':
      case 'tool-result': {
        const nested = part.content;
        return sum + (typeof nested === 'string' ? nested.length : safeJsonStringify(nested).length);
      }
      case 'image':
        return sum + IMAGE_CONTENT_CHARS;
      case 'file':
        return sum + IMAGE_CONTENT_CHARS;
      default:
        return sum + (typeof part.text === 'string' ? part.text.length : 0);
    }
  }, 0);
};

/** @param {unknown} content @param {number} [charsPerToken] */
export const estimateMessageContentTokens = (content, charsPerToken = DEFAULT_CHARS_PER_TOKEN) =>
  estimateTokensFromChars(estimateMessageContentChars(content), charsPerToken);

/** Estimate one DSH `Message`'s token weight. */
export const estimateMessageTokens = (message, charsPerToken = DEFAULT_CHARS_PER_TOKEN) =>
  estimateMessageContentTokens(message?.content, charsPerToken);
