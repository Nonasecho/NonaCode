import { describe, expect, it, vi } from 'vitest';
import type { ChatToolApprovalService } from '../../contracts/ChatToolApprovalService';
import type { ChatMessage } from '../../domain/chatTranscript';
import {
  chatToolDecisionInput,
  chatToolScopeInput,
  type ChatToolDecisionResult,
  type ChatToolScopeState,
} from '../../domain/chatTools';
import { ChatToolApprovalController } from './ChatToolApprovalController';

const scope = chatToolScopeInput('/mock/workspace', 'conversation-1');

function message(status: 'awaitingApproval' | 'toolRunning' | 'streaming' = 'awaitingApproval'): ChatMessage {
  const rejected = status === 'streaming';
  return {
    id: 'assistant-1',
    workspacePath: scope.workspacePath,
    conversationId: scope.conversationId,
    role: 'assistant',
    content: '',
    createdAt: '2026-07-18T00:00:00.000Z',
    sequence: 2,
    assistant: {
      triggerMessageId: 'user-1',
      runId: 'run-1',
      attempt: 1,
      status,
      thinking: 'thinking',
      modelId: 'gpt-5-codex',
      modeId: 'agent',
      usage: { inputTokens: 1, outputTokens: 0, totalTokens: 1, elapsedMs: 1 },
      startedAt: '2026-07-18T00:00:00.000Z',
      updatedAt: '2026-07-18T00:00:01.000Z',
      endedAt: null,
      error: null,
      toolCalls: [{
        id: 'call-1',
        assistantMessageId: 'assistant-1',
        runId: 'run-1',
        attempt: 1,
        tool: { id: 'tool-1', label: 'Tool', description: 'Description' },
        inputFields: [],
        approvalReason: 'Reason',
        status: rejected ? 'rejected' : status === 'toolRunning' ? 'approved' : 'awaitingApproval',
        requestedAt: '2026-07-18T00:00:01.000Z',
        decidedAt: rejected || status === 'toolRunning' ? '2026-07-18T00:00:02.000Z' : null,
        startedAt: null,
        endedAt: rejected ? '2026-07-18T00:00:02.000Z' : null,
        result: rejected ? { kind: 'denied', summary: 'Denied', output: null, error: null, durationMs: 0 } : null,
      }],
    },
  };
}

function service(overrides: Partial<ChatToolApprovalService> = {}): ChatToolApprovalService {
  return {
    getScopeState: vi.fn(async () => ({ ...scope, message: message() })),
    followScope: vi.fn(async () => null),
    decideToolCall: vi.fn(async (input) => ({
      ...scope,
      message: input.decision === 'approve' ? message('toolRunning') : message('streaming'),
    })),
    ...overrides,
  };
}

describe('ChatToolApprovalController', () => {
  it('guards scope and validates state/decision results', async () => {
    const target = service();
    const controller = new ChatToolApprovalController(target);
    controller.setActiveScope(scope.workspacePath, scope.conversationId);
    await expect(controller.getScopeState(scope)).resolves.toEqual({ ...scope, message: message() });
    const decision = chatToolDecisionInput(
      scope.workspacePath,
      scope.conversationId,
      'assistant-1',
      'run-1',
      1,
      'call-1',
      'approve',
    );
    await expect(controller.decideToolCall(decision)).resolves.toMatchObject({ message: { assistant: { toolCalls: [{ status: 'approved' }] } } });
    await expect(controller.getScopeState(chatToolScopeInput('/other', 'conversation-2')))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('drops stale success and failure after scope/replacement changes', async () => {
    const resolvers: Array<(value: Awaited<ReturnType<ChatToolApprovalService['getScopeState']>>) => void> = [];
    let rejectDecision!: (reason: Error) => void;
    const target = service({
      getScopeState: vi.fn(() => new Promise<ChatToolScopeState>((resolve) => { resolvers.push(resolve); })),
      decideToolCall: vi.fn(() => new Promise<ChatToolDecisionResult>((_, reject) => { rejectDecision = reject; })),
    });
    const controller = new ChatToolApprovalController(target);
    controller.setActiveScope(scope.workspacePath, scope.conversationId);
    const first = controller.getScopeState(scope);
    const second = controller.getScopeState(scope);
    resolvers[0]({ ...scope, message: message() });
    resolvers[1]({ ...scope, message: message() });
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toEqual({ ...scope, message: message() });

    const decision = controller.decideToolCall(chatToolDecisionInput(
      scope.workspacePath, scope.conversationId, 'assistant-1', 'run-1', 1, 'call-1', 'approve',
    ));
    controller.setActiveScope('/other', 'conversation-2');
    rejectDecision(new Error('late failure'));
    await expect(decision).resolves.toBeNull();
  });

  it('rejects malformed service output', async () => {
    const target = service({
      getScopeState: vi.fn(async () => ({ ...scope, workspacePath: '/other', message: null })),
      decideToolCall: vi.fn(async () => ({ ...scope, message: message() })),
    });
    const controller = new ChatToolApprovalController(target);
    controller.setActiveScope(scope.workspacePath, scope.conversationId);
    await expect(controller.getScopeState(scope)).rejects.toMatchObject({ code: 'IPC_ERROR' });
    await expect(controller.decideToolCall(chatToolDecisionInput(
      scope.workspacePath, scope.conversationId, 'assistant-1', 'run-1', 1, 'call-1', 'reject',
    ))).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });
});
