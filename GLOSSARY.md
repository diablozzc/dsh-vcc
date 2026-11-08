# dsh-vcc

`dsh-vcc` is a DSH Host plugin porting the pi-vcc algorithmic compaction: pure extraction plus formatting, no LLM calls. It compacts long sessions into a structured, transcript-preserving summary and makes the dropped history searchable again.

## Language

**Compaction**:
Replacing earlier session content with a structured summary while keeping a tail as-is.
_Avoid_: compression, summarize

**Summary**:
The persisted six-section record (Early Session Requests, Files And Changes, Commits, Tracked Commands, User Messages, Brief transcript) that stands in for compacted content.
_Avoid_: outline, digest strip

**Recall**:
The operator-visible path back into compacted history: `vcc_recall` reads across all session files instead of the truncated context.
_Avoid_: search (reserved for the replay of history in-session), lookup

**KeepTail**:
The number of most-recent user turns retained verbatim after a Compaction; larger means more context preserved.
_Avoid_: keep, window

**TrackedCommand**:
A shell command class dsh-vcc remembers across Compactions (e.g. `docker`, `gh pr`) so its recent runs survive the Summary.
_Avoid_: watched command, history

**WorkflowGuard**:
A check on the running Pi version before dsh-vcc hands control back to the agent (exists upstream only to avoid the silent self-crossing trap).
_Avoid_: version pin

## Rules (in force)

- **Dual evidence encoding.** Every Summary carries both a persisted details block (`details.dshVcc`) for machines and `#NNN`-style line references in its prose for the model.
- **Tracer-first migration.** Milestones are ordered zero-shell → tracer → expansion → consolidation before any market submission; keep mirror fixpoints at each consolidation step.
