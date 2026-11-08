/**
 * Tool-argument shaping: which file a call names, and the one-line argument
 * summary the Brief transcript prints.
 *
 * Ported from pi-vcc `src/core/tool-args.ts` (MIT, (c) sting8k).
 */

const PATH_KEYS = ['path', 'file_path', 'filePath', 'file'];

/** The single file a call names, or null. */
export const extractPath = (args) => {
  if (!args || typeof args !== 'object') return null;
  for (const key of PATH_KEYS) {
    if (typeof args[key] === 'string' && args[key] !== '') return args[key];
  }
  return null;
};

/** Every file a call names: its single path arg, else a string-array `paths` arg. */
export const extractPaths = (args) => {
  if (!args || typeof args !== 'object') return [];
  const one = extractPath(args);
  if (one !== null) return [one];
  return Array.isArray(args.paths)
    ? args.paths.filter((path) => typeof path === 'string' && path !== '')
    : [];
};
