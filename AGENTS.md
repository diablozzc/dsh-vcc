# dsh-vcc — Agent Instructions

## Agent skills

### Issue tracker

Issues and specs live as markdown files under `.scratch/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical roles, label strings equal to their names. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Project

`dsh-vcc` is a DeepSeek Harness (DSH) Host plugin: algorithmic, LLM-free session compaction, ported from [pi-vcc](https://github.com/sting8k/pi-vcc) (MIT).

- Vocabulary: `GLOSSARY.md` is authoritative. Use **Compaction**, **Summary**, **Recall**, **KeepTail**, **TrackedCommand** exactly as defined there.
- Architecture constraint: see `docs/adr/0001-own-compaction-surface.md` — the plugin owns DSH's compaction surface rather than emulating Pi's hooks.
- Current state: M0 shell installed and booting; the compaction core is M1 and not yet implemented.
