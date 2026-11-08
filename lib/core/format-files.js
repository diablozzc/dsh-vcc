/**
 * `[Files And Changes]` — the files this session touched, grouped by what
 * happened to them, oldest-first per category and capped.
 *
 * Paths are cropped to their shared root so a report reads `src/core/x.js`
 * rather than a machine-specific absolute path.
 */

import { FILES_PER_CATEGORY } from './format.js';
import { commonRoot, extractFileOps, relativeTo } from './extract-file-ops.js';

/**
 * Join one category's items, keeping the newest `limit` behind a leading
 * "(+N earlier)".
 */
const cap = (items, limit) => {
  if (items.length <= limit) return items.join(', ');
  return `(+${items.length - limit} earlier) ${items.slice(-limit).join(', ')}`;
};

/**
 * @param {readonly object[]} blocks normalized, noise-filtered blocks
 * @returns {string[]} one line per non-empty category, in the fixed order
 *   Modified / Created / Read
 */
export const formatFileActivity = (blocks) => {
  const ops = extractFileOps(blocks);
  // A path is reported once, by the most specific thing that happened to it:
  // Modified beats Created beats Read.
  for (const path of ops.modified) ops.created.delete(path);
  for (const path of [...ops.modified, ...ops.created]) ops.read.delete(path);

  const root = commonRoot([...ops.modified, ...ops.created, ...ops.read]);
  const show = (set) => [...set].map((path) => relativeTo(path, root));

  const lines = [];
  if (ops.modified.size > 0) lines.push(`Modified: ${cap(show(ops.modified), FILES_PER_CATEGORY)}`);
  if (ops.created.size > 0) lines.push(`Created: ${cap(show(ops.created), FILES_PER_CATEGORY)}`);
  if (ops.read.size > 0) lines.push(`Read: ${cap(show(ops.read), FILES_PER_CATEGORY)}`);
  return lines;
};
