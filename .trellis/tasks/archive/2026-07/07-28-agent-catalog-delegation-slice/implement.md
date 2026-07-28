# Implementation Plan: Agent Catalog And Delegation Vertical Slice

## Preconditions

- [x] Record every current dirty path before implementation; distinguish this task's planning/parent-link files from the pre-existing Cargo stat-only path and keep all unrelated changes off limits.
- [x] Re-read the exact migration registry, contracts, domain validators, Provider store, Mock store, composition, and handler list before editing.

## Steps

- [x] 1. Add the next config migration with Agent state/template/route schema and seeds; add latest and previous-version migration tests.
- [x] 2. Expose a connection-level Provider snapshot loader and implement the shared Rust Agent store with UTF-16 validation, projection, all mutation actions, atomic revision handling, and non-persisted delegation receipts.
- [x] 3. Add thin Rust commands, AppState ownership, module exports, and handler registration; extend recovery evidence through the new config version.
- [x] 4. Extend the domain persistence capability and replace every Agent view Mock/session-only label, description, aria/form label, and receipt/source string with capability-driven or source-neutral copy; preserve simulated delegation and unavailable execution; test both capability values.
- [x] 5. Add Agent IPC DTOs/mappers and malformed-payload tests.
- [x] 6. Add separate Tauri Agent Catalog and Delegation services with closed request projection, fixed authored-content error normalization, transport/privacy tests, and AppShell `safeErrorMessage(..., [])` handling for Agent load/mutate/delegation failures.
- [x] 7. Add independent `agentCatalog` / `delegation` feature routes plus a no-call source-mismatch Delegation service; synchronize only the exact `runtimeFeatureKeys` / `compositionImports` policy and security-test fixtures (no permission/plugin/dependency changes); cover browser fallback, Tauri default, and both fresh-seed mixed directions.
- [x] 8. Run focused migration/store/mapper/transport/composition/UI tests and fix parity gaps without weakening assertions.
- [x] 9. Update owning specs, roadmap counts/status/next pointer, and task research with actual behavior and validation evidence.
- [x] 10. Run all frontend/Rust/security/hardcoding/verifier/Trellis/whitespace gates and a real Tauri smoke where the host permits it.
- [x] 11. Dispatch independent read-only reviews for mutation parity, schema/recovery, IPC privacy, routing, and documentation; address findings and rerun affected gates.
- [x] 12. Stage only task-owned files, create one feature work commit, fast-forward local `master`, do not push, then archive/journal through Trellis bookkeeping.

## Focused Validation

```powershell
pnpm vitest run src/domain/agentSettings.test.ts src/features/agent-settings/AgentSettingsView.test.tsx
pnpm vitest run src/adapters/tauri/mappers/agentSettingsMapper.test.ts src/services/TauriServices.test.ts
pnpm vitest run src/app/runtimeConfig.test.ts src/app/createAppServices.test.ts src/test/security-capability-gate.test.ts
cargo test --manifest-path src-tauri/Cargo.toml agent_settings
cargo test --manifest-path src-tauri/Cargo.toml config
cargo test --manifest-path src-tauri/Cargo.toml recovery
```

## Full Validation

```powershell
pnpm test --run
pnpm check:hardcoding
pnpm check:security
pnpm build
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
node .trellis/scripts/verify_contracts.mjs
node .trellis/scripts/verify_backend_roadmap.mjs
py -3 ./.trellis/scripts/task.py validate 07-28-agent-catalog-delegation-slice
git diff --check
```

## Validation Record (2026-07-28)

- Focused frontend validation: 9 files / 239 tests passed.
- Focused Rust validation: Agent Settings 9 tests, config migration 4 tests, and recovery 4 tests passed.
- Full frontend suite: 203 files / 1413 tests passed.
- Production build, TypeScript, hardcoding guard, and security capability gate passed.
- Rust formatting and clippy with `-D warnings` passed; full Rust suite passed 117 tests. The Windows linker emitted only its existing informational import-library warning.
- Contract verifier passed with 40 contract files / 40 AppServices slots.
- Roadmap verifier passed with 11 phases / 54 tasks / 40 AppServices slots.
- Trellis context validation and `git diff --check` passed.
- Independent read-only final audit reported no actionable findings across schema/store/recovery, IPC privacy, routing, mixed-source failure, UI capability truth, security policy, specs, and roadmap.

## Rollback Points

- Schema/store: keep the additive config migration; switch both new feature keys to Mock and restore only through verified fresh-target backup recovery.
- Catalog route: switch `agentCatalog` to Mock without changing Delegation or Provider routes.
- Delegation route: switch `delegation` to Mock; execution remains unavailable in both implementations.
- Capability/UI: Mock continues to report `session-only`; only config-backed snapshots report `config`.

## Commit Constraint

Goal mode explicitly waives the additional Trellis `ok/行` prompt. Still print and verify the exact task-owned staging list. Never stage the pre-existing `src-tauri/Cargo.toml` stat-only state unless a real content diff is independently justified.
