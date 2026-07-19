# Provider and Model Settings Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code reads or mutates the Mock Provider/Model catalog, records credential status, previews/applies Provider JSON import, refreshes Composer model configuration, or changes the App Header settings route. A04 is session-memory and Mock-only: it does not add Provider SDKs, network discovery, Tauri commands, Rust storage, a database, a keychain, environment writes, or arbitrary config-file persistence.

## 2. Signatures

```typescript
interface ProviderModelSettingsService {
  loadSettings(): Promise<ProviderModelSettingsSnapshot>;
  mutateSettings(input: ProviderModelMutationInput): Promise<ProviderModelSettingsSnapshot>;
  previewImport(input: { sourceText: string }): Promise<ProviderModelImportPreview>;
  applyImport(input: {
    previewId: string;
    expectedRevision: number;
  }): Promise<ProviderModelSettingsSnapshot>;
}

interface ProviderModelSettingsSnapshot {
  revision: number;
  capabilities: {
    mutations: 'simulated';
    credentials: 'status-only';
    import: 'simulated';
  };
  defaultModelId: string;
  providers: ProviderDefinition[];
}

type ProviderModelMutationInput =
  | CreateProviderMutationInput
  | UpdateProviderMutationInput
  | RemoveProviderMutationInput
  | UpsertModelMutationInput
  | RemoveModelMutationInput
  | SetDefaultModelMutationInput
  | SetCredentialMutationInput
  | ClearCredentialMutationInput;
```

Every mutation variant carries `expectedRevision`. `set-credential` is the only variant that may carry a transient `secret`; `RetriableProviderModelMutationInput` explicitly excludes it.

## 3. Contracts

- `src/domain/providerModelSettings.ts` owns camelCase DTOs, bounds, complete snapshot/preview validation, clone helpers, presentation labels, the retriable-mutation projection, and the Composer catalog projection.
- `src/mocks/fixtures/providerModelSettingsFixtures.ts` owns built-in/custom Provider and Model examples. React, controllers, and services must not recreate a production catalog inline.
- One `MockProviderModelStore` owns canonical revision, Provider/Model state, default Model, import previews, and reset generation. `createAppServices` injects the same instance into settings, Composer, Turn Queue, and Streaming.
- A05 injects that same instance into `MockAgentSettingsStore`. Agent templates retain preferred Model IDs and project current effective/fallback Models; A05 never mutates credentials/import state or owns another production Model array.
- A06 injects that same instance into `MockStageWorkflowStore`. Workspace Stages retain preferred Model IDs and project current effective/fallback Models; A06 never mutates Provider state or owns another production Model array.
- A current snapshot must have at least one enabled Model, and `defaultModelId` must identify an enabled Model owned by an enabled Provider. Disabling/removing the current default chooses the first remaining enabled Model in canonical Provider/Model order; leaving no enabled Model fails atomically.
- Provider IDs and Model IDs are stable. Built-in Providers cannot be removed. A Model cannot change owner or collide with a Model in another Provider.
- Store mutations clone the complete snapshot, validate `expectedRevision`, apply one exhaustive action, normalize the default, validate the result, and commit once. Failures leave the canonical snapshot unchanged. No-op import preserves revision.
- Credential snapshots contain only `missing | configured | needs-attention`, source, and update time. A credential value, digest, suffix, or masked derivative must never enter snapshots, import previews, runtime events, errors/context, generic retry state, notifications, persisted files, or rendered text after success.
- `cloneRetriableProviderModelMutation` returns a detached retry input for non-secret actions and `null` for `set-credential`. A failed credential entry may remain only in the local password input until success, provider change, cancel, or navigation.
- Import parsing occurs in the store/service boundary. Version `1` import is a non-destructive stable-ID upsert; unmentioned entries remain. Preview stores a staged detached snapshot under an opaque ID and returns only counts, conflicts, warnings, `baseRevision`, and apply flags. It never returns source JSON or credential values.
- Apply requires a known preview ID and matching current revision. Unknown, reset-invalidated, already-applied, conflicting, or stale previews require a new preview.
- `ProviderModelSettingsController` owns independent read, mutation, preview, and apply epochs. Replaced or cancelled success/failure resolves `null`; only a current result is runtime-validated and cloned for React.
- AppShell owns detached settings projections, pending/error state, safe mutation retry input, import state, and the Composer configuration version. Leaving settings cancels every controller epoch and clears transient errors/retry/import state. The component owns selection and form text only.
- `AppView='settings'` is opened by the App Header settings button with `aria-pressed`. Settings replaces transcript/composer content and hides the Pipeline sidebar while retaining the workspace sidebar/header.
- Settings contains `Provider 与 Model`, `Agent 与委派`, and `Stage 与工作流` tabs. Only the active section loads; switching/closing cancels the correct controller epochs and keeps Provider, Agent, and Stage errors/retries isolated.
- Composer configuration projects enabled Models from enabled Providers. A catalog version refresh reloads configuration without clearing the AppShell-owned unsent draft; cached unavailable Models reconcile to the canonical default. Queue and Streaming validate against the same current projection.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Empty/duplicate/over-bound Provider or Model identity, invalid URL, or cross-owner Model | `VALIDATION_ERROR`; canonical state unchanged |
| Stale `expectedRevision` | `VALIDATION_ERROR`; refresh before retrying |
| Removing a built-in Provider | `VALIDATION_ERROR` |
| Mutation would leave no enabled Model or an invalid default | `VALIDATION_ERROR`; no partial commit |
| Missing Provider or Model target | `NOT_FOUND` |
| Credential outside configured length bounds | `VALIDATION_ERROR`; raw input remains component-local |
| Invalid/oversized JSON or unsupported schema version | `VALIDATION_ERROR`; no preview stored |
| Duplicate import IDs, invalid ownership, URL, or fields | `VALIDATION_ERROR` before preview |
| Existing Provider kind conflicts with imported kind | Redacted preview with a blocking conflict; apply disabled |
| Preview ID missing, stale, reset-invalidated, or already applied | `VALIDATION_ERROR`; generate a new preview |
| Service returns malformed snapshot/preview, wrong base revision, or invalid result revision | Controller `IPC_ERROR` |
| Read/mutation/preview/apply is replaced or settings navigation changes | Resolve `null`; current UI flags, snapshot, errors, and notification remain untouched |
| Non-credential mutation fails | Preserve form draft and exact detached retry input; explicit retry only |
| Credential mutation fails | Preserve only the local password input; generic retry is unavailable |
| Model is disabled/removed before send, queue, or stream validation | Current catalog rejects it; Composer reload reconciles to canonical default |

## 5. Good / Base / Bad Cases

- Good: a user changes Provider/Model state, receives one revisioned snapshot, returns to Chat with the unsent draft intact, and sees the shared catalog/default reflected by Composer, Queue, and Streaming.
- Good: pasted version-1 JSON creates a redacted preview, clears the raw textarea after preview, applies one atomic non-destructive upsert, and never exposes an imported credential.
- Base: re-importing equivalent data returns `hasChanges=false`, applies as a no-op, and preserves revision.
- Base: a transient service failure leaves the prior snapshot and form draft visible; a safe non-credential action can be retried explicitly.
- Bad: store a credential value or its suffix in retry state, `AppError`, runtime event, notification, fixture, DOM text, or persisted config.
- Bad: let Composer, Queue, or Streaming own separate Model arrays. They would accept different availability after a settings change.
- Bad: parse import JSON or infer credential/default invariants in React. Those contracts belong to the domain/store boundary.

## 6. Tests Required

- Domain/fixtures: complete validation, detached clones, Provider/Model identity and ownership, enabled/default invariant, redacted credential shape, Composer projection, and retry clone returning `null` for `set-credential`.
- Store/service: every mutation action, optimistic revision rejection, atomic rollback, deterministic default fallback, credential set/clear redaction, import preview/apply/conflict/no-op/stale/reset, event operation keys, delayed reset isolation, detachment, and instance isolation.
- Composer/Queue/Streaming/composition: one injected store, current enabled catalog, disabled/removed rejection, default fallback, unchanged modes/cwd/attachments/FIFO, and no independent production Model array.
- Agent composition: the same injected store, dual revision rejection, retained preference with canonical fallback/restore, and a stateless receipt that invokes no Provider or runtime execution.
- Stage composition: the same injected store, dual revision rejection, retained preference with canonical fallback/restore, and no Pipeline/Agent/Model execution.
- Controller: malformed current output, four independent epochs, rapid replacement, cancellation/navigation, stale success/failure suppression, and secret-free retry behavior.
- Settings component: load/error/retry/empty, Provider and Model workflows, credential states/local secret clearing, safe mutation retry visibility, import preview/conflict/apply/no-op, pending locks, accessible names, and bounded overflow.
- AppShell: header navigation and pressed state, no Composer/RightSidebar in settings, load retry, safe mutation retry, credential/import secret exclusion from notifications and post-success DOM, catalog refresh with draft preservation, and late navigation isolation.
- Full gates: `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, `git diff --check`, Trellis task validation, Mock-backed Tauri debug build, and 1440x900/1024x768 real-browser overflow checks.

## 7. Wrong vs Correct

Wrong: retain every failed mutation and rebuild a separate Composer Model list.

```typescript
setRetryInput(input); // may retain input.secret
const models = ['claude-sonnet', 'gpt-5-codex'];
```

Correct: retain only a redacted retry variant and reload the shared projection.

```typescript
setRetryInput(cloneRetriableProviderModelMutation(input));

const snapshot = await providerSettingsController.mutate(input);
if (snapshot) {
  setSettingsSnapshot(snapshot);
  setComposerConfigurationVersion(snapshot.revision);
}
```
