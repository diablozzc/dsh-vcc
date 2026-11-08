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

## Usage (M0 shell — core in M1)

- `/dsh-vcc` — compact now, keeping the last user turn. With `keep:N` keep the last N user turns and send the optional prompt to the agent afterwards.
- `/vcc-recall` — search compacted history from the chat UI.
- `vcc_recall` tool — the agent calls this to search compacted history (`query`, `range`, `expand`, `mode: "touched"`, `scope: "all"`).

## Design

See [GLOSSARY.md](GLOSSARY.md) and [docs/adr/](./docs/adr/).

- **Compaction**: replaces earlier session content with a six-section Summary, keeps KeepTail verbatim.
- **Dual evidence encoding**: every Summary carries a `details.dshVcc` block for machines plus `#NNN` prose references for the model.
- **Own the compaction surface**: Mode A ships a Host-side service driving `compaction.compactNow`; the pi hooks map onto DSH's `context` / `system-prompt/assemble` listeners (ADR-0001).

## License

MIT. Derived from pi-vcc (© 2026 sting8k, MIT).
