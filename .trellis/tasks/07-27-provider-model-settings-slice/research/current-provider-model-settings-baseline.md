# Current Provider Model Settings Baseline

## Frozen Contract

- `ProviderModelSettingsService` exposes `loadSettings`, `mutateSettings`, `previewImport`, and `applyImport`.
- Snapshot is revisioned and contains capabilities, one default model ID, providers, credential metadata, and nested models.
- Current capabilities are exactly `simulated` / `status-only` / `simulated`; credential sources are `fixture`, `mock-entry`, `mock-import`, or null. A real adapter must preserve these literals in this task.

## Mock Parity

- Expected revision is exact. Semantic no-op does not bump; a real mutation bumps once and invalidates previews.
- Model IDs are globally unique. Built-in providers cannot be removed. Default must be enabled under an enabled provider.
- Disabling/removing the default picks the first enabled model in existing provider/model order; no available model rejects the entire mutation.
- `set-credential` keeps metadata only. Import is non-destructive, conflicting previews cannot apply, stale previews reject, and apply is atomic.
- Preview state is process-local and holds only a redacted staged snapshot; source text and secret are not retained.

## Rust Baseline

- `config.sqlite3` is currently version 1 with workspace catalog tables. The next contiguous migration is v2.
- `AppDatabase` owns a mutex-protected config connection. Existing stores use `with_config_mut`, a rusqlite transaction, typed `ServiceError`, and thin commands.
- New migration requires a v1-to-v2 representative fixture. Recovery constants currently identify config latest 1 / supported 0 and must advance to latest 2 / supported 1.
- Shared `CommandError` already strips raw error chains and emits only code-owned context.

## TypeScript Baseline

- `providerModelSettings` currently always composes `MockProviderModelSettingsService`; there is no runtime key or Tauri adapter.
- New services use unknown-response mappers, camelCase wire DTOs, `AppError.fromUnknown(..., 'IPC_ERROR')`, exact invoke tests, and one-key composition tests.
- Runtime feature keys and Tauri composition imports are exact-allowlisted by `security-capability-policy.json`.

## Security Findings

- Raw secret must not enter config tables, preview cache, result DTOs, event logs, errors, tracing, notification text, or retry state.
- Provider settings failure paths in `AppShell.tsx` currently stringify causes directly. They must use `safeErrorMessage` with fixed provider-operation fallbacks.
- Import validation/error messages in the real backend must not interpolate raw user fields or source text.
- Import preview may allocate a process-local token and redacted staged snapshot, but must write nothing to persistent settings and must be unusable after restart.

## Implementation Decisions

- Use an AppState-owned `ProviderModelSettingsStore` with a narrow mutex for preview lifecycle plus config transactions for persisted state.
- Persist ordering columns to preserve deterministic Mock fallback behavior.
- Preserve current domain capabilities/source literals rather than widen the contract.
- Add feature key `providerModelSettings`; use exact commands `provider_model_settings_load`, `provider_model_settings_mutate`, `provider_model_settings_preview_import`, and `provider_model_settings_apply_import`.
