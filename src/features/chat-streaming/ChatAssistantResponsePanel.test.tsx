import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ChatAssistantResponseStatus } from '../../domain/chatStreaming';
import type { ChatMessage } from '../../domain/chatTranscript';
import { I18nProvider } from '../../i18n';
import { ChatAssistantResponsePanel } from './ChatAssistantResponsePanel';

function message(status: ChatAssistantResponseStatus): ChatMessage {
  const terminal = status === 'completed' || status === 'stopped' || status === 'failed';
  return {
    id: 'message-assistant-1',
    workspacePath: '/mock/workspace',
    conversationId: 'conversation-1',
    role: 'assistant',
    content: 'Assistant content',
    createdAt: '2026-07-18T00:00:00.000Z',
    sequence: 2,
    assistant: {
      triggerMessageId: 'message-user-1',
      runId: 'assistant-run-1',
      attempt: 1,
      status,
      thinking: 'Checked the typed response contract.',
      modelId: 'gpt-5-codex',
      modeId: 'agent',
      usage: { inputTokens: 20, outputTokens: 8, totalTokens: 28, elapsedMs: 1_250 },
      startedAt: '2026-07-18T00:00:00.000Z',
      updatedAt: '2026-07-18T00:00:01.250Z',
      endedAt: terminal ? '2026-07-18T00:00:01.250Z' : null,
      error: status === 'failed' ? 'Mock response failed' : null,
    },
  };
}

function renderPanel(
  value: ChatMessage,
  options: { actionPending?: boolean; onRetry?: (message: ChatMessage) => void } = {},
) {
  return render(
    <ChatAssistantResponsePanel
      message={value}
      actionPending={options.actionPending ?? false}
      onRetry={options.onRetry}
    >
      <p>{value.content}</p>
    </ChatAssistantResponsePanel>,
  );
}

describe('ChatAssistantResponsePanel', () => {
  it('keeps active thinking expanded and renders progressive usage/cursor state', () => {
    renderPanel(message('streaming'));

    expect(screen.getByRole('button', { name: '正在思考' })).toBeDisabled();
    expect(screen.getByText('Checked the typed response contract.')).toBeInTheDocument();
    expect(screen.getByLabelText('响应正在生成')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('正在生成');
    expect(screen.getByLabelText('响应用量')).toHaveTextContent('20 输入 · 8 输出 · 共 28 Token · 1.3 s');
  });

  it('collapses terminal thinking by default and allows explicit expansion', () => {
    renderPanel(message('completed'));

    expect(screen.queryByText('Checked the typed response contract.')).not.toBeInTheDocument();
    const expand = screen.getByRole('button', { name: '展开思考过程' });
    expect(expand).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(expand);
    expect(screen.getByText('Checked the typed response contract.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '收起思考过程' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByRole('button', { name: '重试响应' })).not.toBeInTheDocument();
  });

  it('shows failed/stopped retry controls and locks an in-flight retry', () => {
    const onRetry = vi.fn();
    const failed = message('failed');
    const { rerender } = renderPanel(failed, { onRetry });

    expect(screen.getByRole('alert')).toHaveTextContent('Mock response failed');
    fireEvent.click(screen.getByRole('button', { name: '重试响应' }));
    expect(onRetry).toHaveBeenCalledWith(failed);

    rerender(
      <ChatAssistantResponsePanel message={message('stopped')} actionPending onRetry={onRetry}>
        <p>Stopped content</p>
      </ChatAssistantResponsePanel>,
    );
    expect(screen.getByRole('button', { name: '重试响应' })).toBeDisabled();
    expect(screen.getByText('正在重试')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('已停止');
  });

  it('renders usage and streaming status in en-US', () => {
    const value = message('streaming');
    render(
      <I18nProvider initialLocale="en-US">
        <ChatAssistantResponsePanel message={value} actionPending={false}>
          <p>{value.content}</p>
        </ChatAssistantResponsePanel>
      </I18nProvider>,
    );

    expect(screen.getByRole('button', { name: 'Thinking' })).toBeDisabled();
    expect(screen.getByLabelText('Response usage')).toHaveTextContent('20 input · 8 output · 28 tokens · 1.3 s');
    expect(screen.getByRole('status')).toHaveTextContent('Generating');
  });

  it('annotates a truncated response with its stop reason', () => {
    const truncated = message('completed');
    const base: NonNullable<ChatMessage['assistant']> = truncated.assistant!;
    truncated.assistant = {
      ...base,
      triggerMessageId: base.triggerMessageId,
      runId: base.runId,
      attempt: base.attempt,
      status: base.status,
      modelId: base.modelId,
      modeId: base.modeId,
      thinking: base.thinking,
      usage: base.usage,
      startedAt: base.startedAt,
      updatedAt: base.updatedAt,
      endedAt: base.endedAt,
      error: base.error,
      toolCalls: base.toolCalls,
      requestPayload: base.requestPayload,
      stopReason: 'max_tokens',
    };
    renderPanel(truncated);

    expect(screen.getByLabelText('回答被截断')).toHaveTextContent('回答被截断（max_tokens）');
  });

  it('does not annotate a normal stop reason', () => {
    const normal = message('completed');
    const base: NonNullable<ChatMessage['assistant']> = normal.assistant!;
    normal.assistant = {
      ...base,
      triggerMessageId: base.triggerMessageId,
      runId: base.runId,
      attempt: base.attempt,
      status: base.status,
      modelId: base.modelId,
      modeId: base.modeId,
      thinking: base.thinking,
      usage: base.usage,
      startedAt: base.startedAt,
      updatedAt: base.updatedAt,
      endedAt: base.endedAt,
      error: base.error,
      toolCalls: base.toolCalls,
      requestPayload: base.requestPayload,
      stopReason: 'end_turn',
    };
    renderPanel(normal);

    expect(screen.queryByLabelText('回答被截断')).not.toBeInTheDocument();
  });
});
