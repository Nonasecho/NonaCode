# Provider Model Settings Vertical Slice (Task 2.1.1)

## Goal

持久化 provider/model settings，建立 import preview/apply 原子流程与 secret redaction 边界，并通过独立 feature route 保留 Mock rollback。

## Requirements

- Implement the frozen `ProviderModelSettingsService` methods: `loadSettings`, `mutateSettings`, `previewImport`, and `applyImport`.
- Persist provider, model, default-model, revision, and credential metadata in `config.sqlite3`; never persist or return a raw credential secret.
- Match the current Mock mutation semantics: exact optimistic revision checks, deterministic default fallback, globally unique model IDs, built-in provider removal protection, no-op revision stability, and atomic rejection of invalid final states.
- Keep import preview process-local and non-persistent. Preview must not mutate canonical settings, persist source text, or retain credential text; a process restart makes the preview unavailable.
- Apply a valid import in one config-database transaction. Reject missing, conflicting, or stale previews without partial writes; bump the revision at most once and only for a real change.
- Preserve the current domain capability and credential-source literals for contract compatibility; this task does not redesign the TypeScript domain.
- Add an independent `providerModelSettings` runtime feature route, use the Tauri implementation when selected and available, and preserve the Mock implementation as a one-key rollback.
- Normalize provider-settings UI failures through the safe error-display boundary. Secret, import source text, identifiers embedded in private payloads, paths, SQL, and raw backend error chains must not reach notifications, retry state, or tracing.
- Add config v1-to-v2 upgrade and recovery evidence while preserving existing workspace catalog rows.

## Acceptance Criteria

- [x] All four contract methods are reachable end-to-end through store, registered Rust commands, runtime mapper, Tauri service, and composition.
- [x] Fresh and upgraded config databases contain a valid seeded snapshot with one enabled default model; v1 workspace rows survive upgrade.
- [x] Rust tests cover every mutation action, stale revisions, no-op behavior, missing/conflict cases, deterministic default fallback, rollback when no enabled model remains, and persistence after reopen.
- [x] Import preview performs no database writes and cannot be applied after store/process recreation; mutation invalidates outstanding previews.
- [x] Import apply is atomic, rejects stale/conflicting previews, preserves omitted providers/models, keeps no-op revision stable, and increments a changed snapshot exactly once.
- [x] Database scans, command serialization, TypeScript errors, notifications, and retry state contain no submitted credential or import credential text.
- [x] Mapper tests reject malformed scalar, enum, nullability, nested object, and array payloads and return detached domain objects for valid payloads.
- [x] Transport tests lock exact command names/argument casing and structured/legacy failure normalization.
- [x] `providerModelSettings` routes independently to Tauri, rolls back independently to Mock, and falls back to Mock outside Tauri.
- [x] Security, TypeScript build/tests, Rust fmt/clippy/tests, migration/recovery verifiers, roadmap verifier, contract verifier, and `git diff --check` pass.

## Out Of Scope

- A keychain or provider-call credential retrieval implementation; this slice persists status metadata only.
- Provider network calls, connectivity tests, or changes to provider/model product semantics.
- Removing the Mock service or changing unrelated feature routes.
- Contract capability/source-literal redesign.

## Notes

- Roadmap source: `BACKEND_ROADMAP.md` Task 2.1.1.
- Dependency Task 0.8.1 is complete; this child follows archived roadmap parent `07-26-backend-roadmap-v1-2-atomic`.
