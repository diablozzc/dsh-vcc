# Changelog

## 0.2.0 — M2: automatic compaction and publishable packaging

- **Per-session settings**: `/vcc-config` shows and changes this session's compaction behaviour (`mode`, `threshold`, `keep`, `tracked`, `reset`), stored per session in the profile directory, so one long refactor can run `auto` while a careful review stays `manual`. `enabled` and `debug` remain profile-wide.
- **Composer menu**: the control under the input box is now a clickable menu (manual / auto / auto+threshold / keep two turns / reset) instead of a static label.
- **Settings form**: the entry now exports a `Config` schema, so DSH renders the plugin's options (mode, threshold, KeepTail, tracked commands, debug) as a form instead of requiring a hand-edited YAML row. Adds `@deepseek-ai/schemastery` as a runtime dependency, matching the version DSH 0.2.2-rc.1 ships.
- **Automatic compaction** (`mode: "auto"`): the plugin watches context pressure on the turn boundary and compacts itself once pressure crosses `autoThreshold` (default `0.8`). Any failure is swallowed so a turn can never be broken by it.
- **`autoThreshold` config key**: a fraction of the context window between 0 and 1.
- **Manual and automatic paths share one kernel**: `compactSession` is the only implementation, so both produce the same six-section Summary.
- **`override` is accepted but behaves like `auto`**: it does not replace DSH's built-in compaction service. See ADR-0003 for why.
- **Publishable package metadata**: keywords (including the `dsh-plugin` topic), repository, homepage, bugs, author, a `files` allowlist, and `dsh.compatibility.dshReleases`.
- **Docs**: ADR-0003, bilingual README updates, this changelog.

## 0.1.0 — M1: algorithmic compaction with recall

- `/dsh-vcc` compacts everything before the KeepTail into a six-section Summary — `[Early Session Requests]`, `[Files And Changes]`, `[Commits]`, `[Tracked Commands]`, `[User Messages]` and the Brief transcript — with no LLM call.
- `keep:N` controls the KeepTail; `keep:0` compacts everything; a trailing prompt is sent to the agent after the compaction.
- Smart KeepTail: a thin default tail grows until it carries enough context; an over-heavy tail is cut at the nearest tool-pairing-safe boundary.
- Cross-compaction merge: a later compaction unions into the Summary the session already carries and pins `[Early Session Requests]`.
- Session-global `#N` references, written into both the prose and the persisted `details` block.
- `vcc_recall` tool and `/vcc-recall` command: keyword/regex search, `range`, `expand`, `mode: "touched"`, `#N:path` drill-down, `scope: "all"`, 5-per-page paging and a 50 KB per-result cap.
- Config: `enabled`, `mode`, `keepTailTurns`, `trackedCommands`, `debug` — validated at load time.
- Fixed: the Summary payload no longer carries `undefined` properties, which DSH's append-time JSON snapshot rejected outright.
