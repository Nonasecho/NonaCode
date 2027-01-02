import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AppShell } from './app/AppShell';
import { createAppServices } from './app/createAppServices';

describe('App smoke test', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('renders the workspace shell with mock services', () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });

    render(<AppShell services={services} />);

    // 顶栏已去除重复的品牌标题，侧栏底部显示本地 CLI 工作台状态
    expect(screen.queryByText('NonaCode')).not.toBeInTheDocument();
    expect(screen.getByText('本地 CLI 工作台')).toBeInTheDocument();

    // 默认优先对话主画布，右侧工具栏默认收起并可通过顶栏按需展开
    expect(screen.queryByText('任务流水线')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '展开右侧栏' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新建对话' })).toBeInTheDocument();

    // 验证主容器渲染
    expect(document.querySelector('main')).toBeTruthy();
  });

  it('integrates mock services without Tauri dependencies', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock', historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });

    // 验证服务实例是 Mock 实现
    expect(services.health.constructor.name).toBe('MockHealthService');
    expect(services.workspace.constructor.name).toBe('MockWorkspaceService');
    expect(services.pipeline.constructor.name).toBe('MockPipelineService');
    expect(services.conversationCatalog.constructor.name).toBe('MockConversationCatalogService');
    expect(services.historySearch.constructor.name).toBe('MockHistorySearchService');
    expect(services.chatTranscript.constructor.name).toBe('MockChatTranscriptService');
    expect(services.chatComposer.constructor.name).toBe('MockChatComposerService');
    expect(services.chatStreaming.constructor.name).toBe('MockChatStreamingService');

    render(<AppShell services={services} />);

    // 应用应该成功渲染并通过 Mock 工作空间服务完成异步加载
    expect(document.querySelector('main')).toBeTruthy();
    expect((await screen.findAllByText('Mock Project')).length).toBeGreaterThan(0);
  });
});
