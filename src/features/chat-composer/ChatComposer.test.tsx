import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ChatComposerService } from '../../contracts/ChatComposerService';
import type { ChatStreamingService } from '../../contracts/ChatStreamingService';
import type { ChatTurnQueueService } from '../../contracts/ChatTurnQueueService';
import type {
  ChatComposerConfiguration,
  SendChatMessageInput,
  SendChatMessageResult,
} from '../../domain/chatComposer';
import { ChatComposer } from './ChatComposer';
import { ChatComposerController } from './ChatComposerController';
import { ChatTurnQueueController } from '../chat-queue/ChatTurnQueueController';
import type { ChatTurnQueueEnqueueResult } from '../../domain/chatTurnQueue';

const workspacePath = '/mock/workspace';

function configuration(conversationId: string): ChatComposerConfiguration {
  return {
    workspacePath,
    conversationId,
    models: [
      { id: 'model-claude', providerId: 'anthropic', label: 'Claude Sonnet', description: 'Claude' },
      { id: 'model-codex', providerId: 'openai', label: 'GPT-5 Codex', description: 'Codex' },
    ],
    modes: [
      { id: 'agent', label: 'Agent', description: 'Agent mode' },
      { id: 'plan', label: 'Plan', description: 'Plan mode' },
      { id: 'ask', label: 'Ask', description: 'Ask mode' },
    ],
    workingDirectories: [
      { path: workspacePath, label: 'Workspace root' },
      { path: `${workspacePath}/src`, label: 'src' },
    ],
    attachmentCandidates: [
      attachment('readme', 'README.md', 1_000),
      attachment('package', 'package.json', 2_000),
      attachment('shell', 'AppShell.tsx', 3_000),
      attachment('image', 'history-search.png', 113_198),
      attachment('design', 'architecture.md', 5_000),
      attachment('trace', 'session-trace.json', 26_200_000),
    ],
    defaultContext: {
      workingDirectory: workspacePath,
      modelId: 'model-claude',
      modeId: 'agent',
      attachments: [],
    },
  };
}

function attachment(id: string, name: string, sizeBytes: number) {
  return {
    id,
    name,
    path: `${workspacePath}/${name}`,
    mimeType: 'text/plain',
    sizeBytes,
  };
}

function sendResult(input: SendChatMessageInput): SendChatMessageResult {
  return {
    workspacePath: input.workspacePath,
    conversationId: input.conversationId,
    message: {
      id: 'message-user-1',
      workspacePath: input.workspacePath,
      conversationId: input.conversationId,
      role: 'user',
      content: input.content.trim(),
      createdAt: '2026-07-18T00:00:00.000Z',
      sequence: 1,
    },
    acceptedContext: input.context,
  };
}

function createService(overrides: Partial<ChatComposerService> = {}): ChatComposerService {
  return {
    loadConfiguration: vi.fn(async (input) => configuration(input.conversationId)),
    sendMessage: vi.fn(async (input) => sendResult(input)),
    ...overrides,
  };
}

function ComposerHarness({
  controller,
  conversationId,
  activeWorkspacePath = workspacePath,
  onSent = vi.fn(),
  responseActive = false,
  responseStopping = false,
  canStopResponse = false,
  onStopResponse,
  queueController,
  onQueued,
  configurationVersion = 0,
  runtimeAvailable = true,
}: {
  controller: ChatComposerController;
  conversationId: string | null;
  activeWorkspacePath?: string | null;
  onSent?: (result: SendChatMessageResult) => void;
  responseActive?: boolean;
  responseStopping?: boolean;
  canStopResponse?: boolean;
  onStopResponse?: () => void;
  queueController?: ChatTurnQueueController;
  onQueued?: (result: ChatTurnQueueEnqueueResult) => void;
  configurationVersion?: number;
  runtimeAvailable?: boolean;
}) {
  const [draft, setDraft] = useState('');
  return (
    <ChatComposer
      controller={controller}
      queueController={queueController}
      rightCollapsed
      workspacePath={activeWorkspacePath}
      conversationId={conversationId}
      draft={draft}
      runtimeAvailable={runtimeAvailable}
      disabled={false}
      responseActive={responseActive}
      responseStopping={responseStopping}
      canStopResponse={canStopResponse}
      configurationVersion={configurationVersion}
      onDraftChange={setDraft}
      onSent={onSent}
      onQueued={onQueued}
      onStopResponse={onStopResponse}
    />
  );
}

describe('ChatComposer', () => {
  it('does not load or mutate Mock chat state when the chat runtime is unavailable', () => {
    const service = createService();
    const controller = new ChatComposerController(service);

    render(
      <ComposerHarness
        controller={controller}
        conversationId="conversation-1"
        runtimeAvailable={false}
      />,
    );

    expect(service.loadConfiguration).not.toHaveBeenCalled();
    expect(service.sendMessage).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: '消息内容' })).toBeDisabled();
    expect(screen.getByPlaceholderText('当前后端暂不支持发送消息')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('消息写入服务尚未开放');
  });

  it('shows loading, retries configuration failure, and disables missing scope', async () => {
    const service = createService({
      loadConfiguration: vi.fn()
        .mockRejectedValueOnce(new Error('configuration failed'))
        .mockResolvedValueOnce(configuration('conversation-1')),
    });
    const controller = new ChatComposerController(service);
    const { rerender } = render(
      <ComposerHarness controller={controller} conversationId="conversation-1" />,
    );

    expect(screen.getByText('正在加载上下文')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '重试加载消息编辑器' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '消息内容' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: '重试加载消息编辑器' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息内容' })).toBeEnabled());
    expect(screen.getByRole('button', { name: /选择模型，当前 Claude Sonnet/ })).toBeEnabled();

    rerender(<ComposerHarness controller={controller} conversationId={null} activeWorkspacePath={null} />);
    expect(screen.getByRole('textbox', { name: '消息内容' })).toBeDisabled();
    expect(screen.getByPlaceholderText('请选择可用会话后发送消息')).toBeInTheDocument();
  });

  it('selects typed context, enforces attachment limits, and restores context by scope', async () => {
    const service = createService();
    const controller = new ChatComposerController(service);
    const { rerender } = render(
      <ComposerHarness controller={controller} conversationId="conversation-1" />,
    );
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息内容' })).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: /选择工作目录/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'src' }));
    expect(screen.getByRole('button', { name: /选择工作目录，当前 src/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /选择模型/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: /GPT-5 Codex/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Plan' }));
    expect(screen.getByRole('button', { name: 'Plan' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: '添加附件' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '添加 README.md' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '添加 README.md' }));
    expect(screen.getAllByRole('button', { name: '移除附件 README.md' })).toHaveLength(1);

    fireEvent.click(screen.getByRole('menuitem', { name: '添加 package.json' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '添加 AppShell.tsx' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '添加 history-search.png' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '添加 architecture.md' }));
    expect(screen.getByRole('alert')).toHaveTextContent('最多添加 4 个附件');

    for (const name of ['README.md', 'package.json', 'AppShell.tsx', 'history-search.png']) {
      fireEvent.click(screen.getByRole('button', { name: `移除附件 ${name}` }));
    }
    fireEvent.click(screen.getByRole('menuitem', { name: '添加 history-search.png' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '添加 session-trace.json' }));
    expect(screen.getByRole('alert')).toHaveTextContent('附件总大小不能超过 25 MiB');

    fireEvent.click(screen.getByRole('menuitem', { name: '添加 README.md' }));
    rerender(<ComposerHarness controller={controller} conversationId="conversation-2" />);
    await waitFor(() => expect(screen.getByRole('button', { name: /选择模型，当前 Claude Sonnet/ })).toBeEnabled());
    expect(screen.getByRole('button', { name: 'Agent' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: '移除附件 README.md' })).not.toBeInTheDocument();

    rerender(<ComposerHarness controller={controller} conversationId="conversation-1" />);
    await waitFor(() => expect(screen.getByRole('button', { name: /选择模型，当前 GPT-5 Codex/ })).toBeEnabled());
    expect(screen.getByRole('button', { name: 'Plan' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '移除附件 README.md' })).toBeInTheDocument();
  });

  it('reloads a changed Model catalog without clearing the scoped draft and falls back to the canonical default', async () => {
    let currentConfiguration = configuration('conversation-1');
    const loadConfiguration = vi.fn(async () => currentConfiguration);
    const controller = new ChatComposerController(createService({ loadConfiguration }));
    const { rerender } = render(
      <ComposerHarness controller={controller} conversationId="conversation-1" configurationVersion={1} />,
    );
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());

    fireEvent.change(textarea, { target: { value: 'draft survives catalog refresh' } });
    fireEvent.click(screen.getByRole('button', { name: /选择模型/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: /GPT-5 Codex/ }));
    expect(screen.getByRole('button', { name: /选择模型，当前 GPT-5 Codex/ })).toBeInTheDocument();

    const base = configuration('conversation-1');
    currentConfiguration = {
      ...base,
      models: [base.models[0]],
      defaultContext: { ...base.defaultContext, modelId: base.models[0].id },
    };
    rerender(
      <ComposerHarness controller={controller} conversationId="conversation-1" configurationVersion={2} />,
    );

    await waitFor(() => expect(loadConfiguration).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('button', { name: /选择模型，当前 Claude Sonnet/ })).toBeEnabled();
    expect(textarea).toHaveValue('draft survives catalog refresh');
  });

  it('sends with Enter while preserving Shift+Enter and IME composition', async () => {
    const service = createService();
    const controller = new ChatComposerController(service);
    render(<ComposerHarness controller={controller} conversationId="conversation-1" />);
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());

    fireEvent.change(textarea, { target: { value: 'Enter send' } });
    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter' });
    await waitFor(() => expect(service.sendMessage).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(textarea).toHaveValue(''));

    fireEvent.change(textarea, { target: { value: 'Keep newline' } });
    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter', shiftKey: true });
    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter', isComposing: true });
    expect(service.sendMessage).toHaveBeenCalledTimes(1);
    expect(textarea).toHaveValue('Keep newline');
  });

  it('locks duplicate sends, retains a failed draft/context, and clears only after success', async () => {
    let rejectFirst!: (reason: Error) => void;
    const sendMessage = vi.fn()
      .mockImplementationOnce(() => new Promise((_, reject) => { rejectFirst = reject; }))
      .mockImplementationOnce(async (input: SendChatMessageInput) => sendResult(input));
    const service = createService({ sendMessage });
    const controller = new ChatComposerController(service);
    const onSent = vi.fn();
    render(<ComposerHarness controller={controller} conversationId="conversation-1" onSent={onSent} />);
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: 'Plan' }));
    fireEvent.click(screen.getByRole('button', { name: '添加附件' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '添加 README.md' }));
    fireEvent.change(textarea, { target: { value: '  Retry this message  ' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '发送消息' })).toBeDisabled();

    rejectFirst(new Error('send failed'));
    expect(await screen.findByRole('alert')).toHaveTextContent('send failed');
    expect(textarea).toHaveValue('  Retry this message  ');
    expect(screen.getByRole('button', { name: '移除附件 README.md' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Plan' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
    expect(textarea).toHaveValue('');
    expect(screen.queryByRole('button', { name: '移除附件 README.md' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Plan' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('locks editing and replaces send with a guarded stop action during an assistant response', async () => {
    const controller = new ChatComposerController(createService());
    const onStopResponse = vi.fn();
    const { rerender } = render(
      <ComposerHarness controller={controller} conversationId="conversation-1" />,
    );
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());

    rerender(
      <ComposerHarness
        controller={controller}
        conversationId="conversation-1"
        responseActive
        canStopResponse
        onStopResponse={onStopResponse}
      />,
    );
    expect(textarea).toBeDisabled();
    expect(screen.queryByRole('button', { name: '发送消息' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '停止响应' }));
    expect(onStopResponse).toHaveBeenCalledTimes(1);

    rerender(
      <ComposerHarness
        controller={controller}
        conversationId="conversation-1"
        responseActive
        responseStopping
        canStopResponse
        onStopResponse={onStopResponse}
      />,
    );
    expect(screen.getByRole('button', { name: '停止响应' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '停止响应' })).toHaveAttribute('aria-busy', 'true');
  });

  it('keeps editing enabled and snapshots a queued turn when an active response has a queue controller', async () => {
    const composerService = createService();
    const composerController = new ChatComposerController(composerService);
    const queuedResult: ChatTurnQueueEnqueueResult = {
      workspacePath,
      conversationId: 'conversation-1',
      item: {
        id: 'queue-1',
        workspacePath,
        conversationId: 'conversation-1',
        content: 'Queued turn',
        context: configuration('conversation-1').defaultContext,
        estimatedTokens: 260,
        position: 1,
        status: 'queued',
        createdAt: '2026-07-18T00:00:00.000Z',
        updatedAt: '2026-07-18T00:00:00.000Z',
        error: null,
      },
      acceptedContext: configuration('conversation-1').defaultContext,
      snapshot: {
        workspacePath,
        conversationId: 'conversation-1',
        paused: false,
        items: [],
      },
    };
    queuedResult.snapshot.items = [queuedResult.item];
    const queueService: ChatTurnQueueService = {
      list: vi.fn(async () => queuedResult.snapshot),
      enqueue: vi.fn(async () => queuedResult),
      remove: vi.fn(async () => queuedResult.snapshot),
      pause: vi.fn(async () => queuedResult.snapshot),
      resume: vi.fn(async () => queuedResult.snapshot),
      claimNext: vi.fn(async () => ({ workspacePath, conversationId: 'conversation-1', item: null, snapshot: queuedResult.snapshot })),
      complete: vi.fn(async () => queuedResult.snapshot),
      block: vi.fn(async () => queuedResult.snapshot),
    };
    const terminal = {
      workspacePath,
      conversationId: 'conversation-1',
      message: sendResult({
        workspacePath,
        conversationId: 'conversation-1',
        content: 'Queued turn',
        context: configuration('conversation-1').defaultContext,
      }).message,
    };
    const streamingService: ChatStreamingService = {
      startResponse: vi.fn(async () => terminal),
      stopResponse: vi.fn(async () => terminal),
      retryResponse: vi.fn(async () => terminal),
    };
    const queueController = new ChatTurnQueueController(queueService, composerService, streamingService);
    queueController.setActiveScope(workspacePath, 'conversation-1');
    const onQueued = vi.fn();
    render(
      <ComposerHarness
        controller={composerController}
        queueController={queueController}
        conversationId="conversation-1"
        responseActive
        canStopResponse
        onQueued={onQueued}
      />,
    );
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: 'Queued turn' } });
    fireEvent.click(screen.getByRole('button', { name: '加入发送队列' }));
    await waitFor(() => expect(onQueued).toHaveBeenCalledWith(queuedResult));
    expect(queueService.enqueue).toHaveBeenCalledTimes(1);
    expect(composerService.sendMessage).not.toHaveBeenCalled();
    expect(textarea).toHaveValue('');
    expect(screen.getByRole('button', { name: '停止响应' })).toBeInTheDocument();
  });
});
