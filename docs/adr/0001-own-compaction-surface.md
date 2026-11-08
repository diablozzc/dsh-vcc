# Own the compaction surface on DSH instead of porting the hook

Context: pi-vcc triggers via pi's `session_before_compact` and `context` hooks. DSH has no such named hook; its compaction LLM-summarize is a narrow provider that can be intercepted, plus an Event-driven host runtime and Cordis Plugin composition. Porting the hook verbatim would leave dsh-vcc competing with pi-vcc's own semantics inside an incompatible runtime.

Decision: Mode A ships a Host-side service that drives `compaction.compactNow` on DSH's own lifecycle triggers and captures summaries through `compaction/summary-error` recovery; the pi hooks map onto DSH's `context` and `system-prompt/assemble` event listeners instead. Mode B parity (verbatim Summary format + Recall tool responses) is gated behind a complete pi-vcc mirror of the in-memory Session tree and tools implementation — the mechanical source port happens after the DSH host surface exists, not before.

Considered Options: Fixing Session JSONL readers per-pi-version (brittle against pi's live context_edits; leaks pi internals into the host surface), exposing vcc_recall as a web route (duplicates a tool context).
