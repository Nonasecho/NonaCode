# Mock Provider and Model Settings

## Goal

Add an original, deterministic Mock settings surface for Provider and Model configuration, credential status, and safe configuration import. The settings catalog becomes the single Mock source for Chat Composer and Streaming model availability, while the product remains explicit that no real Provider SDK, network request, secret store, Tauri command, or backend persistence is involved.

## Background

- The approved Mock-first roadmap assigns Provider/Model configuration, credential state, and import to A04. A04 depends on F03 typed capability catalogs and F06 App Shell/navigation; Agent delegation belongs to A05, Stage workflow/model binding to A06, and execution policy to A07.
- F06 left the App Header settings button inert and currently has no settings route or feature surface.
- C04 exposes a read-only Composer model picker backed by `chatComposerModelFixture`. `MockChatComposerService`, submission validation, and `MockChatStreamingService` currently rebuild that static list independently of any settings feature.
- The approved capability inventory names `ProviderCatalogApi`, `ModelCatalogApi`, and `CredentialSettingsApi`, but the current repository has no Provider/Model settings domain, service, controller, fixture, or UI.
- This roadmap does not add Rust Provider configuration, OAuth, API calls, encrypted secret storage, SQLite schema, or real remote-service integration.

## Requirements

### R1. Typed settings contract and invariants

- Add a framework-independent Provider/Model settings domain with explicit Provider kind, enabled state, Base URL, credential status, Model metadata, default Model identity, optimistic revision, adapter capabilities, import preview, mutation input, cloning, and runtime validation.
- Provider and Model IDs are stable domain identifiers. Provider IDs are immutable after creation; Model IDs are unique within the canonical catalog and retain their owning Provider.
- Every current snapshot must contain a valid default Model that belongs to an enabled Provider and is itself enabled. Disabling or removing the current default deterministically selects the first remaining enabled Model; a mutation that would leave no enabled Model must fail without changing canonical state.
- React consumes detached camelCase domain objects only. Components must not own Provider/Model business arrays, parse import payloads, infer credential state, or cast unchecked service output.
- Expose one replaceable `ProviderModelSettingsService` boundary with load, mutation, import-preview, and import-apply operations. The Mock implementation advertises simulated mutations, status-only credentials, and simulated import so the UI never implies real persistence.

### R2. Canonical deterministic Mock store

- Add fixture-owned built-in and custom Provider/Model examples that cover configured, missing, and needs-attention credential states plus enabled and disabled Models. Provider names, URLs, Models, and import examples live only in typed Mock fixtures.
- Add one session-memory `MockProviderModelStore` as the canonical owner of settings revision, Provider/Model data, default Model, and pending import previews.
- All state-changing operations require `expectedRevision`, stage detached copies, validate the complete result, and commit atomically. Stale revision, duplicate identity, invalid URL, invalid Provider/Model ownership, or last-enabled-Model removal fails before canonical state changes.
- The Mock service uses `ScenarioRuntime` clock, ID, delay, injected error, reset, and event facilities. Events contain operation keys only and never credential or raw import content.
- Returned snapshots/previews are detached. Reset restores canonical fixtures, invalidates pending previews, and prevents delayed work from repopulating reset state. Separate service/store instances remain isolated.

### R3. Provider and Model configuration workflows

- Users can select a Provider, enable or disable it, edit its display name and Base URL, add a custom Provider, and remove only custom Providers.
- Users can add, edit, enable/disable, and remove Models inside the selected Provider and explicitly select the global default Model.
- Built-in Provider identity is protected, while its editable settings remain visibly distinguishable from immutable IDs.
- All forms trim and validate required values, URL shape, duplicate IDs, cross-Provider ownership, and deterministic length bounds before submitting.
- Mutation failures keep the prior canonical snapshot and the visible form draft so users can correct or explicitly resubmit; repeat actions are disabled while the relevant mutation is pending.

### R4. Credential status without secret leakage

- The domain exposes credential state only: `missing`, `configured`, or `needs-attention`, plus non-secret metadata such as update time and source.
- Setting a credential accepts a transient secret input, validates it, and then discards the raw value. The canonical Mock store records only status metadata; clearing a credential returns the Provider to `missing`.
- Raw credential text must never appear in a returned snapshot, import preview, controller retry record, ScenarioRuntime event, AppError message/context, test snapshot, notification, or rendered DOM after success.
- A failed credential mutation may leave the secret only in the local input element until the user changes scope, cancels, or succeeds. The controller and AppShell must not retain it for generic retry.
- The UI states explicitly that credential handling is a Mock status simulation and does not write an OS keychain, config file, environment variable, database, or remote Provider.

### R5. Safe JSON import preview and atomic apply

- Import accepts pasted JSON using a versioned A04 schema. Parsing and normalization occur in the service boundary, never in React.
- Preview returns an opaque preview ID, base revision, create/update/unchanged counts, conflict summaries, and warnings. It must not echo the source document or any credential value.
- Import is non-destructive: it upserts Providers and Models by stable IDs and retains unmentioned entries. Duplicate IDs, invalid ownership, invalid URLs, unsupported schema versions, and a result with no enabled Model are rejected.
- Import may recognize credential presence but stores and reports only resulting status metadata. Secrets are neither retained nor echoed.
- Apply requires the preview ID and matching `expectedRevision`, revalidates the staged result, and commits the complete settings snapshot atomically. A stale or unknown preview requires a new preview. Re-importing equivalent data is a deterministic no-op.

### R6. Shared Composer/Streaming Model source

- Remove the independent Composer model fixture as a canonical source. `MockChatComposerService`, `MockChatTurnQueueService`, and `MockChatStreamingService` receive the same `MockProviderModelStore` instance created by `createAppServices`.
- Composer configuration projects enabled Models from enabled Providers and uses the canonical default Model. Submission and Streaming validation consume the current projected configuration rather than rebuilding a static model list.
- A settings mutation or import that changes model availability refreshes the active Composer configuration without clearing the scoped unsent draft. If the selected Model is no longer available, the existing Composer normalization falls back to the canonical default.
- Queue validation uses the same current catalog while FIFO behavior remains unchanged. Tool, context, transcript, workspace, Pipeline, Files, and Git behavior remain unchanged.

### R7. Controller, App Shell, and accessible settings UI

- Add a Provider settings controller with independent read, mutation, import-preview, and import-apply epochs. Late success or failure returns `null` and cannot overwrite the current snapshot, loading flags, errors, selection, or import preview.
- The controller validates every current snapshot and preview before React receives it. Reset/navigation replacement invalidates outstanding work.
- Extend `AppView` with `settings` and wire the existing App Header settings button with an accessible pressed state. Entering settings loads the canonical snapshot; the settings surface replaces Chat/Composer and hides the Pipeline right sidebar.
- Keep the existing workspace sidebar and header shell. The settings page uses bounded local panes for Provider navigation, selected Provider/Model forms, credential status/actions, and import preview/apply.
- Cover explicit loading, empty, success, validation, service error/retry, mutation pending/error, credential states, import editing/preview/error/stale/apply/no-op, and reset/return states.
- Forms and dialogs have accessible names, labels, status/alert announcements, keyboard submission/cancel behavior, and disabled repeat actions. Long IDs, URLs, model descriptions, import diagnostics, and errors wrap or scroll locally.
- At 1440x900 and 1024x768 the app root/body have zero horizontal overflow; settings content never overlaps the header/sidebar and remains usable through local scrolling.

### R8. Compatibility, documentation, and hard boundaries

- Add an English executable Provider/Model settings contract and synchronize the frontend index, directory, component, state, type-safety, and Chat Composer contracts.
- Do not add a Tauri Provider adapter, placeholder invoke, Rust command, database/schema change, Provider SDK, package dependency, network connection test, keychain write, file-system write, or arbitrary JSON persistence.
- Do not implement Agent/Subagent templates or delegation (A05), editable Stage workflows/model binding (A06), worktree/apply policy/message bus/Todo (A07), Skills/MCP settings, billing, quotas, OAuth, or remote execution.
- Keep or reduce the hardcoding baseline with zero new and zero stale findings.

## Acceptance Criteria

- [x] Domain and fixture tests cover Provider/Model identity, clone/validation, enabled/default invariants, credential status-only shape, deterministic fixture alignment, import schema normalization, and redaction.
- [x] Mock store/service tests cover load, Provider and Model mutations, default fallback, invalid/stale atomic rejection, credential set/clear without leakage, import preview/apply/upsert/no-op/conflicts, runtime events/errors/delays, detachment, reset, delayed-reset isolation, and instance isolation.
- [x] Composer, Turn Queue, and Streaming tests prove all three services use the same current catalog, disabled/removed Models are rejected, canonical default fallback works, and no independent production model array remains.
- [x] Controller tests cover malformed output rejection, independent epochs, rapid refresh/mutation/preview/apply replacement, stale success/failure suppression, and secret-free retry/error state.
- [x] Component tests cover loading/empty/error/retry, Provider selection/edit/add/remove, Model add/edit/toggle/default/remove, all credential states, secret clearing, import edit/preview/stale/apply/no-op, pending locks, validation, accessible names/announcements, and local overflow classes.
- [x] AppShell tests cover settings navigation, right-sidebar/composer exclusion, return-state preservation, error notification/retry, canonical refresh, settings-to-Composer model propagation, draft preservation, and stale navigation isolation.
- [x] Security regressions prove raw credentials and import secrets never enter service results, runtime events, errors/context, controller state, notifications, DOM after success, or committed fixtures.
- [x] 1440x900 and 1024x768 real-browser checks cover initial settings, long Provider/Model values, credential missing/configured/needs-attention, import preview/conflict/error, and mutation failure with zero root/body horizontal overflow.
- [x] The Provider/Model contract and related frontend specs are synchronized without claiming A05-A07 or real backend capabilities.
- [x] Focused A04/Composer/AppShell tests, `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, `git diff --check`, task validation, Mock-backed Tauri debug build, and post-merge master regression all pass.

## Out of Scope

- Real Provider authentication, connectivity checks, inference, streaming transport, usage, billing, quota, rate-limit, or remote model discovery.
- Durable secrets, encryption, OS keychain, environment variables, config-file writes, database persistence, IPC, Rust, or Tauri Provider commands.
- OS file-picker import/export. A04 import is a deterministic pasted-JSON Mock workflow.
- Agent/Subagent configuration or delegation (A05), Stage workflow CRUD/model binding (A06), or execution/worktree/apply policy (A07).
- Model download, fine-tuning, arbitrary capability probing, MCP/Skill settings, or application-wide theme/general settings.
