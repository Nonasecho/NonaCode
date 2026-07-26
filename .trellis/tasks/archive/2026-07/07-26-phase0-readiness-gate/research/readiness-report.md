# Phase 0 Readiness Report

Date: 2026-07-26. Auditor: Task 0.8.1 (Phase 0 Readiness Gate).

## Session Validation Evidence (executed 2026-07-26)

| Command | Result |
|---|---|
| `pnpm test --run` | 195 test files passed, 1282 tests passed, 0 failed |
| `pnpm check:security` | "Security capability gate passed.", exit 0 (with the reassigned risk records) |
| `node .trellis/scripts/verify_contracts.mjs` | "Verified 40 contract files and 40 AppServices slots." |
| `node .trellis/scripts/verify_backend_roadmap.mjs` | "Verified 11 phases, 54 unique tasks, 181.5-357 person-days, and 40 AppServices slots." |
| `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` | Clean |
| `cargo build --manifest-path src-tauri/Cargo.toml` | Finished dev profile, no errors (compile-level evidence that all 14 commands in `generate_handler!` register) |
| `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` | Clean |
| `cargo test --manifest-path src-tauri/Cargo.toml` | 46 passed, 0 failed (stores, commands, migrations, recovery, lifecycle) |
| `pnpm build` | Built in 14.21s (includes `check:security`) |

## Task 0.1.1: Contract Verification

- Deliverables: `.trellis/scripts/verify_contracts.mjs` (AST-based baseline over `src/contracts/` and `createAppServices` slots).
- Evidence: verifier output above — 40 contract files / 40 AppServices slots verified this session.
- Roadmap acceptance cross-check: baseline detects contract drift; regeneration is an explicit step — met (verifier failed closed in earlier tasks when methods drifted; current run green).
- Gaps: none.

## Task 0.2.1: Backend Spec And IPC Convention

- Deliverables: `.trellis/spec/backend/index.md`, `rust-structure.md`, `ipc-convention.md`, `vertical-slice-template.md`, `compatibility-decisions.md`.
- Evidence: all five files present; index lists the pre-dev/check checklists; this task appended the Phase 1 child-task template appendix to `vertical-slice-template.md` without changing prior sections.
- Acceptance: DTO casing/error policy documented; legacy commands preserved via `compatibility-decisions.md` — met.
- Gaps: none.

## Task 0.3.1: Shared IPC Error, Validation And Mapper Harness

- Deliverables: `src-tauri/src/commands/error.rs`, `src-tauri/src/services/error.rs`, TS `AppError.fromUnknown` structured/legacy dual-read, mapper/transport fixtures.
- Evidence: `cargo test` 46 passed (includes error classification tests); `pnpm test --run` 1282 passed (includes mapper/transport/AppError suites).
- Acceptance: malformed input/payload, not-found, conflict, permission, I/O errors have stable classification without leaking sensitive detail — met per test suites above.
- Gaps: none.

## Task 0.4.1: Security And Capability Gate

- Deliverables: `scripts/security-capability-gate.mjs`, `scripts/security-capability-policy.json`, `src/test/security-capability-gate.test.ts`, `.trellis/spec/backend/security-capability-gate.md`.
- Evidence: `pnpm check:security` exit 0 this session; fixture tests included in the 1282 passing vitest tests; policy risk records reassigned this session (see Accepted Risks Disposition) with the gate re-run green.
- Acceptance: `csp: null` risk recorded; all six service gates (fileTree/scm/terminal/tunnel/mcp/hook) disabled with prerequisites and named denial tests — met.
- Gaps: packaged-runtime verification of the two accepted risks is outstanding — reassigned to Task 10.5.1 (see blocker table).

## Task 0.5.1: Migration Upgrade And Recovery Harness

- Deliverables: `src-tauri/src/db/recovery.rs`, `src-tauri/src/db/migrations/` + `mod.rs`, `.trellis/spec/backend/migration-recovery.md`.
- Evidence: `cargo test` 46 passed includes v11/v0/v2 fixture upgrades, WAL-safe backup/restore, and cross-DB repair tests.
- Acceptance: each DB upgrades from a supported prior version with data preserved; failure does not overwrite the original backup; no down-migration claim — met.
- Gaps: none.

## Task 0.6.1: Per-Service Runtime Feature Routing

- Deliverables: `src/app/runtimeConfig.ts` (`RUNTIME_FEATURE_KEYS`, `resolveEffectiveDataSource`), `src/app/createAppServices.ts`, `.trellis/spec/backend/feature-routing.md`.
- Evidence (Tauri→Mock rollback, all in `src/app/createAppServices.test.ts`, passing this session):
  - `rolls back each single feature key to Mock while the others stay Tauri` — NEW in this task; with fake `__TAURI__`, asserts each of `health`, `workspace`, `pipeline`, and `platform` individually rolled back to Mock while the other three stay Tauri.
  - `routes each feature key independently to Tauri while the others stay Mock`
  - `falls back to Mock implementations when tauri is requested without a Tauri runtime`
  - `falls back a single tauri feature key without a Tauri runtime`
  - `should support mixed service implementations`
- Acceptance: new Tauri services can be enabled/rolled back independently; browser environment never instantiates unavailable Tauri adapters — met.
- Gaps: none.

## Task 0.7.1: Lifecycle, Cancellation And Observability Foundation

- Deliverables (implemented and archived, commit 76a7b42): `src-tauri/src/services/lifecycle/mod.rs` (LifecycleSupervisor, cooperative cancellation, per-kind limits, shutdown), `.trellis/spec/backend/lifecycle-observability.md` (tracing field whitelist).
- Evidence: lifecycle unit tests included in the 46 passing `cargo test` results; clippy `-D warnings` clean.
- Acceptance: no leaked processes on abnormal exit; backpressure/concurrency limits configurable; migration/command lifecycle logging policy documented — met at the harness level (real long-lived consumers arrive in later phases and must adopt it).
- Gaps: none blocking; adoption by future services is enforced by the vertical-slice template checklists.

## Desktop Smoke Status

- Compile-level registration evidence: `cargo build` succeeded; `src-tauri/src/lib.rs` `generate_handler!` registers exactly 14 commands (`health_check`, 8 `ledger::*`, 5 `workspace::*`); `cargo test` covers stores/commands/migrations/recovery/lifecycle.
- Interactive or packaged desktop runtime smoke was NOT executed in this session (no GUI/dev-server launch permitted in this environment). This is recorded as an explicit debt with an owner in the blocker table below, consistent with the design's degradation path: the packaged-verification debt was converted into the accepted-risk reassignment to Task 10.5.1.

## Accepted Risks Disposition

Per the design decision tree (smoke evidence insufficient to tighten): both risks were reassigned with evidence, not silently kept.

- `SEC-CSP-NULL`: `ownerTask` → Task 10.5.1; reason/removalCondition updated to record that Phase 0 (Task 0.8.1) completed compile/test-level verification on 2026-07-26 and that packaged-runtime CSP smoke must be produced by the release gate.
- `SEC-CORE-DEFAULT`: same reassignment; removal requires packaging a narrower core permission set and a packaged desktop smoke over the 14 registered commands.
- `pnpm check:security` and the fixture tests re-run green after the policy edit; `BACKEND_ROADMAP.md` §2.4 and `.trellis/spec/backend/security-capability-gate.md` wording synced.

## Phase 1 Child-Task Template

- Delivered as the appendix "Phase 1 Child-Task Template (Appendix)" in `.trellis/spec/backend/vertical-slice-template.md`, with frozen contract methods verified against the real files: `ConversationCatalogService` (`list`, `select`, `create`, `rename`, `delete`, `setPinned`, `setShared`), `ChatTranscriptService` (`listMessages`), `HistorySearchService` (`search`, `loadSegment`); includes prd/design/implement skeletons, suggested implement.jsonl/check.jsonl entries, and the migration-number-at-implementation-time rule.

## Blocker / Debt Table

| ID | Description | Owner task |
|---|---|---|
| B-1 | Packaged/interactive desktop runtime smoke of the 14-command surface not executed in this session (compile + `cargo test` evidence only) | Task 10.5.1 (Release, Migration And Recovery Gate) |
| B-2 | `SEC-CSP-NULL`: enforced-CSP packaged smoke outstanding | Task 10.5.1 |
| B-3 | `SEC-CORE-DEFAULT`: minimal core permission set packaged verification outstanding | Task 10.5.1 |

All blockers have owners. No unowned blockers remain; Phase 1 (Task 1.1.1) may start.
