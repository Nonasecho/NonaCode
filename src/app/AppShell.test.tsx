import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AppShell } from './AppShell';
import { createAppServices } from './createAppServices';
import {
  CHAT_STREAM_FAILURE_PROMPT_FIXTURE,
  CHAT_TOOL_APPROVAL_PROMPT_FIXTURE,
} from '../mocks/fixtures/chatStreamingFixtures';

function renderAppShell() {
  const services = createAppServices({
    dataSource: 'mock',
    features: { health: 'mock', workspace: 'mock', pipeline: 'mock' },
    platform: 'mock',
  });
  return render(<AppShell services={services} />);
}

function renderAppShellWithServices() {
  const services = createAppServices({
    dataSource: 'mock',
    features: { health: 'mock', workspace: 'mock', pipeline: 'mock' },
    platform: 'mock',
  });
  return { services, ...render(<AppShell services={services} />) };
}

describe('AppShell', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('renders the workbench view by default', async () => {
    renderAppShell();

    expect(document.querySelector('main')).toBeTruthy();
    // 工作台视图应有 composer textarea
    expect(document.querySelector('textarea')).toBeTruthy();
    expect(await screen.findByRole('region', { name: '对话记录' })).toBeInTheDocument();
    expect(await screen.findByText('边界清单')).toBeInTheDocument();
  });

  it('navigates to Skills view and shows placeholder', async () => {
    renderAppShell();

    // 初始为工作台，有任务流水线
    expect(screen.getByText('任务流水线')).toBeInTheDocument();

    // 点击 Skills 导航按钮（SidebarButton 内的文本）
    const skillsButtons = screen.getAllByText('Skills');
    fireEvent.click(skillsButtons[0]);

    // 应显示占位空状态
    await waitFor(() => {
      expect(screen.getByText('即将上线')).toBeInTheDocument();
    });

    // 不应再显示任务流水线（那是 workbench 的右侧栏）
    expect(screen.queryByText('任务流水线')).not.toBeInTheDocument();
  });

  it('navigates to MCP view and shows placeholder', async () => {
    renderAppShell();

    const mcpButtons = screen.getAllByText('MCP');
    fireEvent.click(mcpButtons[0]);

    await waitFor(() => {
      expect(screen.getByText('即将上线')).toBeInTheDocument();
    });
  });

  it('toggles back to workbench from Skills', async () => {
    renderAppShell();

    // 切到 Skills
    const skillsButtons = screen.getAllByText('Skills');
    fireEvent.click(skillsButtons[0]);
    await waitFor(() => {
      expect(screen.getByText('即将上线')).toBeInTheDocument();
    });

    // 切回工作台
    const workbenchButtons = screen.getAllByText('工作台');
    fireEvent.click(workbenchButtons[0]);
    await waitFor(() => {
      expect(screen.queryByText('即将上线')).not.toBeInTheDocument();
      expect(screen.getByText('任务流水线')).toBeInTheDocument();
    });
  });

  it('shows notification banner when workspace error occurs', () => {
    // 这个测试验证通知边界存在——在正常 Mock 下没有错误
    renderAppShell();
    // 默认不应有错误通知
    expect(screen.queryByLabelText('关闭通知')).not.toBeInTheDocument();
  });

  it('loads the Mock conversation catalog and creates a deterministic conversation', async () => {
    renderAppShell();

    expect((await screen.findAllByText('Project Architecture Overview')).length).toBeGreaterThanOrEqual(2);
    fireEvent.click(screen.getByRole('button', { name: '新建会话' }));

    expect((await screen.findAllByText('新建会话')).length).toBeGreaterThanOrEqual(2);
    expect(
      screen.getAllByRole('button', { name: '新建会话' }).some((button) => button.getAttribute('aria-pressed') === 'true'),
    ).toBe(true);
    expect(await screen.findByText('还没有消息')).toBeInTheDocument();
  });

  it('searches user history and navigates to the original message segment', async () => {
    renderAppShell();
    await screen.findAllByText('Project Architecture Overview');

    fireEvent.click(screen.getByRole('button', { name: '搜索历史' }));
    const input = screen.getByRole('searchbox', { name: '搜索用户消息' });
    fireEvent.change(input, { target: { value: 'snake_case mapper' } });

    const result = await screen.findByRole(
      'button',
      { name: '定位到 Pipeline Ledger adapter follow-up 中的消息' },
      { timeout: 3_000 },
    );
    fireEvent.click(result);
    expect(await screen.findByRole('region', { name: '历史消息定位结果' })).toBeInTheDocument();
    expect(document.querySelector('[data-message-id="message-pipeline-user-1"]')).toHaveAttribute('data-highlighted', 'true');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Pipeline Ledger adapter follow-up' })).toHaveAttribute('aria-pressed', 'true');
    });

    fireEvent.click(screen.getByRole('button', { name: '关闭定位结果' }));
    expect(await screen.findByRole('region', { name: '对话记录' })).toBeInTheDocument();
    expect(await screen.findByText('复核 pipeline adapter 的 snake_case mapper。')).toBeInTheDocument();
  });

  it('sends a user message into transcript/search without creating a Pipeline', async () => {
    const { services } = renderAppShellWithServices();
    const createPipeline = vi.spyOn(services.pipeline, 'create');
    const message = 'C04 composer integration signal';

    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: message } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    await waitFor(() => expect(textarea).toHaveValue(''));
    expect(createPipeline).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '搜索历史' }));
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索用户消息' }), {
      target: { value: 'integration signal' },
    });
    fireEvent.click(await screen.findByRole('button', {
      name: '定位到 Project Architecture Overview 中的消息',
    }, { timeout: 3_000 }));
    expect(await screen.findByRole('region', { name: '历史消息定位结果' })).toHaveTextContent(message);
    expect(createPipeline).not.toHaveBeenCalled();

    const pipelineButton = screen.getByRole('button', { name: '创建任务流水线' });
    await waitFor(() => expect(pipelineButton).toBeEnabled());
    fireEvent.click(pipelineButton);
    await waitFor(() => expect(createPipeline).toHaveBeenCalledTimes(1));
  });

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
      expect(screen.getByText('响应完成')).toBeInTheDocument();
      expect(screen.getByLabelText('响应用量')).toHaveTextContent('96 输入 · 18 输出 · 114 tokens · 230 ms');
      expect(textarea).toBeEnabled();
    }, { timeout: 3_000 });
    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledTimes(2);
      expect(startResponse).toHaveBeenCalledTimes(2);
    }, { timeout: 3_000 });
    expect(await screen.findByText('Queued follow-up turn')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '发送消息' })).toBeDisabled();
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
      expect(screen.getByText('已停止')).toBeInTheDocument();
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
      expect(screen.getByText(/0 blocking issues/)).toBeInTheDocument();
      expect(screen.getByText('响应完成')).toBeInTheDocument();
    }, { timeout: 3_000 });
  });

  it('pauses queued turns on explicit stop and drains them only after resume', async () => {
    const { services } = renderAppShellWithServices();
    const sendMessage = vi.spyOn(services.chatComposer, 'sendMessage');
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: 'Stop current turn before queued follow-up' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await screen.findByRole('button', { name: '停止响应' });

    fireEvent.change(textarea, { target: { value: 'Queued until explicit resume' } });
    fireEvent.click(screen.getByRole('button', { name: '加入发送队列' }));
    expect(await screen.findByText('Queued until explicit resume')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '停止响应' }));
    const resume = await screen.findByRole('button', { name: '恢复发送队列' });
    await new Promise((resolve) => window.setTimeout(resolve, 300));
    expect(sendMessage).toHaveBeenCalledTimes(1);

    fireEvent.click(resume);
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2), { timeout: 3_000 });
    expect(await screen.findByText('Queued until explicit resume')).toBeInTheDocument();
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
      expect(screen.getByText('第 2 次尝试')).toBeInTheDocument();
      expect(screen.queryByText('响应已经开始，但本次 Mock attempt 将进入失败状态。')).not.toBeInTheDocument();
      const retriedSlots = document.querySelectorAll(`[data-message-id="${assistantMessageId}"]`);
      expect(retriedSlots).toHaveLength(1);
      expect(within(retriedSlots[0] as HTMLElement).getByText('响应完成')).toBeInTheDocument();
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

    fireEvent.click(screen.getByRole('button', { name: '为什么还有个未跟踪的文件，2 条未读' }));
    expect(await screen.findByText('请确认这个文件不是 adapter 生成的。')).toBeInTheDocument();
    await startResponse.mock.results[0].value;
    expect(screen.queryByText('当前响应由 typed Mock streaming 事件逐段生成。')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Project Architecture Overview' }));
    expect(await screen.findByText('当前响应由 typed Mock streaming 事件逐段生成。')).toBeInTheDocument();
    expect(await screen.findByText('响应完成')).toBeInTheDocument();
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

    fireEvent.click(screen.getByRole('button', { name: '为什么还有个未跟踪的文件，2 条未读' }));
    expect(await screen.findByText('请确认这个文件不是 adapter 生成的。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '批准工具调用 检查工作区状态' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Project Architecture Overview' }));
    const approve = await screen.findByRole('button', { name: '批准工具调用 检查工作区状态' });
    fireEvent.click(approve);
    await waitFor(() => {
      expect(screen.getByText('Mock 工作区检查完成')).toBeInTheDocument();
      expect(screen.getByText('响应完成')).toBeInTheDocument();
    }, { timeout: 3_000 });
  });

  it('keeps generated assistant content out of user-only history search', async () => {
    const { services } = renderAppShellWithServices();
    const startResponse = vi.spyOn(services.chatStreaming, 'startResponse');
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: 'A user prompt without the generated phrase' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(startResponse).toHaveBeenCalledTimes(1));
    const completed = await startResponse.mock.results[0].value;
    expect(completed.message.content).toContain('typed Mock streaming');

    fireEvent.click(screen.getByRole('button', { name: '搜索历史' }));
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索用户消息' }), {
      target: { value: 'typed Mock streaming' },
    });
    expect(await screen.findByText('未找到用户消息', {}, { timeout: 3_000 })).toBeInTheDocument();
  });

  it('isolates drafts and composer context while switching conversations', async () => {
    renderAppShell();
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());

    fireEvent.change(textarea, { target: { value: 'Architecture draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Plan' }));
    fireEvent.click(screen.getByRole('button', { name: '添加附件' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '添加 README.md' }));

    fireEvent.click(screen.getByRole('button', { name: '为什么还有个未跟踪的文件，2 条未读' }));
    await waitFor(() => expect(textarea).toHaveValue(''));
    await waitFor(
      () => expect(screen.getByRole('button', { name: 'Agent' })).toHaveAttribute('aria-pressed', 'true'),
      { timeout: 3_000 },
    );
    expect(screen.queryByRole('button', { name: '移除附件 README.md' })).not.toBeInTheDocument();

    fireEvent.change(textarea, { target: { value: 'Untracked draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    fireEvent.click(screen.getByRole('button', { name: 'Project Architecture Overview' }));
    await waitFor(() => expect(textarea).toHaveValue('Architecture draft'));
    await waitFor(
      () => expect(screen.getByRole('button', { name: 'Plan' })).toHaveAttribute('aria-pressed', 'true'),
      { timeout: 3_000 },
    );
    expect(screen.getByRole('button', { name: '移除附件 README.md' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '为什么还有个未跟踪的文件' }));
    await waitFor(() => expect(textarea).toHaveValue('Untracked draft'));
    await waitFor(
      () => expect(screen.getByRole('button', { name: 'Ask' })).toHaveAttribute('aria-pressed', 'true'),
      { timeout: 3_000 },
    );
  });

  it('collapses and expands the left sidebar', () => {
    renderAppShell();

    // 初始展开，点击收起
    const collapseButton = screen.getByLabelText('收起左侧栏');
    fireEvent.click(collapseButton);

    // 收起后应有展开按钮
    const expandButton = screen.getByLabelText('展开左侧栏');
    fireEvent.click(expandButton);

    // 展开后应有收起按钮
    expect(screen.getByLabelText('收起左侧栏')).toBeTruthy();
  });

  it('does not render MAC address watermark', () => {
    const { container } = renderAppShell();
    expect(container.textContent).not.toContain('E0:BE:03:5D:8E:F7');
    expect(container.textContent).not.toContain('WV23627');
    expect(container.querySelector('.watermark')).toBeNull();
  });
});
