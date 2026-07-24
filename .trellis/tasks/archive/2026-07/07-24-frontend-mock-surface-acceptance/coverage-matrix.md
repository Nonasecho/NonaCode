# I01 Public-Surface Capability Coverage Matrix

> Roadmap: I01 — Final public-surface coverage, hardcoding, and desktop
> acceptance
> Prepared: 2026-07-24
> Reference: `liveagent-capability-inventory.md` §3 matrix and §5 completion
> definition
> Denominator: 43 approved atomic tasks. `T04`, `R01`, `R02` are permanently
> user-excluded and are not coverage gaps.

## Completion definition (per inventory §5)

A LiveAgent-referenced capability counts as covered in NonaCode when it has, as
applicable:

1. a NonaCode-owned typed domain contract;
2. a deterministic Mock adapter/fixture/scenario;
3. UI free of direct Tauri, database, or static business-array coupling;
4. happy/empty/loading/error/retry/race/late-result state coverage as
   applicable;
5. component-test verification of UI behavior;
6. an independent Mock contract/behavior test;
7. a matrix row marked `covered` or `excluded`;
8. adapter replaceability (UI unchanged when the real adapter replaces the
   Mock);
9. original implementation (no copied LiveAgent code/structure/style/assets);
10. one-task-one-branch, squashed single commit, ff-only merge.

Each row below records the contract, Mock service, view/settings surface, and
owning task(s). Gates referenced in `prd.md` R2–R4 re-verify the suite-wide
parts of this definition.

## Capability matrix

| Capability domain | Typed contract | Deterministic Mock service | View / settings surface | Task(s) | Status |
|---|---|---|---|---|---|
| Desktop Shell / navigation | `ShellApi`, `NavigationCatalog`, `AppView` | `MockPlatformPort`, `MockCapabilityService` | AppShell, Sidebar, Dock, Header | F06, S01 | covered |
| Health / runtime status | `HealthService` | `MockHealthService`, `TauriHealthService` | AppShell boot | F01, F05 | covered |
| Capability catalog | `CapabilityService` | `MockCapabilityService` | Sidebar/Shell catalog | F03 | covered |
| Platform ports | `PlatformPort` | `MockPlatformPort`, `TauriPlatformPort` | runtime only | F04 | covered |
| Runtime bootstrap | `RuntimeConfig`, `createAppServices` | shared `ScenarioRuntime` + stores | `main.tsx` bootstrap | F05 | covered |
| Workspace | `WorkspaceService` | `MockWorkspaceService`, `TauriWorkspaceService` | Workbench workspace bar, Files | W01 | covered |
| File tree / preview | `FileTreeService`, `FilePreviewApi` | `MockFileTreeService` | `files` view | W02 | covered |
| Workspace document editor | `WorkspaceDocumentService` | `MockWorkspaceDocumentService` | `files` editor pane | W03 | covered |
| Git / SCM review | `ScmService`, `GitReviewApi` | `MockScmService`, `MockGitReviewService` | `git` view | W04 | covered |
| Conversation catalog | `ConversationCatalogService` | `MockConversationCatalogService` | `conversations`/Workbench | C01 | covered |
| History search | `HistorySearchService` | `MockHistorySearchService` | history search pane | C02 | covered |
| Chat transcript / render | `ChatTranscriptService`, `MessageRendererRegistry` | `MockChatTranscriptService` | chat timeline | C03 | covered |
| Composer / attachments | `ChatComposerService`, `AttachmentApi` | `MockChatComposerService` | composer pane | C04 | covered |
| Chat streaming lifecycle | `ChatStreamingService`, `ChatTurnQueueService` | `MockChatStreamingService`, `MockChatTurnQueueService` | streaming timeline | C05 | covered |
| Tool approval | `ChatToolApprovalService` | `MockChatStreamingService` (approval facet) | tool approval dialog | C06 | covered |
| Context / compaction | `ChatContextService`, `CompactionApi` | `MockChatContextService` | context budget/compaction | C07 | covered |
| Pipeline list/detail | `PipelineService` | `MockPipelineService` | Workbench pipeline | A01 | covered |
| Stage config | `StageWorkflowService` | `MockStageWorkflowService` | `settings/stages` | A02 | covered |
| Execution policy | `ExecutionPolicyService` | `MockExecutionCoordinationService` | `settings/execution` | A03 | covered |
| Provider/Model settings | `ProviderModelSettingsService` | `MockProviderModelSettingsService` | `settings/providers` | A04 | covered |
| Agent/Subagent | `AgentCatalogService`, `DelegationService` | `MockAgentSettingsService` | `settings/agents` | A05 | covered |
| Execution coordination | `ExecutionPolicyService`, `MessageBusService`, `TodoService` | `MockExecutionCoordinationService` | Workbench execution | A06, A07 | covered |
| Dock tools | `DockApi`, `ToolSurfaceCatalog` | shared dock controller | Dock tool tabs | T01 | covered |
| Terminal / Background jobs | `TerminalService`, `BackgroundJobService` | `MockTerminalJobsService` | Dock terminal/jobs | T02 | covered |
| Local tunnel | `TunnelService` | `MockTunnelService` | Dock tunnel | T03 | covered |
| MCP Hub | `McpHubService` | `MockMcpHubService` | `mcp/hub` | M01 | covered |
| MCP Server management | `McpServerService` | `MockMcpServerService` | `mcp/servers` | M02 | covered |
| Skills library | `SkillLibraryService` | `MockSkillLibraryService` | `skills/library` | K01 | covered |
| ClawHub | `ClawHubService` | `MockClawHubService` | `skills/clawhub` | K02 | covered |
| Skill authoring / binding | `SkillLibraryService`, `StageSkillBindingApi` | `MockSkillLibraryService`, `MockStageWorkflowService` | skills authoring | K03 | covered |
| Memory browser | `MemoryBrowserService` | `MockMemoryBrowserService` | `memory/browse` | Y01 | covered |
| Memory mutation | `MemoryMutationService` | `MockMemoryMutationService` | memory write/edit | Y02 | covered |
| Memory organizer | `MemoryOrganizerService` | `MockMemoryOrganizerService` | `memory/organizer` | Y03 | covered |
| Cron tasks | `CronTaskService` | `MockCronTaskService` | `settings/cron` | N01 | covered |
| Cron runs / handoff | `CronRunService` | `MockCronRunService` | cron logs/results | N02 | covered |
| App settings / about | `AppSettingsService`, `AppUpdateService` | `MockAppSettingsService`, `MockAppUpdateService` | `settings/app` | S01 | covered |
| System tools / Hooks | `SystemToolSettingsService`, `HookService` | `MockSystemToolSettingsService`, `MockHookService` | `settings/tools` | S02 | covered |
| SSH / SFTP | `SshApi`, `SftpApi` | — | — | T04 | excluded (user, 2026-07-20) |
| Gateway / Remote | `GatewayApi`, `RemoteSessionApi` | — | — | R01, R02 | excluded (user, 2026-07-20) |

## Coverage summary

- 38 included capability domains: all `covered`.
- 3 capability domains (`SSH/SFTP`, `Gateway`, `Remote WebUI`) permanently
  `excluded` by the 2026-07-20 user scope revision; not counted as gaps.
- Approved roadmap denominator: 43 atomic tasks. After S02: 42 complete; I01
  is the 43rd and final verification task.

## Gate evidence (re-run for I01)

- `pnpm check:hardcoding`: 1 baseline / 0 new / 0 stale.
- `tsc --noEmit` and `tsconfig.node.json --noEmit`: both clean.
- Full Vitest: 192 files / 1211 tests pass.
- Production build: pass.
- Mock-backed Tauri debug no-bundle: pass
  (`src-tauri/target/debug/nonacode.exe`).
- `task.py validate`: pass.
- `git diff --check`: clean.
- Fresh-browser desktop geometry: recorded in `research/browser-verification.md`
  at exact 1440x900 and 1024x768 with zero root overflow, zero overlapping/
  unnamed/overflowing controls, and zero application errors across the
  complete surface.

## Boundary

I01 adds no business implementation, Rust command, IPC DTO, database schema, or
dependency. It records the matrix and re-runs the existing gates. Any defect
found in a feature surface returns to its feature task/branch.
