import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ChatTranscriptService } from '../../contracts/ChatTranscriptService';
import type { ChatMessage, ChatTranscriptPage } from '../../domain/chatTranscript';
import { ChatTranscriptController } from './ChatTranscriptController';
import { ChatTranscriptPanel } from './ChatTranscriptPanel';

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

function renderPanel(service: ChatTranscriptService) {
  const controller = new ChatTranscriptController(service);
  return render(
    <ChatTranscriptPanel
      controller={controller}
      workspacePath="/mock/workspace"
      conversationId="conversation-1"
      conversationTitle="Architecture"
    />,
  );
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

    expect(await screen.findByRole('alert')).toHaveTextContent('initial failure');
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
    expect(await screen.findByRole('alert')).toHaveTextContent('older failure');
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
});
