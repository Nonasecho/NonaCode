import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ChatTurnQueueSnapshot } from '../../domain/chatTurnQueue';
import { ChatTurnQueuePanel } from './ChatTurnQueuePanel';

const snapshot: ChatTurnQueueSnapshot = {
  workspacePath: '/mock/workspace',
  conversationId: 'conversation-1',
  paused: true,
  items: [
    {
      id: 'queue-1',
      workspacePath: '/mock/workspace',
      conversationId: 'conversation-1',
      content: 'first queued turn',
      context: { workingDirectory: '/mock/workspace', modelId: 'gpt-5-codex', modeId: 'agent', attachments: [] },
      estimatedTokens: 260,
      position: 1,
      status: 'blocked',
      createdAt: '2026-07-18T00:00:00.000Z',
      updatedAt: '2026-07-18T00:00:01.000Z',
      error: 'send failed',
    },
  ],
};

describe('ChatTurnQueuePanel', () => {
  it('renders FIFO context/error and delegates remove/resume', () => {
    const onRemove = vi.fn();
    const onResume = vi.fn();
    render(<ChatTurnQueuePanel snapshot={snapshot} actionItemId={null} resumePending={false} onRemove={onRemove} onResume={onResume} />);
    expect(screen.getByText('first queued turn')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('send failed');
    fireEvent.click(screen.getByRole('button', { name: '移除排队消息 1' }));
    fireEvent.click(screen.getByRole('button', { name: '恢复发送队列' }));
    expect(onRemove).toHaveBeenCalledWith('queue-1');
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it('locks actions and renders empty paused state', () => {
    const { rerender } = render(<ChatTurnQueuePanel snapshot={snapshot} actionItemId="queue-1" resumePending onRemove={vi.fn()} onResume={vi.fn()} />);
    expect(screen.getByRole('button', { name: '移除排队消息 1' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '恢复发送队列' })).toBeDisabled();
    rerender(<ChatTurnQueuePanel snapshot={{ ...snapshot, items: [] }} actionItemId={null} resumePending={false} />);
    expect(screen.getByText(/队列为空/)).toBeInTheDocument();
  });

  it('renders normalized Auto Work constraints without legacy mode text', () => {
    const autoSnapshot: ChatTurnQueueSnapshot = {
      ...snapshot,
      items: [{
        ...snapshot.items[0],
        context: {
          ...snapshot.items[0].context,
          modeId: undefined,
          taskConstraint: { requestedAction: 'plan', reviewPolicy: 'strict' },
        },
      }],
    };
    render(<ChatTurnQueuePanel snapshot={autoSnapshot} actionItemId={null} resumePending={false} />);
    expect(screen.getByText(/仅规划 · 严格审查/)).toBeInTheDocument();
    expect(screen.queryByText(/undefined/)).not.toBeInTheDocument();
  });
});
