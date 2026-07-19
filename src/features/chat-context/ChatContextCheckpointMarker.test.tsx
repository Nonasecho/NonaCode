import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  CHAT_CONTEXT_SOURCE_ORDER,
  projectChatContextTranscriptEntries,
  type ChatContextCheckpoint,
} from '../../domain/chatContext';
import type { ChatMessage } from '../../domain/chatTranscript';
import { ChatContextCheckpointMarker } from './ChatContextCheckpointMarker';

describe('ChatContextCheckpointMarker', () => {
  it('projects a non-message marker immediately after its compacted sequence boundary', () => {
    const messages: ChatMessage[] = [message('m1', 1), message('m2', 2), message('m3', 3)];
    const checkpoint = completedCheckpoint();
    const entries = projectChatContextTranscriptEntries(messages, [checkpoint]);
    expect(entries.map((entry) => entry.kind === 'message' ? entry.message.id : entry.checkpoint.id)).toEqual([
      'm1',
      'm2',
      'checkpoint-2',
      'm3',
    ]);
    expect(messages).toHaveLength(3);
  });

  it('renders bounded summary/facts and omits failed checkpoint attempts', () => {
    const checkpoint = completedCheckpoint();
    const { rerender } = render(<ChatContextCheckpointMarker checkpoint={checkpoint} />);
    expect(screen.getByLabelText('Context checkpoint generation 2')).toHaveAttribute('data-context-checkpoint-id', 'checkpoint-2');
    expect(screen.getByText('Compacted summary')).toBeInTheDocument();
    expect(screen.getByText('Canonical history remains complete')).toBeInTheDocument();

    rerender(<ChatContextCheckpointMarker checkpoint={{ ...checkpoint, status: 'failed', afterTokens: null, summary: '', retainedFacts: [], error: 'failed' }} />);
    expect(screen.queryByLabelText('Context checkpoint generation 2')).not.toBeInTheDocument();
  });
});

function completedCheckpoint(): ChatContextCheckpoint {
  return {
    id: 'checkpoint-2',
    generation: 2,
    trigger: 'automatic',
    status: 'completed',
    compactedThroughSequence: 2,
    beforeTokens: 6_580,
    afterTokens: 2_020,
    summary: 'Compacted summary',
    retainedFacts: ['Canonical history remains complete'],
    sources: CHAT_CONTEXT_SOURCE_ORDER.map((kind) => ({
      kind,
      label: kind,
      description: `${kind} source`,
      tokens: 0,
      injectionStatus: 'excluded',
    })),
    startedAt: '2026-07-19T00:00:00.000Z',
    endedAt: '2026-07-19T00:00:01.000Z',
    error: null,
  };
}

function message(id: string, sequence: number): ChatMessage {
  return {
    id,
    workspacePath: '/mock/workspace',
    conversationId: 'conversation-1',
    role: sequence % 2 === 0 ? 'assistant' : 'user',
    content: id,
    createdAt: '2026-07-19T00:00:00.000Z',
    sequence,
  };
}
