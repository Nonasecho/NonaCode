import { describe, it, expect, vi } from 'vitest';
import { createAppServices } from '../app/createAppServices';
import { MockHealthService } from '../services/MockHealthService';
import { TauriHealthService } from '../services/TauriHealthService';
import { MockWorkspaceService } from '../services/MockWorkspaceService';
import { TauriWorkspaceService } from '../services/TauriWorkspaceService';
import { MockPipelineService } from '../services/MockPipelineService';
import { TauriPipelineService } from '../services/TauriPipelineService';
import { MockPlatformPort } from '../services/MockPlatformPort';
import { TauriPlatformPort } from '../services/TauriPlatformPort';
import { MockConversationCatalogService } from '../services/MockConversationCatalogService';
import { TauriConversationCatalogService } from '../services/TauriConversationCatalogService';
import { MockHistorySearchService } from '../services/MockHistorySearchService';
import { TauriHistorySearchService } from '../services/TauriHistorySearchService';
import { MockChatTranscriptService } from '../services/MockChatTranscriptService';
import { TauriChatTranscriptService } from '../services/TauriChatTranscriptService';
import { MockChatComposerService } from '../services/MockChatComposerService';
import { TauriChatComposerService } from '../services/TauriChatComposerService';
import { TauriChatTurnQueueService } from '../services/TauriChatTurnQueueService';
import { TauriChatStreamingService } from '../services/TauriChatStreamingService';
import { TauriChatToolApprovalService } from '../services/TauriChatToolApprovalService';
import { MockChatStreamingService } from '../services/MockChatStreamingService';
import { MockChatTurnQueueService } from '../services/MockChatTurnQueueService';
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
import { MockCapabilityService } from '../services/MockCapabilityService';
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
import { MockMemoryOrganizerService } from '../services/MockMemoryOrganizerService';
import { TauriMemoryOrganizerService } from '../services/TauriMemoryOrganizerService';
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
import { chatComposerScopeInput, sendChatMessageInput } from '../domain/chatComposer';
import { chatTranscriptInput } from '../domain/chatTranscript';
import { historySearchInput, loadHistorySegmentInput } from '../domain/historySearch';
import { startChatResponseInput } from '../domain/chatStreaming';
import { gitDiffInput, gitReviewScopeInput, scmScopeInput } from '../domain/workspaceGit';
import { findFileTreeNode } from '../domain/fileTree';
import { pipelineLifecycleMutationInput, pipelineLifecycleScopeInput } from '../domain/pipeline';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { createClawHubMutationInput } from '../domain/clawHub';
import { createMemoryBrowseInput, createMemoryCreateInput, createMemoryReadInput } from '../domain/memory';
import { createCronTaskCreateInput, type CronTaskDraft } from '../domain/cronTask';
import { createCronRunHandoffInput, createCronRunInput } from '../domain/cronRun';
import type { RuntimeConfig } from './runtimeConfig';

/**
 * Composition-test helpers that build a full 36-key features map so per-key
 * routing/rollback assertions stay independent of inline literal shape.
 */
function mockFeatures(overrides: Partial<RuntimeConfig['features']> = {}): RuntimeConfig['features'] {
  return {
    health: 'mock',
    workspace: 'mock',
    pipeline: 'mock',
    conversationCatalog: 'mock',
    chatTranscript: 'mock',
    historySearch: 'mock',
    providerModelSettings: 'mock',
    agentCatalog: 'mock',
    delegation: 'mock',
    skillLibrary: 'mock',
    memoryBrowser: 'mock',
    memoryMutation: 'mock',
    memoryOrganizer: 'mock',
    cronTasks: 'mock',
    cronRuns: 'mock',
    fileTree: 'mock',
    workspaceDocument: 'mock',
    scm: 'mock',
    chatComposer: 'mock',
    chatTurnQueue: 'mock',
    chatStreaming: 'mock',
    chatContext: 'mock',
    stageWorkflow: 'mock',
    executionPolicy: 'mock',
    messageBus: 'mock',
    mcpHub: 'mock',
    mcpServer: 'mock',
    clawHub: 'mock',
    terminal: 'mock',
    backgroundJobs: 'mock',
    tunnel: 'mock',
    todo: 'mock',
    appSettings: 'mock',
    appUpdates: 'mock',
    systemToolSettings: 'mock',
    hooks: 'mock',
    ...overrides,
  };
}

function tauriFeatures(overrides: Partial<RuntimeConfig['features']> = {}): RuntimeConfig['features'] {
  return {
    health: 'tauri',
    workspace: 'tauri',
    pipeline: 'tauri',
    conversationCatalog: 'tauri',
    chatTranscript: 'tauri',
    historySearch: 'tauri',
    providerModelSettings: 'tauri',
    agentCatalog: 'tauri',
    delegation: 'tauri',
    skillLibrary: 'tauri',
    memoryBrowser: 'tauri',
    memoryMutation: 'tauri',
    memoryOrganizer: 'tauri',
    cronTasks: 'tauri',
    cronRuns: 'tauri',
    fileTree: 'tauri',
    workspaceDocument: 'tauri',
    scm: 'tauri',
    chatComposer: 'tauri',
    chatTurnQueue: 'tauri',
    chatStreaming: 'tauri',
    chatContext: 'tauri',
    stageWorkflow: 'tauri',
    executionPolicy: 'tauri',
    messageBus: 'tauri',
    mcpHub: 'tauri',
    mcpServer: 'tauri',
    clawHub: 'tauri',
    terminal: 'tauri',
    backgroundJobs: 'tauri',
    tunnel: 'tauri',
    todo: 'tauri',
    appSettings: 'tauri',
    appUpdates: 'tauri',
    systemToolSettings: 'tauri',
    hooks: 'tauri',
    ...overrides,
  };
}

describe('createAppServices', () => {
  it('should create mock services when dataSource is mock', () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: {
        health: 'mock',
        workspace: 'mock',
        pipeline: 'mock',
        conversationCatalog: 'mock',
        chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const,
      },
      platform: 'mock',
    });

    expect(services.health).toBeInstanceOf(MockHealthService);
    expect(services.workspace).toBeInstanceOf(MockWorkspaceService);
    expect(services.pipeline).toBeInstanceOf(MockPipelineService);
    expect(services.conversationCatalog).toBeInstanceOf(MockConversationCatalogService);
    expect(services.historySearch).toBeInstanceOf(MockHistorySearchService);
    expect(services.chatTranscript).toBeInstanceOf(MockChatTranscriptService);
    expect(services.chatComposer).toBeInstanceOf(MockChatComposerService);
    expect(services.chatStreaming).toBeInstanceOf(MockChatStreamingService);
    expect(services.chatToolApproval).toBe(services.chatStreaming);
    expect(services.chatTurnQueue).toBeInstanceOf(MockChatTurnQueueService);
    expect(services.chatContext).toBeInstanceOf(MockChatContextService);
    expect(services.fileTree).toBeInstanceOf(MockFileTreeService);
    expect(services.workspaceDocument).toBeInstanceOf(MockWorkspaceDocumentService);
    expect(services.scm).toBeInstanceOf(MockScmService);
    expect(services.gitReview).toBeInstanceOf(MockGitReviewService);
    expect(services.providerModelSettings).toBeInstanceOf(MockProviderModelSettingsService);
    expect(services.agentCatalog).toBeInstanceOf(MockAgentSettingsService);
    expect(services.delegation).toBe(services.agentCatalog);
    expect(services.stageWorkflow).toBeInstanceOf(MockStageWorkflowService);
    expect(services.executionPolicy).toBeInstanceOf(MockExecutionCoordinationService);
    expect(services.messageBus).toBe(services.executionPolicy);
    expect(services.todo).toBe(services.executionPolicy);
    expect(services.terminal).toBeInstanceOf(MockTerminalJobsService);
    expect(services.backgroundJobs).toBeInstanceOf(MockTerminalJobsService);
    expect(services.tunnel).toBeInstanceOf(MockTunnelService);
    expect(services.mcpHub).toBeInstanceOf(MockMcpHubService);
    expect(services.mcpServer).toBeInstanceOf(MockMcpServerService);
    expect(services.skillLibrary).toBeInstanceOf(MockSkillLibraryService);
    expect(services.clawHub).toBeInstanceOf(MockClawHubService);
    expect(services.memoryBrowser).toBeInstanceOf(MockMemoryBrowserService);
    expect(services.memoryMutation).toBeInstanceOf(MockMemoryMutationService);
    expect(services.memoryOrganizer).toBeInstanceOf(MockMemoryOrganizerService);
    expect(services.cronTasks).toBeInstanceOf(MockCronTaskService);
    expect(services.cronRuns).toBeInstanceOf(MockCronRunService);
    expect(services.appSettings).toBeInstanceOf(MockAppSettingsService);
    expect(services.appUpdates).toBeInstanceOf(MockAppUpdateService);
    expect(services.systemToolSettings).toBeInstanceOf(MockSystemToolSettingsService);
    expect(services.hooks).toBeInstanceOf(MockHookService);
    expect(services.capability).toBeInstanceOf(MockCapabilityService);
    expect(services.platform).toBeInstanceOf(MockPlatformPort);
  });

  it('should create tauri services when dataSource is tauri', () => {
    Reflect.deleteProperty(window, '__TAURI__');
    vi.stubGlobal('isTauri', true);

    const services = createAppServices({
      dataSource: 'tauri',
      features: {
        health: 'tauri',
        workspace: 'tauri',
        pipeline: 'tauri',
        conversationCatalog: 'tauri',
        chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const,
      },
      platform: 'tauri',
    });

    expect(services.health).toBeInstanceOf(TauriHealthService);
    expect(services.workspace).toBeInstanceOf(TauriWorkspaceService);
    expect(services.pipeline).toBeInstanceOf(TauriPipelineService);
    expect(services.conversationCatalog).toBeInstanceOf(TauriConversationCatalogService);
    expect(services.historySearch).toBeInstanceOf(TauriHistorySearchService);
    expect(services.chatTranscript).toBeInstanceOf(TauriChatTranscriptService);
    expect(services.chatComposer).toBeInstanceOf(TauriChatComposerService);
    expect(services.chatStreaming).toBeInstanceOf(TauriChatStreamingService);
    expect(services.chatToolApproval).toBeInstanceOf(TauriChatToolApprovalService);
    expect(services.chatTurnQueue).toBeInstanceOf(TauriChatTurnQueueService);
    expect(services.chatContext).toBeInstanceOf(TauriChatContextService);
    expect(services.fileTree).toBeInstanceOf(TauriFileTreeService);
    expect(services.workspaceDocument).toBeInstanceOf(TauriWorkspaceDocumentService);
    expect(services.scm).toBeInstanceOf(TauriScmService);
    expect(services.gitReview).toBeInstanceOf(TauriGitReviewService);
    expect(services.providerModelSettings).toBeInstanceOf(TauriProviderModelSettingsService);
    expect(services.agentCatalog).toBeInstanceOf(TauriAgentCatalogService);
    expect(services.delegation).toBeInstanceOf(TauriDelegationService);
    expect(services.stageWorkflow).toBeInstanceOf(TauriStageWorkflowService);
    expect(services.executionPolicy).toBeInstanceOf(TauriExecutionPolicyService);
    expect(services.messageBus).toBeInstanceOf(TauriMessageBusService);
    expect(services.todo).toBeInstanceOf(TauriTodoService);
    expect(services.terminal).toBeInstanceOf(TauriTerminalService);
    expect(services.backgroundJobs).toBeInstanceOf(TauriBackgroundJobService);
    expect(services.tunnel).toBeInstanceOf(TauriTunnelService);
    expect(services.mcpHub).toBeInstanceOf(TauriMcpHubService);
    expect(services.mcpServer).toBeInstanceOf(TauriMcpServerService);
    expect(services.skillLibrary).toBeInstanceOf(TauriSkillLibraryService);
    expect(services.clawHub).toBeInstanceOf(TauriClawHubService);
    expect(services.memoryBrowser).toBeInstanceOf(TauriMemoryBrowserService);
    expect(services.memoryMutation).toBeInstanceOf(TauriMemoryMutationService);
    expect(services.memoryOrganizer).toBeInstanceOf(TauriMemoryOrganizerService);
    expect(services.cronTasks).toBeInstanceOf(TauriCronTaskService);
    expect(services.cronRuns).toBeInstanceOf(TauriCronRunService);
    expect(services.appSettings).toBeInstanceOf(TauriAppSettingsService);
    expect(services.appUpdates).toBeInstanceOf(TauriAppUpdateService);
    expect(services.systemToolSettings).toBeInstanceOf(TauriSystemToolSettingsService);
    expect(services.hooks).toBeInstanceOf(TauriHookService);
    expect(services.capability).toBeInstanceOf(MockCapabilityService);
    expect(services.platform).toBeInstanceOf(TauriPlatformPort);
  });

  it('should support mixed service implementations', () => {
    vi.stubGlobal('isTauri', true);

    const services = createAppServices({
      dataSource: 'tauri',
      features: {
        health: 'mock',
        workspace: 'tauri',
        pipeline: 'mock',
        conversationCatalog: 'mock',
        chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const,
      },
      platform: 'mock',
    });

    expect(services.health).toBeInstanceOf(MockHealthService);
    expect(services.workspace).toBeInstanceOf(TauriWorkspaceService);
    expect(services.pipeline).toBeInstanceOf(MockPipelineService);
    expect(services.mcpHub).toBeInstanceOf(MockMcpHubService);
    expect(services.mcpServer).toBeInstanceOf(MockMcpServerService);
    expect(services.skillLibrary).toBeInstanceOf(MockSkillLibraryService);
    expect(services.clawHub).toBeInstanceOf(MockClawHubService);
    expect(services.memoryBrowser).toBeInstanceOf(MockMemoryBrowserService);
    expect(services.memoryMutation).toBeInstanceOf(MockMemoryMutationService);
    expect(services.memoryOrganizer).toBeInstanceOf(MockMemoryOrganizerService);
    expect(services.cronTasks).toBeInstanceOf(MockCronTaskService);
    expect(services.cronRuns).toBeInstanceOf(MockCronRunService);
    expect(services.systemToolSettings).toBeInstanceOf(MockSystemToolSettingsService);
    expect(services.hooks).toBeInstanceOf(MockHookService);
    expect(services.platform).toBeInstanceOf(MockPlatformPort);
  });

  it('routes each feature key independently to Tauri while the others stay Mock', () => {
    vi.stubGlobal('isTauri', true);

    const healthOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'tauri', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(healthOnly.health).toBeInstanceOf(TauriHealthService);
    expect(healthOnly.workspace).toBeInstanceOf(MockWorkspaceService);
    expect(healthOnly.pipeline).toBeInstanceOf(MockPipelineService);
    expect(healthOnly.platform).toBeInstanceOf(MockPlatformPort);

    const workspaceOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'tauri', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(workspaceOnly.health).toBeInstanceOf(MockHealthService);
    expect(workspaceOnly.workspace).toBeInstanceOf(TauriWorkspaceService);
    expect(workspaceOnly.pipeline).toBeInstanceOf(MockPipelineService);

    const pipelineOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'tauri', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(pipelineOnly.health).toBeInstanceOf(MockHealthService);
    expect(pipelineOnly.workspace).toBeInstanceOf(MockWorkspaceService);
    expect(pipelineOnly.pipeline).toBeInstanceOf(TauriPipelineService);
    expect(pipelineOnly.conversationCatalog).toBeInstanceOf(MockConversationCatalogService);

    const conversationCatalogOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'tauri', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(conversationCatalogOnly.health).toBeInstanceOf(MockHealthService);
    expect(conversationCatalogOnly.workspace).toBeInstanceOf(MockWorkspaceService);
    expect(conversationCatalogOnly.pipeline).toBeInstanceOf(MockPipelineService);
    expect(conversationCatalogOnly.conversationCatalog).toBeInstanceOf(TauriConversationCatalogService);
    expect(conversationCatalogOnly.chatTranscript).toBeInstanceOf(MockChatTranscriptService);
    expect(conversationCatalogOnly.historySearch).toBeInstanceOf(MockHistorySearchService);

    const chatTranscriptOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'tauri', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(chatTranscriptOnly.health).toBeInstanceOf(MockHealthService);
    expect(chatTranscriptOnly.workspace).toBeInstanceOf(MockWorkspaceService);
    expect(chatTranscriptOnly.pipeline).toBeInstanceOf(MockPipelineService);
    expect(chatTranscriptOnly.conversationCatalog).toBeInstanceOf(MockConversationCatalogService);
    expect(chatTranscriptOnly.chatTranscript).toBeInstanceOf(TauriChatTranscriptService);
    expect(chatTranscriptOnly.historySearch).toBeInstanceOf(MockHistorySearchService);

    const historySearchOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'tauri', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(historySearchOnly.health).toBeInstanceOf(MockHealthService);
    expect(historySearchOnly.workspace).toBeInstanceOf(MockWorkspaceService);
    expect(historySearchOnly.pipeline).toBeInstanceOf(MockPipelineService);
    expect(historySearchOnly.conversationCatalog).toBeInstanceOf(MockConversationCatalogService);
    expect(historySearchOnly.chatTranscript).toBeInstanceOf(MockChatTranscriptService);
    expect(historySearchOnly.historySearch).toBeInstanceOf(TauriHistorySearchService);

    const providerModelSettingsOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'tauri', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(providerModelSettingsOnly.health).toBeInstanceOf(MockHealthService);
    expect(providerModelSettingsOnly.historySearch).toBeInstanceOf(MockHistorySearchService);
    expect(providerModelSettingsOnly.providerModelSettings).toBeInstanceOf(TauriProviderModelSettingsService);
    expect(providerModelSettingsOnly.agentCatalog).toBeInstanceOf(MockAgentSettingsService);
    expect(providerModelSettingsOnly.delegation).toBe(providerModelSettingsOnly.agentCatalog);

    const agentCatalogOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'tauri', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(agentCatalogOnly.agentCatalog).toBeInstanceOf(TauriAgentCatalogService);
    expect(agentCatalogOnly.delegation).toBeInstanceOf(SourceMismatchDelegationService);

    const delegationOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'tauri', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(delegationOnly.agentCatalog).toBeInstanceOf(MockAgentSettingsService);
    expect(delegationOnly.delegation).toBeInstanceOf(SourceMismatchDelegationService);

    const skillLibraryOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(skillLibraryOnly.skillLibrary).toBeInstanceOf(TauriSkillLibraryService);
    expect(skillLibraryOnly.clawHub).toBeInstanceOf(MockClawHubService);
    expect(skillLibraryOnly.stageWorkflow).toBeInstanceOf(MockStageWorkflowService);
    expect(skillLibraryOnly.agentCatalog).toBeInstanceOf(MockAgentSettingsService);
    expect(skillLibraryOnly.platform).toBeInstanceOf(MockPlatformPort);

    const messageBusOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'tauri' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(messageBusOnly.messageBus).toBeInstanceOf(TauriMessageBusService);
    expect(messageBusOnly.todo).toBeInstanceOf(MockExecutionCoordinationService);
    expect(messageBusOnly.executionPolicy).toBeInstanceOf(MockExecutionCoordinationService);

    const todoOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'mock',
    });
    expect(todoOnly.todo).toBeInstanceOf(TauriTodoService);
    expect(todoOnly.messageBus).toBeInstanceOf(MockExecutionCoordinationService);
    expect(todoOnly.executionPolicy).toBeInstanceOf(MockExecutionCoordinationService);

    const stageWorkflowOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(stageWorkflowOnly.stageWorkflow).toBeInstanceOf(TauriStageWorkflowService);
    expect(stageWorkflowOnly.executionPolicy).toBeInstanceOf(MockExecutionCoordinationService);
    expect(stageWorkflowOnly.messageBus).toBe(stageWorkflowOnly.executionPolicy);
    expect(stageWorkflowOnly.todo).toBe(stageWorkflowOnly.executionPolicy);

    const executionPolicyOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'tauri' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(executionPolicyOnly.executionPolicy).toBeInstanceOf(TauriExecutionPolicyService);
    expect(executionPolicyOnly.stageWorkflow).toBeInstanceOf(MockStageWorkflowService);
    expect(executionPolicyOnly.messageBus).toBeInstanceOf(MockExecutionCoordinationService);
    expect(executionPolicyOnly.todo).toBeInstanceOf(MockExecutionCoordinationService);

    const cronTasksOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'tauri' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(cronTasksOnly.cronTasks).toBeInstanceOf(TauriCronTaskService);
    expect(cronTasksOnly.cronRuns).toBeInstanceOf(MockCronRunService);
    expect(cronTasksOnly.memoryOrganizer).toBeInstanceOf(MockMemoryOrganizerService);
    expect(cronTasksOnly.platform).toBeInstanceOf(MockPlatformPort);

    const cronRunsOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'tauri' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(cronRunsOnly.cronRuns).toBeInstanceOf(TauriCronRunService);
    expect(cronRunsOnly.cronTasks).toBeInstanceOf(MockCronTaskService);
    expect(cronRunsOnly.memoryOrganizer).toBeInstanceOf(MockMemoryOrganizerService);
    expect(cronRunsOnly.platform).toBeInstanceOf(MockPlatformPort);

    const mcpHubOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'tauri' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(mcpHubOnly.mcpHub).toBeInstanceOf(TauriMcpHubService);
    expect(mcpHubOnly.mcpServer).toBeInstanceOf(MockMcpServerService);
    expect(mcpHubOnly.skillLibrary).toBeInstanceOf(MockSkillLibraryService);
    expect(mcpHubOnly.platform).toBeInstanceOf(MockPlatformPort);

    const mcpServerOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'tauri' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(mcpServerOnly.mcpHub).toBeInstanceOf(MockMcpHubService);
    expect(mcpServerOnly.mcpServer).toBeInstanceOf(TauriMcpServerService);
    expect(mcpServerOnly.skillLibrary).toBeInstanceOf(MockSkillLibraryService);
    expect(mcpServerOnly.platform).toBeInstanceOf(MockPlatformPort);

    const clawHubOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'tauri' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(clawHubOnly.clawHub).toBeInstanceOf(TauriClawHubService);
    expect(clawHubOnly.skillLibrary).toBeInstanceOf(MockSkillLibraryService);
    expect(clawHubOnly.mcpHub).toBeInstanceOf(MockMcpHubService);
    expect(clawHubOnly.platform).toBeInstanceOf(MockPlatformPort);

    const terminalOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'tauri' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(terminalOnly.terminal).toBeInstanceOf(TauriTerminalService);
    expect(terminalOnly.backgroundJobs).toBeInstanceOf(MockTerminalJobsService);

    const backgroundJobsOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'tauri' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(backgroundJobsOnly.backgroundJobs).toBeInstanceOf(TauriBackgroundJobService);
    expect(backgroundJobsOnly.terminal).toBeInstanceOf(MockTerminalJobsService);

    const tunnelOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'tauri' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(tunnelOnly.tunnel).toBeInstanceOf(TauriTunnelService);
    expect(tunnelOnly.terminal).toBeInstanceOf(MockTerminalJobsService);
    expect(tunnelOnly.backgroundJobs).toBeInstanceOf(MockTerminalJobsService);

    const systemToolSettingsOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'tauri' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(systemToolSettingsOnly.systemToolSettings).toBeInstanceOf(TauriSystemToolSettingsService);
    expect(systemToolSettingsOnly.hooks).toBeInstanceOf(MockHookService);

    const hooksOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'tauri' as const},
      platform: 'mock',
    });
    expect(hooksOnly.systemToolSettings).toBeInstanceOf(MockSystemToolSettingsService);
    expect(hooksOnly.hooks).toBeInstanceOf(TauriHookService);

    const appSettingsOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'tauri' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(appSettingsOnly.appSettings).toBeInstanceOf(TauriAppSettingsService);
    expect(appSettingsOnly.appUpdates).toBeInstanceOf(MockAppUpdateService);
    expect(appSettingsOnly.systemToolSettings).toBeInstanceOf(MockSystemToolSettingsService);
    expect(appSettingsOnly.hooks).toBeInstanceOf(MockHookService);

    const appUpdatesOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'tauri' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(appUpdatesOnly.appUpdates).toBeInstanceOf(TauriAppUpdateService);
    expect(appUpdatesOnly.appSettings).toBeInstanceOf(MockAppSettingsService);
    expect(appUpdatesOnly.systemToolSettings).toBeInstanceOf(MockSystemToolSettingsService);
    expect(appUpdatesOnly.hooks).toBeInstanceOf(MockHookService);
  });

  it('rolls back each single feature key to Mock while the others stay Tauri', () => {
    vi.stubGlobal('isTauri', true);

    const healthRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'mock', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(healthRolledBack.health).toBeInstanceOf(MockHealthService);
    expect(healthRolledBack.workspace).toBeInstanceOf(TauriWorkspaceService);
    expect(healthRolledBack.pipeline).toBeInstanceOf(TauriPipelineService);
    expect(healthRolledBack.conversationCatalog).toBeInstanceOf(TauriConversationCatalogService);
    expect(healthRolledBack.platform).toBeInstanceOf(TauriPlatformPort);

    const workspaceRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'mock', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(workspaceRolledBack.health).toBeInstanceOf(TauriHealthService);
    expect(workspaceRolledBack.workspace).toBeInstanceOf(MockWorkspaceService);
    expect(workspaceRolledBack.pipeline).toBeInstanceOf(TauriPipelineService);
    expect(workspaceRolledBack.platform).toBeInstanceOf(TauriPlatformPort);

    const pipelineRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'mock', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(pipelineRolledBack.health).toBeInstanceOf(TauriHealthService);
    expect(pipelineRolledBack.workspace).toBeInstanceOf(TauriWorkspaceService);
    expect(pipelineRolledBack.pipeline).toBeInstanceOf(MockPipelineService);
    expect(pipelineRolledBack.conversationCatalog).toBeInstanceOf(TauriConversationCatalogService);
    expect(pipelineRolledBack.platform).toBeInstanceOf(TauriPlatformPort);

    const conversationCatalogRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'mock', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(conversationCatalogRolledBack.health).toBeInstanceOf(TauriHealthService);
    expect(conversationCatalogRolledBack.workspace).toBeInstanceOf(TauriWorkspaceService);
    expect(conversationCatalogRolledBack.pipeline).toBeInstanceOf(TauriPipelineService);
    expect(conversationCatalogRolledBack.conversationCatalog).toBeInstanceOf(MockConversationCatalogService);
    expect(conversationCatalogRolledBack.chatTranscript).toBeInstanceOf(TauriChatTranscriptService);
    expect(conversationCatalogRolledBack.historySearch).toBeInstanceOf(TauriHistorySearchService);
    expect(conversationCatalogRolledBack.platform).toBeInstanceOf(TauriPlatformPort);

    const chatTranscriptRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'mock', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(chatTranscriptRolledBack.health).toBeInstanceOf(TauriHealthService);
    expect(chatTranscriptRolledBack.workspace).toBeInstanceOf(TauriWorkspaceService);
    expect(chatTranscriptRolledBack.pipeline).toBeInstanceOf(TauriPipelineService);
    expect(chatTranscriptRolledBack.conversationCatalog).toBeInstanceOf(TauriConversationCatalogService);
    expect(chatTranscriptRolledBack.chatTranscript).toBeInstanceOf(MockChatTranscriptService);
    expect(chatTranscriptRolledBack.historySearch).toBeInstanceOf(TauriHistorySearchService);
    expect(chatTranscriptRolledBack.platform).toBeInstanceOf(TauriPlatformPort);

    const historySearchRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'mock', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(historySearchRolledBack.health).toBeInstanceOf(TauriHealthService);
    expect(historySearchRolledBack.workspace).toBeInstanceOf(TauriWorkspaceService);
    expect(historySearchRolledBack.pipeline).toBeInstanceOf(TauriPipelineService);
    expect(historySearchRolledBack.conversationCatalog).toBeInstanceOf(TauriConversationCatalogService);
    expect(historySearchRolledBack.chatTranscript).toBeInstanceOf(TauriChatTranscriptService);
    expect(historySearchRolledBack.historySearch).toBeInstanceOf(MockHistorySearchService);
    expect(historySearchRolledBack.platform).toBeInstanceOf(TauriPlatformPort);

    const providerModelSettingsRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'mock', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(providerModelSettingsRolledBack.historySearch).toBeInstanceOf(TauriHistorySearchService);
    expect(providerModelSettingsRolledBack.providerModelSettings).toBeInstanceOf(MockProviderModelSettingsService);
    expect(providerModelSettingsRolledBack.agentCatalog).toBeInstanceOf(TauriAgentCatalogService);
    expect(providerModelSettingsRolledBack.delegation).toBeInstanceOf(TauriDelegationService);
    expect(providerModelSettingsRolledBack.platform).toBeInstanceOf(TauriPlatformPort);

    const agentCatalogRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'mock', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(agentCatalogRolledBack.agentCatalog).toBeInstanceOf(MockAgentSettingsService);
    expect(agentCatalogRolledBack.delegation).toBeInstanceOf(SourceMismatchDelegationService);

    const delegationRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'tauri',
    });
    expect(delegationRolledBack.agentCatalog).toBeInstanceOf(TauriAgentCatalogService);
    expect(delegationRolledBack.delegation).toBeInstanceOf(SourceMismatchDelegationService);

    const platformRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'mock',
    });
    expect(platformRolledBack.health).toBeInstanceOf(TauriHealthService);
    expect(platformRolledBack.workspace).toBeInstanceOf(TauriWorkspaceService);
    expect(platformRolledBack.pipeline).toBeInstanceOf(TauriPipelineService);
    expect(platformRolledBack.platform).toBeInstanceOf(MockPlatformPort);

    const skillLibraryRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'tauri' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'tauri',
    });
    expect(skillLibraryRolledBack.skillLibrary).toBeInstanceOf(MockSkillLibraryService);
    expect(skillLibraryRolledBack.clawHub).toBeInstanceOf(TauriClawHubService);
    expect(skillLibraryRolledBack.agentCatalog).toBeInstanceOf(TauriAgentCatalogService);
    expect(skillLibraryRolledBack.delegation).toBeInstanceOf(TauriDelegationService);
    expect(skillLibraryRolledBack.platform).toBeInstanceOf(TauriPlatformPort);

    const messageBusRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'mock' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(messageBusRolledBack.messageBus).toBeInstanceOf(MockExecutionCoordinationService);
    expect(messageBusRolledBack.todo).toBeInstanceOf(TauriTodoService);
    expect(messageBusRolledBack.executionPolicy).toBeInstanceOf(TauriExecutionPolicyService);

    const todoRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'tauri',
    });
    expect(todoRolledBack.todo).toBeInstanceOf(MockExecutionCoordinationService);
    expect(todoRolledBack.messageBus).toBeInstanceOf(TauriMessageBusService);
    expect(todoRolledBack.executionPolicy).toBeInstanceOf(TauriExecutionPolicyService);

    const stageWorkflowRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'mock' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(stageWorkflowRolledBack.stageWorkflow).toBeInstanceOf(MockStageWorkflowService);
    expect(stageWorkflowRolledBack.executionPolicy).toBeInstanceOf(TauriExecutionPolicyService);
    expect(stageWorkflowRolledBack.messageBus).toBeInstanceOf(TauriMessageBusService);
    expect(stageWorkflowRolledBack.todo).toBeInstanceOf(TauriTodoService);

    const executionPolicyRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'mock' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(executionPolicyRolledBack.executionPolicy).toBeInstanceOf(MockExecutionCoordinationService);
    expect(executionPolicyRolledBack.stageWorkflow).toBeInstanceOf(TauriStageWorkflowService);
    expect(executionPolicyRolledBack.messageBus).toBeInstanceOf(TauriMessageBusService);
    expect(executionPolicyRolledBack.todo).toBeInstanceOf(TauriTodoService);

    const cronTasksRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(cronTasksRolledBack.cronTasks).toBeInstanceOf(MockCronTaskService);
    expect(cronTasksRolledBack.cronRuns).toBeInstanceOf(MockCronRunService);
    expect(cronTasksRolledBack.memoryOrganizer).toBeInstanceOf(TauriMemoryOrganizerService);
    expect(cronTasksRolledBack.platform).toBeInstanceOf(TauriPlatformPort);

    const cronRunsRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'mock' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(cronRunsRolledBack.cronRuns).toBeInstanceOf(MockCronRunService);
    expect(cronRunsRolledBack.cronTasks).toBeInstanceOf(TauriCronTaskService);
    expect(cronRunsRolledBack.memoryOrganizer).toBeInstanceOf(TauriMemoryOrganizerService);
    expect(cronRunsRolledBack.platform).toBeInstanceOf(TauriPlatformPort);

    const mcpHubRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(mcpHubRolledBack.mcpHub).toBeInstanceOf(MockMcpHubService);
    expect(mcpHubRolledBack.mcpServer).toBeInstanceOf(MockMcpServerService);
    expect(mcpHubRolledBack.skillLibrary).toBeInstanceOf(TauriSkillLibraryService);
    expect(mcpHubRolledBack.platform).toBeInstanceOf(TauriPlatformPort);

    const mcpServerRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'mock' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(mcpServerRolledBack.mcpHub).toBeInstanceOf(TauriMcpHubService);
    expect(mcpServerRolledBack.mcpServer).toBeInstanceOf(MockMcpServerService);
    expect(mcpServerRolledBack.skillLibrary).toBeInstanceOf(TauriSkillLibraryService);
    expect(mcpServerRolledBack.platform).toBeInstanceOf(TauriPlatformPort);

    const clawHubRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'mock' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(clawHubRolledBack.clawHub).toBeInstanceOf(MockClawHubService);
    expect(clawHubRolledBack.skillLibrary).toBeInstanceOf(TauriSkillLibraryService);
    expect(clawHubRolledBack.mcpHub).toBeInstanceOf(TauriMcpHubService);
    expect(clawHubRolledBack.platform).toBeInstanceOf(TauriPlatformPort);

    const terminalRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'mock' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(terminalRolledBack.terminal).toBeInstanceOf(MockTerminalJobsService);
    expect(terminalRolledBack.backgroundJobs).toBeInstanceOf(TauriBackgroundJobService);

    const backgroundJobsRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'mock' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(backgroundJobsRolledBack.backgroundJobs).toBeInstanceOf(MockTerminalJobsService);
    expect(backgroundJobsRolledBack.terminal).toBeInstanceOf(TauriTerminalService);

    const tunnelRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'mock' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(tunnelRolledBack.tunnel).toBeInstanceOf(MockTunnelService);
    expect(tunnelRolledBack.terminal).toBeInstanceOf(TauriTerminalService);
    expect(tunnelRolledBack.backgroundJobs).toBeInstanceOf(TauriBackgroundJobService);

    const systemToolSettingsRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'mock' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(systemToolSettingsRolledBack.systemToolSettings).toBeInstanceOf(MockSystemToolSettingsService);
    expect(systemToolSettingsRolledBack.hooks).toBeInstanceOf(TauriHookService);

    const hooksRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'mock' as const},
      platform: 'tauri',
    });
    expect(hooksRolledBack.systemToolSettings).toBeInstanceOf(TauriSystemToolSettingsService);
    expect(hooksRolledBack.hooks).toBeInstanceOf(MockHookService);

    const appSettingsRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(appSettingsRolledBack.appSettings).toBeInstanceOf(MockAppSettingsService);
    expect(appSettingsRolledBack.appUpdates).toBeInstanceOf(MockAppUpdateService);
    expect(appSettingsRolledBack.systemToolSettings).toBeInstanceOf(TauriSystemToolSettingsService);
    expect(appSettingsRolledBack.hooks).toBeInstanceOf(TauriHookService);

    const appUpdatesRolledBack = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'mock' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });
    expect(appUpdatesRolledBack.appUpdates).toBeInstanceOf(MockAppUpdateService);
    expect(appUpdatesRolledBack.appSettings).toBeInstanceOf(TauriAppSettingsService);
    expect(appUpdatesRolledBack.systemToolSettings).toBeInstanceOf(TauriSystemToolSettingsService);
    expect(appUpdatesRolledBack.hooks).toBeInstanceOf(TauriHookService);
  });

  it('falls back to Mock implementations when tauri is requested without a Tauri runtime', () => {
    vi.stubGlobal('isTauri', false);

    const services = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'tauri' as const, executionPolicy: 'tauri' as const, messageBus: 'tauri' as const, mcpHub: 'tauri' as const, mcpServer: 'tauri' as const, clawHub: 'tauri' as const, terminal: 'tauri' as const, backgroundJobs: 'tauri' as const, tunnel: 'tauri' as const, todo: 'tauri' as const, appSettings: 'tauri' as const, appUpdates: 'tauri' as const, systemToolSettings: 'tauri' as const, hooks: 'tauri' as const},
      platform: 'tauri',
    });

    expect(services.health).toBeInstanceOf(MockHealthService);
    expect(services.workspace).toBeInstanceOf(MockWorkspaceService);
    expect(services.pipeline).toBeInstanceOf(MockPipelineService);
    expect(services.conversationCatalog).toBeInstanceOf(MockConversationCatalogService);
    expect(services.chatTranscript).toBeInstanceOf(MockChatTranscriptService);
    expect(services.historySearch).toBeInstanceOf(MockHistorySearchService);
    expect(services.providerModelSettings).toBeInstanceOf(MockProviderModelSettingsService);
    expect(services.agentCatalog).toBeInstanceOf(MockAgentSettingsService);
    expect(services.delegation).toBe(services.agentCatalog);
    expect(services.skillLibrary).toBeInstanceOf(MockSkillLibraryService);
    expect(services.cronTasks).toBeInstanceOf(MockCronTaskService);
    expect(services.terminal).toBeInstanceOf(MockTerminalJobsService);
    expect(services.backgroundJobs).toBeInstanceOf(MockTerminalJobsService);
    expect(services.tunnel).toBeInstanceOf(MockTunnelService);
    expect(services.appSettings).toBeInstanceOf(MockAppSettingsService);
    expect(services.appUpdates).toBeInstanceOf(MockAppUpdateService);
    expect(services.systemToolSettings).toBeInstanceOf(MockSystemToolSettingsService);
    expect(services.hooks).toBeInstanceOf(MockHookService);
    expect(services.platform).toBeInstanceOf(MockPlatformPort);
  });

  it('fails closed for both effective mixed-source Agent directions even with matching seed IDs and revisions', async () => {
    vi.stubGlobal('isTauri', true);
    const mixedSources = [
      { agentCatalog: 'tauri' as const, delegation: 'mock' as const, skillLibrary: 'mock' as const, memoryBrowser: 'mock' as const, memoryMutation: 'mock' as const, memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      { agentCatalog: 'mock' as const, delegation: 'tauri' as const, skillLibrary: 'mock' as const, memoryBrowser: 'mock' as const, memoryMutation: 'mock' as const, memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
    ];

    for (const sources of mixedSources) {
      const services = createAppServices({
        dataSource: 'mock',
        features: {
          health: 'mock',
          workspace: 'mock',
          pipeline: 'mock',
          conversationCatalog: 'mock',
          chatTranscript: 'mock',
          historySearch: 'mock',
          providerModelSettings: 'mock',
          ...sources,
        },
        platform: 'mock',
      });

      expect(services.delegation).toBeInstanceOf(SourceMismatchDelegationService);
      await expect(services.delegation.testDelegation({
        expectedRevision: 1,
        expectedModelCatalogRevision: 1,
        routeId: 'route-research',
        taskSummary: 'Same seed data must not imply cross-source coherence.',
      })).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        message: 'Delegation is unavailable while Agent Catalog and Delegation use different data sources',
      });
    }
  });

  it('falls back each chat-history Tauri feature independently without a Tauri runtime', () => {
    vi.stubGlobal('isTauri', false);

    const conversationCatalogOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'tauri', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(conversationCatalogOnly.conversationCatalog).toBeInstanceOf(MockConversationCatalogService);
    expect(conversationCatalogOnly.chatTranscript).toBeInstanceOf(MockChatTranscriptService);
    expect(conversationCatalogOnly.historySearch).toBeInstanceOf(MockHistorySearchService);

    const chatTranscriptOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'tauri', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(chatTranscriptOnly.conversationCatalog).toBeInstanceOf(MockConversationCatalogService);
    expect(chatTranscriptOnly.chatTranscript).toBeInstanceOf(MockChatTranscriptService);
    expect(chatTranscriptOnly.historySearch).toBeInstanceOf(MockHistorySearchService);

    const historySearchOnly = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'tauri', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    expect(historySearchOnly.conversationCatalog).toBeInstanceOf(MockConversationCatalogService);
    expect(historySearchOnly.chatTranscript).toBeInstanceOf(MockChatTranscriptService);
    expect(historySearchOnly.historySearch).toBeInstanceOf(MockHistorySearchService);
  });

  it('keeps system-tool and Hook revisions independent in each application composition', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const config = {
      dataSource: 'mock' as const,
      features: { health: 'mock' as const, workspace: 'mock' as const, pipeline: 'mock' as const, conversationCatalog: 'mock' as const, chatTranscript: 'mock' as const, historySearch: 'mock' as const, providerModelSettings: 'mock' as const, agentCatalog: 'mock' as const, delegation: 'mock' as const, skillLibrary: 'mock' as const, memoryBrowser: 'mock' as const, memoryMutation: 'mock' as const, memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock' as const,
    };
    const services = createAppServices(config, runtime);
    const replacement = createAppServices(config, runtime);
    const initialTools = await services.systemToolSettings.load();
    const initialHooks = await services.hooks.load();

    const changedTools = await services.systemToolSettings.setPermission({
      action: 'set-permission',
      toolId: 'filesystem.read',
      permission: 'deny',
      expectedRevision: initialTools.revision,
    });
    expect(changedTools.revision).toBe(2);
    await expect(services.hooks.load()).resolves.toEqual(initialHooks);

    const changedHooks = await services.hooks.setEnabled({
      action: 'set-enabled',
      hookId: 'after-assistant-response',
      enabled: true,
      expectedRevision: initialHooks.revision,
    });
    expect(changedHooks.revision).toBe(2);
    await expect(services.systemToolSettings.load()).resolves.toEqual(changedTools);
    await expect(replacement.systemToolSettings.load()).resolves.toEqual(initialTools);
    await expect(replacement.hooks.load()).resolves.toEqual(initialHooks);
    expect(runtime.getEvents()).toEqual([
      'systemTools.load',
      'hooks.load',
      'systemTools.setPermission',
      'hooks.load',
      'hooks.setEnabled',
      'systemTools.load',
      'systemTools.load',
      'hooks.load',
    ]);
  });

  it('creates one fresh application-scoped Cron store per composition', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const config = {
      dataSource: 'mock' as const,
      features: { health: 'mock' as const, workspace: 'mock' as const, pipeline: 'mock' as const, conversationCatalog: 'mock' as const, chatTranscript: 'mock' as const, historySearch: 'mock' as const, providerModelSettings: 'mock' as const, agentCatalog: 'mock' as const, delegation: 'mock' as const, skillLibrary: 'mock' as const, memoryBrowser: 'mock' as const, memoryMutation: 'mock' as const, memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock' as const,
    };
    const first = createAppServices(config, runtime);
    const second = createAppServices(config, runtime);
    const firstInitial = await first.cronTasks.load();
    const secondInitial = await second.cronTasks.load();
    const draft: CronTaskDraft = {
      name: 'Composition-only Cron task',
      description: null,
      cronExpression: '15 * * * *',
      remainingRuns: 2,
      action: { kind: 'bash', script: 'printf composition', workingDirectory: null },
    };

    await first.cronTasks.create(createCronTaskCreateInput(firstInitial.catalogRevision, draft, false));
    await expect(first.cronTasks.load()).resolves.toMatchObject({
      catalogRevision: firstInitial.catalogRevision + 1,
      tasks: expect.arrayContaining([expect.objectContaining({ name: draft.name })]),
    });
    await expect(second.cronTasks.load()).resolves.toEqual(secondInitial);

    first.cronTasks.reset();
    await expect(first.cronTasks.load()).resolves.toEqual(firstInitial);
    await expect(second.cronTasks.load()).resolves.toEqual(secondInitial);
    expect(runtime.getEvents()).toContain('cronTask.create');
  });

  it('shares Cron task consumption and Prompt handoff with the canonical Chat source without streaming', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    }, runtime);
    const startResponse = vi.spyOn(services.chatStreaming, 'startResponse');
    const taskSnapshot = await services.cronTasks.load();
    const bash = taskSnapshot.tasks.find((task) => task.id === 'cron-workspace-check');
    if (!bash) throw new Error('Expected Bash task');

    const run = await services.cronRuns.run(createCronRunInput(bash, taskSnapshot.catalogRevision));
    await expect(services.cronTasks.load()).resolves.toMatchObject({
      tasks: expect.arrayContaining([
        expect.objectContaining({ id: bash.id, revision: 2, remainingRuns: 5 }),
      ]),
    });

    const handoff = await services.cronRuns.handoff(createCronRunHandoffInput(
      'cron-run-prompt-1',
      run.history.historyRevision,
      '/mock/workspace',
      'conversation-architecture',
    ));
    const transcript = await services.chatTranscript.listMessages(chatTranscriptInput(
      handoff.workspacePath,
      handoff.conversationId,
      null,
      50,
    ));
    expect(transcript.items).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: handoff.messageId,
        role: 'user',
        content: 'Review the current workspace changes and summarize unresolved risks.',
      }),
    ]));
    expect(startResponse).not.toHaveBeenCalled();
  });

  it('shares one canonical Memory store across browse, mutation, and Organizer per composition', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const config = {
      dataSource: 'mock' as const,
      features: { health: 'mock' as const, workspace: 'mock' as const, pipeline: 'mock' as const, conversationCatalog: 'mock' as const, chatTranscript: 'mock' as const, historySearch: 'mock' as const, providerModelSettings: 'mock' as const, agentCatalog: 'mock' as const, delegation: 'mock' as const, skillLibrary: 'mock' as const, memoryBrowser: 'mock' as const, memoryMutation: 'mock' as const, memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock' as const,
    };
    const first = createAppServices(config, runtime);
    const second = createAppServices(config, runtime);
    const workspacePath = '/mock/workspace';
    const firstPage = await first.memoryBrowser.browse(createMemoryBrowseInput(workspacePath));
    const firstQuota = await first.memoryOrganizer.readQuota({ workspacePath });
    const secondQuota = await second.memoryOrganizer.readQuota({ workspacePath });
    const firstProjectUsed = firstQuota.rows.find((row) => row.workspacePath === workspacePath)!.used;

    const created = await first.memoryMutation.create(createMemoryCreateInput(
      workspacePath,
      firstPage.catalogRevision,
      {
        slug: 'composed-memory-mutation',
        scope: 'project',
        type: 'project',
        description: 'Created through the composed mutation service.',
        body: 'The composed browser must observe this canonical entry.',
        confidence: 'low',
        sourceQuote: null,
        reasoning: null,
        aliases: [],
        relations: [],
      },
    ));

    await expect(first.memoryBrowser.read(createMemoryReadInput(
      workspacePath,
      created.memory.id,
    ))).resolves.toMatchObject({ slug: 'composed-memory-mutation' });
    await expect(first.memoryBrowser.browse(createMemoryBrowseInput(workspacePath))).resolves.toMatchObject({
      total: firstPage.total + 1,
      catalogRevision: firstPage.catalogRevision + 1,
    });
    await expect(first.memoryOrganizer.readQuota({ workspacePath })).resolves.toMatchObject({
      catalogRevision: firstPage.catalogRevision + 1,
      rows: expect.arrayContaining([
        expect.objectContaining({ workspacePath, used: firstProjectUsed + 1 }),
      ]),
    });
    await expect(second.memoryOrganizer.readQuota({ workspacePath })).resolves.toEqual(secondQuota);

    await first.memoryOrganizer.clearMemory({ expectedCatalogRevision: created.catalogRevision });
    await expect(first.memoryBrowser.browse(createMemoryBrowseInput(workspacePath))).resolves.toMatchObject({
      total: 0,
      catalogRevision: firstPage.catalogRevision + 2,
    });
    expect((await first.memoryOrganizer.readQuota({ workspacePath })).rows.every((row) => row.used === 0))
      .toBe(true);
    await expect(second.memoryBrowser.browse(createMemoryBrowseInput(workspacePath))).resolves.toMatchObject({
      total: firstPage.total,
      catalogRevision: firstPage.catalogRevision,
    });
  });

  it('shares a current Hub read with MCP Servers while isolating every composition', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const config = {
      dataSource: 'mock' as const,
      features: { health: 'mock' as const, workspace: 'mock' as const, pipeline: 'mock' as const, conversationCatalog: 'mock' as const, chatTranscript: 'mock' as const, historySearch: 'mock' as const, providerModelSettings: 'mock' as const, agentCatalog: 'mock' as const, delegation: 'mock' as const, skillLibrary: 'mock' as const, memoryBrowser: 'mock' as const, memoryMutation: 'mock' as const, memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock' as const,
    };
    const first = createAppServices(config, runtime);
    const second = createAppServices(config, runtime);

    expect(first.mcpHub).not.toBe(second.mcpHub);
    expect(first.mcpServer).not.toBe(second.mcpServer);
    await first.mcpHub.install({
      action: 'install',
      entryId: 'repo-navigator',
      expectedRevision: 1,
    });

    await expect(first.mcpHub.browse({ query: '', categoryId: null })).resolves.toMatchObject({
      revision: 2,
      entries: expect.arrayContaining([
        expect.objectContaining({ id: 'repo-navigator', installationStatus: 'installed' }),
      ]),
    });
    await expect(second.mcpHub.browse({ query: '', categoryId: null })).resolves.toMatchObject({
      revision: 1,
      entries: expect.arrayContaining([
        expect.objectContaining({ id: 'repo-navigator', installationStatus: 'available' }),
      ]),
    });
    await expect(first.mcpServer.load()).resolves.toMatchObject({
      installedSources: expect.arrayContaining([
        expect.objectContaining({ id: 'repo-navigator' }),
      ]),
    });
    const secondServerSnapshot = await second.mcpServer.load();
    expect(secondServerSnapshot.installedSources.some((source) => source.id === 'repo-navigator')).toBe(false);
  });

  it('creates one fresh application-scoped Skill library per composition', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const config = {
      dataSource: 'mock' as const,
      features: { health: 'mock' as const, workspace: 'mock' as const, pipeline: 'mock' as const, conversationCatalog: 'mock' as const, chatTranscript: 'mock' as const, historySearch: 'mock' as const, providerModelSettings: 'mock' as const, agentCatalog: 'mock' as const, delegation: 'mock' as const, skillLibrary: 'mock' as const, memoryBrowser: 'mock' as const, memoryMutation: 'mock' as const, memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock' as const,
    };
    const first = createAppServices(config, runtime);
    const second = createAppServices(config, runtime);
    expect(first.skillLibrary).not.toBe(second.skillLibrary);
    await first.skillLibrary.setEnablement({
      action: 'enable',
      skillId: 'release-notes',
      expectedSkillRevision: 1,
    });
    const firstSnapshot = await first.skillLibrary.load();
    const secondSnapshot = await second.skillLibrary.load();
    expect(firstSnapshot.skills.find((skill) => skill.id === 'release-notes')).toMatchObject({
      enabled: true,
      revision: 2,
    });
    expect(secondSnapshot.skills.find((skill) => skill.id === 'release-notes')).toMatchObject({
      enabled: false,
      revision: 1,
    });
  });

  it('shares one canonical Skill store with ClawHub while the Skill route stays Mock', async () => {
    vi.stubGlobal('isTauri', true);
    const configs = [
      {
        dataSource: 'mock' as const,
        features: { health: 'mock' as const, workspace: 'mock' as const, pipeline: 'mock' as const, conversationCatalog: 'mock' as const, chatTranscript: 'mock' as const, historySearch: 'mock' as const, providerModelSettings: 'mock' as const, agentCatalog: 'mock' as const, delegation: 'mock' as const, skillLibrary: 'mock' as const, memoryBrowser: 'mock' as const, memoryMutation: 'mock' as const, memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
        platform: 'mock' as const,
      },
      {
        dataSource: 'tauri' as const,
        features: { health: 'tauri' as const, workspace: 'tauri' as const, pipeline: 'tauri' as const, conversationCatalog: 'tauri' as const, chatTranscript: 'tauri' as const, historySearch: 'tauri' as const, providerModelSettings: 'tauri' as const, agentCatalog: 'tauri' as const, delegation: 'tauri' as const, skillLibrary: 'mock' as const, memoryBrowser: 'mock' as const, memoryMutation: 'mock' as const, memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
        platform: 'tauri' as const,
      },
      {
        dataSource: 'tauri' as const,
        features: { health: 'mock' as const, workspace: 'tauri' as const, pipeline: 'mock' as const, conversationCatalog: 'mock' as const, chatTranscript: 'mock' as const, historySearch: 'mock' as const, providerModelSettings: 'mock' as const, agentCatalog: 'mock' as const, delegation: 'mock' as const, skillLibrary: 'mock' as const, memoryBrowser: 'mock' as const, memoryMutation: 'mock' as const, memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
        platform: 'mock' as const,
      },
    ];

    for (const config of configs) {
      const runtime = new ScenarioRuntime();
      vi.spyOn(runtime, 'delay').mockResolvedValue();
      const services = createAppServices(config, runtime);
      const browse = await services.clawHub.browse({ query: 'context lens', sort: 'relevance' });
      const entry = browse.entries[0];
      if (!entry) throw new Error('Expected Context Lens fixture');
      await services.clawHub.mutate(createClawHubMutationInput(
        'install',
        entry.id,
        entry.latestVersion,
        'backup',
        browse.catalogRevision,
        browse.libraryCatalogRevision,
        entry.installedSkillId,
        entry.installedSkillRevision,
      ));
      await expect(services.skillLibrary.load()).resolves.toMatchObject({
        catalogRevision: 2,
        skills: expect.arrayContaining([
          expect.objectContaining({ name: 'Context Lens', source: 'clawhub', enabled: false }),
        ]),
      });
    }

    const first = createAppServices(configs[0]);
    const second = createAppServices(configs[0]);
    expect(first.clawHub).not.toBe(second.clawHub);
    const firstBrowse = await first.clawHub.browse({ query: 'context lens', sort: 'relevance' });
    const firstEntry = firstBrowse.entries[0];
    if (!firstEntry) throw new Error('Expected Context Lens fixture');
    await first.clawHub.mutate(createClawHubMutationInput(
      'install',
      firstEntry.id,
      firstEntry.latestVersion,
      'backup',
      firstBrowse.catalogRevision,
      firstBrowse.libraryCatalogRevision,
      null,
      null,
    ));
    await expect(second.clawHub.browse({ query: 'context lens', sort: 'relevance' })).resolves.toMatchObject({
      libraryCatalogRevision: 1,
      entries: [expect.objectContaining({ installStatus: 'not-installed' })],
    });
  });

  it('keeps ClawHub and Stage Workflow on the Mock Skill store when the Skill route is real', async () => {
    vi.stubGlobal('isTauri', true);
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const services = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'tauri',
    }, runtime);

    expect(services.skillLibrary).toBeInstanceOf(TauriSkillLibraryService);
    expect(services.skillLibrary).not.toBeInstanceOf(MockSkillLibraryService);
    expect(services.clawHub).toBeInstanceOf(MockClawHubService);
    expect(services.stageWorkflow).toBeInstanceOf(MockStageWorkflowService);
    expect(services.skillLibrary.getCapabilities()).toMatchObject({
      adapter: 'tauri',
      stageBinding: 'unavailable',
    });

    const browse = await services.clawHub.browse({ query: 'context lens', sort: 'relevance' });
    const entry = browse.entries[0];
    if (!entry) throw new Error('Expected Context Lens fixture');
    await services.clawHub.mutate(createClawHubMutationInput(
      'install',
      entry.id,
      entry.latestVersion,
      'backup',
      browse.catalogRevision,
      browse.libraryCatalogRevision,
      entry.installedSkillId,
      entry.installedSkillRevision,
    ));

    // ClawHub still mutates its private Mock store; the real catalog is never hydrated from it.
    await expect(services.clawHub.browse({ query: 'context lens', sort: 'relevance' })).resolves.toMatchObject({
      libraryCatalogRevision: 2,
      entries: [expect.objectContaining({ installStatus: 'installed' })],
    });
    await expect(services.stageWorkflow.loadWorkflow({ workspacePath: '/mock/workspace' })).resolves.toMatchObject({
      availableSkills: expect.arrayContaining([expect.objectContaining({ name: 'Context Lens' })]),
    });
  });

  it('shares one canonical Terminal/Jobs store while keeping their revisions independent', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    }, runtime);
    const terminalBefore = await services.terminal.loadSessions({ workspacePath: '/workspace' });
    const jobsBefore = await services.backgroundJobs.loadJobs({ workspacePath: '/workspace' });
    const terminalAfter = await services.terminal.createSession({
      action: 'create-session',
      workspacePath: '/workspace',
      expectedRevision: terminalBefore.revision,
    });
    expect(await services.backgroundJobs.loadJobs({ workspacePath: '/workspace' })).toEqual(jobsBefore);
    const jobsAfter = await services.backgroundJobs.startJob({
      action: 'start-job',
      workspacePath: '/workspace',
      expectedRevision: jobsBefore.revision,
      command: 'status',
    });
    expect(await services.terminal.loadSessions({ workspacePath: '/workspace' })).toEqual(terminalAfter);
    expect(jobsAfter.revision).toBe(jobsBefore.revision + 1);
  });

  it('shares one canonical message source across composer, transcript, search, and locator', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: {
        health: 'mock',
        workspace: 'mock',
        pipeline: 'mock',
        conversationCatalog: 'mock',
        chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const,
      },
      platform: 'mock',
    });
    const workspacePath = '/mock/workspace';
    const conversationId = 'conversation-architecture';

    const adapterBaseline = await services.historySearch.search(historySearchInput(workspacePath, 'adapter'));
    expect(adapterBaseline.total).toBe(6);

    const configuration = await services.chatComposer.loadConfiguration(chatComposerScopeInput(
      workspacePath,
      conversationId,
    ));
    const sent = await services.chatComposer.sendMessage(sendChatMessageInput(
      workspacePath,
      conversationId,
      'C04 canonical shared message',
      configuration.defaultContext,
    ));
    const streamed = await services.chatStreaming.startResponse(startChatResponseInput(
      workspacePath,
      conversationId,
      sent.message.id,
      sent.acceptedContext.modelId,
      sent.acceptedContext.modeId,
    ), () => {});

    const transcript = await services.chatTranscript.listMessages(chatTranscriptInput(
      workspacePath,
      conversationId,
    ));
    expect(transcript.items.at(-2)).toEqual(sent.message);
    expect(transcript.items.at(-1)).toEqual(streamed.message);

    const search = await services.historySearch.search(historySearchInput(workspacePath, 'canonical shared'));
    expect(search.items).toHaveLength(1);
    expect(search.items[0].messageId).toBe(sent.message.id);
    const segment = await services.historySearch.loadSegment(loadHistorySegmentInput(
      workspacePath,
      search.items[0].locator,
    ));
    expect(segment.targetMessageId).toBe(sent.message.id);
    expect(segment.messages.some((message) => message.id === sent.message.id)).toBe(true);
  });

  it('shares one current Provider model catalog across settings, composer, queue, and streaming', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: {
        health: 'mock',
        workspace: 'mock',
        pipeline: 'mock',
        conversationCatalog: 'mock',
        chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const,
      },
      platform: 'mock',
    });
    const workspacePath = '/mock/workspace';
    const conversationId = 'conversation-architecture';

    let settings = await services.providerModelSettings.loadSettings();
    settings = await services.providerModelSettings.mutateSettings({
      action: 'create-provider',
      expectedRevision: settings.revision,
      provider: {
        id: 'team-provider',
        displayName: 'Team Provider',
        baseUrl: 'https://team.example.test/v1',
        protocol: 'openai-completions',
        enabled: true,
      },
    });
    settings = await services.providerModelSettings.mutateSettings({
      action: 'upsert-model',
      expectedRevision: settings.revision,
      providerId: 'team-provider',
      model: {
        id: 'team-model',
        label: 'Team Model',
        description: 'Shared catalog model',
        enabled: true,
      },
    });
    await services.providerModelSettings.mutateSettings({
      action: 'set-default-model',
      expectedRevision: settings.revision,
      modelId: 'team-model',
    });

    const configuration = await services.chatComposer.loadConfiguration(chatComposerScopeInput(
      workspacePath,
      conversationId,
    ));
    expect(configuration.defaultContext.modelId).toBe('team-model');
    expect(configuration.models.some((model) => model.id === 'team-model')).toBe(true);

    const sent = await services.chatComposer.sendMessage(sendChatMessageInput(
      workspacePath,
      conversationId,
      'Shared settings model',
      configuration.defaultContext,
    ));
    const queued = await services.chatTurnQueue.enqueue(sendChatMessageInput(
      workspacePath,
      conversationId,
      'Queued with shared settings model',
      configuration.defaultContext,
    ));
    expect(queued.item.context.modelId).toBe('team-model');

    const streamed = await services.chatStreaming.startResponse(startChatResponseInput(
      workspacePath,
      conversationId,
      sent.message.id,
      sent.acceptedContext.modelId,
      sent.acceptedContext.modeId,
    ), () => {});
    expect(streamed.message.assistant?.modelId).toBe('team-model');
  });

  it('shares the current Provider model catalog with Agent preferences and delegation', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: {
        health: 'mock',
        workspace: 'mock',
        pipeline: 'mock',
        conversationCatalog: 'mock',
        chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const,
      },
      platform: 'mock',
    });

    let agents = await services.agentCatalog.loadCatalog();
    expect(agents.templates.find((template) => template.id === 'implementation-specialist')).toMatchObject({
      preferredModelId: 'gpt-5-codex',
      effectiveModelId: 'gpt-5-codex',
      modelBindingStatus: 'available',
    });

    let providers = await services.providerModelSettings.loadSettings();
    const gptModel = providers.providers
      .find((provider) => provider.id === 'openai')
      ?.models.find((model) => model.id === 'gpt-5-codex');
    providers = await services.providerModelSettings.mutateSettings({
      action: 'upsert-model',
      expectedRevision: providers.revision,
      providerId: 'openai',
      model: { ...gptModel!, enabled: false },
    });
    agents = await services.agentCatalog.loadCatalog();
    expect(agents).toMatchObject({ revision: 1, modelCatalogRevision: providers.revision });
    expect(agents.templates.find((template) => template.id === 'implementation-specialist')).toMatchObject({
      preferredModelId: 'gpt-5-codex',
      effectiveModelId: providers.defaultModelId,
      modelBindingStatus: 'fallback',
    });
    const receipt = await services.delegation.testDelegation({
      expectedRevision: agents.revision,
      expectedModelCatalogRevision: agents.modelCatalogRevision,
      routeId: 'route-implementation',
      taskSummary: 'Verify the shared Model fallback.',
    });
    expect(receipt).toMatchObject({
      executionOccurred: false,
      effectiveTargetModel: { id: providers.defaultModelId },
    });

    providers = await services.providerModelSettings.mutateSettings({
      action: 'upsert-model',
      expectedRevision: providers.revision,
      providerId: 'openai',
      model: { ...gptModel!, enabled: true },
    });
    agents = await services.agentCatalog.loadCatalog();
    expect(agents.templates.find((template) => template.id === 'implementation-specialist')).toMatchObject({
      effectiveModelId: 'gpt-5-codex',
      modelBindingStatus: 'available',
    });
  });

  it('shares the current Provider model catalog with workspace Stage workflows', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: {
        health: 'mock',
        workspace: 'mock',
        pipeline: 'mock',
        conversationCatalog: 'mock',
        chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const,
      },
      platform: 'mock',
    });
    const workspacePath = '/mock/workspace';

    let workflow = await services.stageWorkflow.loadWorkflow({ workspacePath });
    expect(workflow.stages.find((stage) => stage.id === 'research')).toMatchObject({
      preferredModelId: 'gemini-pro',
      effectiveModelId: 'gemini-pro',
      modelBindingStatus: 'available',
    });

    let providers = await services.providerModelSettings.loadSettings();
    const geminiModel = providers.providers
      .find((provider) => provider.id === 'google')
      ?.models.find((model) => model.id === 'gemini-pro');
    providers = await services.providerModelSettings.mutateSettings({
      action: 'upsert-model',
      expectedRevision: providers.revision,
      providerId: 'google',
      model: { ...geminiModel!, enabled: false },
    });
    workflow = await services.stageWorkflow.loadWorkflow({ workspacePath });
    expect(workflow).toMatchObject({ revision: 1, modelCatalogRevision: providers.revision });
    expect(workflow.stages.find((stage) => stage.id === 'research')).toMatchObject({
      preferredModelId: 'gemini-pro',
      effectiveModelId: providers.defaultModelId,
      modelBindingStatus: 'fallback',
    });

    providers = await services.providerModelSettings.mutateSettings({
      action: 'upsert-model',
      expectedRevision: providers.revision,
      providerId: 'google',
      model: { ...geminiModel!, enabled: true },
    });
    workflow = await services.stageWorkflow.loadWorkflow({ workspacePath });
    expect(workflow).toMatchObject({ revision: 1, modelCatalogRevision: providers.revision });
    expect(workflow.stages.find((stage) => stage.id === 'research')).toMatchObject({
      effectiveModelId: 'gemini-pro',
      modelBindingStatus: 'available',
    });
  });

  it('shares canonical Agent and Stage identities with A07 without mutating A05 or A06', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: {
        health: 'mock',
        workspace: 'mock',
        pipeline: 'mock',
        conversationCatalog: 'mock',
        chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const,
      },
      platform: 'mock',
    });
    const workspacePath = '/mock/workspace';
    expect(services.messageBus).toBe(services.executionPolicy);
    expect(services.todo).toBe(services.executionPolicy);

    const initialPolicy = await services.executionPolicy.loadPolicy({ workspacePath });
    let stages = await services.stageWorkflow.loadWorkflow({ workspacePath });
    stages = await services.stageWorkflow.mutateWorkflow({
      action: 'update-stage',
      workspacePath,
      expectedRevision: stages.revision,
      expectedModelCatalogRevision: stages.modelCatalogRevision,
      expectedSkillCatalogRevision: stages.skillCatalogRevision,
      stageId: 'coding',
      label: 'Implementation',
      description: 'Implement the approved scope and its focused tests.',
      preferredModelId: 'gpt-5-codex',
      skillIds: [],
    });
    const projectedPolicy = await services.executionPolicy.loadPolicy({ workspacePath });
    expect(projectedPolicy.revision).toBe(initialPolicy.revision);
    expect(projectedPolicy.stageWorkflowRevision).toBe(stages.revision);
    expect(projectedPolicy.stages.find((stage) => stage.stageId === 'coding')?.stageLabel).toBe(
      'Implementation',
    );

    const initialMessages = await services.messageBus.loadMessages({ workspacePath });
    let agents = await services.agentCatalog.loadCatalog();
    agents = await services.agentCatalog.mutateCatalog({
      action: 'update-template',
      expectedRevision: agents.revision,
      expectedModelCatalogRevision: agents.modelCatalogRevision,
      templateId: 'research-specialist',
      displayName: 'Research Lead',
      role: 'Collects source-backed technical evidence',
      description: 'A read-only Mock specialist for focused investigation.',
      instructions: 'Return concise findings with precise source locations and separate facts from inferences.',
      preferredModelId: 'gemini-pro',
    });
    const projectedMessages = await services.messageBus.loadMessages({ workspacePath });
    expect(projectedMessages.revision).toBe(initialMessages.revision);
    expect(projectedMessages.agentCatalogRevision).toBe(agents.revision);
    expect(projectedMessages.participants.find(
      (participant) => participant.id === 'research-specialist',
    )?.displayName).toBe('Research Lead');
    expect(projectedMessages.messages[0].target.displayName).toBe('Research Specialist');

    const stableStages = await services.stageWorkflow.loadWorkflow({ workspacePath });
    const stableAgents = await services.agentCatalog.loadCatalog();
    await services.executionPolicy.updateStagePolicy({
      workspacePath,
      expectedRevision: projectedPolicy.revision,
      expectedStageWorkflowRevision: projectedPolicy.stageWorkflowRevision,
      stageId: 'coding',
      mode: 'worktree',
      applyPolicy: 'auto',
      allowedOutputPaths: ['src/**'],
    });
    await services.messageBus.sendMessage({
      workspacePath,
      expectedRevision: projectedMessages.revision,
      expectedAgentCatalogRevision: projectedMessages.agentCatalogRevision,
      sourceAgentId: 'orchestrator-main',
      targetAgentId: 'research-specialist',
      body: 'Record one simulated handoff.',
    });
    const todos = await services.todo.loadTodos({ workspacePath });
    await services.todo.mutateTodo({
      action: 'create-todo',
      workspacePath,
      expectedRevision: todos.revision,
      title: 'Verify A07 isolation',
      description: '',
    });
    expect(await services.stageWorkflow.loadWorkflow({ workspacePath })).toEqual(stableStages);
    expect(await services.agentCatalog.loadCatalog()).toEqual(stableAgents);
  });

  it('shares one canonical workspace file store across tree and document services', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: {
        health: 'mock',
        workspace: 'mock',
        pipeline: 'mock',
        conversationCatalog: 'mock',
        chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const,
      },
      platform: 'mock',
    });
    const workspacePath = '/mock/workspace';
    const nodeId = 'file-root-readme';
    const originalPath = '/mock/workspace/README.md';
    const document = await services.workspaceDocument.load({ workspacePath, nodeId, path: originalPath });
    const saved = await services.workspaceDocument.save({
      workspacePath,
      nodeId,
      path: originalPath,
      baseRevision: document.revision,
      content: '# Shared canonical save',
    });
    expect((await services.fileTree.load({ workspacePath })).revision).toBe(saved.snapshot.revision);

    const renamed = await services.fileTree.rename({
      workspacePath,
      path: originalPath,
      name: 'GUIDE.md',
    });
    const nextPath = renamed.selectedPath;
    await expect(services.workspaceDocument.load({ workspacePath, nodeId, path: nextPath })).resolves.toMatchObject({
      nodeId,
      path: nextPath,
      name: 'GUIDE.md',
      content: '# Shared canonical save',
    });
  });

  it('projects tree and saved-document mutations through the shared Git services', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: {
        health: 'mock',
        workspace: 'mock',
        pipeline: 'mock',
        conversationCatalog: 'mock',
        chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const,
      },
      platform: 'mock',
    });
    const workspacePath = '/mock/workspace';
    const before = await services.scm.load(scmScopeInput(workspacePath));
    const created = await services.fileTree.create({
      workspacePath,
      parentPath: workspacePath,
      kind: 'file',
      name: 'runtime-review.md',
    });
    const node = findFileTreeNode(created.snapshot.root, created.selectedPath);
    expect(node).toMatchObject({ kind: 'file' });

    const document = await services.workspaceDocument.load({
      workspacePath,
      nodeId: node!.id,
      path: node!.path,
    });
    await services.workspaceDocument.save({
      workspacePath,
      nodeId: node!.id,
      path: node!.path,
      baseRevision: document.revision,
      content: '# Runtime review\n',
    });

    const after = await services.scm.load(scmScopeInput(workspacePath));
    expect(after.generation).toBeGreaterThan(before.generation);
    const change = after.changes.find((candidate) => (
      candidate.nodeId === node!.id && candidate.area === 'untracked'
    ));
    expect(change).toMatchObject({
      status: 'untracked',
      path: 'runtime-review.md',
    });

    const diff = await services.gitReview.diff(gitDiffInput(
      workspacePath,
      after.inspectedBranch!,
      'working-tree',
      String(after.generation),
      change!.id,
    ));
    expect(diff).toMatchObject({
      changeId: change!.id,
      status: 'untracked',
      path: 'runtime-review.md',
    });
    expect(diff.additions).toBeGreaterThan(0);
  });

  it('coexists the four real provider/agent/delegation/skill Tauri routes without leaking Mock store state', async () => {
    vi.stubGlobal('isTauri', true);
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const services = createAppServices({
      dataSource: 'tauri',
      features: { health: 'tauri', workspace: 'tauri', pipeline: 'tauri', conversationCatalog: 'tauri', chatTranscript: 'tauri', historySearch: 'tauri', providerModelSettings: 'tauri', agentCatalog: 'tauri', delegation: 'tauri', skillLibrary: 'tauri', memoryBrowser: 'tauri', memoryMutation: 'tauri', memoryOrganizer: 'tauri' as const, cronTasks: 'tauri' as const, cronRuns: 'tauri' as const, fileTree: 'tauri' as const, workspaceDocument: 'tauri' as const, scm: 'tauri' as const, chatComposer: 'tauri' as const, chatTurnQueue: 'tauri' as const, chatStreaming: 'tauri' as const, chatContext: 'tauri' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'tauri' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'tauri',
    }, runtime);

    // Each Tauri route instantiates its own adapter; none is a Mock hybrid.
    expect(services.providerModelSettings).toBeInstanceOf(TauriProviderModelSettingsService);
    expect(services.agentCatalog).toBeInstanceOf(TauriAgentCatalogService);
    expect(services.delegation).toBeInstanceOf(TauriDelegationService);
    expect(services.delegation).not.toBe(services.agentCatalog);
    expect(services.skillLibrary).toBeInstanceOf(TauriSkillLibraryService);

    // The real Skill route advertises filesystem authoring but no stage binding;
    // the Mock Stage/ClawHub stores are never hydrated into it.
    expect(services.skillLibrary.getCapabilities()).toMatchObject({
      adapter: 'tauri',
      authoring: 'filesystem',
      validation: 'filesystem',
      packaging: 'filesystem-artifact',
      stageBinding: 'unavailable',
    });
    expect(services.stageWorkflow).toBeInstanceOf(MockStageWorkflowService);
    expect(services.clawHub).toBeInstanceOf(TauriClawHubService);
  });

  it('records Mock Pipeline Apply without changing Files, documents, Git, or review state', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: {
        health: 'mock',
        workspace: 'mock',
        pipeline: 'mock',
        conversationCatalog: 'mock',
        chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const,
      },
      platform: 'mock',
    });
    const workspacePath = '/mock/workspace';
    const pipelineId = 'pipeline-mock-review';
    const documentInput = {
      workspacePath,
      nodeId: 'file-root-readme',
      path: '/mock/workspace/README.md',
    };

    const beforeTree = await services.fileTree.load({ workspacePath });
    const beforeDocument = await services.workspaceDocument.load(documentInput);
    const beforeRepository = await services.scm.load(scmScopeInput(workspacePath));
    expect(beforeRepository.inspectedBranch).not.toBeNull();
    const reviewInput = gitReviewScopeInput(
      workspacePath,
      beforeRepository.inspectedBranch!,
      'working-tree',
      String(beforeRepository.generation),
    );
    const beforeReview = await services.gitReview.review(reviewInput);
    const firstChange = beforeRepository.changes[0] ?? null;
    const beforeDiff = firstChange
      ? await services.gitReview.diff(gitDiffInput(
          workspacePath,
          beforeRepository.inspectedBranch!,
          'working-tree',
          String(beforeRepository.generation),
          firstChange.id,
        ))
      : null;

    const initialLifecycle = await services.pipeline.queryLifecycle(
      pipelineLifecycleScopeInput(workspacePath, pipelineId),
    );
    const completed = await services.pipeline.mutateLifecycle(pipelineLifecycleMutationInput(
      workspacePath,
      pipelineId,
      initialLifecycle.revision,
      'complete-stage',
    ));
    const applied = await services.pipeline.mutateLifecycle(pipelineLifecycleMutationInput(
      workspacePath,
      pipelineId,
      completed.lifecycle.revision,
      'apply-result',
    ));

    expect(applied.lifecycle.phase).toBe('applied');
    expect(applied.detail.entries.at(-1)).toMatchObject({
      stageId: 'apply',
      outcome: 'completed',
      summary: expect.stringContaining('未写入工作空间、Git 或真实 worktree'),
    });
    expect(await services.fileTree.load({ workspacePath })).toEqual(beforeTree);
    expect(await services.workspaceDocument.load(documentInput)).toEqual(beforeDocument);
    expect(await services.scm.load(scmScopeInput(workspacePath))).toEqual(beforeRepository);
    expect(await services.gitReview.review(reviewInput)).toEqual(beforeReview);
    if (beforeDiff && firstChange) {
      expect(await services.gitReview.diff(gitDiffInput(
        workspacePath,
        beforeRepository.inspectedBranch!,
        'working-tree',
        String(beforeRepository.generation),
        firstChange.id,
      ))).toEqual(beforeDiff);
    }
  });

  it('routes chat, workspace-file, memory, and platform sources independently to Tauri while the others stay Mock', () => {
    vi.stubGlobal('isTauri', true);

    const chatComposerOnly = createAppServices({
      dataSource: 'mock',
      features: mockFeatures({ chatComposer: 'tauri' }),
      platform: 'mock',
    });
    expect(chatComposerOnly.chatComposer).toBeInstanceOf(TauriChatComposerService);
    expect(chatComposerOnly.chatStreaming).toBeInstanceOf(MockChatStreamingService);
    expect(chatComposerOnly.chatToolApproval).toBe(chatComposerOnly.chatStreaming);
    expect(chatComposerOnly.chatTurnQueue).toBeInstanceOf(MockChatTurnQueueService);
    expect(chatComposerOnly.chatContext).toBeInstanceOf(MockChatContextService);

    const chatTurnQueueOnly = createAppServices({
      dataSource: 'mock',
      features: mockFeatures({ chatTurnQueue: 'tauri' }),
      platform: 'mock',
    });
    expect(chatTurnQueueOnly.chatTurnQueue).toBeInstanceOf(TauriChatTurnQueueService);
    expect(chatTurnQueueOnly.chatContext).toBeInstanceOf(MockChatContextService);
    expect(chatTurnQueueOnly.chatComposer).toBeInstanceOf(MockChatComposerService);

    const chatStreamingOnly = createAppServices({
      dataSource: 'mock',
      features: mockFeatures({ chatStreaming: 'tauri' }),
      platform: 'mock',
    });
    expect(chatStreamingOnly.chatStreaming).toBeInstanceOf(TauriChatStreamingService);
    expect(chatStreamingOnly.chatToolApproval).toBeInstanceOf(TauriChatToolApprovalService);
    expect(chatStreamingOnly.chatComposer).toBeInstanceOf(MockChatComposerService);

    const chatContextOnly = createAppServices({
      dataSource: 'mock',
      features: mockFeatures({ chatContext: 'tauri' }),
      platform: 'mock',
    });
    expect(chatContextOnly.chatContext).toBeInstanceOf(TauriChatContextService);
    expect(chatContextOnly.chatTurnQueue).toBeInstanceOf(MockChatTurnQueueService);
    expect(chatContextOnly.chatComposer).toBeInstanceOf(MockChatComposerService);

    const fileTreeOnly = createAppServices({
      dataSource: 'mock',
      features: mockFeatures({ fileTree: 'tauri' }),
      platform: 'mock',
    });
    expect(fileTreeOnly.fileTree).toBeInstanceOf(TauriFileTreeService);
    expect(fileTreeOnly.workspaceDocument).toBeInstanceOf(MockWorkspaceDocumentService);

    const workspaceDocumentOnly = createAppServices({
      dataSource: 'mock',
      features: mockFeatures({ workspaceDocument: 'tauri' }),
      platform: 'mock',
    });
    expect(workspaceDocumentOnly.workspaceDocument).toBeInstanceOf(TauriWorkspaceDocumentService);
    expect(workspaceDocumentOnly.fileTree).toBeInstanceOf(MockFileTreeService);

    const scmOnly = createAppServices({
      dataSource: 'mock',
      features: mockFeatures({ scm: 'tauri' }),
      platform: 'mock',
    });
    expect(scmOnly.scm).toBeInstanceOf(TauriScmService);
    expect(scmOnly.gitReview).toBeInstanceOf(TauriGitReviewService);
    expect(scmOnly.fileTree).toBeInstanceOf(MockFileTreeService);

    const memoryBrowserOnly = createAppServices({
      dataSource: 'mock',
      features: mockFeatures({ memoryBrowser: 'tauri' }),
      platform: 'mock',
    });
    expect(memoryBrowserOnly.memoryBrowser).toBeInstanceOf(TauriMemoryBrowserService);
    expect(memoryBrowserOnly.memoryMutation).toBeInstanceOf(MockMemoryMutationService);
    expect(memoryBrowserOnly.memoryOrganizer).toBeInstanceOf(MockMemoryOrganizerService);

    const memoryMutationOnly = createAppServices({
      dataSource: 'mock',
      features: mockFeatures({ memoryMutation: 'tauri' }),
      platform: 'mock',
    });
    expect(memoryMutationOnly.memoryMutation).toBeInstanceOf(TauriMemoryMutationService);
    expect(memoryMutationOnly.memoryBrowser).toBeInstanceOf(MockMemoryBrowserService);
    expect(memoryMutationOnly.memoryOrganizer).toBeInstanceOf(MockMemoryOrganizerService);

    const memoryOrganizerOnly = createAppServices({
      dataSource: 'mock',
      features: mockFeatures({ memoryOrganizer: 'tauri' }),
      platform: 'mock',
    });
    expect(memoryOrganizerOnly.memoryOrganizer).toBeInstanceOf(TauriMemoryOrganizerService);
    expect(memoryOrganizerOnly.memoryBrowser).toBeInstanceOf(MockMemoryBrowserService);
    expect(memoryOrganizerOnly.memoryMutation).toBeInstanceOf(MockMemoryMutationService);

    const platformOnly = createAppServices({
      dataSource: 'mock',
      features: mockFeatures(),
      platform: 'tauri',
    });
    expect(platformOnly.platform).toBeInstanceOf(TauriPlatformPort);
    expect(platformOnly.health).toBeInstanceOf(MockHealthService);
  });

  it('rolls back each remaining single feature key to Mock while the others stay Tauri', () => {
    vi.stubGlobal('isTauri', true);

    const chatComposerRolledBack = createAppServices({
      dataSource: 'tauri',
      features: tauriFeatures({ chatComposer: 'mock' }),
      platform: 'tauri',
    });
    expect(chatComposerRolledBack.chatComposer).toBeInstanceOf(MockChatComposerService);
    expect(chatComposerRolledBack.chatStreaming).toBeInstanceOf(TauriChatStreamingService);
    expect(chatComposerRolledBack.chatToolApproval).toBeInstanceOf(TauriChatToolApprovalService);
    expect(chatComposerRolledBack.chatTurnQueue).toBeInstanceOf(TauriChatTurnQueueService);
    expect(chatComposerRolledBack.chatContext).toBeInstanceOf(TauriChatContextService);

    const chatTurnQueueRolledBack = createAppServices({
      dataSource: 'tauri',
      features: tauriFeatures({ chatTurnQueue: 'mock' }),
      platform: 'tauri',
    });
    expect(chatTurnQueueRolledBack.chatTurnQueue).toBeInstanceOf(MockChatTurnQueueService);
    expect(chatTurnQueueRolledBack.chatContext).toBeInstanceOf(TauriChatContextService);
    expect(chatTurnQueueRolledBack.chatComposer).toBeInstanceOf(TauriChatComposerService);

    const chatStreamingRolledBack = createAppServices({
      dataSource: 'tauri',
      features: tauriFeatures({ chatStreaming: 'mock' }),
      platform: 'tauri',
    });
    expect(chatStreamingRolledBack.chatStreaming).toBeInstanceOf(MockChatStreamingService);
    expect(chatStreamingRolledBack.chatToolApproval).toBe(chatStreamingRolledBack.chatStreaming);
    expect(chatStreamingRolledBack.chatComposer).toBeInstanceOf(TauriChatComposerService);

    const chatContextRolledBack = createAppServices({
      dataSource: 'tauri',
      features: tauriFeatures({ chatContext: 'mock' }),
      platform: 'tauri',
    });
    expect(chatContextRolledBack.chatContext).toBeInstanceOf(MockChatContextService);
    expect(chatContextRolledBack.chatTurnQueue).toBeInstanceOf(TauriChatTurnQueueService);
    expect(chatContextRolledBack.chatComposer).toBeInstanceOf(TauriChatComposerService);

    const fileTreeRolledBack = createAppServices({
      dataSource: 'tauri',
      features: tauriFeatures({ fileTree: 'mock' }),
      platform: 'tauri',
    });
    expect(fileTreeRolledBack.fileTree).toBeInstanceOf(MockFileTreeService);
    expect(fileTreeRolledBack.workspaceDocument).toBeInstanceOf(TauriWorkspaceDocumentService);

    const workspaceDocumentRolledBack = createAppServices({
      dataSource: 'tauri',
      features: tauriFeatures({ workspaceDocument: 'mock' }),
      platform: 'tauri',
    });
    expect(workspaceDocumentRolledBack.workspaceDocument).toBeInstanceOf(MockWorkspaceDocumentService);
    expect(workspaceDocumentRolledBack.fileTree).toBeInstanceOf(TauriFileTreeService);

    const scmRolledBack = createAppServices({
      dataSource: 'tauri',
      features: tauriFeatures({ scm: 'mock' }),
      platform: 'tauri',
    });
    expect(scmRolledBack.scm).toBeInstanceOf(MockScmService);
    expect(scmRolledBack.gitReview).toBeInstanceOf(MockGitReviewService);
    expect(scmRolledBack.fileTree).toBeInstanceOf(TauriFileTreeService);

    const memoryBrowserRolledBack = createAppServices({
      dataSource: 'tauri',
      features: tauriFeatures({ memoryBrowser: 'mock' }),
      platform: 'tauri',
    });
    expect(memoryBrowserRolledBack.memoryBrowser).toBeInstanceOf(MockMemoryBrowserService);
    expect(memoryBrowserRolledBack.memoryMutation).toBeInstanceOf(TauriMemoryMutationService);
    expect(memoryBrowserRolledBack.memoryOrganizer).toBeInstanceOf(TauriMemoryOrganizerService);

    const memoryMutationRolledBack = createAppServices({
      dataSource: 'tauri',
      features: tauriFeatures({ memoryMutation: 'mock' }),
      platform: 'tauri',
    });
    expect(memoryMutationRolledBack.memoryMutation).toBeInstanceOf(MockMemoryMutationService);
    expect(memoryMutationRolledBack.memoryBrowser).toBeInstanceOf(TauriMemoryBrowserService);
    expect(memoryMutationRolledBack.memoryOrganizer).toBeInstanceOf(TauriMemoryOrganizerService);

    const memoryOrganizerRolledBack = createAppServices({
      dataSource: 'tauri',
      features: tauriFeatures({ memoryOrganizer: 'mock' }),
      platform: 'tauri',
    });
    expect(memoryOrganizerRolledBack.memoryOrganizer).toBeInstanceOf(MockMemoryOrganizerService);
    expect(memoryOrganizerRolledBack.memoryBrowser).toBeInstanceOf(TauriMemoryBrowserService);
    expect(memoryOrganizerRolledBack.memoryMutation).toBeInstanceOf(TauriMemoryMutationService);
  });
});
