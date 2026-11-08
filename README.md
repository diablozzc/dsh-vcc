# dsh-vcc

Algorithmic, LLM-free session compaction for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).
Ported from [pi-vcc](https://github.com/sting8k/pi-vcc) (MIT): pure extraction + formatting, no LLM calls.

## Install

```bash
dsh plugin --profile web add dsh-vcc
```

Or install from a local directory (this repo):

```bash
# via plugin_manager install_bundle <absolute path to this directory>
```

## Usage (M1 — ticket 01: minimal compaction loop)

- `/dsh-vcc` — compact now, replacing everything before the KeepTail with one Summary. Keeps the last user turn by default; `keep:N` keeps the last N (`keep:0` compacts everything) and any text after `keep:N` is sent to the agent afterwards.
- `/vcc-recall` — search compacted history from the chat UI. *(ticket 08)*
- `vcc_recall` tool — the agent calls this to search compacted history (`query`, `range`, `expand`, `mode: "touched"`, `scope: "all"`). *(ticket 08)*

The Summary currently carries `[User Messages]` and the Brief transcript; `[Early Session Requests]`, `[Files And Changes]`, `[Commits]` and `[Tracked Commands]` land in later tickets.

## Design

See [GLOSSARY.md](GLOSSARY.md) and [docs/adr/](./docs/adr/).

- **Compaction**: replaces earlier session content with a six-section Summary, keeps KeepTail verbatim.
- **Dual evidence encoding**: every Summary carries a `details.dshVcc` block for machines plus `#NNN` prose references for the model.
- **Own the compaction surface**: summaries are landed through DSH's own surface-replace primitive (`agent.session.append('user/message', …, { surfaceOp: { op: 'replace', … } })`), never by replacing `ctx.compaction` — see [ADR-0002](docs/adr/0002-surface-replace-write-path.md).

## Tests

```bash
node --test
```

Node's built-in test runner; no test framework dependency.


## License

MIT. Derived from pi-vcc (© 2026 sting8k, MIT).
