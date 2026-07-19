# Design: Mock Provider and Model Settings

## Boundaries

```text
typed Provider/Model fixtures + versioned import text
                       |
                       v
             MockProviderModelStore
       revision | catalog | previews | reset epoch
             /                       \
            v                         v
ProviderModelSettingsService     Composer catalog projection
 load/mutate/preview/apply         enabled models + default
            |                         |
            v                         +--> MockChatComposerService
ProviderModelSettingsController       +--> MockChatTurnQueueService
 read/mutation/preview/apply epochs   +--> MockChatStreamingService
            |
            v
          AppShell
 settings projection + composer refresh revision
            |
            v
 ProviderModelSettingsView in the center feature slot
```

- `src/domain/providerModelSettings.ts` owns Provider/Model settings DTOs, mutation/import discriminated unions, clone helpers, validation, bounds, and presentation-safe credential metadata.
- `src/contracts/ProviderModelSettingsService.ts` is the replaceable UI-facing port.
- `src/mocks/fixtures/providerModelSettingsFixtures.ts` owns all Provider/Model/import business examples.
- `src/mocks/MockProviderModelStore.ts` is the canonical Mock-only state owner shared by settings, Composer, and Streaming.
- `src/services/MockProviderModelSettingsService.ts` owns ScenarioRuntime operation preparation and delegates validated atomic work to the store.
- `MockChatComposerService`, `MockChatTurnQueueService`, and `MockChatStreamingService` consume a read-only model-catalog projection from the same store; React never joins catalogs.
- `ProviderModelSettingsController` owns stale-result protection and validates current results before returning them.
- `AppShell` owns settings load/error/pending/import projection and the revision used to refresh Composer configuration. The settings view owns selection and form/dialog drafts only.

## Domain and Service Shape

```text
ProviderModelSettingsSnapshot {
  revision
  capabilities {
    mutations: simulated
    credentials: status-only
    import: simulated
  }
  defaultModelId
  providers[] {
    id
    kind: built-in | custom
    displayName
    baseUrl
    enabled
    credential { status, source, updatedAt }
    models[] { id, providerId, label, description, enabled }
  }
}

ProviderModelMutationInput {
  expectedRevision
  action:
    create-provider | update-provider | remove-provider |
    upsert-model | remove-model | set-default-model |
    set-credential | clear-credential
  ...action-specific fields
}

ProviderModelImportPreview {
  id
  baseRevision
  creates
  updates
  unchanged
  credentialChanges
  conflicts[]
  warnings[]
}
```

The public snapshot never contains a credential value, masked suffix derived from a user secret, raw import text, or transport detail. `set-credential` is the only mutation variant that carries a transient secret. Generic clone, event, retry, and error helpers must deliberately omit that field.

The service exposes:

```text
loadSettings()
mutateSettings(input)
previewImport({ sourceText })
applyImport({ previewId, expectedRevision })
```

There is no A04 Tauri implementation. Both browser and Mock-backed desktop composition use the Mock service, whose capability metadata and UI copy explicitly state the simulation boundary.

## Canonical Store and Mutation Model

The store contains one detached canonical snapshot, a reset generation, and opaque import previews. Each mutation follows one dispatcher/reducer:

1. validate `expectedRevision` and the action-specific input;
2. clone the complete canonical snapshot;
3. apply exactly one discriminated action to the clone;
4. normalize Provider/Model ordering and the default Model;
5. validate the complete resulting snapshot;
6. increment revision only when canonical state changes;
7. commit the complete clone and invalidate previews based on the old revision;
8. return a detached snapshot.

Provider order is fixture/custom insertion order; Model order is Provider-local insertion order. Disabling/removing the current default selects the first enabled Model in canonical Provider/Model order. If none exists, the mutation fails. Built-in Providers cannot be removed and IDs never change.

Credential mutation validates the transient input but stores only `{ status: configured, source: mock-entry, updatedAt }`. It never stores a digest, suffix, or original text. ScenarioRuntime logs only operation names such as `providerSettings.setCredential`.

## Import Boundary

The versioned JSON schema is parsed from `unknown` at the service/store boundary. React passes text and renders typed preview output only.

Preview:

1. parse complete JSON and require the supported schema version;
2. normalize Provider/Model fields and detect duplicate/cross-owner IDs;
3. create a detached staged snapshot by non-destructive stable-ID upsert;
4. translate any imported credential value into status metadata and immediately discard the value;
5. validate the full staged snapshot and compute create/update/unchanged summaries;
6. store the staged snapshot under an opaque runtime-generated preview ID with the current base revision;
7. return a redacted detached preview.

Apply requires the preview ID and matching current revision. Unknown, already-applied, reset-invalidated, or stale previews fail. An equivalent staged snapshot is a no-op and preserves revision. Otherwise the staged snapshot commits atomically with one revision increment. Unmentioned Providers and Models remain untouched; import never performs implicit deletion.

## Shared Composer and Streaming Projection

`MockProviderModelStore` exposes a read-only projection that converts enabled Models from enabled Providers into `ChatComposerModelOption[]` and returns the valid default Model ID. Provider settings remain richer than Composer options; the projection is the only conversion owner.

`createChatComposerConfigurationFixture` continues to own modes, working directories, attachments, and message fixtures, but receives the projected Models/default rather than importing a production model array. `canonicalizeChatSubmission` validates against the configuration supplied by `MockChatComposerService`. Streaming validates against the same store projection.

`createAppServices` creates one store and injects it into settings, Composer, Turn Queue, and Streaming. Direct send and queued send therefore share validation. A settings result revision updates AppShell's Composer refresh dependency. Existing scoped draft caching remains unchanged; Composer normalization replaces an unavailable cached Model with the canonical default.

## Controller and App State

The controller owns four independent epochs: read, mutation, import preview, and import apply. A new read invalidates older reads; a mutation invalidates older mutations and import work tied to an old revision; reset/navigation replacement invalidates every epoch. Current results are validated after stale checks and returned detached. Late success/failure returns `null`.

AppShell adds:

- settings snapshot/loading/error;
- mutation pending/error plus a secret-free retry input for non-credential mutations only;
- import draft/preview/pending/error/apply state;
- settings revision used to refresh Composer configuration;
- `settings` in `AppView` and an App Header navigation handler.

The feature component owns selected Provider, normal form drafts, the transient credential input, import textarea, and dialog open/close state. Selection follows Provider identity through current snapshots and falls back to the first Provider when the selected one disappears. Leaving settings clears transient credential/import text but preserves canonical settings.

## UI Composition

The settings feature replaces the workbench center surface and hides Composer and the Pipeline right sidebar. It keeps the existing App Header and workspace sidebar.

- Header: the existing gear button becomes a real navigation control with `aria-pressed`.
- Provider rail: locally scrollable Provider list, enabled/credential status, add-custom action, refresh, loading/empty/error states.
- Detail pane: Provider identity and Base URL form, enabled control, credential status/set/clear form, and Model table/editor/default actions.
- Import dialog/panel: pasted JSON editor, preview summary, conflicts/warnings, explicit apply/cancel, and Mock/redaction disclosure.
- Pending and errors are operation-local where possible; AppShell also feeds the existing global notification boundary.

At 1024x768 the center feature can stack or reduce columns inside its own scroll container, but fixed shell widths must not create root overflow. Long URLs, IDs, descriptions, diagnostics, and errors wrap or scroll locally.

## Compatibility and Rollback

- Workspace, Pipeline, Chat transcript, queue, tools, context, Files, and Git contracts remain unchanged.
- C04 Composer configuration changes only in its model source; modes, cwd, attachments, scoped drafts, and send flow remain intact.
- C05/C06 Streaming/tool behavior changes only in model availability validation.
- No Rust, IPC, database, keychain, filesystem, network, package, or lockfile change is allowed.
- Rollback is the single A04 feature commit. Reverting it restores the static Composer model fixture and inert settings button; no migration or external data rollback exists.

## Verification Strategy

- Domain/fixture tests prove shape, cloning, invariants, redaction, and import normalization.
- Store/service tests prove atomic revisions, action dispatcher behavior, credential secrecy, import preview/apply, errors, detachment, reset/generation, and instance isolation.
- Composer/Turn Queue/Streaming tests prove shared-catalog propagation and current-model validation.
- Controller tests prove independent epochs, malformed output rejection, and stale suppression.
- Component/AppShell tests prove navigation, accessible forms, all states, Composer refresh/draft preservation, and secret-free rendering.
- Full gates include focused tests, hardcoding, all Vitest tests, build, diff/task validation, 1440x900 and 1024x768 real-browser measurements, Mock-backed Tauri debug build, and post-merge master regression.
