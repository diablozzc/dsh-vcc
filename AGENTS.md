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
- Architecture constraints: `docs/adr/0001-own-compaction-surface.md` (own DSH's surface rather than emulating Pi's hooks), `docs/adr/0002-surface-replace-write-path.md` (land Summaries via `session.append` with `surfaceOp: replace`; never call `ctx.compaction`), `docs/adr/0003-auto-without-service-takeover.md` (automatic mode watches pressure itself; it does not take over the compaction service).
- Current state: M1–M3 delivered — manual `/dsh-vcc`, automatic pressure-triggered compaction, six-section summaries, cross-compaction merge, global `#N` references, the `vcc_recall` / `/vcc-recall` recall surface, a right-sidebar Web UI panel, and deterministic offline benchmarks (`npm run bench`). Run `node --test`. Remaining ideas (M4+): cross-session Recall, BM25 ranking, observable metrics, intra-turn pressure guard.
