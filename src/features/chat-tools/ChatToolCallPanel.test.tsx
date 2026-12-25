import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ChatToolCallSnapshot } from '../../domain/chatTools';
import { ChatToolCallPanel } from './ChatToolCallPanel';

function call(overrides: Partial<ChatToolCallSnapshot> = {}): ChatToolCallSnapshot {
  return {
    id: 'call-1',
    assistantMessageId: 'assistant-1',
    runId: 'run-1',
    attempt: 1,
    tool: { id: 'tool-1', label: '检查工作区状态', description: '只读 Mock 工具' },
    inputFields: [
      { name: 'cwd', label: '工作目录', value: '/mock/workspace', sensitive: false },
      { name: 'token', label: '访问令牌', value: 'secret-value', sensitive: true },
    ],
    approvalReason: '需要逐次批准',
    status: 'awaitingApproval',
    requestedAt: '2026-07-18T00:00:00.000Z',
    decidedAt: null,
    startedAt: null,
    endedAt: null,
    result: null,
    ...overrides,
  };
}

describe('ChatToolCallPanel', () => {
  it('renders typed input, masks sensitive values, and delegates one-shot decisions', () => {
    const onDecision = vi.fn();
    render(<ChatToolCallPanel call={call()} actionPending={false} onDecision={onDecision} />);
    expect(screen.getByText('/mock/workspace')).toBeInTheDocument();
    expect(screen.queryByText('secret-value')).not.toBeInTheDocument();
    expect(screen.getByText('••••••••')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '批准工具调用 检查工作区状态' }));
    fireEvent.click(screen.getByRole('button', { name: '拒绝工具调用 检查工作区状态' }));
    expect(onDecision).toHaveBeenNthCalledWith(1, expect.objectContaining({ id: 'call-1' }), 'approve');
    expect(onDecision).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: 'call-1' }), 'reject');
  });

  it('locks actions while pending and renders bounded failure output', () => {
    const pending = render(<ChatToolCallPanel call={call()} actionPending onDecision={vi.fn()} />);
    expect(screen.getByRole('button', { name: '批准工具调用 检查工作区状态' })).toBeDisabled();
    pending.rerender(<ChatToolCallPanel call={call({
      status: 'failed',
      decidedAt: '2026-07-18T00:00:01.000Z',
      startedAt: '2026-07-18T00:00:02.000Z',
      endedAt: '2026-07-18T00:00:03.000Z',
      result: {
        kind: 'error',
        summary: '验证失败',
        output: 'long output',
        error: 'Mock tool execution failed',
        durationMs: 65,
      },
    })} actionPending={false} />);
    expect(screen.getByText('验证失败')).toBeInTheDocument();
    expect(screen.getByText('long output')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Mock tool execution failed');
    expect(screen.queryByRole('button', { name: /批准工具调用/ })).not.toBeInTheDocument();
  });

  it('supports Y / N keyboard shortcuts for awaiting approval and collapses succeeded traces by default', () => {
    const onDecision = vi.fn();
    const view = render(<ChatToolCallPanel call={call()} actionPending={false} onDecision={onDecision} />);
    fireEvent.keyDown(window, { key: 'y' });
    fireEvent.keyDown(window, { key: 'n' });
    expect(onDecision).toHaveBeenNthCalledWith(1, expect.objectContaining({ id: 'call-1' }), 'approve');
    expect(onDecision).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: 'call-1' }), 'reject');

    view.rerender(<ChatToolCallPanel call={call({
      status: 'succeeded',
      result: {
        kind: 'success',
        summary: '检查通过',
        output: 'clean tree',
        error: null,
        durationMs: 24,
      },
    })} actionPending={false} />);
    expect(screen.getByText('检查通过')).toBeInTheDocument();
    expect(screen.queryByText('clean tree')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '展开明细' }));
    expect(screen.getByText('clean tree')).toBeInTheDocument();
  });
});
