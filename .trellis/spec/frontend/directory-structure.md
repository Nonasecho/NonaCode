# Frontend Directory Structure

## Current Product Layout

```text
src/
├── App.tsx
├── main.tsx
├── app/                    # runtime composition and bootstrap configuration
├── domain/                 # UI-facing camelCase product models
├── contracts/              # service interfaces expressed with domain models
├── adapters/
│   └── tauri/
│       ├── ipc/            # private Tauri wire DTOs and command arguments
│       └── mappers/        # runtime validation and wire-to-domain mapping
├── services/               # Mock and Tauri service implementations
├── features/               # focused controllers and view components by product surface
├── mocks/
│   ├── fixtures/           # deterministic Mock business objects and factories
│   └── MockWorkspaceFileStore.ts # canonical Mock tree/document state
├── shared/                 # cross-cutting errors, generic types, shared Markdown
├── styles/
└── test/
```

## Boundaries

- `src/main.tsx`: React bootstrap only.
- `src/App.tsx`: root UI; depends on `AppServices` and domain types, never IPC DTOs.
- `src/domain/**`: framework-independent product data; no Tauri imports or wire naming.
- `src/contracts/**`: replaceable service ports for Mock-first composition.
- `src/adapters/tauri/ipc/**`: snake_case or serde-specific transport shapes.
- `src/adapters/tauri/mappers/**`: runtime validation and explicit domain mapping.
- `src/services/Mock*.ts`: Mock implementations; deterministic scenario runtime is introduced by F02.
- `src/features/files/**`: FileTreeController plus the recursive Files view; no fixture or host-filesystem ownership.
- `src/domain/pipeline.ts` and `src/domain/pipelinePresentation.ts`: Pipeline ledger/lifecycle DTOs, validation, cloning, legal action catalogs, and typed UI copy; no React, fixture, Tauri, filesystem, or Git ownership.
- `src/mocks/fixtures/pipelineFixture.ts` and `src/services/MockPipelineService.ts`: aligned Pipeline details/lifecycle policies plus the canonical deterministic in-memory lifecycle state machine.
- `src/features/pipeline/**`: request-epoch controller and the list/detail/lifecycle presentation rendered inside the Pipeline Dock surface. It consumes validated actions and owns no Dock layout, Stage sequence, provider/model catalog, worktree policy, or external mutation.
- `src/app/AppShell.tsx`: selected lifecycle loading/mutation/retry projection and Apply confirmation; atomic result projection belongs here rather than `PipelinePanel`.
- `src/mocks/fixtures/fileTreeFixtures.ts`: seeded file-tree business objects and runtime node factory.
- `src/domain/workspaceDocument.ts` and `src/contracts/WorkspaceDocumentService.ts`: content DTO/validation and replaceable load/save port.
- `src/mocks/fixtures/workspaceDocumentFixtures.ts`: seeded editable/image/unsupported payloads aligned by file node ID.
- `src/domain/workspaceGit.ts`, `src/contracts/ScmService.ts`, and `src/contracts/GitReviewService.ts`: read-only repository/status/history/diff/review models and replaceable Mock-first ports.
- `src/mocks/fixtures/gitRepositoryFixtures.ts` and `src/mocks/MockGitRepositoryStore.ts`: fixture-owned HEAD/index/history plus saved working-tree comparison and viewed memory.
- `src/features/git/**`: Git request controller and first-class two-pane review view; no fixture, host Git, or filesystem ownership.
- `src/domain/providerModelSettings.ts` and `src/contracts/ProviderModelSettingsService.ts`: revisioned Provider/Model DTOs, validation/projection helpers, and the replaceable Mock-only settings port. They never expose credential values or transport shapes.
- `src/mocks/fixtures/providerModelSettingsFixtures.ts`, `src/mocks/MockProviderModelStore.ts`, and `src/services/MockProviderModelSettingsService.ts`: fixture-owned business examples plus the one canonical session-memory catalog shared by settings, Composer, Turn Queue, and Streaming.
- `src/features/provider-settings/**`: settings request-epoch controller and bounded Provider/Model forms. React owns selection/drafts only and never parses import JSON or infers catalog/credential invariants.
- `src/app/AppShell.tsx`: settings navigation, detached read/mutation/import projection, safe non-secret retry state, and Composer configuration revision. A04 adds no Tauri Provider adapter or IPC DTO.
- `src/domain/agentSettings.ts`, `src/domain/agentSettingsForm.ts`, `src/contracts/AgentCatalogService.ts`, and `src/contracts/DelegationService.ts`: A05 Agent/template/route DTOs, validation/projection/form helpers, and replaceable Mock-only ports.
- `src/mocks/fixtures/agentSettingsFixtures.ts`, `src/mocks/MockAgentSettingsStore.ts`, and `src/services/MockAgentSettingsService.ts`: fixture-owned identities/routes plus revisioned session-memory state over the shared `MockProviderModelStore`; delegation returns a stateless non-executing receipt.
- `src/features/agent-settings/**` and `src/features/settings/SettingsSectionTabs.tsx`: request-epoch controller, bounded Agent forms, local authored drafts, delegation receipt UI, and accessible Settings section tabs.
- `src/app/AppShell.tsx`: A05 adds active-section lazy loading, independent Agent read/mutation/delegation tokens, content-free retry projection, and section/navigation cancellation without adding a top-level route.
- `src/domain/stageWorkflow.ts`, `src/domain/stageWorkflowForm.ts`, and `src/contracts/StageWorkflowService.ts`: A06 Stage workflow DTOs, validation/projection/form helpers, and the replaceable Mock-only workspace configuration port. They remain separate from Pipeline run DTOs.
- `src/mocks/fixtures/stageWorkflowFixtures.ts`, `src/mocks/MockStageWorkflowStore.ts`, and `src/services/MockStageWorkflowService.ts`: fixture-owned default Stage definitions plus revisioned workspace session state over the shared `MockProviderModelStore`.
- `src/domain/settingsNavigation.ts`, `src/features/stage-workflow/**`, and `src/features/settings/SettingsSectionTabs.tsx`: canonical Settings section order, workspace request-epoch controller, bounded Stage rail/detail editor, local authored drafts, and accessible Settings tabs.
- `src/app/AppShell.tsx`: A06 adds independent Stage read/mutation tokens, workspace clearing, content-free retry projection, and tab/view cancellation without adding Pipeline execution or a top-level route.
- `src/domain/executionPolicy.ts`, `src/domain/messageBus.ts`, `src/domain/todo.ts`, and their separate service contracts: A07 DTOs, bounds, exhaustive mutations, detached validation, and replaceable Mock-only ports.
- `src/mocks/fixtures/executionCoordinationFixtures.ts`, `src/mocks/MockExecutionCoordinationStore.ts`, and `src/services/MockExecutionCoordinationService.ts`: fixture-owned defaults/history/Todos plus three independently revisioned workspace maps projected from the canonical A05/A06 stores.
- `src/features/execution-coordination/**`, `src/features/settings/SettingsSectionTabs.tsx`, and `src/app/AppShell.tsx`: six-epoch controller, bounded local Policy/Message/Todo tabs, fourth Settings section, scoped retries, and section/view/workspace cancellation.
- `src/domain/toolDock.ts`, `src/contracts/CapabilityService.ts`, `src/mocks/fixtures/capabilityFixtures.ts`, and `src/services/MockCapabilityService.ts`: validated Dock surface/catalog/snapshot contracts plus the replaceable, runtime-driven, detached Mock catalog boundary.
- `src/features/tool-dock/**`: session-local catalog reconciliation, exhaustive Dock transitions, ARIA tabs/panels, closed-surface opener, collapsed rail, reorder, and bounded resize. It owns no Pipeline, Files, Git, process, network, or persistence behavior.
- `src/domain/terminalJobs.ts`, `src/contracts/TerminalService.ts`, and `src/contracts/BackgroundJobService.ts`: T02 workspace snapshots, independent optimistic revisions, exhaustive mutations, runtime validation/cloning, and separate replaceable Mock-only ports.
- `src/mocks/fixtures/terminalJobsFixtures.ts`, `src/mocks/MockTerminalJobsStore.ts`, and `src/services/MockTerminalJobsService.ts`: fixture-owned recipes/history plus one deterministic session-memory store shared by the two ports; no host process, persistence, Tauri, filesystem, Git, or network boundary.
- `src/features/terminal-jobs/**` and `src/shared/terminalJobsState.ts`: four-epoch controller, workspace/service replacement hook, independent read/mutation projection, and bounded Terminal/Jobs Dock surfaces. Authored commands remain component-local.
- `src/domain/tunnel.ts` and `src/contracts/TunnelService.ts`: T03 workspace snapshot, one-current-record invariant, optimistic revision, exhaustive create/stop inputs, complete runtime validation, and a replaceable Mock-only port.
- `src/mocks/fixtures/tunnelFixtures.ts`, `src/mocks/MockTunnelStore.ts`, and `src/services/MockTunnelService.ts`: fixture-owned reserved `.invalid` URLs plus deterministic workspace session state; no host process, network, persistence, Tauri, filesystem, Git, or IPC boundary.
- `src/features/tunnel/**` and `src/shared/tunnelState.ts`: two-epoch controller, workspace/service replacement hook, typed hook projection, component-local port draft, and bounded Local Tunnel Dock surface.
- `src/domain/mcpHub.ts` and `src/contracts/McpHubService.ts`: M01 catalog/category/query/install DTOs, complete-result validation, clone/projection helpers, and the replaceable application-scoped Mock port.
- `src/mocks/fixtures/mcpHubFixtures.ts`, `src/mocks/MockMcpHubStore.ts`, and `src/services/MockMcpHubService.ts`: fixture-owned catalog/order plus the revisioned one-install-at-a-time session store driven only by `ScenarioRuntime`.
- `src/features/mcp-hub/**` and `src/app/AppShell.tsx`: independent browse/install epochs, retained-data and navigation restoration, accessible catalog UI, and always-Mock AppServices composition. MCP remains a Sidebar AppView rather than a Tool Dock surface.
- `src/domain/mcpServer.ts`, `src/domain/mcpServerForm.ts`, and `src/contracts/McpServerService.ts`: M02 Server/configuration/lifecycle/check/diagnostic/tool DTOs, UI-neutral form conversion, bounds, redaction, validation, cloning, merge/correspondence helpers, and the replaceable application-scoped Mock port.
- `src/mocks/fixtures/mcpServerFixtures.ts`, `src/mocks/MockMcpServerStore.ts`, and `src/services/MockMcpServerService.ts`: fixture-owned Servers/checks/tools plus catalog/per-Server revisions, locks, reset generation, and a read-only current Hub installed-source callback driven only by `ScenarioRuntime`.
- `src/shared/mcpServerState.ts`, `src/features/mcp-management/**`, `src/features/mcp/McpWorkspaceView.tsx`, and `src/app/AppShell.tsx`: pure hook-state factories, load/catalog/per-Server epochs, local authored drafts, Hub/Servers mounted tabs, source intent, confirmation, accessible management states, and always-Mock AppServices composition. They add no Tauri/IPC/host/chat-tool boundary.
- `src/domain/skillLibrary.ts`, `src/contracts/SkillLibraryService.ts`, `src/mocks/fixtures/skillLibraryFixtures.ts`, `src/mocks/MockSkillLibraryStore.ts`, and `src/services/MockSkillLibraryService.ts`: K01 application-scoped Skill models, filter catalogs, catalog/per-Skill revisions, detached previews, path-private import, and the canonical Mock store shared through typed internal K02 registry transactions.
- `src/domain/clawHub.ts`, `src/contracts/ClawHubService.ts`, `src/mocks/fixtures/clawHubFixtures.ts`, `src/mocks/MockClawHubStore.ts`, and `src/services/MockClawHubService.ts`: K02 bounded catalog/detail/search/sort/install/update/conflict contracts and replaceable Mock-only service projected from the K01 store.
- `src/shared/skillLibraryState.ts`, `src/shared/clawHubState.ts`, `src/features/skills/**`, `src/features/clawhub/**`, and `src/app/AppShell.tsx`: pure Hook-state factories, independent epochs, mounted Library/ClawHub tabs, canonical refresh signaling, and bounded master/detail surfaces. They add no authoring, active validation, Stage binding, filesystem, package, persistence, Tauri, or IPC boundary.
- `src/domain/memory.ts`, `src/domain/memoryOrganizer.ts`, `src/domain/memoryOrganizerPresentation.ts`, the three Memory service contracts/Mock services, Organizer fixtures, shared `MockMemoryStore`, `src/features/memory/**`, and `src/app/AppShell.tsx`: Y01/Y02/Y03 provide independently typed browse, ordinary mutation, and Organizer ports over one canonical Mock store, with mounted Browse/Organizer state, dynamic Model projection, deterministic quota/run/history/review/apply, and explicit clears. They add no storage, persistence, filesystem, database, Tauri, IPC, LLM, or host-timer boundary.
- `src/domain/cronTask*.ts`, `src/domain/cronRun*.ts`, `src/contracts/CronTaskService.ts`, `src/contracts/CronRunService.ts`, `src/mocks/MockCronTaskStore.ts`, both Cron fixture modules, both Cron Mock services, `src/shared/cron*State.ts`, `src/features/cron/**`, and `src/app/AppShell.tsx`: N01/N02 provide one application-scoped Mock Cron store with paused five-field UTC configuration plus deterministic session-only run history, atomic finite-run consumption, failed-run retry, and Prompt handoff through Conversation Catalog + Chat Composer. They add no timer, host/network/model execution, assistant streaming, persistence, or Tauri/IPC adapter.
- `src/domain/appSettings.ts`, the two App Settings/Update service contracts and Mock services, `src/mocks/MockAppSettingsStore.ts`, `src/shared/appSettingsState.ts`, `src/features/app-settings/**`, and `src/app/AppShell.tsx`: S01 provides one application-scoped Mock store with independent settings/update revisions, typed root document projection, safe retries, and deterministic update check/download. It adds no OS setting, network, filesystem, persistence, installer, background timer, Tauri command, or IPC adapter.
- `src/shared/toolDockBadges.ts`: the typed cross-feature badge projection for Pipeline, Jobs, and active Tunnel counts; it owns no canonical business state.
- `src/app/AppShell.tsx` owns the Dock, Terminal/Jobs, and Tunnel hooks above workbench composition so layout and canonical workspace projections survive surface changes; `src/components/RightSidebar.tsx` exhaustively adapts Pipeline, Tools, Terminal, Jobs, and Tunnel without owning service/store logic.
- `src/shared/markdown/**`: the one strict Markdown/Mermaid renderer imported by Chat and Files.
- `src/services/Tauri*.ts`: approved legacy Tauri service entry points; they invoke wire DTOs and return mapped domain data.
- `src/services/TauriPipelineService.ts`: ledger commands only; lifecycle methods return `UNSUPPORTED_OPERATION` before invoke and must not gain placeholder lifecycle commands.
- Build config remains at the repository root.

## Naming Conventions

- React component filenames use PascalCase.
- Service interface filenames use PascalCase and end in `Service`.
- Domain and mapper modules use descriptive camelCase filenames.
- Wire types end in `IpcDto` or `IpcArgs`; domain types never use those suffixes.
- Test files remain co-located with the mapper, service, feature, or component they verify.

## Anti-Patterns

- Do not put frontend code in `.trellis/`, `.codex/`, `.agents/`, or `src-tauri/`.
- Do not import `src/adapters/tauri/ipc/**` from UI or feature components.
- Do not combine domain types and service contracts in a catch-all shared module.
- Do not move Mock fixture/scenario data into a Tauri adapter directory.
- Do not add Provider SDK/network/keychain/config-file/database behavior to A04, retain credential/import source text in generic state, or duplicate the canonical Model catalog in React/services.
- Do not turn A05 into Agent/Model execution, Stage workflow/model binding, tool approval, worktree/apply policy, Message Bus/Todo, Tauri/IPC/Rust/database/filesystem/config persistence, or a duplicate Model catalog.
- Do not turn A06 into Stage execution, Pipeline ledger mutation, Stage-to-Agent/Skill binding, worktree/apply policy, Message Bus/Todo, persistence, or a duplicate Model catalog.
- Do not add global state libraries before there is a real cross-feature state need.
