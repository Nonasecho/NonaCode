import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  CHAT_CONTEXT_SOURCE_ORDER,
  createChatContextBudget,
  type ChatContextCheckpoint,
  type ChatContextScopeState,
} from '../../domain/chatContext';
import { ChatContextBudget } from './ChatContextBudget';

describe('ChatContextBudget', () => {
  it('exposes healthy and critical status labels from typed state', () => {
    const { rerender } = render(<ChatContextBudget state={state({ status: 'healthy' })} />);
    expect(screen.getByRole('button', { name: /查看 context budget.*充足/ })).toBeInTheDocument();
    rerender(<ChatContextBudget state={state({ status: 'critical', automaticCompactionPending: true })} />);
    expect(screen.getByRole('button', { name: /查看 context budget.*需要压缩/ })).toBeInTheDocument();
  });

  it('shows budget, ordered sources, injection states, queued projection and manual action', () => {
    const onCompact = vi.fn();
    render(<ChatContextBudget state={state()} onCompact={onCompact} />);
    fireEvent.click(screen.getByRole('button', { name: /查看 context budget/ }));
    expect(screen.getByRole('dialog', { name: 'Context budget 详情' })).toBeInTheDocument();
    expect(screen.getByText('Generation 1 · 接近上限')).toBeInTheDocument();
    expect(screen.getByText('+520')).toBeInTheDocument();
    expect(screen.getAllByText('已注入')).toHaveLength(2);
    expect(screen.getAllByText('已延后')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '立即压缩 context' }));
    expect(onCompact).toHaveBeenCalledTimes(1);
  });

  it('keeps failed details accessible and exposes retry while compacting locks the action', () => {
    const failedCheckpoint = checkpoint('failed');
    const { rerender } = render(
      <ChatContextBudget
        state={state({ status: 'failed', automaticCompactionPending: true, activeCheckpoint: failedCheckpoint, checkpoints: [failedCheckpoint] })}
        onCompact={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /查看 context budget/ }));
    expect(screen.getByRole('alert')).toHaveTextContent('Mock context compaction failed');
    expect(screen.getByRole('button', { name: '重试 context 压缩' })).toBeEnabled();

    const compactingCheckpoint = checkpoint('compacting');
    rerender(
      <ChatContextBudget
        state={state({ status: 'compacting', activeCheckpoint: compactingCheckpoint })}
        onCompact={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: '立即压缩 context' })).toBeDisabled();
  });
});

function state(overrides: Partial<ChatContextScopeState> = {}): ChatContextScopeState {
  const sources = CHAT_CONTEXT_SOURCE_ORDER.map((kind, index) => ({
    kind,
    label: kind === 'memory' ? 'Memory' : kind === 'skills' ? 'Skills' : kind,
    description: `${kind} projection`,
    tokens: index === 0 ? 720 : index === 1 ? 4_700 : 0,
    injectionStatus: index < 2 ? 'included' as const : kind === 'skills' ? 'deferred' as const : 'excluded' as const,
  }));
  return {
    workspacePath: '/mock/workspace',
    conversationId: 'conversation-1',
    generation: 1,
    status: 'warning',
    automaticCompactionPending: false,
    budget: createChatContextBudget({
      maxTokens: 8_192,
      usedTokens: 5_420,
      reservedTokens: 1_024,
      warningAtTokens: 5_200,
      criticalAtTokens: 6_400,
      projectedQueuedTokens: 520,
    }),
    sources,
    activeCheckpoint: null,
    checkpoints: [],
    ...overrides,
  };
}

function checkpoint(status: ChatContextCheckpoint['status']): ChatContextCheckpoint {
  return {
    id: 'checkpoint-2',
    generation: 2,
    trigger: 'automatic',
    status,
    compactedThroughSequence: 12,
    beforeTokens: 6_580,
    afterTokens: status === 'completed' ? 2_020 : null,
    summary: status === 'completed' ? 'Compacted summary' : '',
    retainedFacts: status === 'completed' ? ['Canonical history remains complete'] : [],
    sources: state().sources,
    startedAt: '2026-07-19T00:00:00.000Z',
    endedAt: status === 'compacting' ? null : '2026-07-19T00:00:01.000Z',
    error: status === 'failed' ? 'Mock context compaction failed' : null,
  };
}
