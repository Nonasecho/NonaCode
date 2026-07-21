# State Management

## Current Pattern

- State is local React component state in `src/app/AppShell.tsx` and feature components/controllers.
- `health` stores the latest `health_check` response.
- `error` stores a displayable command error string.
- `activeWorkspacePath` stores the selected workspace; `activeWorkspace` is derived from the static workspace catalog.
- `pipelines`, `pipelinesLoading`, and `pipelineError` store the selected workspace's `query_active_pipelines` result for the Pipeline Dock surface.
- `selectedPipelineId`, `pipelineDetailOpen`, `pipelineDetail`, `pipelineDetailLoading`, and `pipelineDetailError` project the selected read-only Pipeline detail. `PipelineController` owns independent list/detail epochs and adapter capability metadata.
- `pipelineLifecycle`, lifecycle loading/error, mutation pending/error, and the retained retry input project only the selected Pipeline. `PipelineController` owns independent lifecycle read/mutation epochs; `MockPipelineService` remains canonical.
- `composerDrafts` stores unsent text by `(workspacePath, conversationId)` scope; `ChatComposer` separately caches validated cwd/model/mode/attachments by the same domain scope key.
- `transcriptRefreshVersion` invalidates the active C03 read after C04 accepts a user message.
- `liveAssistantMessage`, `responseActive`, `responseStopping`, `assistantActionMessageId`, `toolActionCallId`, and `chatStreamingError` coordinate only the current C05/C06 scope. Streaming/tool controllers own independent epochs; the shared Mock message store remains canonical.
- `queueSnapshot`, `queueActionItemId`, and `queueResumePending` project only the active scope. `MockChatTurnQueueService` owns canonical FIFO/paused state, while `queueDrainScopesRef` prevents more than one drain flight per scope.
- `chatContextState` and `chatContextActionPending` project only the active scope. `MockChatContextService` owns generation/checkpoints/pending state, `ChatContextController` owns list/action/follow epochs, and `contextCompactionScopesRef` keeps one compaction flight per scope.
- `responseActive` may remain true internally through the terminal-to-context transition so queue drain cannot race. `assistantResponseActive` is derived from the live message and is the value passed to the composer for queue/stop rendering.
- `toolDockSnapshot` is session-local AppShell presentation state. It preserves open order, active surface, collapse, and width across workbench/view and workspace changes, but is never persisted or copied into domain stores.
- `terminalSnapshot` and `jobsSnapshot` project independent revisions from one workspace-scoped session-memory Mock store. `useTerminalJobsState` owns separate loading/error/mutation/selection state and derives the current running-job Dock badge from the validated Job snapshot.
- `tunnelSnapshot` projects one current Tunnel revision from a workspace-scoped session-memory Mock store. `useTunnelState` owns independent loading/error/mutation state and derives the Dock badge from a validated active snapshot.
- MCP query/category intent, the detached complete browse result, retained-data flag, installing entry ID, action retry ID, errors, and success feedback are application-scoped session state. `useMcpHubState` stays mounted above AppView routing while one injected `MockMcpHubStore` remains canonical.
- MCP Server snapshot/selection, retained load state, catalog create state, per-Server pending/error/safe retry, delete confirmation, selected tools, source intent, success feedback, and `draftResetVersion` are application-scoped session state. `useMcpServerState` stays mounted above AppView routing while one injected `MockMcpServerStore` remains canonical.
- Skill library snapshot/selection/filters, retained load and preview state, per-Skill pending/error/action retry, import pending/error/path retry, and success feedback are application-scoped session state. `useSkillLibraryState` stays mounted above AppView routing while one injected `MockSkillLibraryStore` remains canonical.
- ClawHub query/sort, browse result, selection/detail, target version, conflict policy, per-entry operation/retry, feedback, and `libraryMutationVersion` are application-scoped session state. `useClawHubState` stays mounted beside K01 and projects the same canonical Skill store without owning installed membership.
- `creatingPipeline` belongs only to the Pipeline Dock surface workflow; Chat composer send state is feature-local and must not create a Pipeline.
- `fileTreeSnapshot`, `selectedFilePath`, `fileTreeLoading`, `fileTreeMutation`, and `fileTreeError` project only the active Files workspace. `FileTreeController` owns independent read/mutation epochs.
- `workspaceDocument`, load/save/error state, and `workspaceDocumentDrafts` project the selected file. `WorkspaceDocumentController` owns independent load/save epochs; `MockWorkspaceFileStore` is canonical for both trees and documents.
- `gitRepository`, `gitHistory`, `gitTarget`, `gitSelectedChangeId`, `gitDiff`, and `gitReview` project the active Git inspection scope. `WorkspaceGitController` owns independent repository/history/diff/review epochs; AppShell request tokens keep replaced loading flags isolated.
- `providerSettingsSnapshot`, read/mutation/import pending/error state, a non-secret mutation retry input, and `composerConfigurationVersion` project the A04 settings scope. `ProviderModelSettingsController` owns independent read/mutation/preview/apply epochs, while one injected `MockProviderModelStore` remains canonical for settings, Composer, Turn Queue, and Streaming.
- `settingsSection`, `agentSettingsSnapshot`, Agent read/mutation/delegation pending/error state, content-free mutation retry input, and the latest simulated receipt project A05. `AgentSettingsController` owns independent epochs; the injected Agent store consumes the same canonical `MockProviderModelStore`.
- `stageWorkflowSnapshot`, Stage read/mutation pending/error state, and a content-free retry operation project only the active workspace in A06. `StageWorkflowController` owns independent epochs; the injected Stage store consumes the same canonical `MockProviderModelStore`.
- `executionPolicySnapshot`, `messageBusSnapshot`, and `todoSnapshot` have separate read/mutation pending/error/retry state for A07. `ExecutionCoordinationController` owns six independent epochs while one Mock store consumes the canonical A05 Agent and A06 Stage identity captures.
- There is no global store or server-state cache.

## Rules

- Prefer local state until state is shared across multiple screens or workflows.
- Route Tool Dock initialize/reconcile, activate, open, close, move, collapse, and resize through the pure domain reducer. Workspace and view changes must not reset it, and catalog reconciliation must not reopen a user-closed surface.
- Workspace/service replacement must clear old Terminal sessions, Jobs, selections, errors, and pending state immediately and invalidate four controller epochs. Returning to a workspace reloads its canonical session-memory state; obsolete callbacks cannot leak into the active scope.
- Terminal mutations never change the Job revision or object graph, and Job mutations never change Terminal. Selection is preserved only while its stable ID exists in the returned complete snapshot.
- Tunnel mutations replace only the current workspace Tunnel record. A late Tunnel result may commit canonically in its original workspace, but read/mutation epochs prevent it from entering a replacement workspace or service projection.
- Keep Terminal input and Job command drafts component-local after failure. Only successful service acceptance clears authored text within the same scope; workspace replacement clears the draft before the new scope is editable. Content-free actions retry against the latest optimistic revision.
- Keep the Tunnel local-port draft component-local after failure. Only successful create clears it; workspace replacement clears it before the new scope is editable. Stop retries use the latest validated optimistic revision and stable Tunnel ID.
- MCP state is independent of workspace and every other product domain. Temporary navigation away preserves the current projection and does not cancel an accepted installation; service replacement clears filters/data/pending/error/retry/feedback and invalidates both controller epochs.
- Browse failure after a successful MCP result retains that result and marks it retained. One pending install projects only its entry as `installing`, disables all Install actions, commits exactly one new revision on success, and restores `available` without a revision change on a current failure.
- MCP Server state is independent of Hub mutations, workspace, and Chat. Catalog membership uses its own revision; existing-target work uses independent Server revisions and per-ID epochs. A same-target operation is locked while unrelated Servers may proceed.
- Keep Server create/edit fields, including transient sensitive values, component-local. Mounted Hub/Servers and temporary AppView switches preserve them; only accepted submit, explicit cancel, incompatible selection, or Server-service replacement clears them. A replacement also clears projection/selection/source intent/tools/pending/errors and suppresses stale callbacks.
- A lifecycle/configuration change invalidates health and may make hook-local tools stale. `tools/list` never changes canonical Server or Chat state. Delete confirmation cancellation starts no service operation.
- Skill catalog revision changes only on K01 import or a new K02 install. K01 enablement and K02 update/replacement change only the target Skill revision. Keep the selected directory path out of canonical state and rendering, retain it only for explicit retry within the current service, and clear it on any newer import intent or service replacement.
- Leaving ClawHub cancels visible reads but not an accepted mutation. A non-blocked completion advances the Library refresh signal even while inactive; service replacement clears only the replaced projection and stale callbacks.
- Keep IPC response data typed and immutable from the rendering perspective.
- Workspace selection must drive both the `query_active_pipelines` filter and the `cwd` used by new pipeline creation.
- Workspace changes clear Pipeline selection/detail and invalidate both list and detail requests. Rapid detail selection uses a detail-only epoch, so it cannot invalidate or be validated by an unrelated list refresh.
- Workspace or selected-Pipeline changes also clear visible lifecycle/mutation/retry state and invalidate lifecycle read/mutation epochs. A stale canonical Mock completion may finish in its old scope, but cannot update the new UI scope.
- Closing or collapsing the Pipeline detail surface keeps the selected ID and detached detail. A current list refresh preserves them only while the selected summary remains present; removal or list failure clears them together.
- Closing/collapsing also preserves the detached lifecycle. A current lifecycle mutation result replaces the matching list summary, selected detail, and lifecycle together; a current failure keeps the prior projection and exact input for explicit retry.
- Apply confirmation is part of the pending lifecycle action. Cancellation calls no service; selection/workspace replacement invalidates an outstanding confirmation token so it cannot start a stale mutation.
- Conversation/workspace selection must derive the active composer draft/context key. A late request from another key must not clear or refresh the active scope.
- Workspace/conversation changes must update the streaming controller scope and clear only the current live/action projection. Background Mock runs may finish canonically, but their late callback/error must not enter the newly active scope.
- Workspace/conversation changes must also update tool/queue controller scope, reload canonical queue and active tool state, and follow an active run. If the run becomes terminal between lookup and follow subscription, use the canonical terminal fallback rather than retaining an active UI projection.
- Mark a response active before awaiting its first update. Derive stop availability from an active assistant snapshot and keep stop/retry pending state separate so repeated actions cannot race.
- A queued drain marks the scope active before claim/send, survives stale UI epochs canonically, and releases its per-scope guard only after terminal/block/no-head completion. Explicit stop pauses the queue before requesting response stop.
- A non-stop terminal calls context refresh/automatic compaction before releasing the transition lock or claiming another queue item. A stopped terminal refreshes context only. Resume with pending context compacts before publishing the unpaused queue snapshot.
- Context loading, automatic pending, compacting, or failed state blocks direct composer/queue drain while keeping context details/retry accessible. Scope return reloads canonical context and follows an existing compaction flight, but it must not implicitly retry a failed checkpoint; only explicit queue resume or the visible retry action may do so.
- Derive display-only values in render unless the computation becomes expensive or repeated.
- Workspace changes clear visible file snapshot/selection/error immediately and invalidate both file epochs. Files view entry reloads canonical data; a current refresh preserves selection only while its path still exists.
- UI-only file expansion/form state stays in `WorkspaceFilesView` and must never mutate a `FileTreeSnapshot`. Mutation results atomically replace snapshot and next selection.
- Document drafts are keyed by `(workspacePath, nodeId)` and retain `content` plus `baseRevision`. Rename preserves the key; delete/refresh prune absent IDs; save success replaces document/tree together and removes the draft; failure keeps it.
- Clear the visible document before loading a new selected file. Directories do not call the document service. Saving locks workspace/file selection and tree mutations so a committed current save cannot be discarded by a scope change.
- Workspace changes immediately clear every visible Git projection and invalidate Git requests. Entering or refreshing Git reloads the shared saved store; branch/target/change selection clears stale detail before starting the next request.
- Git working-tree targets use repository generation; commit targets use full hash. Viewed progress is target-scoped session memory. Selecting another file reloads target review state because selected-change replacement invalidates the review epoch.
- Navigating away from Git preserves its detached state, Files selection, and stable-node document drafts. Returning to Git performs a canonical refresh without applying unsaved drafts or mutating the inspected branch.
- Entering settings performs a canonical read only for the remembered active section. Switching sections cancels the section being left and clears its transient pending/error/retry/receipt state; leaving settings cancels Provider, Agent, Stage, and execution-coordination controllers. Late success or failure must not update another section/view or notification boundary.
- Only non-credential Provider mutations may be retained for explicit retry. `set-credential` remains local to the password input and must never enter AppShell retry state.
- A successful settings mutation/import replaces the complete snapshot and updates `composerConfigurationVersion`. Composer reload reconciles unavailable cached Models to the canonical default without clearing the AppShell-owned scoped draft.
- Agent mutations replace one complete detached snapshot. A04 catalog changes appear on the next Agent refresh as fallback/restored effective bindings without changing the Agent preference or revision.
- Generic Agent retry retains only content-free toggle/remove/default inputs. Template/route authored fields and delegation task summaries remain component-local; delegation has no AppShell retry input or run state.
- Workspace changes immediately cancel Stage work, clear the old Stage projection, set the controller scope, and load the new workspace only while the Stage section is visible. A late old-workspace result cannot alter loading, data, error, retry, or notifications for the new workspace.
- Stage mutations replace one complete detached snapshot. A04 catalog changes appear on the next Stage refresh as fallback/restored effective bindings without changing the retained preference or Stage workflow revision.
- Generic Stage retry retains only content-free toggle/required/reorder/remove operations or restore-defaults. Create/update labels and descriptions remain component-local and require explicit resubmission.
- Entering `settings/execution` loads Policy, Message Bus, and Todo concurrently with independent tokens. Workspace replacement cancels and clears all three old projections, changes controller scope, and reloads them only while this section remains active.
- Generic A07 retry retains only Policy restore-defaults and Todo status/remove inputs. Policy path drafts, Message bodies, and Todo create/edit text remain mounted in `ExecutionCoordinationView` and require explicit resubmission.
- The shared Provider/Model store is an injected Mock domain owner, not a generic frontend global-state library. React always consumes detached snapshots/projections.
- Add a shared state library only with a source-backed need and update this spec in the same task.

## Anti-Patterns

- Do not add Redux, Zustand, React Query, SWR, or similar tooling preemptively.
- Do not persist product UI state in arbitrary JSON files.
