import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { HistoryMessageSegment } from '../../domain/historySearch';
import { LocatedHistorySegment } from './LocatedHistorySegment';

const segment: HistoryMessageSegment = {
  workspacePath: '/mock/workspace',
  conversationId: 'conversation-architecture',
  conversationTitle: 'Project Architecture Overview',
  targetMessageId: 'message-user',
  messages: [
    {
      id: 'message-assistant',
      workspacePath: '/mock/workspace',
      conversationId: 'conversation-architecture',
      role: 'assistant',
      content: '**Assistant** context',
      createdAt: '2026-07-18T00:00:00.000Z',
      sequence: 1,
    },
    {
      id: 'message-user',
      workspacePath: '/mock/workspace',
      conversationId: 'conversation-architecture',
      role: 'user',
      content: 'Located user message',
      createdAt: '2026-07-18T00:00:01.000Z',
      sequence: 2,
    },
  ],
};

describe('LocatedHistorySegment', () => {
  const scrollIntoView = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    });
    scrollIntoView.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('scrolls to, highlights, and announces the target before clearing highlight', async () => {
    render(<LocatedHistorySegment segment={segment} onClose={vi.fn()} />);

    const target = document.querySelector('[data-message-id="message-user"]');
    expect(target).toHaveAttribute('data-highlighted', 'true');
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
    expect(screen.getByRole('status')).toHaveTextContent('已定位到消息：Located user message');
    expect(screen.getByText('Assistant').tagName).toBe('STRONG');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1800);
    });
    expect(target).toHaveAttribute('data-highlighted', 'false');
  });

  it('closes the locator surface', () => {
    const onClose = vi.fn();
    render(<LocatedHistorySegment segment={segment} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: '关闭定位结果' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
