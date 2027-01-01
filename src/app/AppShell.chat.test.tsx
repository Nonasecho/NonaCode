import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AppShell } from './AppShell';
import { createAppServices } from './createAppServices';
import { CHAT_STREAM_FAILURE_PROMPT_FIXTURE, CHAT_TOOL_APPROVAL_PROMPT_FIXTURE } from '../mocks/fixtures/chatStreamingFixtures';
import { CHAT_CONTEXT_AUTOMATIC_PROMPT_FIXTURE } from '../mocks/fixtures/chatContextFixtures';
import { historySearchInput } from '../domain/historySearch';
import { chatTranscriptInput } from '../domain/chatTranscript';
import type { MockChatTurnQueueService } from '../services/MockChatTurnQueueService';
import { createPendingOnPauseContextService, installAppShellTestEnvironment, renderAppShell, renderAppShellWithServices, ScaledScenarioRuntime } from '../test/appShellTestHarness';

const appShellMermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: appShellMermaidMocks,
}));

describe('AppShell · Chat streaming, compaction and composer', () => {
  installAppShellTestEnvironment(appShellMermaidMocks);

  it('automatically streams an assistant response and drains one queued follow-up in FIFO order', async () => {
    const { services } = renderAppShellWithServices();
    const sendMessage = vi.spyOn(services.chatComposer, 'sendMessage');
    const startResponse = vi.spyOn(services.chatStreaming, 'startResponse');
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());

    fireEvent.change(textarea, { target: { value: 'Start the deterministic assistant response' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    expect(await screen.findByRole('button', { name: '停止响应' })).toBeInTheDocument();
    expect(textarea).toBeEnabled();
    expect(screen.queryByRole('button', { name: '发送消息' })).not.toBeInTheDocument();
    fireEvent.change(textarea, { target: { value: 'Queued follow-up turn' } });
    fireEvent.click(screen.getByRole('button', { name: '加入发送队列' }));
    expect(await screen.findByText('Queued follow-up turn', {}, { timeout: 3_000 })).toBeInTheDocument();
    expect(sendMessage).toHaveBeenCalledTimes(1);

    await waitFor(() => expect(startResponse).toHaveBeenCalledTimes(1));
    const completed = await startResponse.mock.results[0].value;
    expect(completed.message.content).toContain('typed Mock streaming');
    await waitFor(() => {
      expect(screen.queryByLabelText('响应用量')).not.toBeInTheDocument();
      expect(textarea).toBeEnabled();
    }, { timeout: 3_000 });
    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledTimes(2);
      expect(startResponse).toHaveBeenCalledTimes(2);
    }, { timeout: 3_000 });
    expect(await screen.findByText('Queued follow-up turn', {}, { timeout: 3_000 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '发送消息' })).toBeDisabled();
  }, 20_000);

  it('automatically compacts the exact fixture before claiming a queued follow-up and preserves canonical history/search', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    }, new ScaledScenarioRuntime());
    render(<AppShell services={services} />);
    const compact = vi.spyOn(services.chatContext, 'compact');
    const claimNext = vi.spyOn(services.chatTurnQueue, 'claimNext');
    const startResponse = vi.spyOn(services.chatStreaming, 'startResponse');
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());

    fireEvent.change(textarea, { target: { value: CHAT_CONTEXT_AUTOMATIC_PROMPT_FIXTURE } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await screen.findByRole('button', { name: '停止响应' }, { timeout: 3_000 });
    fireEvent.change(textarea, { target: { value: 'Queued after context checkpoint' } });
    fireEvent.click(screen.getByRole('button', { name: '加入发送队列' }));

    await waitFor(() => expect(compact).toHaveBeenCalledTimes(1), { timeout: 3_000 });
    await waitFor(() => expect(claimNext).toHaveBeenCalled(), { timeout: 3_000 });
    expect(compact.mock.invocationCallOrder[0]).toBeLessThan(claimNext.mock.invocationCallOrder[0]);
    await waitFor(() => expect(screen.getByLabelText('Context checkpoint Generation 2')).toBeInTheDocument(), { timeout: 3_000 });

    const transcript = await services.chatTranscript.listMessages(chatTranscriptInput(
      '/mock/workspace',
      'conversation-architecture',
    ));
    expect(transcript.items.some((message) => message.content === CHAT_CONTEXT_AUTOMATIC_PROMPT_FIXTURE)).toBe(true);
    expect(transcript.items.some((message) => message.content === 'Queued after context checkpoint')).toBe(true);
    const search = await services.historySearch.search(historySearchInput(
      '/mock/workspace',
      'context 自动压缩',
    ));
    expect(search.items).toHaveLength(1);
    expect(search.items[0].role).toBe('user');
    await waitFor(() => expect(startResponse).toHaveBeenCalledTimes(2), { timeout: 5_000 });
    await startResponse.mock.results[1].value;
    await waitFor(() => expect(textarea).toBeEnabled(), { timeout: 5_000 });
  }, 15_000);

  it('stores a canonical compaction after scope switch and rehydrates its checkpoint on return', async () => {
    const { services } = renderAppShellWithServices();
    const compact = vi.spyOn(services.chatContext, 'compact');
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: CHAT_CONTEXT_AUTOMATIC_PROMPT_FIXTURE } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(compact).toHaveBeenCalledTimes(1), { timeout: 3_000 });

    fireEvent.click(screen.getByRole('button', { name: '为什么还有个未跟踪的文件' }));
    await compact.mock.results[0].value;
    expect(screen.queryByLabelText('Context checkpoint Generation 2')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Project Architecture Overview' }));
    await waitFor(() => expect(screen.getByLabelText('Context checkpoint Generation 2')).toBeInTheDocument(), { timeout: 3_000 });
  });

  it('stops an active response while preserving partial thinking and exposing retry', async () => {
    const { services } = renderAppShellWithServices();
    const startResponse = vi.spyOn(services.chatStreaming, 'startResponse');
    const listMessages = vi.spyOn(services.chatTranscript, 'listMessages');
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: 'Stop this response after thinking starts' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    expect(await screen.findByText(/我会先检查当前会话目标与约束。/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '停止响应' }));

    const terminal = await startResponse.mock.results[0].value;
    expect(terminal.message).toMatchObject({
      assistant: {
        status: 'stopped',
        thinking: expect.stringContaining('我会先检查当前会话目标与约束。'),
        usage: { inputTokens: 96 },
      },
    });
    expect(terminal.message.assistant?.status).toBe('stopped');
    await waitFor(() => expect(listMessages.mock.calls.length).toBeGreaterThanOrEqual(3));
    await listMessages.mock.results.at(-1)!.value;
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '重试响应' })).toBeEnabled();
      expect(textarea).toBeEnabled();
    }, { timeout: 3_000 });
  });

  it('approves a pending Mock tool call and renders the typed result in the same assistant response', async () => {
    const { services } = renderAppShellWithServices();
    const decideToolCall = vi.spyOn(services.chatToolApproval, 'decideToolCall');
    const startResponse = vi.spyOn(services.chatStreaming, 'startResponse');
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: CHAT_TOOL_APPROVAL_PROMPT_FIXTURE } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    const approve = await screen.findByRole(
      'button',
      { name: '批准工具调用 检查工作区状态' },
      { timeout: 3_000 },
    );
    expect(screen.queryByText('mock-secret')).not.toBeInTheDocument();
    expect(screen.getByText('••••••••')).toBeInTheDocument();
    fireEvent.click(approve);
    await waitFor(() => expect(decideToolCall).toHaveBeenCalledTimes(1));
    const completed = await startResponse.mock.results[0].value;
    expect(completed.message.assistant).toMatchObject({
      status: 'completed',
      toolCalls: [{ status: 'succeeded', result: { kind: 'success' } }],
    });
    await waitFor(() => {
      expect(screen.getByText('Mock 工作区检查完成')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '停止响应' })).not.toBeInTheDocument();
    }, { timeout: 3_000 });
    const expandButton = await screen.findByRole('button', { name: '展开明细' }, { timeout: 3_000 });
    fireEvent.click(expandButton);
    expect(await screen.findByText(/0 blocking issues/)).toBeInTheDocument();
  });

  it('pauses queued turns on explicit stop and drains them only after resume', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    }, new ScaledScenarioRuntime());
    render(<AppShell services={services} />);
    const sendMessage = vi.spyOn(services.chatComposer, 'sendMessage');
    const compact = vi.spyOn(services.chatContext, 'compact');
    const startResponse = vi.spyOn(services.chatStreaming, 'startResponse');
    const pause = vi.spyOn(services.chatTurnQueue, 'pause');
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: CHAT_CONTEXT_AUTOMATIC_PROMPT_FIXTURE } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await screen.findByRole('button', { name: '停止响应' }, { timeout: 3_000 });

    fireEvent.change(textarea, { target: { value: 'Queued until explicit resume' } });
    fireEvent.click(screen.getByRole('button', { name: '加入发送队列' }));
    expect(await screen.findByText('Queued until explicit resume')).toBeInTheDocument();
    const stop = screen.getByRole('button', { name: '停止响应' });
    await waitFor(() => expect(stop).toBeEnabled());
    fireEvent.click(stop);
    await waitFor(() => expect(pause).toHaveBeenCalledTimes(1));
    const resume = await screen.findByRole('button', { name: '恢复发送队列' }, { timeout: 5_000 });
    await new Promise((resolve) => window.setTimeout(resolve, 300));
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(compact).not.toHaveBeenCalled();

    fireEvent.click(resume);
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2), { timeout: 3_000 });
    expect(compact).not.toHaveBeenCalled();
    expect(await screen.findByText('Queued until explicit resume')).toBeInTheDocument();
    await waitFor(() => expect(startResponse).toHaveBeenCalledTimes(2), { timeout: 5_000 });
    await startResponse.mock.results[1].value;
  }, 15_000);

  it('compacts an existing pending context before resume releases the FIFO head', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const contextService = createPendingOnPauseContextService(
      services.chatTurnQueue as MockChatTurnQueueService,
    );
    services.chatContext = contextService;
    const compact = vi.spyOn(contextService, 'compact');
    const claimNext = vi.spyOn(services.chatTurnQueue, 'claimNext');
    const sendMessage = vi.spyOn(services.chatComposer, 'sendMessage');
    render(<AppShell services={services} />);

    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: CHAT_TOOL_APPROVAL_PROMPT_FIXTURE } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await screen.findByRole('button', { name: '停止响应' }, { timeout: 3_000 });
    fireEvent.change(textarea, { target: { value: 'Resume only after compaction' } });
    fireEvent.click(screen.getByRole('button', { name: '加入发送队列' }));
    expect(await screen.findByText('Resume only after compaction')).toBeInTheDocument();
    const stop = screen.getByRole('button', { name: '停止响应' });
    await waitFor(() => expect(stop).toBeEnabled());
    fireEvent.click(stop);

    const resume = await screen.findByRole('button', { name: '恢复发送队列' }, { timeout: 5_000 });
    expect(compact).not.toHaveBeenCalled();
    fireEvent.click(resume);

    await waitFor(() => expect(compact).toHaveBeenCalledTimes(1), { timeout: 3_000 });
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2), { timeout: 3_000 });
    expect(compact.mock.invocationCallOrder[0]).toBeLessThan(claimNext.mock.invocationCallOrder[0]);
  });

  it('retries a failed response in the same transcript slot with a new attempt', async () => {
    const { services } = renderAppShellWithServices();
    const startResponse = vi.spyOn(services.chatStreaming, 'startResponse');
    const retryResponse = vi.spyOn(services.chatStreaming, 'retryResponse');
    const listMessages = vi.spyOn(services.chatTranscript, 'listMessages');
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: CHAT_STREAM_FAILURE_PROMPT_FIXTURE } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(startResponse).toHaveBeenCalledTimes(1));
    const failed = await startResponse.mock.results[0].value;
    expect(failed.message.assistant).toMatchObject({ attempt: 1, status: 'failed' });
    expect(failed.message.content).toContain('响应已经开始，但本次 Mock attempt 将进入失败状态。');
    await waitFor(() => expect(listMessages.mock.calls.length).toBeGreaterThanOrEqual(3));
    await listMessages.mock.results.at(-1)!.value;
    const retryButton = await screen.findByRole('button', { name: '重试响应' }, { timeout: 3_000 });
    const failedArticle = retryButton.closest<HTMLElement>('[data-message-id]');
    expect(failedArticle).not.toBeNull();
    const assistantMessageId = failedArticle!.dataset.messageId;
    expect(assistantMessageId).toBe(failed.message.id);
    fireEvent.click(retryButton);

    await waitFor(() => expect(retryResponse).toHaveBeenCalledTimes(1));
    const completed = await retryResponse.mock.results[0].value;
    expect(completed.message).toMatchObject({
      id: failed.message.id,
      sequence: failed.message.sequence,
      assistant: { attempt: 2, status: 'completed' },
    });
    await waitFor(() => expect(listMessages.mock.calls.length).toBeGreaterThanOrEqual(4));
    await listMessages.mock.results.at(-1)!.value;
    await waitFor(() => {
      expect(screen.getByText('本次 attempt 已完成。')).toBeInTheDocument();
      expect(screen.queryByText('响应已经开始，但本次 Mock attempt 将进入失败状态。')).not.toBeInTheDocument();
      const retriedSlots = document.querySelectorAll(`[data-message-id="${assistantMessageId}"]`);
      expect(retriedSlots).toHaveLength(1);
    }, { timeout: 3_000 });
  });

  it('drops stale streaming UI updates after a conversation switch and reloads canonical state on return', async () => {
    const { services } = renderAppShellWithServices();
    const startResponse = vi.spyOn(services.chatStreaming, 'startResponse');
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: 'Complete in the background scope' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    expect(await screen.findByText(/我会先检查当前会话目标与约束。/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '为什么还有个未跟踪的文件' }));
    expect(await screen.findByText('请确认这个文件不是 adapter 生成的。')).toBeInTheDocument();
    await startResponse.mock.results[0].value;
    expect(screen.queryByText('当前响应由 typed Mock streaming 事件逐段生成。')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Project Architecture Overview' }));
    expect(await screen.findByText('当前响应由 typed Mock streaming 事件逐段生成。')).toBeInTheDocument();
  });

  it('rehydrates a pending tool approval after a conversation switch and follows it to completion', async () => {
    renderAppShell();
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: CHAT_TOOL_APPROVAL_PROMPT_FIXTURE } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    expect(await screen.findByRole(
      'button',
      { name: '批准工具调用 检查工作区状态' },
      { timeout: 3_000 },
    )).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '为什么还有个未跟踪的文件' }));
    expect(await screen.findByText('请确认这个文件不是 adapter 生成的。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '批准工具调用 检查工作区状态' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Project Architecture Overview' }));
    const approve = await screen.findByRole('button', { name: '批准工具调用 检查工作区状态' });
    fireEvent.click(approve);
    await waitFor(() => {
      expect(screen.getByText('Mock 工作区检查完成')).toBeInTheDocument();
    }, { timeout: 3_000 });
  }, 8_000);

  it('isolates drafts and attachments while switching conversations', async () => {
    renderAppShell();
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());

    fireEvent.change(textarea, { target: { value: 'Architecture draft' } });
    fireEvent.click(screen.getByRole('button', { name: '添加附件' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '添加 README.md' }));
    await waitFor(
      () => expect(screen.getByRole('button', { name: '移除附件 README.md' })).toBeInTheDocument(),
      { timeout: 3_000 },
    );

    fireEvent.click(screen.getByRole('button', { name: '为什么还有个未跟踪的文件' }));
    await waitFor(() => expect(textarea).toHaveValue(''));
    await waitFor(
      () => expect(screen.queryByRole('button', { name: '移除附件 README.md' })).not.toBeInTheDocument(),
      { timeout: 3_000 },
    );

    fireEvent.change(textarea, { target: { value: 'Untracked draft' } });

    fireEvent.click(screen.getByRole('button', { name: 'Project Architecture Overview' }));
    await waitFor(() => expect(textarea).toHaveValue('Architecture draft'));
    await waitFor(
      () => expect(screen.getByRole('button', { name: '移除附件 README.md' })).toBeInTheDocument(),
      { timeout: 3_000 },
    );

    fireEvent.click(screen.getByRole('button', { name: '为什么还有个未跟踪的文件' }));
    await waitFor(() => expect(textarea).toHaveValue('Untracked draft'));
  });
});
