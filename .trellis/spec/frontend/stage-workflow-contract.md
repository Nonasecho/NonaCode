# Stage Workflow Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code reads or mutates the workspace-scoped Mock Stage workflow, projects Stage Model/Skill preferences, changes the third Settings section, exposes K03 binding controls in Skills/Library, or coordinates Stage work across app composition, a controller, and React.

A06/K03 is deterministic, session-memory configuration only. It owns authored
Stage `skillIds` and projects the canonical Skill catalog, but does not execute a
Stage, Skill, Pipeline, Agent, or Model; create a worktree; apply files; persist
configuration; add a Tauri command; or own A07 execution policy or Pipeline run
history.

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
  skillCatalogRevision: number;
  capabilities: {
    configuration: 'simulated';
    skillBinding: 'simulated';
    execution: 'unavailable';
    persistence: 'session-only';
    scope: 'workspace';
  };
  defaultModelId: string;
  availableModels: StageModelOption[];
  availableSkills: StageSkillOption[];
  stages: StageDefinition[];
}

interface StageSkillOption {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  health: 'ready' | 'needs-attention' | 'invalid';
}

interface StageDefinition {
  id: string;
  enabled: boolean;
  required: boolean;
  label: string;
  description: string;
  preferredModelId: string;
  skillIds: string[];
  effectiveModelId: string;
  modelBindingStatus: 'available' | 'fallback';
  availableSkills: StageSkillOption[];
}

type StageWorkflowMutationInput =
  | CreateStageMutationInput
  | UpdateStageMutationInput
  | RemoveStageMutationInput
  | ToggleStageMutationInput
  | SetStageRequiredMutationInput
  | ReorderStageMutationInput;
```

Every mutation and restore input carries `workspacePath`, `expectedRevision`,
`expectedModelCatalogRevision`, and `expectedSkillCatalogRevision`. Create/update
carry a bounded unique `skillIds` array. `RetriableStageWorkflowMutationInput`
contains only remove, toggle, required/optional, and reorder operations.
Create/update authored text and Skill bindings are intentionally excluded from
generic retry.

## 3. Contracts

- `src/domain/stageWorkflow.ts` owns camelCase DTOs, bounds, exhaustive action validation, detached clones, presentation labels, complete snapshot validation, canonical Model/Skill projection, and the content-free retry projection.
- `src/domain/stageWorkflowForm.ts` owns draft normalization and revisioned input construction. React does not trim fields or construct business mutations inline.
- `src/mocks/fixtures/stageWorkflowFixtures.ts` owns the default `design`, `research`, `coding`, and `audit` authored state plus deterministic Skill bindings. Editable configuration never imports Pipeline fixture Stage order or ledger DTOs.
- One `MockStageWorkflowStore` owns a revisioned Stage array per canonical non-empty workspace path. Empty, all-disabled, and all-optional arrays are valid configuration.
- `createAppServices` injects the same `MockProviderModelStore` into Provider settings, Composer, Queue, Streaming, Agent settings, and Stage workflows, and the same `MockSkillLibraryStore` into K01/K03, K02, and Stage workflows. Stage code owns no duplicate Model or Skill catalog.
- Each delayed Stage operation captures the Stage reset generation plus detached Provider and Skill snapshot/revision/reset-generation tokens. It rechecks all three owners after delay, and the store rechecks both dependency tokens immediately before a changed commit.
- Store writes clone the complete authored workflow, validate all three caller revisions, apply exactly one exhaustive action, validate the result and every Skill reference, and commit once. Semantic no-ops compare authored Stage state including `skillIds` and preserve revision.
- A Stage retains `preferredModelId`. If that Model becomes unavailable, reads project the canonical default as `effectiveModelId` with `fallback` without changing Stage revision. Re-enabling the Model restores `available` on the next read.
- Stored `skillIds` are unique installed Skill IDs. A Skill absent from every Stage binding in one workspace is global there; each Stage projects all global Skills plus its own bound Skills in canonical catalog order. Bindings in another workspace do not affect this projection. Disabled/invalid Skills remain visible configuration metadata and never imply execution.
- `captureSkillBindings(skillId)` snapshots initialized workspace revisions and deterministically ordered workspace/Stage references. Skill deletion may inspect and reassert this capture, but Stage and Skill stores never silently write across ownership boundaries.
- `StageWorkflowController` owns one active workspace plus independent read and mutation epochs. A mutation invalidates older reads. Replaced, cancelled, or cross-workspace success/failure resolves `null`; only current output is validated and cloned.
- AppShell keeps Stage snapshot/read/mutation/error/retry state separate from Provider, Agent, and Skill hook state. It loads Stage state while Settings/Stages or Skills/Library is active. Workspace changes clear the old projection immediately; tab/view changes suppress late callbacks. Skill import/create/validation/delete advances a refresh signal, and a successful Stage mutation immediately replaces the Library binding projection.
- Settings uses one Header route with order and union owned by `src/domain/settingsNavigation.ts`: `providers | agents | stages | execution`. Stage settings replaces Chat/Composer and the Pipeline sidebar while preserving detached workbench and Chat draft state; A07 projects only its stable Stage identities.
- Generic retry stores only detached content-free Stage actions or restore-defaults. Authored create/update drafts remain mounted in `StageWorkflowView` and require explicit resubmission.
- The Stage editor owns only selection, drafts, and confirmations. It uses bounded rail/detail scrolling, icon reorder controls, explicit remove/restore confirmation, Escape cancellation, typed Skill checkboxes/counts/health metadata, and Mock/session-only/non-executing copy.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Empty, untrimmed, invalid, duplicate, or over-bound Stage identity/text | `VALIDATION_ERROR`; canonical workflow unchanged |
| Missing Stage target or invalid reorder index | `NOT_FOUND` or `VALIDATION_ERROR`; no partial commit |
| Stale workflow, Model catalog, or Skill catalog revision | `VALIDATION_ERROR`; refresh before resubmission |
| Preferred Model selected during create/update is not currently enabled | `VALIDATION_ERROR`; authored draft remains local |
| Unknown, duplicate, malformed, or over-bound `skillIds` | `VALIDATION_ERROR`; no Stage mutation or partial binding |
| Existing preferred Model becomes unavailable | Read-only fallback to canonical default; preference and workflow revision unchanged |
| Installed Skill becomes disabled/invalid | Retain typed binding metadata; make no execution claim and preserve authored Stage revision |
| Provider/Skill revision or reset, or Stage reset, changes during delayed work | Reject stale operation; reset state is not repopulated |
| Stage binding capture changes during delayed Skill deletion | Reject deletion in the Skill service; do not mutate either store automatically |
| Service returns malformed capabilities, bindings, scope, or revisions | Controller `IPC_ERROR` before React receives output |
| Read/mutation becomes stale after mutation, tab/view change, or workspace switch | Resolve `null`; current projection, flags, and notification remain untouched |
| Content-free mutation or restore fails | Prior snapshot remains; detached explicit retry may be offered |
| Create/update authored mutation fails | Prior snapshot and mounted form draft remain; generic retry is unavailable |
| Empty/all-disabled/all-optional workflow | Valid non-executing configuration; render explicit state, do not invent readiness |

## 5. Good / Base / Bad Cases

- Good: a user reorders, edits, toggles, binds Skills, or removes a Stage against all three current revisions and receives one detached complete snapshot for the active workspace.
- Good: disabling a Provider makes a retained Stage preference show canonical fallback; re-enabling it restores the preference while workflow revision remains unchanged.
- Good: bind one Skill to Research in one workspace, leave it global in another,
  and observe canonical global-plus-bound availability without modifying Skill
  metadata or another workspace.
- Base: a workspace has zero Stages, no enabled Stages, or no required Stages. The UI remains editable and explicitly makes no execution-readiness claim.
- Base: a Stage operation commits canonically after navigation replacement. Returning to that workspace reloads the result, while the stale callback never enters the replaced UI.
- Bad: reuse `STANDARD_STAGE_SEQUENCE`, `PipelineDetail`, or lifecycle actions as editable workflow state. Recorded run history and authored configuration have different owners.
- Bad: keep Stage labels/descriptions/bound Skill IDs in runtime events, AppShell retry state, notifications, or error context, or create another Model/Skill array in fixtures/components.
- Bad: silently remove bindings during Skill deletion, infer Skill availability in JSX, or treat restore/reorder/save/binding as Pipeline/Agent/Model/Skill execution or durable workspace persistence.

## 6. Tests Required

- Domain/form/fixtures: bounds, stable immutable IDs, unique installed `skillIds`, complete validation, global-plus-bound projection, disabled/invalid metadata, detached clones, four-Stage order, empty/all-disabled/all-optional state, normalization, fallback/restore, and retry exclusion for create/update.
- Store/service: every mutation, binding reference ordering/detachment, workspace/instance isolation, stale Stage/Model/Skill revisions, semantic no-op, atomic failure, restore/reset, Provider/Skill mutation/reset during delay, event redaction, detachment, and reset generation.
- Composition: one shared Provider store across A04/A05/Composer/Queue/Streaming/A06 and one shared Skill store across K01/K02/K03/A06, current fallback/availability restore, and no independent Model/Skill catalog.
- Controller: active-scope guards, malformed output, independent epochs, mutation-driven read invalidation, rapid replacement, cancellation, workspace switch, stale success/failure, and safe retry projection.
- Component: loading/error/retry/unavailable/empty, CRUD/toggle/required/reorder, Model fallback, Skill count/name/health picker, create/update bindings, confirmations, Escape cancellation, local draft preservation, pending locks, accessible names/announcements, and bounded long content.
- AppShell: Stage-tab and Skills/Library reads, section isolation from Execution, Header pressed state, Composer/Pipeline exclusion, draft preservation, CRUD/restore/binding, Skill-mutation refresh, Library projection replacement, workspace-isolated bindings, safe retry versus authored resubmit, Model fallback/restore, workspace clearing, and stale tab/view/workspace suppression.
- Gates: focused A04-A06/K01-K03/AppShell tests, `pnpm check:hardcoding`, full Vitest, production build, `git diff --check`, Trellis task validation, Mock-backed Tauri debug build, and 1440x900/1024x768 real-Chrome checks.

## 7. Wrong vs Correct

Wrong: reuse run history and duplicate the Model catalog in React.

```typescript
const stages = STANDARD_STAGE_SEQUENCE.map((id) => ({ id, model: 'gpt-5-codex' }));
await pipelineService.create({ stages });
```

Correct: load the workspace configuration through its typed service and submit all current revisions.

```typescript
const snapshot = await stageWorkflow.loadWorkflow({ workspacePath });
await stageWorkflow.mutateWorkflow({
  action: 'reorder-stage',
  workspacePath,
  expectedRevision: snapshot.revision,
  expectedModelCatalogRevision: snapshot.modelCatalogRevision,
  expectedSkillCatalogRevision: snapshot.skillCatalogRevision,
  stageId: 'coding',
  targetIndex: 1,
});
```
