# Auto compaction without replacing the compaction service

Context: M2 wants `dsh-vcc` to compact on its own when the context fills up. The obvious way is to provide the `compaction` service: subclass `CompactionEngine`, mount it as `ctx.compaction`, and every trigger — including `/compact` — routes to us. The desktop profile already mounts `compaction-basic` there, and only one implementation may occupy that slot.

Decision: M2's `mode: "auto"` watches pressure itself — `ctx.tokenMeter.contextPressure(session)` on the `agent/turn-stopping` event — and when it crosses `autoThreshold` it runs the same `compactSession` kernel the manual command uses, landing the Summary through the existing surface-replace path (ADR-0002). The `compaction` service is never provided, replaced, or disabled by this plugin. `mode: "override"` is accepted by the Config schema but behaves identically to `auto`, and both the README and the Config docs say so.

Why not take the service:
- **It cannot be taken politely.** Occupying `ctx.compaction` means the user (or a bundle patch) must disable `compaction-basic`. A plugin that turns off a shipped built-in as a side effect of installation is hostile, and a plugin that silently does nothing until that hand-edit happens is worse.
- **The service owns a durable protocol we would have to reimplement exactly**: an unmatched `compaction/start` is the lock, `compaction/end` releases it, a concurrent entry throws `ManualCompactionError('busy')`, `runMaintenance` gates idle work, ranges must be tool-pairing balanced on both edges, and a summary that is not smaller than the span is a failure. Reimplementing that to the same standard without a harness to test it against is a large risk for no user-visible gain.
- **The primitive is the same one the service uses.** `compaction-basic` ultimately appends a `user/message` with `surfaceOp: { op: 'replace' }`. Doing that directly gets the identical durable effect with none of the protocol.

Consequences:
- The two implementations coexist. With `mode: "auto"`, whichever crosses its threshold first wins for that moment, and the other may compact again later. Users who want exactly one compactor keep `mode: "manual"` and drive `/dsh-vcc` themselves.
- Our compactions are not serialized against the built-in's lock, so a per-session in-flight guard is required to stop ourselves from compacting twice in one turn.
- `/compact` (the shipped command) keeps using the built-in LLM summarizer. `dsh-vcc` does not intercept it; only `/dsh-vcc` produces a dsh-vcc Summary.
- If DSH later exposes a supported "replace the summarizer" seam, revisiting this is a small change confined to `lib/index.js`.

Considered options: (1) provide our own `CompactionEngine` — rejected above; (2) intercept `agent/pre-step` and rewrite the message array — cannot durably replace history, so the log and the model would disagree; (3) append a `developer/message` hint asking the model to self-compact — spends tokens and is non-deterministic.
