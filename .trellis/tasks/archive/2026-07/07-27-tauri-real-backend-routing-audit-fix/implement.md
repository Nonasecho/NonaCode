# Implementation Plan: Real Tauri Routing And Backend Audit Fixes

## Preconditions

- [x] Confirm branch is `fix/tauri-runtime-routing-audit`, base is `master`, and the only pre-existing unrecognized path is the line-ending-only `src-tauri/Cargo.toml` state.
- [x] Re-read exact code before editing each module and preserve unrelated work.

## Steps

- [x] 1. Add the Tauri v2 runtime probe adapter; update `runtimeConfig` and all availability/composition tests to the `globalThis.isTauri` contract.
- [x] 2. Add the temporary chat-runtime coherence projection/gate so real chat-history routes never write or stream through Mock state; cover App/AppShell/Composer behavior.
- [x] 3. Switch Tauri confirm to the dialog plugin; fix Workspace callback dependencies, per-button pending feedback, Health stale/error handling, and focused UI tests.
- [x] 4. Add active-workspace scope enforcement to every Pipeline/Ledger command and store operation; add the atomic create-with-intake command, mapper/transport tests, rollback injection, and registration.
- [x] 5. Add the v14 legacy-FTS schema repair; extend startup `cwd_key` reconciliation to message FTS; add legacy-v13/upgraded/late-row integration coverage, UTF-16 snippet offsets, deterministic rank tie-breaks, and conversation display-path projection tests.
- [x] 6. Fix Provider no-op preview retention and source-neutral UI copy; add parity/redaction/transport regression coverage.
- [x] 7. Update owning specs, security policy removal condition, roadmap command inventory, and current-task research with actual results.
- [x] 8. Run focused frontend and Rust tests; fix all failures without weakening assertions.
- [x] 9. Run full-scope quality gates and a real Tauri desktop smoke. Record evidence and any environment limitation.
- [x] 10. Dispatch an independent read-only review, address findings, rerun affected/full gates, and complete the requirement-by-requirement audit.
- [x] 11. Stage only task-owned files, create one `fix(...)` commit, switch to local `master`, merge the branch without creating a second work commit, and do not push.

## Focused Validation

```powershell
pnpm vitest run src/adapters/tauri/runtime.test.ts src/app/runtimeConfig.test.ts src/app/createAppServices.test.ts
pnpm vitest run src/app/AppShell.test.tsx src/components/common.test.tsx src/components/Sidebar.test.tsx src/features/chat-composer/ChatComposer.test.tsx src/features/provider-settings/ProviderModelSettingsView.test.tsx
pnpm vitest run src/services/TauriServices.test.ts src/services/TauriPlatformPort.test.ts
cargo test --manifest-path src-tauri/Cargo.toml ledger
cargo test --manifest-path src-tauri/Cargo.toml workspace
cargo test --manifest-path src-tauri/Cargo.toml conversation
cargo test --manifest-path src-tauri/Cargo.toml history_search
cargo test --manifest-path src-tauri/Cargo.toml provider_model_settings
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
py -3 ./.trellis/scripts/task.py validate 07-27-tauri-real-backend-routing-audit-fix
git diff --check
```

## Rollback Points

- Runtime probe: revert adapter/config/test changes; browser fallback remains intact.
- UI coherence gate: revert the temporary Task 5.1.1-owned gate independently.
- Pipeline command: keep legacy commands registered; the additive composite call can be rolled back without schema changes.
- FTS repair: v14 has no down migration; use a verified pre-upgrade backup restored to a fresh directory. Provider preview parity is process-local and can be reverted independently.

## Commit Constraint

The user explicitly authorized Goal mode to skip the additional Phase 3.4 `ok/行` prompt. Still print and verify the exact task-owned staging list before committing. Never stage `src-tauri/Cargo.toml` unless a real content diff becomes necessary and is independently explained.
