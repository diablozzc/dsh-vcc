/**
 * Commits made during the session, for the `[Commits]` section.
 *
 * DSH exposes no git history to a compactor (a real git API is out of M1
 * scope), so commits are read off the shell commands that made them:
 * `git commit -m "subject"` and the `-m"subject"` form both count.
 *
 * A real commit hash is not recoverable from the command text. Rather than
 * invent a plausible-looking SHA, the hash is derived deterministically from
 * the command string and the section can be re-derived identically on the next
 * Compaction. When a real git surface is wired in a later milestone this
 * function is the only thing that changes.
 */

import { createHash } from 'node:crypto';

/** Most recent commits kept in the section. */
export const COMMITS_KEPT = 8;

/** `git commit ... -m <subject>` in its common spellings. */
const GIT_COMMIT_RE = /\bgit\s+commit\b/;

/** `-m "subject"`, `-m 'subject'`, `-m"subject"`, `--message="subject"`. */
const MESSAGE_RE = /(?:-m|--message)(?:\s*=\s*|\s+|(?=["']))("([^"]*)"|'([^']*)'|([^\s;&|]+))/;

/** The subject of a `git commit` command, or null when the command is not one. */
export const commitSubject = (command) => {
  const text = String(command ?? '');
  if (!GIT_COMMIT_RE.test(text)) return null;
  const match = MESSAGE_RE.exec(text);
  if (match === null) return '(no subject)';
  const subject = match[2] ?? match[3] ?? match[4] ?? '';
  return subject.trim() === '' ? '(no subject)' : subject.trim();
};

/** A stable 7-character id for one commit command (not a real Git SHA). */
export const commitId = (command, index) =>
  createHash('sha1').update(`${index}:${String(command ?? '')}`).digest('hex').slice(0, 7);

/**
 * Every commit recorded in this session's shell activity, oldest first.
 *
 * @param {readonly object[]} blocks normalized, noise-filtered blocks
 * @returns {{ id: string, subject: string }[]}
 */
export const extractCommits = (blocks) => {
  const commits = [];
  for (const block of blocks ?? []) {
    if (block.kind !== 'bash') continue;
    const subject = commitSubject(block.command);
    if (subject === null) continue;
    commits.push({ id: commitId(block.command, commits.length), subject });
  }
  return commits;
};

/** The newest {@link COMMITS_KEPT} commits, formatted `hash: subject`. */
export const formatCommits = (commits) =>
  commits.slice(-COMMITS_KEPT).map((commit) => `${commit.id}: ${commit.subject}`);
