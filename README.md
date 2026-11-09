# dsh-vcc

Algorithmic, LLM-free session compaction for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).
Ported from [pi-vcc](https://github.com/sting8k/pi-vcc) (MIT): pure extraction + formatting, **no LLM calls**.

## Install

```bash
dsh plugin --profile web add dsh-vcc
```

Or from a local directory with `plugin_manager` `install_bundle` on this folder.

## What it does

`/dsh-vcc` replaces everything before the KeepTail with one structured **Summary** and keeps the tail verbatim. Because the summary is compiled by extraction rather than generated, the same session always produces the same summary, at no token cost.

```
[Early Session Requests]   the session's first 3 user messages
[Files And Changes]        files read / created / modified, cropped to a common root
[Commits]                  this session's commits (hash: subject)
[Tracked Commands]         recent runs of the commands you asked it to remember
[User Messages]            the newest 15 later user messages
--- (Brief transcript)     the conversation in order, one line per item, every
                           tool call shortened to one line with a (#N) reference
[dsh-vcc v1] …             attribution + KeepTail/token facts
```

Empty sections never appear. A second compaction **merges** into the first rather than replacing it, and `[Early Session Requests]` always stays the original.

## Commands and tool

| | |
|---|---|
| `/dsh-vcc` | Compact now, keeping the last user turn |
| `/dsh-vcc keep:3` | Keep the last three user turns |
| `/dsh-vcc keep:0` | Compact everything |
| `/dsh-vcc keep:2 接着把测试补完` | Compact, then send that prompt to the agent |
| `/vcc-recall <query>` | Search history a Compaction removed |
| `/vcc-config` | Show this session's compaction settings |
| `/vcc-config mode:auto` | Compact automatically in this session only |
| `/vcc-config reset` | Back to the profile Config |
| `vcc_recall` (tool) | The same search, for the model |

`vcc_recall` answers by the `#N` references the summary prints:

- `{ query: "auth token" }` — multi-word OR match, ranked, regex accepted with a keyword fallback
- `{ range: [1250, 1290] }` — entries in order, 20 per page
- `{ expand: [1253] }` — one entry's full text
- `{ mode: "touched" }` — the files this session worked on, with their references
- `{ query: "#1253:auth.ts" }` — that entry's content for one file
- `{ scope: "all" }` — also read edited or retried branches (default reads the visible conversation)

## Automatic compaction

Set `mode` to `"auto"` and the plugin compacts on its own when the context pressure crosses `autoThreshold` (a fraction of the window, default `0.8`) at the end of a turn:

```json
{ "mode": "auto", "autoThreshold": 0.8 }
```

It does **not** replace DSH's built-in compaction service — it only adds its own. `/compact` keeps using the built-in summarizer; `/dsh-vcc` and automatic mode always produce a dsh-vcc Summary. `mode: "override"` is accepted for compatibility but behaves exactly like `auto` (see [ADR-0003](docs/adr/0003-auto-without-service-takeover.md)).

The default is `mode: "manual"`: installing the plugin changes nothing about your existing sessions.

## Config

Every option is editable in DSH's plugin settings (the entry exports a `Config` schema, so the harness renders a form). In a headless profile, set the same keys on the plugin's row:

| key | default | meaning |
|---|---|---|
| `enabled` | `true` | master switch |
| `mode` | `"manual"` | `manual`, `auto`, or `override` (same as `auto`) |
| `autoThreshold` | `0.8` | pressure fraction that triggers automatic compaction |
| `keepTailTurns` | `1` | KeepTail when the invocation omits `keep:N` |
| `trackedCommands` | `[]` | command prefixes whose recent runs survive a Compaction |
| `debug` | `false` | write `dsh-vcc-debug.json` into the profile directory |

A bad value fails the plugin at load time instead of running half-configured.

### Per-session overrides

`mode`, `autoThreshold`, `keepTailTurns` and `trackedCommands` can differ per session. `/vcc-config mode:auto` changes only the current session; the choice is stored in `dsh-vcc-sessions.json` in the profile directory and survives a restart. `enabled` and `debug` stay profile-wide. The control under the composer opens the same choices as a menu.

## Design

- [GLOSSARY.md](GLOSSARY.md) — Compaction, Summary, Recall, KeepTail, TrackedCommand.
- [ADR-0001](docs/adr/0001-own-compaction-surface.md) — own DSH's compaction surface instead of porting Pi's hooks.
- [ADR-0002](docs/adr/0002-surface-replace-write-path.md) — land Summaries through `session.append` with `surfaceOp: replace`; never call `ctx.compaction`, so no LLM summariser ever runs.
- [ADR-0003](docs/adr/0003-auto-without-service-takeover.md) — automatic compaction watches pressure itself; it does not take over the compaction service.

Tests: `node --test` (no test framework dependency).

## Market listing

This package is listed on [dsh-plugin.org](https://dsh-plugin.org/zh) by virtue of a public GitHub repository carrying the `dsh-plugin` topic — the site scans that topic daily and labels each plugin with a compatibility status and its DSH target version. Locally it is installed with `plugin_manager`'s `install_bundle`, or from npm with `dsh plugin --profile web add dsh-vcc`.

## Status

M1 and M2 complete: manual and automatic compaction, six-section summaries, KeepTail sizing, cross-compaction merge, session-global `#N` references, and the full recall surface. Next: a Web UI panel and benchmarks.

## License

MIT. Derived from pi-vcc (© 2026 sting8k, MIT).
