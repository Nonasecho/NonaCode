# Completed Backend Task Audit

## Audited Scope

Roadmap-complete Tasks 0.1.1-0.8.1, 1.1.1-1.4.1, and 2.1.1 were checked across composition, command registration, adapters, SQLite stores/migrations, UI wiring, and tests. Six independent read-only audits covered Phase 0/runtime, Health/Workspace, Pipeline, Conversation, Transcript/Search, and Provider/Model Settings.

## Verified Findings And Implemented Evidence

| Area | Finding | Implemented evidence |
|---|---|---|
| Runtime routing | Tauri v2 is detected through an absent `window.__TAURI__`, making every completed route unreachable | `src/adapters/tauri/runtime.ts` delegates to module `isTauri()`; runtime/composition tests cover the v2 marker and browser fallback; real Tauri dev reaches the branch binary and real databases |
| Health/Workspace | Late Health response can overwrite replacement state; add/remove callbacks omit platform dependencies; add pending icon appears on refresh | `AppShell` uses an effect-local stale guard and safe error copy; callbacks track platform ports; `SectionTitle` exposes separate add/refresh pending states with UI tests |
| Platform | Directory picker is native but confirmation still uses `window.confirm` | `TauriPlatformPort` uses dialog-plugin `open` and `confirm`; capability/policy/generated inventory grants exactly `dialog:allow-open` and the non-deprecated `dialog:allow-message`, locked by adapter and security-gate tests |
| Pipeline | Active/detail queries bypass active-workspace guard; legacy mutation IDs have the same scope risk | Every registered Ledger command holds `workspace_guard`; store reads/writes require the active `cwd_key`; isolation tests fail closed across workspaces |
| Pipeline | Create/start/intake are three independently committed IPC calls | `create_pipeline_with_intake` performs one transaction and returns its summary; transport uses one IPC; a SQLite trigger proves rollback after ledger insert; legacy start is idempotent for dispatched/running and rejects terminal restart |
| Conversation | Summary echoes stored `cwd` rather than the caller's display path after normalized-key matching | Every list/select/mutation result projects the validated caller display path; alias tests preserve scope isolation |
| History upgrade | Workspace repair backfills chat/pipeline keys but not message FTS keys | Reconciliation repairs message FTS keys and v11/v12/late-row tests prove real search visibility |
| History schema | Migration 004 was edited after release, leaving existing v13 FTS tables without `cwd_key` | v14 accepts only exact code-owned current/legacy column order, index attributes/options, and trigram tokenizer; it transactionally rebuilds legacy v13 while preserving `rowid`/content, and malformed schemas fail without advancing v13 |
| History snippet | Rust byte/tag offsets are consumed as JavaScript UTF-16 indexes | Snippet parsing strips tags and counts UTF-16 code units; ASCII, CJK, and surrogate-pair cases pass |
| History pagination | `ORDER BY rank` has no stable tie-break | Both searches keep rank primary and add stable created/conversation/segment/message tie-break columns |
| Provider | Real no-op mutation clears previews unlike Mock | Store/controller/AppShell clear previews only when revision changes; no-op retention and changed-mutation invalidation tests pass |
| Provider UI | Real persisted mode is labeled memory-only Mock and claims future consumers are wired | Provider view copy is source-neutral and explicitly tested against the stale Mock/future-consumer claims |
| Specs/policy | Feature-key, config-version, and fixed command-count evidence is stale | Owning specs describe seven routes and config v2; policy references current handler inventory; roadmap records 29 commands and chat v14 |

## Findings Deliberately Not Reclassified As Completed Work

- Chat Composer/message persistence, queue, streaming, tool approval, and context are future Phase 5 tasks. The fix is an honest unavailable gate when real chat-history routes are selected, not a fake writer or a new execution engine.
- Provider calls and Provider-backed Agent/Stage/Memory consumers are future tasks. Persisted settings are not copied into a second Mock aggregate.
- Pipeline lifecycle query/mutation and the complete terminal-state mutation model remain Task 6.4.1 and stay unsupported; this task only preserves the compatible low-level ledger handlers and fixes repeat-start demotion.
- History Search exact-end cursor rejection is explicitly documented at `.trellis/spec/backend/history-search.md:91-105`; it is not changed as an accidental Mock-parity cleanup.
- FTS rank-vs-chronological ordering is an accepted product difference; only deterministic tie-breaking is added.

## Positive Evidence

- All current TypeScript command names match registered Rust handlers.
- Workspace wire casing, exact `dialog:allow-message`/`dialog:allow-open` permissions, and directory plugin wiring are present.
- Transcript ordering/cursor/corrupt-segment behavior and shared migrated-DB integration tests exist.
- Provider persistence transactions, revision checks, redaction boundary, and config v1-to-v2 upgrade evidence exist.
- Pipeline lifecycle capability is already reported unavailable rather than falsely complete.
- Post-fix transport, store, migration, recovery, composition, UI, and full-suite gates are recorded in `research/final-validation.md`.

## Closeout Review

Independent read-only reviews found and resolved the missing native-confirm capability, running-to-dispatched start regression, weak v14 schema allowlist, and incomplete recovery key evidence. Follow-up reviews found no unresolved blocker in the implemented scope. Native picker visual interaction remains an explicitly recorded environment gap, and complete Pipeline lifecycle semantics remain owned by Task 6.4.1.
