# A06 Current-State Boundaries

## Roadmap and dependency evidence

- `.trellis/tasks/07-17-frontend-mock-contracts/mock-first-task-roadmap.md:144-147` assigns A06 Stage workflow CRUD/order/Model binding after A04/A05 and before A07.
- The same roadmap assigns worktree/apply policy, Message Bus, and Todo to A07, and assigns Stage Skill binding to K03 at line 167.
- A04 merged as `da11c8e83e8c0aa061716001e2a43579dad2cbc0`; A05 merged as `847de0d9a0868be9d0d5d0b09d2e38b56470a4ef`.

## Superseded task split

- `.trellis/tasks/07-17-mock-stage-config-ui/prd.md` is historical only. Its still-relevant A06 portion is Stage add/edit/order/toggle/delete, stable IDs, Model selection, Mock failure, and restore defaults.
- Provider credentials/catalog CRUD belongs to A04. Readonly/worktree mode, apply policy, allowed paths, Message Bus, and Todo belong to A07. Skill binding belongs to K03.

## Pipeline separation

- `src/domain/pipeline.ts` models immutable run summaries, ledger entries, and lifecycle revisions. Its validation couples lifecycle state to the latest ledger entry and Pipeline status.
- `src/mocks/fixtures/pipelineFixture.ts` owns `STANDARD_STAGE_SEQUENCE` for deterministic run fixtures.
- `src/services/MockPipelineService.ts` mutates run details/lifecycle and appends ledger entries. A06 must not reuse these stores or mutation actions.
- `src/features/pipeline/PipelinePanel.tsx` renders the run timeline in the 420px right sidebar. Editable Stage configuration belongs in Settings, not this run-detail surface.

## Canonical Model source

- `src/domain/providerModelSettings.ts:210-229` projects the enabled canonical Model catalog.
- `src/mocks/MockProviderModelStore.ts:81-87` returns detached snapshots/catalogs and rejects stale mutations.
- `src/app/createAppServices.ts` constructs one Provider/Model store and injects it into Provider settings, Composer, Queue, Streaming, and Agent settings. A06 must receive that same instance.
- A05 establishes the preferred/effective/fallback projection pattern in `src/domain/agentSettings.ts:315-344`; A06 can reuse the behavior, not duplicate Model fixture data.

## Settings and layout evidence

- `src/app/AppShell.tsx` has one `settings` view; Composer and Pipeline right sidebar render only for `workbench`.
- `src/features/settings/SettingsSectionTabs.tsx` owns accessible arrow/Home/End tab behavior for the existing Provider and Agent sections.
- At 1024px with both workbench sidebars expanded, center space is narrow. Settings already hides the right sidebar, so a bounded two-pane Stage editor fits the established operational layout without a new top-level route.

## Planning decisions

- One ordered workflow per workspace, not a catalog of named workflow templates.
- Default design/research/coding/audit fixture; empty/all-disabled/all-optional states remain valid configuration.
- Stage fields stop at identity, label/description, enabled/required, and Model preference. A06 adds no Agent binding or execution policy.
- Model availability projects fallback/restore without changing the Stage workflow revision.
- UI is the third Settings tab and remains Mock, session-only, and non-executing.
