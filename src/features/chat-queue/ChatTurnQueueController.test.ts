import { describe, expect, it, vi } from 'vitest';
import type { ChatComposerService } from '../../contracts/ChatComposerService';
import type { ChatStreamingService } from '../../contracts/ChatStreamingService';
import type { ChatTurnQueueService } from '../../contracts/ChatTurnQueueService';
import {
  chatComposerScopeInput,
  sendChatMessageInput,
  type ChatComposerContext,
  type SendChatMessageResult,
} from '../../domain/chatComposer';
import type { ChatStreamingListener, ChatStreamingResult } from '../../domain/chatStreaming';
import { chatTurnQueueActionInput, type ChatQueuedTurn, type ChatTurnQueueSnapshot } from '../../domain/chatTurnQueue';
import type { ChatMessage } from '../../domain/chatTranscript';
import { ChatTurnQueueController } from './ChatTurnQueueController';

const scope = chatComposerScopeInput('/mock/workspace', 'conversation-1');
const context: ChatComposerContext = {
  workingDirectory: '/mock/workspace',
  modelId: 'gpt-5-codex',
  modeId: 'agent',
  attachments: [],
};

function item(status: ChatQueuedTurn['status'] = 'queued'): ChatQueuedTurn {
  return {
    id: 'queue-1',
    ...scope,
    content: 'next turn',
    context,
    estimatedTokens: 260,
    position: 1,
    status,
    createdAt: '2026-07-18T00:00:00.000Z',
    updatedAt: '2026-07-18T00:00:00.000Z',
    error: status === 'blocked' ? 'send failed' : null,
  };
}

function snapshot(items: ChatQueuedTurn[] = [item()], paused = false): ChatTurnQueueSnapshot {
  return { ...scope, paused, items };
}

function userMessage(): ChatMessage {
  return {
    id: 'user-1',
    ...scope,
    role: 'user',
    content: 'next turn',
    createdAt: '2026-07-18T00:00:01.000Z',
    sequence: 1,
  };
}

function assistantMessage(): ChatMessage {
  return {
    id: 'assistant-1',
    ...scope,
    role: 'assistant',
    content: 'done',
    createdAt: '2026-07-18T00:00:02.000Z',
    sequence: 2,
    assistant: {
      triggerMessageId: 'user-1',
      runId: 'run-1',
      attempt: 1,
      status: 'completed',
      thinking: 'thinking',
      modelId: context.modelId,
      modeId: context.modeId,
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, elapsedMs: 1 },
      startedAt: '2026-07-18T00:00:02.000Z',
      updatedAt: '2026-07-18T00:00:03.000Z',
      endedAt: '2026-07-18T00:00:03.000Z',
      error: null,
      toolCalls: [],
    },
  };
}

function queueService(overrides: Partial<ChatTurnQueueService> = {}): ChatTurnQueueService {
  return {
    list: vi.fn(async () => snapshot()),
    enqueue: vi.fn(async () => ({ ...scope, item: item(), acceptedContext: context, snapshot: snapshot() })),
    remove: vi.fn(async () => snapshot([])),
    pause: vi.fn(async () => snapshot([item()], true)),
    resume: vi.fn(async () => snapshot()),
    claimNext: vi.fn(async () => ({ ...scope, item: item('sending'), snapshot: snapshot([item('sending')]) })),
    complete: vi.fn(async () => snapshot([])),
    block: vi.fn(async () => snapshot([item('blocked')], true)),
    ...overrides,
  };
}

function composerService(overrides: Partial<ChatComposerService> = {}): ChatComposerService {
  return {
    loadConfiguration: vi.fn(),
    createAndSendMessage: vi.fn(async () => { throw new Error('Unexpected atomic send'); }),
    sendMessage: vi.fn(async () => ({ ...scope, message: userMessage(), acceptedContext: context })),
    ...overrides,
  };
}

function streamingService(overrides: Partial<ChatStreamingService> = {}): ChatStreamingService {
  const terminal: ChatStreamingResult = { ...scope, message: assistantMessage() };
  return {
    startResponse: vi.fn(async (_input, listener) => {
      listener({ kind: 'completed', message: assistantMessage() });
      return terminal;
    }),
    stopResponse: vi.fn(async () => terminal),
    retryResponse: vi.fn(async () => terminal),
    ...overrides,
  };
}

describe('ChatTurnQueueController', () => {
  it('guards scope and validates list/enqueue/action snapshots', async () => {
    const queue = queueService();
    const controller = new ChatTurnQueueController(queue, composerService(), streamingService());
    controller.setActiveScope(scope.workspacePath, scope.conversationId);
    await expect(controller.list(scope)).resolves.toEqual(snapshot());
    await expect(controller.enqueue(sendChatMessageInput(scope.workspacePath, scope.conversationId, ' next turn ', context)))
      .resolves.toMatchObject({ item: { content: 'next turn' } });
    await expect(controller.remove(chatTurnQueueActionInput(scope.workspacePath, scope.conversationId, 'queue-1')))
      .resolves.toEqual(snapshot([]));
    await expect(controller.list(chatComposerScopeInput('/other', 'conversation-2')))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('claims, sends, completes and starts one queued assistant response', async () => {
    const queue = queueService();
    const composer = composerService();
    const streaming = streamingService();
    const controller = new ChatTurnQueueController(queue, composer, streaming);
    const updates: string[] = [];
    controller.setActiveScope(scope.workspacePath, scope.conversationId);
    const result = await controller.consumeNext(scope, (update) => {
      updates.push(update.streaming?.kind ?? `queue:${update.queue.items.length}`);
    }, 'Queued message failed');

    expect(result).toMatchObject({ sent: { message: { id: 'user-1' } }, terminal: { message: { id: 'assistant-1' } } });
    expect(queue.claimNext).toHaveBeenCalledWith(scope);
    expect(queue.complete).toHaveBeenCalledWith({ ...scope, queueItemId: 'queue-1' });
    expect(composer.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ content: 'next turn' }));
    expect(streaming.startResponse).toHaveBeenCalledWith(expect.objectContaining({ triggerMessageId: 'user-1' }), expect.any(Function));
    expect(streaming.startResponse).toHaveBeenCalledWith(expect.objectContaining({
      taskConstraint: { requestedAction: 'auto', reviewPolicy: 'auto' },
    }), expect.any(Function));
    expect(updates).toEqual(['queue:1', 'queue:0', 'completed']);
  });

  it('rejects enqueue results whose accepted task constraint drifts from the queued context', async () => {
    const queuedContext: ChatComposerContext = {
      ...context,
      modeId: undefined,
      taskConstraint: { requestedAction: 'plan', reviewPolicy: 'auto' },
    };
    const resultContext: ChatComposerContext = {
      ...queuedContext,
      taskConstraint: { requestedAction: 'answer', reviewPolicy: 'auto' },
    };
    const queue = queueService({
      enqueue: vi.fn(async () => ({
        ...scope,
        item: { ...item(), context: queuedContext },
        acceptedContext: resultContext,
        snapshot: snapshot([{ ...item(), context: queuedContext }]),
      })),
    });
    const controller = new ChatTurnQueueController(queue, composerService(), streamingService());
    controller.setActiveScope(scope.workspacePath, scope.conversationId);
    await expect(controller.enqueue(sendChatMessageInput(scope.workspacePath, scope.conversationId, 'next turn', queuedContext)))
      .rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('blocks the claimed head on send failure and preserves stale canonical work', async () => {
    let rejectSend!: (reason: Error) => void;
    const queue = queueService();
    const composer = composerService({
      sendMessage: vi.fn(() => new Promise<SendChatMessageResult>((_, reject) => { rejectSend = reject; })),
    });
    const controller = new ChatTurnQueueController(queue, composer, streamingService());
    controller.setActiveScope(scope.workspacePath, scope.conversationId);
    const pending = controller.consumeNext(scope, vi.fn(), 'Queued message failed');
    await vi.waitFor(() => expect(composer.sendMessage).toHaveBeenCalled());
    controller.setActiveScope('/other', 'conversation-2');
    rejectSend(new Error('send failed'));

    await expect(pending).resolves.toBeNull();
    await vi.waitFor(() => expect(queue.block).toHaveBeenCalledWith({ ...scope, queueItemId: 'queue-1', error: 'Queued message failed' }));
  });

  it('releases a stuck sending slot by completing the claimed item when the send already happened', async () => {
    // Post-send failure (`startResponse`): the turn is already in the
    // conversation, so blocking (resume would duplicate the send) or removing
    // (the backend refuses a `sending` item) would leave the queue wedged on
    // "A queued turn is already sending" forever. Complete the item instead.
    const queue = queueService();
    const composer = composerService();
    const streaming = streamingService({
      startResponse: vi.fn(() => Promise.reject(new Error('stream start failed'))),
    });
    const controller = new ChatTurnQueueController(queue, composer, streaming);
    controller.setActiveScope(scope.workspacePath, scope.conversationId);

    await expect(controller.consumeNext(scope, vi.fn(), 'Queued message failed'))
      .rejects.toMatchObject({ message: 'stream start failed' });
    expect(queue.block).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(queue.complete).toHaveBeenCalledWith({ ...scope, queueItemId: 'queue-1' }));
  });

  it('blocks the claimed head when the claim snapshot is malformed', async () => {
    // Regression guard: the claimed item must be captured *before* snapshot
    // validation so a malformed claim still routes through the catch path and
    // releases the `sending` slot via `block` — otherwise the queue wedges on
    // "A queued turn is already sending" until the backend's stale-sending
    // self-heal fires.
    const composer = composerService();
    const queue = queueService({
      claimNext: vi.fn(async () => ({
        ...scope,
        item: item('sending'),
        snapshot: { ...snapshot([item('sending')]), workspacePath: '/other' },
      })),
    });
    const controller = new ChatTurnQueueController(queue, composer, streamingService());
    controller.setActiveScope(scope.workspacePath, scope.conversationId);

    await expect(controller.consumeNext(scope, vi.fn(), 'Queued message failed'))
      .rejects.toMatchObject({ code: 'IPC_ERROR' });
    // No composer call may happen for a malformed claim: the send is only
    // reached after full snapshot validation.
    expect(composer.sendMessage).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(queue.block).toHaveBeenCalledWith({ ...scope, queueItemId: 'queue-1', error: 'Queued message failed' }));
  });

  it('projects canonical streaming updates after the owning scope becomes active again', async () => {
    let emit!: ChatStreamingListener;
    let resolveTerminal!: (result: ChatStreamingResult) => void;
    const terminal = { ...scope, message: assistantMessage() };
    const streaming = streamingService({
      startResponse: vi.fn((_input, listener) => {
        emit = listener;
        return new Promise<ChatStreamingResult>((resolve) => { resolveTerminal = resolve; });
      }),
    });
    const controller = new ChatTurnQueueController(queueService(), composerService(), streaming);
    const updates: string[] = [];
    controller.setActiveScope(scope.workspacePath, scope.conversationId);
    const pending = controller.consumeNext(scope, (update) => {
      updates.push(update.streaming?.kind ?? `queue:${update.queue.items.length}`);
    }, 'Queued message failed');
    await vi.waitFor(() => expect(streaming.startResponse).toHaveBeenCalled());
    updates.length = 0;

    controller.setActiveScope('/other', 'conversation-2');
    controller.setActiveScope(scope.workspacePath, scope.conversationId);
    emit({ kind: 'completed', message: assistantMessage() });
    resolveTerminal(terminal);

    await expect(pending).resolves.toBeNull();
    expect(updates).toEqual(['completed']);
  });

  it('drops stale list success/failure and rejects malformed snapshots', async () => {
    const resolvers: Array<(value: ChatTurnQueueSnapshot) => void> = [];
    const queue = queueService({
      list: vi.fn(() => new Promise<ChatTurnQueueSnapshot>((resolve) => { resolvers.push(resolve); })),
      enqueue: vi.fn(async () => ({ ...scope, item: item(), acceptedContext: context, snapshot: { ...snapshot(), workspacePath: '/other' } })),
    });
    const controller = new ChatTurnQueueController(queue, composerService(), streamingService());
    controller.setActiveScope(scope.workspacePath, scope.conversationId);
    const first = controller.list(scope);
    const second = controller.list(scope);
    resolvers[0](snapshot());
    resolvers[1](snapshot());
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toEqual(snapshot());
    await expect(controller.enqueue(sendChatMessageInput(scope.workspacePath, scope.conversationId, 'next turn', context)))
      .rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('cancels an in-flight queued response via the queue controller epoch (not sub-controller epochs)', async () => {
    // The consume pipeline builds fresh composer/streaming controllers per
    // call. Invalidation must therefore come from the *queue* controller's own
    // epoch machinery: `cancelPending` bumps `consumeEpoch`, and the terminal
    // result is re-checked against it, so the queued turn resolves to null
    // instead of racing a user cancel.
    let resolveTerminal!: (result: ChatStreamingResult) => void;
    const terminal = { ...scope, message: assistantMessage() };
    const streaming = streamingService({
      startResponse: vi.fn((_input, listener) => {
        listener({
          kind: 'contentDelta',
          message: {
            ...assistantMessage(),
            content: 'partial',
            assistant: { ...assistantMessage().assistant!, status: 'streaming', endedAt: null },
          },
        });
        return new Promise<ChatStreamingResult>((resolve) => { resolveTerminal = resolve; });
      }),
    });
    const composer = composerService();
    const controller = new ChatTurnQueueController(queueService(), composer, streaming);
    controller.setActiveScope(scope.workspacePath, scope.conversationId);
    const pending = controller.consumeNext(scope, vi.fn(), 'Queued message failed');
    await vi.waitFor(() => expect(streaming.startResponse).toHaveBeenCalled());

    controller.cancelPending();
    resolveTerminal(terminal);

    await expect(pending).resolves.toBeNull();
    // The send itself already landed (the user message is in the
    // conversation); cancellation only stops the queue from treating the
    // terminal result as fresh work.
    expect(composer.sendMessage).toHaveBeenCalledTimes(1);
  });
});

