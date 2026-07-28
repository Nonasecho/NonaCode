# Implementation Plan: Skill Authoring And Packaging (Task 2.3.3)

## 1. Freeze and verify the baseline

- [x] Re-read SkillLibraryService.ts, skillLibrary.ts, skillAuthoring.ts, current SkillLibraryStore, commands, lib.rs handler, migrations/mod.rs, and composition.
- [x] Re-check the current config migration version immediately before adding the next contiguous migration.
- [x] Record that StageWorkflow is Mock-only and keep its state out of the Tauri route.

## 2. Domain and migration

- [x] Add the real package format/capability variant while retaining the Mock formats and full-combination capability validation.
- [x] Tighten shared authoring scalar validation only where needed for a safe strict-frontmatter representation; update Mock/domain tests for parity.
- [x] Add/register the additive config validation-state migration and extend migration/recovery tests from config v1 to the new latest version.

## 3. Rust store

- [x] Add request/result/report/artifact DTO structs and input validators for create, validate, package, and delete.
- [x] Implement canonical manifest rendering and reusable no-link/staged directory helpers.
- [x] Implement create with revision/capacity/collision checks, atomic publish, reconcile, compensation, and immediate body preview result.
- [x] Extend scan/reconcile/projection with persisted validation fingerprint/status and implement validate with safe diagnostics, revision/health/enablement transition, and stale-state reset.
- [x] Implement package into the opaque app-owned package root and verify re-preview/re-import behavior without returning a path.
- [x] Implement delete with expected revision checks, catalog dependency guard, staged removal, config reconciliation, and rename-back compensation.
- [x] Repair any uncovered shared catalog guard from the existing import path while preserving its current contract.
- [x] Add focused Rust success, stale, malformed, collision, dependency, link, failure-compensation, migration, and privacy tests.

## 4. Rust commands and registration

- [x] Add four thin commands to commands/skill_library.rs.
- [x] Register all four in lib.rs generate_handler!.
- [x] Add command-level tests where this repository's command layout supports them.

## 5. TypeScript IPC and service

- [x] Add transport DTO shapes and runtime mappers for all create/validation/package/delete inputs and results.
- [x] Implement closed DTO projections in TauriSkillLibraryService and update redaction/unsupported tests into command/mapper tests.
- [x] Expand mapper tests for malformed scalar, object/array, enum, nullability, and detached result cases.
- [x] Expand transport tests for exact command names, camelCase args, poison extra fields, error redaction, and no unintended calls.

## 6. Composition and UI truthfulness

- [x] Update capability whitelist/domain tests and Rust capability projection.
- [x] Retain current desktop Tauri, browser Mock, and per-feature rollback composition coverage.
- [x] Update authoring/package UI copy and tests so local persistent operations and Mock simulation are distinguished without exposing artifact paths.

## 7. Documentation and final verification

- [x] Update BACKEND_ROADMAP.md command counts, Task 2.3.3 status, service matrix, and next-task pointer only after end-to-end evidence is green.
- [x] Review backend specs for reusable validation-state/atomicity guidance and update only if a new enduring rule emerged.
- [x] Run focused tests, then pnpm test --run, pnpm check:hardcoding, pnpm check:security, pnpm build, cargo fmt --check, cargo clippy -D warnings, cargo test, contract verifier, roadmap verifier, Trellis validation, and git diff --check.
- [x] Perform a final requirement-by-requirement audit before commit/archive.
