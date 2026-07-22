# Technical Design: Mock Skill Authoring and Stage Bindings

## 1. Ownership and Architecture

K03 extends the existing K01 and A06 owners instead of introducing parallel
stores:

```text
SkillsWorkspaceView
  `-- SkillsLibraryView -> useSkillLibraryState -> SkillLibraryController
                                                -> MockSkillLibraryService
                                                   `-- MockSkillLibraryStore
Settings / StageWorkflowView -> StageWorkflowController
                              -> MockStageWorkflowService
                                 |-- MockStageWorkflowStore
                                 |-- MockProviderModelStore
                                 `-- MockSkillLibraryStore (read capture)
```

`MockSkillLibraryStore` remains the only owner of application-scoped installed
Skills, previews, validation metadata, and simulated artifacts. Each
`StageWorkflowState` owns `skillIds` on its stored Stage definitions, so binding
metadata is workspace-scoped and is removed naturally with a Stage or workspace
reset. React sees only typed state/service projections.

No filesystem/download port, Tauri command, IPC DTO, Rust code, database,
network client, archive library, or durable persistence is added.

## 2. Skill Domain Contracts

### 2.1 Capabilities and operations

The Skill capability contract changes only the truthful Mock support flags:

```typescript
authoring: 'simulated';
validation: 'simulated';
packaging: 'simulated-artifact';
stageBinding: 'workspace-simulated';
```

Existing disabled filesystem/package/network flags remain unchanged.

New bounded contracts cover:

- `SkillLibraryCreateInput/Result`: authoring fields, Markdown, expected catalog
  revision, and canonical created Skill/preview;
- `SkillLibraryValidationInput/Report/Result`: expected Skill revision, typed
  diagnostic severity/code/message, checked time, updated Skill/preview;
- `SkillLibraryPackageInput/Artifact`: current Skill/preview revisions and an
  in-memory manifest (`artifactId`, name, format, entry count, byte count,
  checksum label, created time);
- `SkillLibraryDeleteInput/Result`: expected revisions and removed identity;
- merge/correspondence/clone/validation helpers for every input and output.

Catalog membership mutations (create/delete) increment catalog revision. Active
validation increments Skill and preview revisions but not catalog revision.
Packaging is read-only. All return values are detached.

### 2.2 Validation semantics

The Mock does not parse or execute a real SKILL.md. It validates the typed
authoring record and bounded Markdown projection deterministically. Fixture
content maps to valid/warning/invalid diagnostics; authored content uses stable
structural checks such as required heading/instructions and explicit fixture
markers reserved for tests. This avoids pretending that real package validation
ran while still exercising success and failure states.

Invalid validation sets `health: invalid`, a bounded health detail, and disables
user-controlled Skills. A warning maps to `needs-attention`; valid maps to
`ready`. Always-on fixtures remain valid and enabled.

### 2.3 Transactions

The Skill store extends its shared transaction model:

- create/delete share the membership lock with import and ClawHub install;
- validation shares the per-Skill lock with enablement and ClawHub update;
- packaging takes a versioned read capture and never locks or commits;
- reset advances generation and clears all active transactions/artifacts.

Delete asks the Stage store for detached binding references before its delayed
commit and asserts that both the Skill and Stage generations/revisions are still
current. Referenced Skills return a typed validation error before canonical
mutation. This one-way service orchestration avoids automatic cross-store writes.

## 3. Stage Binding Contracts

`StoredStageDefinition` gains `skillIds: string[]`. Create/update clone and
validate the bounded, unique, canonical ID list. Stage snapshots also carry the
captured Skill catalog revision. Each projected Stage retains a detached copy of
its stored `skillIds` and additionally carries:

```typescript
availableSkills: Array<{ id: string; name: string; description: string }>;
```

The stored empty list means no Stage-specific bindings. Availability is derived
against the captured canonical library:

```text
global Skill = its ID is absent from every Stage skillIds in this workspace
Stage available Skills = all global Skills + Skills bound to that Stage
```

Disabled or invalid Skills remain visible as binding metadata in the editor but
are not runtime execution claims; Stage execution is still unavailable. The UI
labels this as configuration preview.

Stage mutations carry `expectedSkillCatalogRevision` in addition to existing
Stage and Model revisions. `MockStageWorkflowService` captures both provider and
Skill stores before delay and asserts both after delay. The Stage store rejects
unknown Skill IDs and stale catalogs before committing. Existing model fallback,
reorder, required/enabled, restore, controller epochs, and workspace isolation
remain intact.

## 4. Controller, State, and UI

The existing Skill controller/state gains independent epochs and operation
records for create, validate, package, and delete. Current malformed service
output becomes `IPC_ERROR`; obsolete success/failure resolves `null`. Safe
retries retain detached operation inputs. Confirmation is obtained through the
existing `ConfirmPort`, so cancellation emits no service event.

K03 stays in the Library panel because creation, validation, packaging, deletion,
and binding are properties/actions of the selected installed Skill. It does not
add a third top-level Skills tab or duplicate the Stage editor.

- Header: add a `Create Skill` command beside import/refresh.
- Empty states: retain the same create command.
- Detail: add active validation report, simulated package artifact, deletion,
  and active-workspace Stage binding sections.
- Authoring: bounded inline form with Escape/cancel and stable layout.
- Stage editor: show bound Skill count/names and allow binding changes through
  its existing save flow, keeping one authoritative Stage configuration.

AppShell passes the active Stage workflow state into the Skills workspace and
uses the existing Stage mutation handler, so a binding change refreshes both
surfaces. Successful Skill membership/validation changes trigger Stage refresh;
successful Stage binding changes refresh Skill detail without duplicating state.

## 5. Error and Race Matrix

| Condition | Result |
|---|---|
| malformed or duplicate authoring input | `VALIDATION_ERROR`; no event/commit |
| unknown/stale Skill or preview revision | `NOT_FOUND` / `VALIDATION_ERROR`; retain state |
| membership/per-Skill operation already active | reject second; first remains authoritative |
| invalid validation output | canonical invalid health + disabled user Skill |
| package requested for invalid/missing-preview Skill | explicit error; no mutation |
| delete builtin/always-on Skill | protected validation error |
| delete bound Skill | binding-reference error; no automatic unbind |
| confirmation canceled | no service call/event/error |
| unknown Skill ID in Stage binding | validation error; no Stage mutation |
| stale Stage/Model/Skill catalog revision | validation error; refresh before retry |
| injected failure | rollback lock/transaction; retain last valid projections |
| reset/service replacement/workspace switch during delay | generation/epoch rejection; no stale commit |
| malformed or non-corresponding result | current controller rejects as `IPC_ERROR` |

## 6. Compatibility and Rollback

- Preserve K01 list/filter/enable/preview/import and K02 ClawHub behavior.
- Existing Stage fixtures gain empty or deterministic binding arrays; all Stage
  equality/clone/validation helpers become array-aware.
- Real adapters remain explicitly unsupported and require no UI change when
  their typed ports eventually implement these operations.
- Rollback is the single K03 feature commit. Session-only state requires no host,
  database, filesystem, or package cleanup.

## 7. Verification Strategy

Focused tests cover Skill and Stage domains, fixtures, stores, services,
controllers/state, both views, shared composition, reset/replacement, and
cross-workspace/cross-feature races. Final gates add hardcoding, full tests,
production build, task validation, `git diff --check`, Mock-backed Tauri debug
no-bundle, and fresh Chrome evidence at 1440x900 and 1024x768.
