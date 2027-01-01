import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ChatComposerService } from '../../contracts/ChatComposerService';
import type { ChatStreamingService } from '../../contracts/ChatStreamingService';
import type { ChatTurnQueueService } from '../../contracts/ChatTurnQueueService';
import type {
  ChatComposerConfiguration,
  ChatComposerContext,
  SendChatMessageInput,
  SendChatMessageResult,
} from '../../domain/chatComposer';
import { ChatComposer } from './ChatComposer';
import { ChatComposerController } from './ChatComposerController';
import { ChatTurnQueueController } from '../chat-queue/ChatTurnQueueController';
import type { ChatTurnQueueEnqueueResult } from '../../domain/chatTurnQueue';

const workspacePath = '/mock/workspace';
const SIMPLE_PLACEHOLDER = '输入指令或追问，Enter 发送，Shift+Enter 换行…';

function configuration(conversationId: string): ChatComposerConfiguration {
  return {
    workspacePath,
    conversationId,
    models: [
      { id: 'model-claude', providerId: 'anthropic', label: 'Claude Sonnet', description: 'Claude', credentialReady: true },
      { id: 'model-codex', providerId: 'openai', label: 'GPT-5 Codex', description: 'Codex', credentialReady: true },
    ],
    modes: [],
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
    createAndSendMessage: vi.fn(async () => { throw new Error('Unexpected atomic send'); }),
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
  onConfigureModels,
  onPendingSubmit,
  focusVersion,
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
  onConfigureModels?: () => void;
  onPendingSubmit?: (content: string, context: ChatComposerContext) => Promise<SendChatMessageResult | null>;
  focusVersion?: number;
}) {
  const [draft, setDraft] = useState('');
  return (
    <ChatComposer
      controllers={{
        composer: controller,
        queue: queueController,
      }}
      scope={{
        rightCollapsed: true,
        workspacePath: activeWorkspacePath,
        conversationId,
        draft,
        configurationVersion,
        focusVersion,
      }}
      runtime={{
        runtimeAvailable,
        disabled: false,
        responseActive,
        responseStopping,
        canStopResponse,
      }}
      actions={{
        onDraftChange: setDraft,
        onSent,
        onQueued,
        onStopResponse,
        onConfigureModels,
        onPendingSubmit,
      }}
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
    expect(screen.getByRole('button', { name: 'Claude Sonnet' })).toHaveAttribute('aria-pressed', 'true');

    rerender(<ComposerHarness controller={controller} conversationId={null} activeWorkspacePath={null} />);
    expect(screen.getByRole('textbox', { name: '消息内容' })).toBeDisabled();
    expect(screen.getByPlaceholderText('请选择可用会话后发送消息')).toBeInTheDocument();
  });

  it('uses inline model pills, enforces attachment limits, and restores context by scope', async () => {
    const service = createService();
    const controller = new ChatComposerController(service);
    const { rerender } = render(
      <ComposerHarness controller={controller} conversationId="conversation-1" />,
    );
    await waitFor(() => expect(screen.getByRole('textbox', { name: '消息内容' })).toBeEnabled());

    expect(screen.queryByRole('button', { name: 'Agent' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '仅规划' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /选择工作目录/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'GPT-5 Codex' }));
    expect(screen.getByRole('button', { name: 'GPT-5 Codex' })).toHaveAttribute('aria-pressed', 'true');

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
    await waitFor(() => expect(screen.getByRole('button', { name: 'Claude Sonnet' })).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.queryByRole('button', { name: '移除附件 README.md' })).not.toBeInTheDocument();

    rerender(<ComposerHarness controller={controller} conversationId="conversation-1" />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'GPT-5 Codex' })).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.getByRole('button', { name: '移除附件 README.md' })).toBeInTheDocument();
  });

  it('falls back to a dropdown selector when more than 4 usable models exist', async () => {
    const base = configuration('conversation-1');
    const manyModelsConfig: ChatComposerConfiguration = {
      ...base,
      models: [
        { id: 'm1', providerId: 'p', label: 'Model 1', description: '', credentialReady: true },
        { id: 'm2', providerId: 'p', label: 'Model 2', description: '', credentialReady: true },
        { id: 'm3', providerId: 'p', label: 'Model 3', description: '', credentialReady: true },
        { id: 'm4', providerId: 'p', label: 'Model 4', description: '', credentialReady: true },
        { id: 'm5', providerId: 'p', label: 'Model 5', description: '', credentialReady: true },
      ],
      defaultContext: { ...base.defaultContext, modelId: 'm1' },
    };
    const controller = new ChatComposerController(createService({
      loadConfiguration: vi.fn(async () => manyModelsConfig),
    }));
    render(<ComposerHarness controller={controller} conversationId="conversation-1" />);
    const dropdown = await screen.findByRole('button', { name: /选择模型，当前 Model 1/ });
    fireEvent.click(dropdown);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Model 5' }));
    expect(screen.getByRole('button', { name: /选择模型，当前 Model 5/ })).toBeInTheDocument();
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
    fireEvent.click(screen.getByRole('button', { name: 'GPT-5 Codex' }));
    expect(screen.getByRole('button', { name: 'GPT-5 Codex' })).toHaveAttribute('aria-pressed', 'true');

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
    expect(await screen.findByRole('button', { name: 'Claude Sonnet' })).toHaveAttribute('aria-pressed', 'true');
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

  it('submits through the pending flow when no conversation exists yet', async () => {
    const service = createService();
    const controller = new ChatComposerController(service);
    const pendingResult: SendChatMessageResult = {
      workspacePath,
      conversationId: 'conversation-1',
      message: {
        id: 'message-user-pending',
        workspacePath,
        conversationId: 'conversation-1',
        role: 'user',
        content: '第一条消息',
        createdAt: '2026-07-18T00:00:00.000Z',
        sequence: 1,
      },
      acceptedContext: configuration('conversation-1').defaultContext,
    };
    const onPendingSubmit = vi.fn(async (): Promise<SendChatMessageResult | null> => pendingResult);
    const onSent = vi.fn();
    render(
      <ComposerHarness
        controller={controller}
        conversationId={null}
        onPendingSubmit={onPendingSubmit}
        onSent={onSent}
      />,
    );

    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    expect(textarea).toHaveAttribute('placeholder', SIMPLE_PLACEHOLDER);
    expect(service.loadConfiguration).toHaveBeenCalledWith(expect.objectContaining({
      workspacePath,
      conversationId: '__pending__',
    }));

    fireEvent.change(textarea, { target: { value: '第一条消息' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(onPendingSubmit).toHaveBeenCalledTimes(1));
    expect(onPendingSubmit).toHaveBeenCalledWith('第一条消息', expect.objectContaining({
      modelId: 'model-claude',
    }));
    expect((onPendingSubmit.mock.calls[0] as unknown as [string, ChatComposerContext])[1]).not.toHaveProperty('modeId');
    expect(service.sendMessage).not.toHaveBeenCalled();
    await waitFor(() => expect(onSent).toHaveBeenCalledWith(pendingResult));
    await waitFor(() => expect(textarea).toHaveValue(''));
  });

  it('promotes the accepted pending context into the newly created conversation scope', async () => {
    const service = createService();
    const controller = new ChatComposerController(service);
    const pendingResult: SendChatMessageResult = {
      ...sendResult({
        workspacePath,
        conversationId: 'conversation-1',
        content: 'promote context',
        context: {
          workingDirectory: workspacePath,
          modelId: 'model-codex',
          taskConstraint: { requestedAction: 'plan', reviewPolicy: 'auto' },
          attachments: [],
        },
      }),
      acceptedContext: {
        workingDirectory: `${workspacePath}/src`,
        modelId: 'model-codex',
        taskConstraint: { requestedAction: 'plan', reviewPolicy: 'auto' },
        attachments: [],
      },
    };
    const onPendingSubmit = vi.fn(async (): Promise<SendChatMessageResult | null> => pendingResult);
    const { rerender } = render(
      <ComposerHarness
        controller={controller}
        conversationId={null}
        onPendingSubmit={onPendingSubmit}
      />,
    );
    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: 'promote context' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(onPendingSubmit).toHaveBeenCalledTimes(1));

    rerender(
      <ComposerHarness
        controller={controller}
        conversationId="conversation-1"
        onPendingSubmit={onPendingSubmit}
      />,
    );
    await waitFor(() => expect(screen.getByRole('button', { name: 'GPT-5 Codex' })).toHaveAttribute('aria-pressed', 'true'));
  });

  it('keeps the pending draft when the pending submit fails', async () => {
    const service = createService();
    const controller = new ChatComposerController(service);
    const onPendingSubmit = vi.fn(async (): Promise<SendChatMessageResult | null> => null);
    const onSent = vi.fn();
    render(
      <ComposerHarness
        controller={controller}
        conversationId={null}
        onPendingSubmit={onPendingSubmit}
        onSent={onSent}
      />,
    );

    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    fireEvent.change(textarea, { target: { value: '失败也要保住草稿' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('消息发送失败');
    expect(textarea).toHaveValue('失败也要保住草稿');
    expect(onSent).not.toHaveBeenCalled();
  });

  it('renders normally without a usable model and guides to provider settings', async () => {
    const base = configuration('conversation-1');
    const noCredentialConfiguration: ChatComposerConfiguration = {
      ...base,
      models: base.models.map((model) => ({ ...model, credentialReady: false })),
    };
    const service = createService({
      loadConfiguration: vi.fn(async () => noCredentialConfiguration),
    });
    const controller = new ChatComposerController(service);
    const onConfigureModels = vi.fn();
    render(
      <ComposerHarness
        controller={controller}
        conversationId="conversation-1"
        onConfigureModels={onConfigureModels}
      />,
    );

    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    expect(textarea).toHaveAttribute('placeholder', SIMPLE_PLACEHOLDER);

    fireEvent.click(screen.getByRole('button', { name: '未配置模型' }));
    expect(screen.getByRole('dialog', { name: '模型未配置提示' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.change(textarea, { target: { value: '需要先配置模型' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    expect(await screen.findByRole('dialog', { name: '模型未配置提示' })).toBeInTheDocument();
    expect(service.sendMessage).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '去配置模型' }));
    expect(onConfigureModels).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(textarea).toHaveValue('需要先配置模型');
  });

  it('treats an empty Model catalog as a configuration prompt, not a load failure', async () => {
    const base = configuration('conversation-1');
    const emptyCatalogConfiguration: ChatComposerConfiguration = {
      ...base,
      models: [],
      defaultContext: { ...base.defaultContext, modelId: '' },
    };
    const service = createService({
      loadConfiguration: vi.fn(async () => emptyCatalogConfiguration),
    });
    const controller = new ChatComposerController(service);
    const onConfigureModels = vi.fn();
    render(
      <ComposerHarness
        controller={controller}
        conversationId="conversation-1"
        onConfigureModels={onConfigureModels}
      />,
    );

    const textarea = await screen.findByRole('textbox', { name: '消息内容' });
    await waitFor(() => expect(textarea).toBeEnabled());
    expect(screen.queryByText('会话上下文加载失败')).not.toBeInTheDocument();
    expect(screen.queryByText('加载失败，重试')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '未配置模型' })).toBeInTheDocument();

    fireEvent.change(textarea, { target: { value: '在这里发一条' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    expect(await screen.findByRole('dialog', { name: '模型未配置提示' })).toBeInTheDocument();
    expect(service.sendMessage).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '去配置模型' }));
    expect(onConfigureModels).toHaveBeenCalledTimes(1);
    expect(textarea).toHaveValue('在这里发一条');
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

    fireEvent.click(screen.getByRole('button', { name: '添加附件' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '添加 README.md' }));
    fireEvent.change(textarea, { target: { value: '  Retry this message  ' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '发送消息' })).toBeDisabled();

    rejectFirst(new Error('send failed'));
    expect(await screen.findByRole('alert')).toHaveTextContent('消息发送失败');
    expect(textarea).toHaveValue('  Retry this message  ');
    expect(screen.getByRole('button', { name: '移除附件 README.md' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
    expect(textarea).toHaveValue('');
    expect(screen.queryByRole('button', { name: '移除附件 README.md' })).not.toBeInTheDocument();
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
