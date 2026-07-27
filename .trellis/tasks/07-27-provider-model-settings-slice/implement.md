# 实施计划：Task 2.1.1

## Steps

- [x] 1. Freeze the exact contract/domain surface and audit Mock parity, Rust persistence, TypeScript routing, and secret boundaries.
- [x] 2. Add config v2 schema/seed, v1 upgrade coverage, and recovery-version evidence.
- [x] 3. Implement the AppState-owned Rust store with full mutation/import parity, atomic transactions, process-local previews, redacted credential metadata, and focused Rust tests.
- [x] 4. Add thin commands, module wiring, AppState initialization, and `generate_handler!` registration.
- [x] 5. Add IPC DTOs, unknown-input mapper, mapper tests, Tauri service, and exact transport/error tests.
- [x] 6. Add `providerModelSettings` runtime feature routing, security policy entries, independent Mock rollback/browser fallback tests, and safe AppShell error display tests.
- [x] 7. Run focused tests and repair any parity, migration, or security failures.
- [x] 8. Run full scope: `pnpm test --run`, `pnpm check:security`, `pnpm build`, Rust fmt/clippy/test, contract/roadmap verifiers, and `git diff --check`.
- [ ] 9. Perform an independent full-scope review, update roadmap/spec evidence, inspect dirty scope, commit the work, archive the Trellis task, and record the session.

## Rollback Points

- Before route enablement: Rust migration/store/commands may remain unreachable while tests are repaired.
- After route enablement: set only `features.providerModelSettings` to `mock`; do not attempt a down migration.
- On migration/recovery failure: stop before commit and preserve the v1 fixture/database for diagnosis.

## Validation Focus

- Revision/no-op/default fallback parity and transaction rollback.
- Preview non-persistence, stale invalidation, apply atomicity, and non-destructive import behavior.
- Raw credential/source text absence from SQLite, errors, logs, notifications, and retry state.
- Exact handler/transport names, runtime mapper rejection, mixed composition, and browser fallback.
