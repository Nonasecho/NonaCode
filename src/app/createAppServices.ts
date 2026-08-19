import type { HealthService } from '../contracts/HealthService';
import type { WorkspaceService } from '../contracts/WorkspaceService';
import type { PipelineService } from '../contracts/PipelineService';
import type { CapabilityService } from '../contracts/CapabilityService';
import type { PlatformPort } from '../contracts/PlatformPort';
import type { ConversationCatalogService } from '../contracts/ConversationCatalogService';
import type { HistorySearchService } from '../contracts/HistorySearchService';
import type { ChatTranscriptService } from '../contracts/ChatTranscriptService';
import type { ChatComposerService } from '../contracts/ChatComposerService';
import type { ChatStreamingService } from '../contracts/ChatStreamingService';
import type { ChatToolApprovalService } from '../contracts/ChatToolApprovalService';
import type { ChatTurnQueueService, ChatTurnQueueSnapshotSource } from '../contracts/ChatTurnQueueService';
import type { ChatContextService } from '../contracts/ChatContextService';
import type { FileTreeService } from '../contracts/FileTreeService';
import type { WorkspaceDocumentService } from '../contracts/WorkspaceDocumentService';
import type { ScmService } from '../contracts/ScmService';
import type { GitReviewService } from '../contracts/GitReviewService';
import type { ProviderModelSettingsService } from '../contracts/ProviderModelSettingsService';
import type { AgentCatalogService } from '../contracts/AgentCatalogService';
import type { DelegationService } from '../contracts/DelegationService';
import type { StageWorkflowService } from '../contracts/StageWorkflowService';
import type { ExecutionPolicyService } from '../contracts/ExecutionPolicyService';
import type { MessageBusService } from '../contracts/MessageBusService';
import type { TodoService } from '../contracts/TodoService';
import type { TerminalService } from '../contracts/TerminalService';
import type { BackgroundJobService } from '../contracts/BackgroundJobService';
import type { TunnelService } from '../contracts/TunnelService';
import type { McpHubService } from '../contracts/McpHubService';
import type { McpServerService } from '../contracts/McpServerService';
import type { SkillLibraryService } from '../contracts/SkillLibraryService';
import type { ClawHubService } from '../contracts/ClawHubService';
import type { MemoryBrowserService } from '../contracts/MemoryBrowserService';
import type { MemoryMutationService } from '../contracts/MemoryMutationService';
import type { MemoryOrganizerService } from '../contracts/MemoryOrganizerService';
import type { CronTaskService } from '../contracts/CronTaskService';
import type { CronRunService } from '../contracts/CronRunService';
import type { AppSettingsService } from '../contracts/AppSettingsService';
import type { AppUpdateService } from '../contracts/AppUpdateService';
import type { SystemToolSettingsService } from '../contracts/SystemToolSettingsService';
import type { HookService } from '../contracts/HookService';
import { resolveEffectiveDataSource, type DataSource, type RuntimeConfig } from './runtimeConfig';
import { MockHealthService } from '../services/MockHealthService';
import { TauriHealthService } from '../services/TauriHealthService';
import { MockWorkspaceService } from '../services/MockWorkspaceService';
import { TauriWorkspaceService } from '../services/TauriWorkspaceService';
import { MockPipelineService } from '../services/MockPipelineService';
import { TauriPipelineService } from '../services/TauriPipelineService';
import { MockCapabilityService } from '../services/MockCapabilityService';
import { MockPlatformPort } from '../services/MockPlatformPort';
import { TauriPlatformPort } from '../services/TauriPlatformPort';
import { MockConversationCatalogService, MockConversationCatalogState } from '../services/MockConversationCatalogService';
import { TauriConversationCatalogService } from '../services/TauriConversationCatalogService';
import { MockHistorySearchService } from '../services/MockHistorySearchService';
import { TauriHistorySearchService } from '../services/TauriHistorySearchService';
import { MockChatTranscriptService } from '../services/MockChatTranscriptService';
import { TauriChatTranscriptService } from '../services/TauriChatTranscriptService';
import { MockChatComposerService } from '../services/MockChatComposerService';
import { TauriChatComposerService } from '../services/TauriChatComposerService';
import { MockChatStreamingService } from '../services/MockChatStreamingService';
import { TauriChatStreamingService } from '../services/TauriChatStreamingService';
import { TauriChatToolApprovalService } from '../services/TauriChatToolApprovalService';
import { MockChatTurnQueueService } from '../services/MockChatTurnQueueService';
import { TauriChatTurnQueueService } from '../services/TauriChatTurnQueueService';
import { MockChatContextService } from '../services/MockChatContextService';
import { TauriChatContextService } from '../services/TauriChatContextService';
import { MockFileTreeService } from '../services/MockFileTreeService';
import { TauriFileTreeService } from '../services/TauriFileTreeService';
import { MockWorkspaceDocumentService } from '../services/MockWorkspaceDocumentService';
import { TauriWorkspaceDocumentService } from '../services/TauriWorkspaceDocumentService';
import { MockScmService } from '../services/MockScmService';
import { TauriScmService } from '../services/TauriScmService';
import { MockGitReviewService } from '../services/MockGitReviewService';
import { TauriGitReviewService } from '../services/TauriGitReviewService';
import { MockProviderModelSettingsService } from '../services/MockProviderModelSettingsService';
import { TauriProviderModelSettingsService } from '../services/TauriProviderModelSettingsService';
import { MockAgentSettingsService } from '../services/MockAgentSettingsService';
import { TauriAgentCatalogService } from '../services/TauriAgentCatalogService';
import { TauriDelegationService } from '../services/TauriDelegationService';
import { SourceMismatchDelegationService } from '../services/SourceMismatchDelegationService';
import { MockStageWorkflowService } from '../services/MockStageWorkflowService';
import { TauriStageWorkflowService } from '../services/TauriStageWorkflowService';
import { MockExecutionCoordinationService } from '../services/MockExecutionCoordinationService';
import { TauriExecutionPolicyService } from '../services/TauriExecutionPolicyService';
import { TauriMessageBusService } from '../services/TauriMessageBusService';
import { TauriTodoService } from '../services/TauriTodoService';
import { MockTerminalJobsService } from '../services/MockTerminalJobsService';
import { TauriTerminalService } from '../services/TauriTerminalService';
import { TauriBackgroundJobService } from '../services/TauriBackgroundJobService';
import { MockTunnelService } from '../services/MockTunnelService';
import { TauriTunnelService } from '../services/TauriTunnelService';
import { MockMcpHubService } from '../services/MockMcpHubService';
import { TauriMcpHubService } from '../services/TauriMcpHubService';
import { MockMcpServerService } from '../services/MockMcpServerService';
import { TauriMcpServerService } from '../services/TauriMcpServerService';
import { MockSkillLibraryService } from '../services/MockSkillLibraryService';
import { TauriSkillLibraryService } from '../services/TauriSkillLibraryService';
import { MockClawHubService } from '../services/MockClawHubService';
import { TauriClawHubService } from '../services/TauriClawHubService';
import { MockMemoryBrowserService } from '../services/MockMemoryBrowserService';
import { TauriMemoryBrowserService } from '../services/TauriMemoryBrowserService';
import { MockMemoryMutationService } from '../services/MockMemoryMutationService';
import { TauriMemoryMutationService } from '../services/TauriMemoryMutationService';
import { TauriMemoryOrganizerService } from '../services/TauriMemoryOrganizerService';
import { MockMemoryOrganizerService } from '../services/MockMemoryOrganizerService';
import { MockCronTaskService } from '../services/MockCronTaskService';
import { TauriCronTaskService } from '../services/TauriCronTaskService';
import { MockCronRunService } from '../services/MockCronRunService';
import { TauriCronRunService } from '../services/TauriCronRunService';
import { MockAppSettingsService } from '../services/MockAppSettingsService';
import { TauriAppSettingsService } from '../services/TauriAppSettingsService';
import { MockAppUpdateService } from '../services/MockAppUpdateService';
import { TauriAppUpdateService } from '../services/TauriAppUpdateService';
import { MockSystemToolSettingsService } from '../services/MockSystemToolSettingsService';
import { TauriSystemToolSettingsService } from '../services/TauriSystemToolSettingsService';
import { MockHookService } from '../services/MockHookService';
import { TauriHookService } from '../services/TauriHookService';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { MockChatMessageStore } from '../mocks/chatMessageStore';
import { MockWorkspaceFileStore } from '../mocks/MockWorkspaceFileStore';
import { MockGitRepositoryStore } from '../mocks/MockGitRepositoryStore';
import { MockProviderModelStore } from '../mocks/MockProviderModelStore';
import { MockAgentSettingsStore } from '../mocks/MockAgentSettingsStore';
import { MockStageWorkflowStore } from '../mocks/MockStageWorkflowStore';
import { MockExecutionCoordinationStore } from '../mocks/MockExecutionCoordinationStore';
import { MockTerminalJobsStore } from '../mocks/MockTerminalJobsStore';
import { MockTunnelStore } from '../mocks/MockTunnelStore';
import { MockMcpHubStore } from '../mocks/MockMcpHubStore';
import { MockMcpServerStore } from '../mocks/MockMcpServerStore';
import { MockSkillLibraryStore } from '../mocks/MockSkillLibraryStore';
import { MockMemoryStore } from '../mocks/MockMemoryStore';
import { MockCronTaskStore } from '../mocks/MockCronTaskStore';
import { MockAppSettingsStore } from '../mocks/MockAppSettingsStore';
import { MockSystemToolsStore } from '../mocks/MockSystemToolsStore';

export interface AppServices {
  health: HealthService;
  workspace: WorkspaceService;
  pipeline: PipelineService;
  capability: CapabilityService;
  conversationCatalog: ConversationCatalogService;
  historySearch: HistorySearchService;
  chatTranscript: ChatTranscriptService;
  chatComposer: ChatComposerService;
  chatStreaming: ChatStreamingService;
  chatToolApproval: ChatToolApprovalService;
  chatTurnQueue: ChatTurnQueueService;
  chatContext: ChatContextService;
  fileTree: FileTreeService;
  workspaceDocument: WorkspaceDocumentService;
  scm: ScmService;
  gitReview: GitReviewService;
  providerModelSettings: ProviderModelSettingsService;
  agentCatalog: AgentCatalogService;
  delegation: DelegationService;
  stageWorkflow: StageWorkflowService;
  executionPolicy: ExecutionPolicyService;
  messageBus: MessageBusService;
  todo: TodoService;
  terminal: TerminalService;
  backgroundJobs: BackgroundJobService;
  tunnel: TunnelService;
  mcpHub: McpHubService;
  mcpServer: McpServerService;
  skillLibrary: SkillLibraryService;
  clawHub: ClawHubService;
  memoryBrowser: MemoryBrowserService;
  memoryMutation: MemoryMutationService;
  memoryOrganizer: MemoryOrganizerService;
  cronTasks: CronTaskService;
  cronRuns: CronRunService;
  appSettings: AppSettingsService;
  appUpdates: AppUpdateService;
  systemToolSettings: SystemToolSettingsService;
  hooks: HookService;
  platform: PlatformPort;
}

export function createAppServices(
  config: RuntimeConfig,
  runtime: ScenarioRuntimeLike = new ScenarioRuntime(),
): AppServices {
  const isMock = (source: DataSource) => resolveEffectiveDataSource(source) === 'mock';
  const agentCatalogSource = resolveEffectiveDataSource(config.features.agentCatalog);
  const delegationSource = resolveEffectiveDataSource(config.features.delegation);
  const chatMessageStore = new MockChatMessageStore();
  const conversationCatalogState = new MockConversationCatalogState();
  const workspaceFileStore = new MockWorkspaceFileStore();
  const gitRepositoryStore = new MockGitRepositoryStore(workspaceFileStore);
  const providerModelStore = new MockProviderModelStore(runtime);
  const skillLibraryStore = new MockSkillLibraryStore();
  const memoryStore = new MockMemoryStore();
  const cronTaskStore = new MockCronTaskStore(runtime);
  const appSettingsStore = new MockAppSettingsStore(runtime);
  const systemToolsStore = new MockSystemToolsStore();

  const healthService: HealthService = isMock(config.features.health)
    ? new MockHealthService(runtime)
    : new TauriHealthService();

  const workspaceService: WorkspaceService = isMock(config.features.workspace)
    ? new MockWorkspaceService(runtime)
    : new TauriWorkspaceService();

  const pipelineService: PipelineService = isMock(config.features.pipeline)
    ? new MockPipelineService(runtime)
    : new TauriPipelineService();

  const capabilityService: CapabilityService = new MockCapabilityService(runtime);
  const conversationCatalogService: ConversationCatalogService = isMock(config.features.conversationCatalog)
    ? new MockConversationCatalogService(runtime, undefined, conversationCatalogState)
    : new TauriConversationCatalogService();
  const historySearchService: HistorySearchService = isMock(config.features.historySearch)
    ? new MockHistorySearchService(runtime, chatMessageStore)
    : new TauriHistorySearchService();
  const chatTranscriptService: ChatTranscriptService = isMock(config.features.chatTranscript)
    ? new MockChatTranscriptService(runtime, chatMessageStore)
    : new TauriChatTranscriptService();
  const chatComposerService: ChatComposerService = isMock(config.features.chatComposer)
    ? new MockChatComposerService(
      runtime,
      chatMessageStore,
      providerModelStore,
      conversationCatalogState,
    )
    : new TauriChatComposerService();
  // The Mock streaming service also implements tool approval (one shared
  // instance), while the Tauri streaming and tool-approval adapters are
  // independent commands backed by the same Rust slice.
  const mockChatStreamingService = new MockChatStreamingService(runtime, chatMessageStore, providerModelStore);
  const chatStreamingService: ChatStreamingService = isMock(config.features.chatStreaming)
    ? mockChatStreamingService
    : new TauriChatStreamingService();
  const chatToolApprovalService: ChatToolApprovalService = isMock(config.features.chatStreaming)
    ? mockChatStreamingService
    : new TauriChatToolApprovalService();
  const mockChatTurnQueueService = new MockChatTurnQueueService(runtime, providerModelStore);
  const chatTurnQueueService: ChatTurnQueueService = isMock(config.features.chatTurnQueue)
    ? mockChatTurnQueueService
    : new TauriChatTurnQueueService();
  // The Mock Chat context service reads the queue synchronously via
  // ChatTurnQueueSnapshotSource. Only the Mock queue can satisfy that; the
  // Tauri queue is async-only, so fall back to an empty snapshot source whose
  // projection reports no sending turns and zero queued tokens. The
  // authoritative queue state lives in the Rust backend either way.
  const chatTurnQueueSnapshotSource: ChatTurnQueueSnapshotSource = isMock(config.features.chatTurnQueue)
    ? mockChatTurnQueueService
    : {
        getSnapshot: () => ({
          workspacePath: '',
          conversationId: '',
          paused: false,
          items: [],
        }),
      };
  const chatContextService: ChatContextService = isMock(config.features.chatContext)
    ? new MockChatContextService(runtime, chatMessageStore, chatTurnQueueSnapshotSource)
    : new TauriChatContextService();
  const fileTreeService: FileTreeService = isMock(config.features.fileTree)
    ? new MockFileTreeService(runtime, workspaceFileStore)
    : new TauriFileTreeService();
  const workspaceDocumentService: WorkspaceDocumentService = isMock(config.features.workspaceDocument)
    ? new MockWorkspaceDocumentService(runtime, workspaceFileStore)
    : new TauriWorkspaceDocumentService();
  const scmService: ScmService = isMock(config.features.scm)
    ? new MockScmService(runtime, gitRepositoryStore)
    : new TauriScmService();
  const gitReviewService: GitReviewService = isMock(config.features.scm)
    ? new MockGitReviewService(runtime, gitRepositoryStore)
    : new TauriGitReviewService();
  const providerModelSettingsService: ProviderModelSettingsService = isMock(config.features.providerModelSettings)
    ? new MockProviderModelSettingsService(runtime, providerModelStore)
    : new TauriProviderModelSettingsService();
  const agentSettingsStore = new MockAgentSettingsStore(providerModelStore);
  const mockAgentSettingsService = new MockAgentSettingsService(runtime, agentSettingsStore);
  const agentCatalogService: AgentCatalogService = agentCatalogSource === 'mock'
    ? mockAgentSettingsService
    : new TauriAgentCatalogService();
  const delegationService: DelegationService = agentCatalogSource !== delegationSource
    ? new SourceMismatchDelegationService()
    : delegationSource === 'mock'
      ? mockAgentSettingsService
      : new TauriDelegationService();
  // Stage Workflow 真实路由走 Rust slice；Mock store 始终保留，供 Execution
  // Coordination 与 Skill Library 的 Mock 编排（Stage 目录、Skill 绑定引用）使用。
  const mockStageWorkflowStore = new MockStageWorkflowStore(providerModelStore, skillLibraryStore);
  const stageWorkflowService: StageWorkflowService = isMock(config.features.stageWorkflow)
    ? new MockStageWorkflowService(
      runtime,
      mockStageWorkflowStore,
      providerModelStore,
      skillLibraryStore,
    )
    : new TauriStageWorkflowService();
  // Execution Policy、Message Bus 与 Todo 在 Mock 模式共享同一 coordination
  // store 编排（Stage 目录、Agent 身份引用）；Tauri 模式下三者各自路由到
  // 独立 adapter，共享同一 config DB aggregate。
  const mockExecutionCoordinationService = new MockExecutionCoordinationService(
    runtime,
    new MockExecutionCoordinationStore(),
    agentSettingsStore,
    mockStageWorkflowStore,
  );
  const executionPolicyService: ExecutionPolicyService = isMock(config.features.executionPolicy)
    ? mockExecutionCoordinationService
    : new TauriExecutionPolicyService();
  const messageBusService: MessageBusService = isMock(config.features.messageBus)
    ? mockExecutionCoordinationService
    : new TauriMessageBusService();
  const todoService: TodoService = isMock(config.features.todo)
    ? mockExecutionCoordinationService
    : new TauriTodoService();
  // Terminal 与 Background Job 共享同一 Mock store（roadmap：共享一个 Mock store
  // 的契约共享一个真实 aggregate/store），但 security gate 要求 gated 槽的
  // conditional 分支必须是 NewExpression，因此两个槽各自构造一个共享同一
  // MockTerminalJobsStore 的 MockTerminalJobsService 实例；Tauri 侧两个 adapter
  // 共享同一 Rust store。各自按 feature key 独立路由（desktop 默认 Tauri、
  // 浏览器回退 Mock、单键回退 Mock，与 mcpHub/mcpServer 同款边界）。
  const terminalJobsStore = new MockTerminalJobsStore();
  const terminalService: TerminalService = isMock(config.features.terminal)
    ? new MockTerminalJobsService(runtime, terminalJobsStore)
    : new TauriTerminalService();
  const backgroundJobsService: BackgroundJobService = isMock(config.features.backgroundJobs)
    ? new MockTerminalJobsService(runtime, terminalJobsStore)
    : new TauriBackgroundJobService();
  // Tunnel 独立路由：desktop 默认 Tauri（config DB per-workspace 持久化的
  // 确定性模拟 tunnel）、浏览器回退 Mock、单键回退 Mock（与 mcpHub/mcpServer
  // 同款边界）；Mock fallback 保留。
  const tunnelService: TunnelService = isMock(config.features.tunnel)
    ? new MockTunnelService(runtime, new MockTunnelStore())
    : new TauriTunnelService();
  const mcpHubStore = new MockMcpHubStore();
  const mcpHubService: McpHubService = isMock(config.features.mcpHub)
    ? new MockMcpHubService(runtime, mcpHubStore)
    : new TauriMcpHubService();
  const mcpServerService: McpServerService = isMock(config.features.mcpServer)
    ? new MockMcpServerService(runtime, new MockMcpServerStore(() => mcpHubStore.read()))
    : new TauriMcpServerService();
  // Skill Library 独立路由。Mock Stage Workflow 与 ClawHub 始终保留自己的共享
  // Mock store，真实目录不会写入该 store，也不会隐含 Stage 绑定能力。
  const skillLibraryService: SkillLibraryService = isMock(config.features.skillLibrary)
    ? new MockSkillLibraryService(runtime, skillLibraryStore, mockStageWorkflowStore)
    : new TauriSkillLibraryService();
  // ClawHub 独立路由：真实后端把 mutation 同步到 canonical SkillLibrary
  //（config DB + 应用自有目录），Mock 路由继续消费共享 Mock store。
  const clawHubService: ClawHubService = isMock(config.features.clawHub)
    ? new MockClawHubService(runtime, skillLibraryStore)
    : new TauriClawHubService();
  const memoryBrowserService: MemoryBrowserService = isMock(config.features.memoryBrowser)
    ? new MockMemoryBrowserService(runtime, memoryStore)
    : new TauriMemoryBrowserService();
  const memoryMutationService: MemoryMutationService = isMock(config.features.memoryMutation)
    ? new MockMemoryMutationService(runtime, memoryStore)
    : new TauriMemoryMutationService();
  const memoryOrganizerService: MemoryOrganizerService = isMock(config.features.memoryOrganizer)
    ? new MockMemoryOrganizerService(runtime, memoryStore, providerModelStore)
    : new TauriMemoryOrganizerService();
  const cronTaskService: CronTaskService = isMock(config.features.cronTasks)
    ? new MockCronTaskService(runtime, cronTaskStore)
    : new TauriCronTaskService();
  // Cron runs share the Cron task aggregate: the real route persists the run
  // history in the config DB and coordinates Prompt handoff (Task 7.2.2)
  // through the real conversation catalog + chat composer backend, while the
  // Mock route keeps the shared Mock store.
  const cronRunService: CronRunService = isMock(config.features.cronRuns)
    ? new MockCronRunService(
      runtime,
      cronTaskStore,
      conversationCatalogService,
      chatComposerService,
    )
    : new TauriCronRunService();
  // App Settings 与 App Updates 独立路由（Task 10.1.1/10.2.1）：desktop 默认
  // Tauri（config DB application-scoped 单例持久化 + 独立 revision 乐观锁）、
  // 浏览器回退 Mock、单键回退 Mock。Mock 侧两槽共享同一 MockAppSettingsStore，
  // Tauri 侧两个 adapter 共享同一 Rust store（updates JSON 块）。
  const appSettingsService: AppSettingsService = isMock(config.features.appSettings)
    ? new MockAppSettingsService(runtime, appSettingsStore)
    : new TauriAppSettingsService();
  const appUpdateService: AppUpdateService = isMock(config.features.appUpdates)
    ? new MockAppUpdateService(runtime, appSettingsStore)
    : new TauriAppUpdateService();
  // System tool settings 与 Hooks 共享同一 application-scoped 聚合（roadmap：
  // 共享一个 Mock store 的契约共享一个真实 aggregate/store），Mock 侧两槽共享
  // 同一 MockSystemToolsStore，Tauri 侧两个 adapter 共享同一 Rust store。
  // 各自按 feature key 独立路由（desktop 默认 Tauri、浏览器回退 Mock、单键
  // 回退 Mock，与 mcpHub/mcpServer 同款边界）；hook enablement 只做配置记录，
  // 不注册真实 hook 执行（registration 保持 disabled）。
  const systemToolSettingsService: SystemToolSettingsService = isMock(config.features.systemToolSettings)
    ? new MockSystemToolSettingsService(runtime, systemToolsStore)
    : new TauriSystemToolSettingsService();
  const hookService: HookService = isMock(config.features.hooks)
    ? new MockHookService(runtime, systemToolsStore)
    : new TauriHookService();

  const platformPort: PlatformPort = isMock(config.platform)
    ? new MockPlatformPort()
    : new TauriPlatformPort();

  return {
    health: healthService,
    workspace: workspaceService,
    pipeline: pipelineService,
    capability: capabilityService,
    conversationCatalog: conversationCatalogService,
    historySearch: historySearchService,
    chatTranscript: chatTranscriptService,
    chatComposer: chatComposerService,
    chatStreaming: chatStreamingService,
    chatToolApproval: chatToolApprovalService,
    chatTurnQueue: chatTurnQueueService,
    chatContext: chatContextService,
    fileTree: fileTreeService,
    workspaceDocument: workspaceDocumentService,
    scm: scmService,
    gitReview: gitReviewService,
    providerModelSettings: providerModelSettingsService,
    agentCatalog: agentCatalogService,
    delegation: delegationService,
    stageWorkflow: stageWorkflowService,
    executionPolicy: executionPolicyService,
    messageBus: messageBusService,
    todo: todoService,
    terminal: terminalService,
    backgroundJobs: backgroundJobsService,
    tunnel: tunnelService,
    mcpHub: mcpHubService,
    mcpServer: mcpServerService,
    skillLibrary: skillLibraryService,
    clawHub: clawHubService,
    memoryBrowser: memoryBrowserService,
    memoryMutation: memoryMutationService,
    memoryOrganizer: memoryOrganizerService,
    cronTasks: cronTaskService,
    cronRuns: cronRunService,
    appSettings: appSettingsService,
    appUpdates: appUpdateService,
    systemToolSettings: systemToolSettingsService,
    hooks: hookService,
    platform: platformPort,
  };
}
