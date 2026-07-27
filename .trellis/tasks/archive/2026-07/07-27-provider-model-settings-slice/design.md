# 设计：Task 2.1.1 Provider Model Settings Vertical Slice

## Boundary

- Contract remains `ProviderModelSettingsService` with four existing methods and existing domain DTOs/validators.
- Persistence belongs to `config.sqlite3`. A config v2 migration adds singleton settings metadata plus provider/model tables and seeds the current canonical fixture without credential text.
- `ProviderModelSettingsStore` is owned once by `AppState`. SQLite owns persisted invariants and revisions; a narrow mutex-owned map holds process-local import previews.
- Rust commands are thin and use the shared structured `CommandError` conversion. TypeScript owns invoke command names, validates every unknown response through a mapper, and implements the existing service contract.

## Data And Invariants

- Singleton state stores revision and default model ID. Provider order and model order are explicit so default fallback matches Mock array order.
- Provider IDs are unique; model IDs are globally unique; model ownership is enforced by foreign key; kind/status/source/boolean values use closed SQLite checks.
- The default must resolve to an enabled model under an enabled provider before commit. Store code validates this aggregate invariant because a cross-table SQLite check cannot express it directly.
- Mutation starts from an exact `expectedRevision`, stages all changes in memory inside a transaction, normalizes the default, validates the full snapshot, and rewrites only when semantic content changed. A real change increments revision once; a no-op leaves it unchanged.
- Built-in providers cannot be removed. Disabling/removing the current default selects the first enabled model by provider/model sort order. If none remains, the transaction is rolled back.
- `set-credential` validates the raw input but converts it immediately to status metadata (`configured`, compatible source literal, timestamp). The secret is never stored in a struct retained past the operation, SQL, response, error, preview, trace, or retry object.

## Import Flow

1. `previewImport` validates bounded JSON input, stages a complete detached snapshot against the current revision, and calculates counts/issues.
2. Only the preview DTO and staged redacted snapshot are placed in the process-local preview map. Neither source text nor credential strings are retained or written to SQLite.
3. `applyImport` locks the preview coordination state, verifies `expectedRevision`, preview existence/base revision/conflicts, then commits the staged redacted snapshot in one SQLite transaction.
4. A used preview is removed. Any successful mutation or changed apply clears all previews. Restart/store recreation naturally loses previews.
5. Import is non-destructive: providers/models omitted from the document remain. Credential presence can change missing metadata to configured but never replaces or stores a raw credential.

## IPC And Errors

- Commands: `provider_model_settings_load`, `provider_model_settings_mutate`, `provider_model_settings_preview_import`, `provider_model_settings_apply_import`.
- Request and response fields are camelCase on the wire. The mutation action enum uses current kebab-case action literals.
- Store business failures use typed `ServiceError` for validation/not-found/conflict. Commands serialize only code-owned operation/field/resource context and never raw details.
- The mapper accepts `unknown`, validates nested DTOs through the domain validators, and returns fresh objects.
- AppShell provider failure notifications use `safeErrorMessage` with fixed fallbacks. Credential mutation remains excluded from generic retry; import source text is never captured in retry state.

## Migration And Recovery

- Read-time allocation confirms config migration v2 is next. The upgrade fixture creates v1, inserts representative workspace rows, upgrades to v2, and proves both workspace preservation and a valid seeded provider snapshot.
- Recovery compatibility advances `LATEST.config` to 2 and the previous supported config fixture to 1. Backup/restore remains the existing WAL-safe fresh-target mechanism; no down migration is claimed.
- The schema is additive. Rollback disables the feature key and leaves v2 tables readable by future builds; existing workspace behavior remains unchanged.

## Rollout And Rollback

- Add `providerModelSettings` to the centralized runtime keys and security allowlists.
- Desktop Tauri follows the existing default policy and selects the real service after parity gates pass. Browser and explicit `mock` settings retain the Mock service.
- Rollback is one feature-key change; it does not revert the migration or affect other services.

## Risks And Controls

- Secret leakage: redacted persistence model, code-owned Rust errors, safe frontend display, and negative scans/tests.
- Preview/database races: store-level narrow mutex serializes preview lifecycle with mutation/apply while SQLite transaction enforces persisted revision atomicity.
- Contract drift: preserve existing simulated/status-only capability and fixture/mock source literals until a separate contract task.
- Partial writes: stage and validate first, then rewrite all aggregate rows in one config transaction with foreign keys enabled.
- Migration regression: v1 fixture upgrade, recovery harness, existing workspace tests, and full Rust suite.
