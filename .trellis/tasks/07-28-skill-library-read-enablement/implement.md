# Implementation Plan: Skill Library Read And Enablement

## Preconditions

- [x] Snapshot all dirty paths and keep unrelated files out of staging.
- [x] Re-read the migration registry, Skill contract/domain/Mock behavior, routing, handler inventory, path guard, recovery harness, security policy, and relevant tests before editing.

## Steps

- [x] 1. Add config migration v4 for Skill catalog/entry state; add fresh/latest and v3-to-v4 preservation tests.
- [x] 2. Implement the Rust Skill scanner/parser, manifest isolation, fingerprinting, dependency projection, reconciliation, persisted enablement, revision behavior, and restart/path/link/error tests.
- [x] 3. Add thin commands, AppState ownership, module exports, handler registration, and recovery assertions through config v4.
- [x] 4. Extend domain capability unions/validation and add Tauri IPC DTO/mapper tests.
- [x] 5. Add `TauriSkillLibraryService`, exact transport tests, local unsupported-method behavior, and safe error normalization.
- [x] 6. Add the `skillLibrary` feature key, composition selection, browser fallback, security policy/test fixtures, and independent Mock rollback tests.
- [x] 7. Gate hook preview loading and every Mock-only UI action/section by capabilities; add Mock and Tauri capability UI/state tests.
- [x] 8. Run focused Rust and frontend tests; fix parity and safety gaps without weakening assertions.
- [x] 9. Update backend specs, migration version references, roadmap counts/status/service matrix/next pointer, and research evidence.
- [x] 10. Run complete frontend, Rust, security, hardcoding, contract, roadmap, Trellis, and whitespace gates.
- [~] 11. Run independent read-only reviews when the relay is available within 10 RPM / 5-concurrency limits; address findings and rerun affected gates.
- [ ] 12. Print the exact task-owned staging list, commit without push, fast-forward local `master`, then archive and journal.

## Focused Validation

```powershell
pnpm vitest run src/domain/skillLibrary.test.ts src/features/skills/useSkillLibraryState.test.tsx src/features/skills/SkillsLibraryView.test.tsx
pnpm vitest run src/adapters/tauri/mappers/skillLibraryMapper.test.ts src/services/TauriSkillLibraryService.test.ts src/app/runtimeConfig.test.ts src/app/createAppServices.test.ts src/test/security-capability-gate.test.ts
cargo test --manifest-path src-tauri/Cargo.toml skill_library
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
py -3 ./.trellis/scripts/task.py validate 07-28-skill-library-read-enablement
git diff --check
```

## Rollback Points

- Filesystem/store: keep app-owned directories untouched; switch the runtime feature to Mock and preserve additive config rows.
- IPC/composition: remove the Tauri selection while retaining Mock fallback; unsupported methods remain local/no-call.
- UI: capability gating is valid for both sources and should not be rolled back independently from capability truth.
- Database recovery: use verified WAL-safe backup into a fresh target; never claim or execute a down migration.

## Commit Constraint

Goal mode waives the additional Trellis `ok/行` prompt. Still inspect dirty state, print the exact task-owned staging list, stage explicit paths only, do not amend, and do not push.

