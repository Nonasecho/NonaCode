import { describe, expect, it, vi } from 'vitest';
import type { ChatStreamingService } from '../../contracts/ChatStreamingService';
import {
  chatResponseActionInput,
  startChatResponseInput,
  type ChatAssistantResponseStatus,
  type ChatStreamingListener,
  type ChatStreamingResult,
  type ChatStreamingUpdate,
} from '../../domain/chatStreaming';
import type { ChatMessage } from '../../domain/chatTranscript';
import type { ChatToolCallSnapshot } from '../../domain/chatTools';
import { ChatStreamingController } from './ChatStreamingController';

const scope = startChatResponseInput(
  '/mock/workspace',
  'conversation-1',
  'message-user-1',
  'gpt-5-codex',
  'agent',
);

function assistantMessage(
  status: ChatAssistantResponseStatus,
  overrides: Partial<ChatMessage> = {},
): ChatMessage {
  const terminal = status === 'completed' || status === 'stopped' || status === 'failed';
  return {
    id: 'message-assistant-1',
    workspacePath: scope.workspacePath,
    conversationId: scope.conversationId,
    role: 'assistant',
    content: status === 'pending' || status === 'thinking' ? '' : 'done',
    createdAt: '2026-07-18T00:00:00.000Z',
    sequence: 2,
    assistant: {
      triggerMessageId: scope.triggerMessageId,
      runId: 'assistant-run-1',
      attempt: 1,
      status,
      thinking: status === 'pending' ? '' : 'thinking',
      modelId: scope.modelId,
      modeId: scope.modeId,
      usage: status === 'pending'
        ? null
        : { inputTokens: 10, outputTokens: terminal ? 4 : 0, totalTokens: terminal ? 14 : 10, elapsedMs: terminal ? 100 : 40 },
      startedAt: '2026-07-18T00:00:00.000Z',
      updatedAt: '2026-07-18T00:00:00.000Z',
      endedAt: terminal ? '2026-07-18T00:00:00.000Z' : null,
      error: status === 'failed' ? 'failed' : null,
    },
    ...overrides,
  };
}

function result(message: ChatMessage): ChatStreamingResult {
  return {
    workspacePath: message.workspacePath,
    conversationId: message.conversationId,
    message,
  };
}

function toolCall(status: ChatToolCallSnapshot['status']): ChatToolCallSnapshot {
  const decided = status !== 'awaitingApproval';
  const started = status === 'running' || status === 'succeeded';
  return {
    id: 'call-1',
    assistantMessageId: 'message-assistant-1',
    runId: 'assistant-run-1',
    attempt: 1,
    tool: { id: 'tool-1', label: 'Tool', description: 'Description' },
    inputFields: [],
    approvalReason: 'Reason',
    status,
    requestedAt: '2026-07-18T00:00:01.000Z',
    decidedAt: decided ? '2026-07-18T00:00:02.000Z' : null,
    startedAt: started ? '2026-07-18T00:00:03.000Z' : null,
    endedAt: status === 'succeeded' ? '2026-07-18T00:00:04.000Z' : null,
    result: status === 'succeeded'
      ? { kind: 'success', summary: 'Done', output: 'ok', error: null, durationMs: 1 }
      : null,
  };
}

function createService(overrides: Partial<ChatStreamingService> = {}): ChatStreamingService {
  return {
    startResponse: vi.fn(async (_input, listener) => {
      listener({ kind: 'started', message: assistantMessage('pending') });
      listener({ kind: 'thinkingDelta', message: assistantMessage('thinking') });
      listener({ kind: 'completed', message: assistantMessage('completed') });
      return result(assistantMessage('completed'));
    }),
    stopResponse: vi.fn(async () => result(assistantMessage('stopped'))),
    retryResponse: vi.fn(async (_input, listener) => {
      listener({
        kind: 'retryStarted',
        message: assistantMessage('pending', {
          assistant: { ...assistantMessage('pending').assistant!, runId: 'assistant-run-2', attempt: 2 },
        }),
      });
      const completed = assistantMessage('completed', {
        assistant: { ...assistantMessage('completed').assistant!, runId: 'assistant-run-2', attempt: 2 },
      });
      listener({ kind: 'completed', message: completed });
      return result(completed);
    }),
    ...overrides,
  };
}

describe('ChatStreamingController', () => {
  it('guards active scope and delegates validated start updates/results', async () => {
    const service = createService();
    const controller = new ChatStreamingController(service);
    const updates: ChatStreamingUpdate[] = [];
    controller.setActiveScope(scope.workspacePath, scope.conversationId);

    await expect(controller.startResponse(scope, (update) => updates.push(update))).resolves.toEqual(
      result(assistantMessage('completed')),
    );
    expect(updates.map((update) => update.kind)).toEqual(['started', 'thinkingDelta', 'completed']);
    expect(service.startResponse).toHaveBeenCalledWith(scope, expect.any(Function));

    await expect(controller.startResponse(
      { ...scope, conversationId: 'conversation-2' },
      vi.fn(),
    )).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('drops stale updates and terminal success after scope or replacement changes', async () => {
    const listeners: ChatStreamingListener[] = [];
    const resolvers: Array<(value: ChatStreamingResult) => void> = [];
    const service = createService({
      startResponse: vi.fn((_input, listener) => new Promise<ChatStreamingResult>((resolve) => {
        listeners.push(listener);
        resolvers.push(resolve);
      })),
    });
    const controller = new ChatStreamingController(service);
    const received: string[] = [];
    controller.setActiveScope(scope.workspacePath, scope.conversationId);
    const first = controller.startResponse(scope, (update) => received.push(`first:${update.kind}`));
    const second = controller.startResponse(scope, (update) => received.push(`second:${update.kind}`));

    listeners[0]({ kind: 'started', message: assistantMessage('pending') });
    listeners[1]({ kind: 'started', message: assistantMessage('pending') });
    listeners[1]({ kind: 'completed', message: assistantMessage('completed') });
    resolvers[0](result(assistantMessage('completed')));
    resolvers[1](result(assistantMessage('completed')));

    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toEqual(result(assistantMessage('completed')));
    expect(received).toEqual(['second:started', 'second:completed']);

    const third = controller.startResponse(scope, vi.fn());
    controller.setActiveScope('/other', 'conversation-2');
    listeners[2]({ kind: 'completed', message: assistantMessage('completed') });
    resolvers[2](result(assistantMessage('completed')));
    await expect(third).resolves.toBeNull();
  });

  it('drops stale start and stop failures after a scope change', async () => {
    let rejectStart!: (reason: Error) => void;
    let rejectStop!: (reason: Error) => void;
    const service = createService({
      startResponse: vi.fn(() => new Promise<ChatStreamingResult>((_, reject) => { rejectStart = reject; })),
      stopResponse: vi.fn(() => new Promise<ChatStreamingResult>((_, reject) => { rejectStop = reject; })),
    });
    const controller = new ChatStreamingController(service);
    controller.setActiveScope(scope.workspacePath, scope.conversationId);
    const start = controller.startResponse(scope, vi.fn());
    const stop = controller.stopResponse(chatResponseActionInput(
      scope.workspacePath,
      scope.conversationId,
      'message-assistant-1',
    ));
    controller.setActiveScope('/other', 'conversation-2');
    rejectStart(new Error('late start failure'));
    rejectStop(new Error('late stop failure'));

    await expect(start).resolves.toBeNull();
    await expect(stop).resolves.toBeNull();
  });

  it('delegates same-slot retry and validates stopped output', async () => {
    const service = createService();
    const controller = new ChatStreamingController(service);
    const action = chatResponseActionInput(
      scope.workspacePath,
      scope.conversationId,
      'message-assistant-1',
    );
    controller.setActiveScope(scope.workspacePath, scope.conversationId);
    const retryUpdates: ChatStreamingUpdate[] = [];

    const retried = await controller.retryResponse(action, (update) => retryUpdates.push(update));
    expect(retried?.message).toMatchObject({
      id: action.assistantMessageId,
      assistant: { attempt: 2, runId: 'assistant-run-2', status: 'completed' },
    });
    expect(retryUpdates.map((update) => update.kind)).toEqual(['retryStarted', 'completed']);
    await expect(controller.stopResponse(action)).resolves.toEqual(result(assistantMessage('stopped')));
  });

  it('rejects invalid update transitions, usage and terminal results', async () => {
    const invalidUpdateService = createService({
      startResponse: vi.fn(async (_input, listener) => {
        listener({ kind: 'started', message: assistantMessage('thinking') });
        return result(assistantMessage('completed'));
      }),
    });
    const invalidUsageService = createService({
      startResponse: vi.fn(async (_input, listener) => {
        listener({ kind: 'started', message: assistantMessage('pending') });
        listener({ kind: 'thinkingDelta', message: assistantMessage('thinking') });
        listener({
          kind: 'contentDelta',
          message: assistantMessage('streaming', {
            assistant: {
              ...assistantMessage('streaming').assistant!,
              usage: { inputTokens: 10, outputTokens: 0, totalTokens: 99, elapsedMs: 20 },
            },
          }),
        });
        return result(assistantMessage('completed'));
      }),
    });
    const invalidResultService = createService({
      startResponse: vi.fn(async () => result(assistantMessage('streaming'))),
    });

    for (const service of [invalidUpdateService, invalidUsageService, invalidResultService]) {
      const controller = new ChatStreamingController(service);
      controller.setActiveScope(scope.workspacePath, scope.conversationId);
      await expect(controller.startResponse(scope, vi.fn())).rejects.toMatchObject({ code: 'IPC_ERROR' });
    }
  });

  it('validates tool-call identity and rejects skipped tool transitions', async () => {
    const requested = assistantMessage('awaitingApproval', {
      assistant: { ...assistantMessage('awaitingApproval').assistant!, toolCalls: [toolCall('awaitingApproval')] },
    });
    const invalidSucceeded = assistantMessage('streaming', {
      assistant: { ...assistantMessage('streaming').assistant!, toolCalls: [toolCall('succeeded')] },
    });
    const service = createService({
      startResponse: vi.fn(async (_input, listener) => {
        listener({ kind: 'toolRequested', message: requested });
        listener({ kind: 'toolSucceeded', message: invalidSucceeded });
        return result(assistantMessage('completed'));
      }),
    });
    const controller = new ChatStreamingController(service);
    controller.setActiveScope(scope.workspacePath, scope.conversationId);
    await expect(controller.startResponse(scope, vi.fn())).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });
});
