# A07 Current-State Boundaries

## Approved ownership

- `.trellis/tasks/07-17-frontend-mock-contracts/mock-first-task-roadmap.md:146-147` assigns A07 worktree/apply policy, Message Bus, and Todo after A03/A05/A06, on branch `feat/mock-execution-policy-controls` with final message `feat(frontend): add mock execution policy controls`.
- `.trellis/tasks/07-17-frontend-mock-contracts/liveagent-capability-inventory.md:70-74` maps the public Agent/Subagent capability to separate Message Bus and Todo API directions. The inventory is capability evidence only; no LiveAgent source tree is present in this repository.
- `.trellis/spec/frontend/agent-settings-contract.md:5-7` and `.trellis/spec/frontend/directory-structure.md:78-79` reserve execution policy, worktrees, Message Bus, and Todo for A07 and forbid A05/A06 from implementing them.

## Existing product boundaries

- `src/services/MockPipelineService.ts:135-189,313-331` confines A03 lifecycle and Mock Apply changes to detached Pipeline maps. `src/features/pipeline/PipelinePanel.tsx:483` and `src/app/AppShell.tsx:1660-1663` explicitly state that Mock Apply writes no workspace, Git, or real worktree state.
- `.trellis/spec/frontend/pipeline-list-detail-contract.md:52` keeps recorded Pipeline Stage order immutable and separate from A06 editable Stage configuration. A07 must not import policy into run history.
- `src/domain/agentSettings.ts:23-64,315-347` owns canonical Agent identity/settings projection. `src/mocks/MockAgentSettingsStore.ts:25-50,102-159` owns its revision/reset generation and returns detached snapshots; the public `AgentCatalogService` has no subscription or capture API.
- `src/domain/stageWorkflow.ts:31-58,64-124` owns canonical workspace Stage identity/order and dual revisions. `src/mocks/MockStageWorkflowStore.ts:26-53,55-146` owns workspace maps/reset generation and atomic CRUD/reorder/restore.
- `src/app/createAppServices.ts:78-135` constructs exactly one A05 Agent store and one A06 Stage store. A07 must receive those same concrete Mock stores in composition rather than rebuild Agent or Stage arrays.

## Navigation and UI placement

- `src/app/AppShell.tsx:148` has no execution top-level view. Skills/MCP are already reserved Sidebar placeholders at `src/components/Sidebar.tsx:99-130` and `src/app/AppShell.tsx:3138-3155`.
- `src/domain/settingsNavigation.ts:1-3` and `src/features/settings/SettingsSectionTabs.tsx:13-82` own Settings section order and keyboard behavior. `src/app/AppShell.tsx:2938-3012` renders Settings in a bounded panel and hides Chat/Composer/Pipeline.
- A07 therefore adds a fourth `execution` Settings section with local Policy, Messages, and Todo views. It does not pre-implement T01 Dock tabs or add a misleading execution route.

## Reusable technical patterns

- `src/mocks/scenarioRuntime.ts:7-18` is the only source for deterministic clock, IDs, delays, reset, injected errors, and operation events.
- `src/domain/stageWorkflow.ts:9-14,64-176` provides the capability/discriminated-union/clone/validation pattern. A07 defines its own domain unions rather than reuse Pipeline lifecycle actions.
- `src/domain/chatTools.ts:3-67` and `src/features/chat-tools/ChatToolApprovalController.ts:13-151` provide active-scope, epoch, stale-result, and output-validation patterns for authored actions.
- Existing quality and hardcoding contracts require business fixtures outside React, no Tauri imports in UI, no wall clock/random timers in Mock services, detached output, pending locks, long-content bounds, and explicit async-settle waits.

## Planning decisions

- Stage policy is keyed only by stable Stage ID. Current Stage order/label/enabled/required state is projected from an A06 versioned identity capture. Preferences for temporarily absent IDs remain dormant and can restore if the same stable ID returns; A07 revision does not change on an A06-only edit.
- Legal policy combinations are: readonly + none + no paths; worktree + none + no paths; worktree + explicit/auto + at least one bounded workspace-relative output pattern. Policy is descriptive only and never enforces or applies files.
- Message Bus supports current enabled Agent participants, deterministic Agent-to-Agent send, and immutable simulated history. Each stored message snapshots sender/recipient identity so later Agent edits/removal cannot rewrite history.
- Todo supports create, edit, status transition, and remove. Statuses are pending, in-progress, completed, and cancelled; completed/cancelled items can be reopened to pending. Todos have no Agent/Stage assignment because no approved evidence requires that coupling.
