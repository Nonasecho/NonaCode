# Stage Workflow Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code reads or mutates the workspace-scoped Mock Stage workflow, projects Stage Model preferences, changes the third Settings section, or coordinates Stage work across app composition, a controller, and React.

A06 is deterministic, session-memory configuration only. It does not execute a Stage, Pipeline, Agent, or Model; create a worktree; apply files; persist configuration; add a Tauri command; or own A07 execution policy, K03 Skill binding, or Pipeline run history.

## 2. Signatures

```typescript
interface StageWorkflowService {
  loadWorkflow(input: LoadStageWorkflowInput): Promise<StageWorkflowSnapshot>;
  mutateWorkflow(input: StageWorkflowMutationInput): Promise<StageWorkflowSnapshot>;
  restoreDefaults(input: RestoreStageWorkflowDefaultsInput): Promise<StageWorkflowSnapshot>;
}

interface StageWorkflowSnapshot {
  workspacePath: string;
  revision: number;
  modelCatalogRevision: number;
  capabilities: {
    configuration: 'simulated';
    execution: 'unavailable';
    persistence: 'session-only';
    scope: 'workspace';
  };
  defaultModelId: string;
  availableModels: StageModelOption[];
  stages: StageDefinition[];
}

interface StageDefinition {
  id: string;
  enabled: boolean;
  required: boolean;
  label: string;
  description: string;
  preferredModelId: string;
  effectiveModelId: string;
  modelBindingStatus: 'available' | 'fallback';
}

type StageWorkflowMutationInput =
  | CreateStageMutationInput
  | UpdateStageMutationInput
  | RemoveStageMutationInput
  | ToggleStageMutationInput
  | SetStageRequiredMutationInput
  | ReorderStageMutationInput;
```

Every mutation and restore input carries `workspacePath`, `expectedRevision`, and `expectedModelCatalogRevision`. `RetriableStageWorkflowMutationInput` contains only remove, toggle, required/optional, and reorder operations. Create/update authored text is intentionally excluded.

## 3. Contracts

- `src/domain/stageWorkflow.ts` owns camelCase DTOs, bounds, exhaustive action validation, detached clones, presentation labels, complete snapshot validation, canonical Model projection, and the content-free retry projection.
- `src/domain/stageWorkflowForm.ts` owns draft normalization and revisioned input construction. React does not trim fields or construct business mutations inline.
- `src/mocks/fixtures/stageWorkflowFixtures.ts` owns the default `design`, `research`, `coding`, and `audit` authored state. Editable configuration never imports Pipeline fixture Stage order or ledger DTOs.
- One `MockStageWorkflowStore` owns a revisioned Stage array per canonical non-empty workspace path. Empty, all-disabled, and all-optional arrays are valid configuration.
- `createAppServices` injects the same `MockProviderModelStore` into Provider settings, Composer, Queue, Streaming, Agent settings, and Stage workflows. Stage code owns no duplicate production Model catalog.
- Each delayed Stage operation captures the Stage reset generation plus one detached Provider snapshot/revision/reset-generation token. It rechecks both after delay, and the store rechecks the Provider token immediately before a changed commit.
- Store writes clone the complete authored workflow, validate both caller revisions, apply exactly one exhaustive action, validate the result, and commit once. Semantic no-ops compare authored Stage state only and preserve revision.
- A Stage retains `preferredModelId`. If that Model becomes unavailable, reads project the canonical default as `effectiveModelId` with `fallback` without changing Stage revision. Re-enabling the Model restores `available` on the next read.
- `StageWorkflowController` owns one active workspace plus independent read and mutation epochs. A mutation invalidates older reads. Replaced, cancelled, or cross-workspace success/failure resolves `null`; only current output is validated and cloned.
- AppShell keeps Stage snapshot/read/mutation/error/retry state separate from Provider and Agent state. Workspace changes clear the old Stage projection immediately. Tab/view changes cancel the section being left and suppress its late notifications.
- Settings uses one Header route with order and union owned by `src/domain/settingsNavigation.ts`: `providers | agents | stages | execution`. Stage settings replaces Chat/Composer and the Pipeline sidebar while preserving detached workbench and Chat draft state; A07 projects only its stable Stage identities.
- Generic retry stores only detached content-free Stage actions or restore-defaults. Authored create/update drafts remain mounted in `StageWorkflowView` and require explicit resubmission.
- The Stage editor owns only selection, drafts, and confirmations. It uses bounded rail/detail scrolling, icon reorder controls, explicit remove/restore confirmation, Escape cancellation, and Mock/session-only/non-executing copy.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Empty, untrimmed, invalid, duplicate, or over-bound Stage identity/text | `VALIDATION_ERROR`; canonical workflow unchanged |
| Missing Stage target or invalid reorder index | `NOT_FOUND` or `VALIDATION_ERROR`; no partial commit |
| Stale workflow or Model catalog revision | `VALIDATION_ERROR`; refresh before resubmission |
| Preferred Model selected during create/update is not currently enabled | `VALIDATION_ERROR`; authored draft remains local |
| Existing preferred Model becomes unavailable | Read-only fallback to canonical default; preference and workflow revision unchanged |
| Provider revision/reset or Stage reset changes during delayed work | Reject stale operation; reset state is not repopulated |
| Service returns malformed capabilities, bindings, scope, or revisions | Controller `IPC_ERROR` before React receives output |
| Read/mutation becomes stale after mutation, tab/view change, or workspace switch | Resolve `null`; current projection, flags, and notification remain untouched |
| Content-free mutation or restore fails | Prior snapshot remains; detached explicit retry may be offered |
| Create/update authored mutation fails | Prior snapshot and mounted form draft remain; generic retry is unavailable |
| Empty/all-disabled/all-optional workflow | Valid non-executing configuration; render explicit state, do not invent readiness |

## 5. Good / Base / Bad Cases

- Good: a user reorders, edits, toggles, or removes a Stage against both current revisions and receives one detached complete snapshot for the active workspace.
- Good: disabling a Provider makes a retained Stage preference show canonical fallback; re-enabling it restores the preference while workflow revision remains unchanged.
- Base: a workspace has zero Stages, no enabled Stages, or no required Stages. The UI remains editable and explicitly makes no execution-readiness claim.
- Base: a Stage operation commits canonically after navigation replacement. Returning to that workspace reloads the result, while the stale callback never enters the replaced UI.
- Bad: reuse `STANDARD_STAGE_SEQUENCE`, `PipelineDetail`, or lifecycle actions as editable workflow state. Recorded run history and authored configuration have different owners.
- Bad: keep Stage labels/descriptions in runtime events, AppShell retry state, notifications, or error context, or create another Model array in fixtures/components.
- Bad: treat restore, reorder, or save as a Pipeline/Agent/Model execution or as durable workspace persistence.

## 6. Tests Required

- Domain/form/fixtures: bounds, stable immutable IDs, complete validation, detached clones, four-Stage order, empty/all-disabled/all-optional state, normalization, fallback/restore, and retry exclusion for create/update.
- Store/service: every mutation, workspace/instance isolation, stale dual revisions, semantic no-op, atomic failure, restore/reset, Provider mutation/reset during delay, event redaction, detachment, and reset generation.
- Composition: one shared Provider store across A04/A05/Composer/Queue/Streaming/A06, current fallback/restore, and no independent Model catalog.
- Controller: active-scope guards, malformed output, independent epochs, mutation-driven read invalidation, rapid replacement, cancellation, workspace switch, stale success/failure, and safe retry projection.
- Component: loading/error/retry/unavailable/empty, CRUD/toggle/required/reorder, fallback, confirmations, Escape cancellation, local draft preservation, pending locks, accessible names/announcements, and bounded long content.
- AppShell: Stage-tab lazy reads, section isolation from the fourth Execution tab, Header pressed state, Composer/Pipeline exclusion, draft preservation, CRUD/restore, safe retry versus authored resubmit, Model fallback/restore, workspace clearing, and stale tab/view/workspace suppression.
- Gates: focused A04-A06/AppShell tests, `pnpm check:hardcoding`, full Vitest, production build, `git diff --check`, Trellis task validation, Mock-backed Tauri debug build, and 1440x900/1024x768 real-Chrome checks.

## 7. Wrong vs Correct

Wrong: reuse run history and duplicate the Model catalog in React.

```typescript
const stages = STANDARD_STAGE_SEQUENCE.map((id) => ({ id, model: 'gpt-5-codex' }));
await pipelineService.create({ stages });
```

Correct: load the workspace configuration through its typed service and submit both current revisions.

```typescript
const snapshot = await stageWorkflow.loadWorkflow({ workspacePath });
await stageWorkflow.mutateWorkflow({
  action: 'reorder-stage',
  workspacePath,
  expectedRevision: snapshot.revision,
  expectedModelCatalogRevision: snapshot.modelCatalogRevision,
  stageId: 'coding',
  targetIndex: 1,
});
```
