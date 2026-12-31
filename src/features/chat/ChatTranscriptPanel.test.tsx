import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ChatTranscriptService } from '../../contracts/ChatTranscriptService';
import type { ChatMessage, ChatTranscriptPage } from '../../domain/chatTranscript';
import { ChatTranscriptController } from './ChatTranscriptController';
import { ChatTranscriptPanel, type ChatTranscriptPanelProps } from './ChatTranscriptPanel';

function message(id: string, sequence: number, content = id): ChatMessage {
  return {
    id,
    workspacePath: '/mock/workspace',
    conversationId: 'conversation-1',
    role: sequence % 2 === 0 ? 'assistant' : 'user',
    content,
    createdAt: `2026-07-18T00:00:0${sequence}.000Z`,
    sequence,
  };
}

function page(items: ChatMessage[], olderCursor: string | null = null): ChatTranscriptPage {
  return {
    workspacePath: items[0]?.workspacePath ?? '/mock/workspace',
    conversationId: items[0]?.conversationId ?? 'conversation-1',
    items,
    olderCursor,
    total: olderCursor ? items.length + 1 : items.length,
  };
}

function renderPanel(
  service: ChatTranscriptService,
  props: Partial<Pick<
    ChatTranscriptPanelProps,
    'liveMessage' | 'assistantActionMessageId' | 'onRetryAssistant' | 'assistantCallbacks'
  >> = {},
) {
  const controller = new ChatTranscriptController(service);
  return render(
    <ChatTranscriptPanel
      controller={controller}
      workspacePath="/mock/workspace"
      conversationId="conversation-1"
      conversationTitle="Architecture"
      {...props}
    />,
  );
}

function assistantMessage(
  status: 'streaming' | 'failed',
  content: string,
): ChatMessage {
  return {
    ...message('message-assistant-stream', 2, content),
    role: 'assistant',
    assistant: {
      triggerMessageId: 'message-1',
      runId: 'assistant-run-1',
      attempt: 1,
      status,
      thinking: 'Thinking snapshot',
      modelId: 'gpt-5-codex',
      modeId: 'agent',
      usage: { inputTokens: 10, outputTokens: 4, totalTokens: 14, elapsedMs: 120 },
      startedAt: '2026-07-18T00:00:00.000Z',
      updatedAt: '2026-07-18T00:00:00.120Z',
      endedAt: status === 'failed' ? '2026-07-18T00:00:00.120Z' : null,
      error: status === 'failed' ? 'Stream failed' : null,
    },
  };
}

describe('ChatTranscriptPanel', () => {
  it('shows a stable loading state before rendering the latest page', async () => {
    let resolveRequest!: (value: ChatTranscriptPage) => void;
    const service: ChatTranscriptService = {
      listMessages: vi.fn().mockImplementation(() => new Promise((resolve) => {
        resolveRequest = resolve;
      })),
    };
    renderPanel(service);

    expect(screen.getByLabelText('正在加载对话记录')).toHaveAttribute('aria-busy', 'true');
    resolveRequest(page([message('message-1', 1, 'Loaded message')]));
    expect(await screen.findByText('Loaded message')).toBeInTheDocument();
    expect(screen.getByText('1 / 1 条消息')).toBeInTheDocument();
  });

  it('renders an explicit empty conversation state', async () => {
    const service: ChatTranscriptService = { listMessages: vi.fn().mockResolvedValue(page([])) };
    renderPanel(service);

    expect(await screen.findByText('还没有消息')).toBeInTheDocument();
    expect(screen.getByText('这个会话会从第一条消息开始记录')).toBeInTheDocument();
  });

  it('retries an initial failure and renders the recovered page', async () => {
    const service: ChatTranscriptService = {
      listMessages: vi.fn()
        .mockRejectedValueOnce(new Error('initial failure'))
        .mockResolvedValueOnce(page([message('message-1', 1, 'Recovered message')])),
    };
    renderPanel(service);

    expect(await screen.findByRole('alert')).toHaveTextContent('对话记录加载失败');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText('Recovered message')).toBeInTheDocument();
  });

  it('prepends an older page without duplicating current messages', async () => {
    const current = message('message-2', 2, 'Current message');
    const older = message('message-1', 1, 'Older message');
    const service: ChatTranscriptService = {
      listMessages: vi.fn()
        .mockResolvedValueOnce(page([current], '1'))
        .mockResolvedValueOnce({ ...page([older, current]), items: [older] }),
    };
    renderPanel(service);

    expect(await screen.findByText('Current message')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '加载更早消息' }));
    expect(await screen.findByText('Older message')).toBeInTheDocument();
    expect(screen.getAllByText('Current message')).toHaveLength(1);
    expect(screen.getByText('2 / 2 条消息')).toBeInTheDocument();
  });

  it('preserves current messages when older loading fails and allows retry', async () => {
    const current = message('message-2', 2, 'Visible message');
    const older = message('message-1', 1, 'Retried older message');
    const service: ChatTranscriptService = {
      listMessages: vi.fn()
        .mockResolvedValueOnce(page([current], '1'))
        .mockRejectedValueOnce(new Error('older failure'))
        .mockResolvedValueOnce({ ...page([older, current]), items: [older] }),
    };
    renderPanel(service);

    expect(await screen.findByText('Visible message')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '加载更早消息' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('更早消息加载失败');
    expect(screen.getByText('Visible message')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '重试加载更早消息' }));
    expect(await screen.findByText('Retried older message')).toBeInTheDocument();
    expect(screen.queryByText('older failure')).not.toBeInTheDocument();
  });

  it('drops a late page after the conversation scope changes', async () => {
    let resolveFirst!: (value: ChatTranscriptPage) => void;
    const secondMessage = {
      ...message('message-new', 1, 'New conversation'),
      conversationId: 'conversation-2',
    };
    const service: ChatTranscriptService = {
      listMessages: vi.fn()
        .mockImplementationOnce(() => new Promise((resolve) => {
          resolveFirst = resolve;
        }))
        .mockResolvedValueOnce({
          ...page([secondMessage]),
          conversationId: 'conversation-2',
        }),
    };
    const controller = new ChatTranscriptController(service);
    const { rerender } = render(
      <ChatTranscriptPanel
        controller={controller}
        workspacePath="/mock/workspace"
        conversationId="conversation-1"
        conversationTitle="First"
      />,
    );

    rerender(
      <ChatTranscriptPanel
        controller={controller}
        workspacePath="/mock/workspace"
        conversationId="conversation-2"
        conversationTitle="Second"
      />,
    );
    expect(await screen.findByText('New conversation')).toBeInTheDocument();
    resolveFirst(page([message('message-old', 1, 'Late old conversation')]));

    await waitFor(() => {
      expect(screen.queryByText('Late old conversation')).not.toBeInTheDocument();
    });
  });

  it('upserts a live assistant row over the paged message and delegates retry', async () => {
    const user = message('message-1', 1, 'User prompt');
    const storedAssistant = assistantMessage('failed', 'Stored partial response');
    const liveAssistant = assistantMessage('failed', 'Latest live response');
    const onRetryAssistant = vi.fn();
    const service: ChatTranscriptService = {
      listMessages: vi.fn().mockResolvedValue(page([user, storedAssistant])),
    };
    renderPanel(service, { liveMessage: liveAssistant, onRetryAssistant });

    expect(await screen.findByText('Latest live response')).toBeInTheDocument();
    expect(screen.queryByText('Stored partial response')).not.toBeInTheDocument();
    expect(screen.getByText('2 / 2 条消息')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试响应' }));
    expect(onRetryAssistant).toHaveBeenCalledWith(liveAssistant);
    expect(document.querySelectorAll('[data-message-id="message-assistant-stream"]')).toHaveLength(1);
  });

  it('locks the matching retry action while leaving the terminal row visible', async () => {
    const failed = assistantMessage('failed', 'Retry pending response');
    const service: ChatTranscriptService = {
      listMessages: vi.fn().mockResolvedValue(page([failed])),
    };
    renderPanel(service, { assistantActionMessageId: failed.id, onRetryAssistant: vi.fn() });

    expect(await screen.findByText('Retry pending response')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重试响应' })).toBeDisabled();
    expect(screen.getByText('正在重试')).toBeInTheDocument();
  });

  it('follows live content resize until the user scrolls away from the bottom', async () => {
    let resizeCallback!: ResizeObserverCallback;
    class ResizeObserverMock {
      constructor(callback: ResizeObserverCallback) {
        resizeCallback = callback;
      }
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
    vi.stubGlobal('ResizeObserver', ResizeObserverMock);
    const liveAssistant = assistantMessage('streaming', 'Growing live response');
    const service: ChatTranscriptService = {
      listMessages: vi.fn().mockResolvedValue(page([message('message-1', 1, 'User prompt')])),
    };
    const { container } = renderPanel(service, { liveMessage: liveAssistant });

    expect(await screen.findByText('Growing live response')).toBeInTheDocument();
    const scroll = container.querySelector<HTMLElement>('.overflow-y-auto');
    expect(scroll).not.toBeNull();
    let scrollHeight = 1_000;
    Object.defineProperty(scroll!, 'scrollHeight', { configurable: true, get: () => scrollHeight });
    Object.defineProperty(scroll!, 'clientHeight', { configurable: true, value: 400 });
    scroll!.scrollTop = 600;

    resizeCallback([], {} as ResizeObserver);
    await waitFor(() => expect(scroll!.scrollTop).toBe(1_000));

    scroll!.scrollTop = 100;
    fireEvent.wheel(scroll!);
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    scrollHeight = 1_200;
    resizeCallback([], {} as ResizeObserver);
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    expect(scroll!.scrollTop).toBe(100);
  });

  it('syncs chronological user prompts and quotes assistant response into composer', async () => {
    const onUserPromptsChange = vi.fn();
    const onQuoteToComposer = vi.fn();
    const service: ChatTranscriptService = {
      listMessages: vi.fn().mockResolvedValue(page([
        message('m1', 1, 'First user prompt'),
        assistantMessage('streaming', 'Detailed architecture answer'),
        message('m3', 3, 'Second user prompt'),
      ])),
    };
    renderPanel(service, {
      assistantCallbacks: {
        onUserPromptsChange,
        onQuoteToComposer,
      },
    });

    expect(await screen.findByText('Detailed architecture answer')).toBeInTheDocument();
    await waitFor(() => {
      expect(onUserPromptsChange).toHaveBeenCalledWith(['First user prompt', 'Second user prompt']);
    });

    fireEvent.click(screen.getByRole('button', { name: '引用此回复到输入框' }));
    expect(onQuoteToComposer).toHaveBeenCalledWith('Detailed architecture answer');
  });
});
