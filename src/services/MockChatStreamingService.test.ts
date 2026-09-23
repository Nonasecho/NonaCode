import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  chatResponseActionInput,
  startChatResponseInput,
  type ChatStreamingUpdate,
} from '../domain/chatStreaming';
import type { ChatMessage } from '../domain/chatTranscript';
import type { ChatComposerModeId } from '../domain/chatComposer';
import { MockChatMessageStore } from '../mocks/chatMessageStore';
import { CHAT_STREAM_FAILURE_PROMPT_FIXTURE } from '../mocks/fixtures/chatStreamingFixtures';
import {
  CHAT_TOOL_APPROVAL_PROMPT_FIXTURE,
  CHAT_TOOL_FAILURE_PROMPT_FIXTURE,
} from '../mocks/fixtures/chatStreamingFixtures';
import { chatToolDecisionInput, chatToolFollowInput, chatToolScopeInput } from '../domain/chatTools';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { MockProviderModelStore } from '../mocks/MockProviderModelStore';
import { MockChatStreamingService } from './MockChatStreamingService';

function userMessage(id: string, content: string, sequence: number): ChatMessage {
  return {
    id,
    workspacePath: '/mock/workspace',
    conversationId: 'conversation-architecture',
    role: 'user',
    content,
    createdAt: '2026-07-18T00:00:00.000Z',
    sequence,
  };
}

describe('MockChatStreamingService', () => {
  let runtime: ScenarioRuntime;
  let store: MockChatMessageStore;
  let modelStore: MockProviderModelStore;
  let service: MockChatStreamingService;
  let updates: ChatStreamingUpdate[];

  beforeEach(() => {
    vi.useFakeTimers();
    runtime = new ScenarioRuntime();
    store = new MockChatMessageStore();
    modelStore = new MockProviderModelStore(runtime);
    service = new MockChatStreamingService(runtime, store, modelStore);
    updates = [];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('streams deterministic thinking, content, usage and completion snapshots', async () => {
    const pending = service.startResponse(startChatResponseInput(
      '/mock/workspace',
      'conversation-architecture',
      'message-architecture-user-11',
      'gpt-5-codex',
      'agent',
    ), (update) => updates.push(update));

    await vi.advanceTimersByTimeAsync(30);
    expect(updates.map((update) => update.kind)).toEqual(['started']);
    expect(updates[0].message.assistant?.status).toBe('pending');
    await vi.advanceTimersByTimeAsync(230);
    const result = await pending;

    expect(updates.map((update) => update.kind)).toEqual([
      'started',
      'thinkingDelta',
      'thinkingDelta',
      'contentDelta',
      'contentDelta',
      'usage',
      'completed',
    ]);
    expect(result.message).toMatchObject({
      id: 'message-assistant-1',
      sequence: 13,
      role: 'assistant',
      assistant: {
        runId: 'assistant-run-2',
        attempt: 1,
        status: 'completed',
        triggerMessageId: 'message-architecture-user-11',
        usage: { inputTokens: 96, outputTokens: 18, totalTokens: 114, elapsedMs: 230 },
      },
    });
    expect(result.message.content).toContain('typed Mock streaming');
    expect(result.message.assistant?.thinking).toContain('不会调用真实 provider');
    expect(store.getMessage('/mock/workspace', 'conversation-architecture', result.message.id)).toEqual(result.message);
    result.message.assistant!.usage!.outputTokens = 999;
    expect(store.getMessage('/mock/workspace', 'conversation-architecture', result.message.id)?.assistant?.usage?.outputTokens).toBe(18);
    expect(runtime.getEvents()).toEqual([
      'chatStreaming.start',
      'chatStreaming.thinkingDelta',
      'chatStreaming.thinkingDelta',
      'chatStreaming.contentDelta',
      'chatStreaming.contentDelta',
      'chatStreaming.usage',
      'chatStreaming.completed',
    ]);
  });

  it('keeps responses in different conversation scopes active concurrently', async () => {
    const architectureUpdates: ChatStreamingUpdate[] = [];
    const untrackedUpdates: ChatStreamingUpdate[] = [];
    const architecture = service.startResponse(startChatResponseInput(
      '/mock/workspace',
      'conversation-architecture',
      'message-architecture-user-11',
      'gpt-5-codex',
      'agent',
    ), (update) => architectureUpdates.push(update));
    await vi.advanceTimersByTimeAsync(30);

    const untracked = service.startResponse(startChatResponseInput(
      '/mock/workspace',
      'conversation-untracked-file',
      'message-untracked-user-3',
      'claude-sonnet',
      'plan',
    ), (update) => untrackedUpdates.push(update));
    await vi.advanceTimersByTimeAsync(260);

    const [architectureResult, untrackedResult] = await Promise.all([architecture, untracked]);
    expect(architectureResult.message.assistant?.status).toBe('completed');
    expect(untrackedResult.message.assistant?.status).toBe('completed');
    expect(architectureUpdates.at(-1)?.kind).toBe('completed');
    expect(untrackedUpdates.at(-1)?.kind).toBe('completed');
  });

  it('returns the canonical terminal result when a scope run finishes before follow subscription', async () => {
    const pending = service.startResponse(startChatResponseInput(
      '/mock/workspace',
      'conversation-architecture',
      'message-architecture-user-11',
      'gpt-5-codex',
      'agent',
    ), (update) => updates.push(update));
    await vi.advanceTimersByTimeAsync(246);

    const stateRequest = service.getScopeState(chatToolScopeInput(
      '/mock/workspace',
      'conversation-architecture',
    ));
    await vi.advanceTimersByTimeAsync(10);
    const state = await stateRequest;
    expect(state.message?.assistant?.status).toBe('streaming');

    const following = service.followScope(chatToolFollowInput(
      '/mock/workspace',
      'conversation-architecture',
      state.message!.id,
    ), vi.fn());
    await vi.advanceTimersByTimeAsync(5);

    const completed = await pending;
    await expect(following).resolves.toEqual(completed);
    expect(completed.message.assistant?.status).toBe('completed');
  });

  it('stops an active response while preserving the latest partial snapshot', async () => {
    const start = service.startResponse(startChatResponseInput(
      '/mock/workspace',
      'conversation-architecture',
      'message-architecture-user-11',
      'claude-sonnet',
      'plan',
    ), (update) => updates.push(update));
    await vi.advanceTimersByTimeAsync(75);
    const assistantMessageId = updates[0].message.id;
    const stop = service.stopResponse(chatResponseActionInput(
      '/mock/workspace',
      'conversation-architecture',
      assistantMessageId,
    ));
    await vi.advanceTimersByTimeAsync(15);
    const duplicateStop = expect(service.stopResponse(chatResponseActionInput(
      '/mock/workspace',
      'conversation-architecture',
      assistantMessageId,
    ))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await vi.advanceTimersByTimeAsync(15);
    await duplicateStop;
    await vi.advanceTimersByTimeAsync(30);

    const [startResult, stopResult] = await Promise.all([start, stop]);
    expect(startResult).toEqual(stopResult);
    expect(stopResult.message).toMatchObject({
      content: '',
      assistant: {
        status: 'stopped',
        thinking: '我会先检查当前会话目标与约束。',
        usage: { elapsedMs: 45 },
      },
    });
    expect(updates.at(-1)?.kind).toBe('stopped');
    expect(runtime.getEvents()).toContain('chatStreaming.stopped');
  });

  it('fails with a partial response and retries the same message slot with a new attempt', async () => {
    store.append(userMessage('message-failure-user', CHAT_STREAM_FAILURE_PROMPT_FIXTURE, 13));
    const startUpdates: ChatStreamingUpdate[] = [];
    const first = service.startResponse(startChatResponseInput(
      '/mock/workspace',
      'conversation-architecture',
      'message-failure-user',
      'gpt-5-codex',
      'agent',
    ), (update) => startUpdates.push(update));
    await vi.advanceTimersByTimeAsync(155);
    const failed = await first;

    expect(failed.message).toMatchObject({
      id: 'message-assistant-1',
      sequence: 14,
      assistant: {
        attempt: 1,
        status: 'failed',
        error: 'Mock assistant response failed',
      },
    });
    expect(failed.message.content).toContain('失败状态');

    const retryUpdates: ChatStreamingUpdate[] = [];
    const retry = service.retryResponse(chatResponseActionInput(
      '/mock/workspace',
      'conversation-architecture',
      failed.message.id,
    ), (update) => retryUpdates.push(update));
    await vi.advanceTimersByTimeAsync(210);
    const completed = await retry;

    expect(retryUpdates[0]).toMatchObject({
      kind: 'retryStarted',
      message: {
        id: failed.message.id,
        sequence: failed.message.sequence,
        content: '',
        assistant: { attempt: 2, status: 'pending', error: null },
      },
    });
    expect(completed.message).toMatchObject({
      id: failed.message.id,
      sequence: failed.message.sequence,
      assistant: {
        attempt: 2,
        status: 'completed',
        usage: { totalTokens: 107, elapsedMs: 185 },
      },
    });
    expect(completed.message.assistant?.runId).not.toBe(failed.message.assistant?.runId);
    expect(completed.message.content).toContain('本次 attempt 已完成');
    expect(store.listMessages().filter((message) => message.id === failed.message.id)).toHaveLength(1);
  });

  it('waits for approval, marks sensitive typed input, and completes after Mock success', async () => {
    store.append(userMessage('message-tool-user', CHAT_TOOL_APPROVAL_PROMPT_FIXTURE, 13));
    const pending = service.startResponse(startChatResponseInput(
      '/mock/workspace',
      'conversation-architecture',
      'message-tool-user',
      'gpt-5-codex',
      'agent',
    ), (update) => updates.push(update));
    await vi.advanceTimersByTimeAsync(105);

    const requested = updates.at(-1)!.message;
    expect(updates.map((update) => update.kind)).toEqual(['started', 'thinkingDelta', 'toolRequested']);
    expect(requested.assistant?.status).toBe('awaitingApproval');
    expect(requested.assistant?.toolCalls?.[0]).toMatchObject({
      status: 'awaitingApproval',
      tool: { id: 'workspace.inspect' },
    });
    expect(requested.assistant?.toolCalls?.[0].inputFields).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'token', sensitive: true })]),
    );

    const state = service.getScopeState(chatToolScopeInput('/mock/workspace', 'conversation-architecture'));
    await vi.advanceTimersByTimeAsync(10);
    expect((await state).message?.id).toBe(requested.id);
    const followerUpdates: ChatStreamingUpdate[] = [];
    const following = service.followScope(chatToolFollowInput(
      requested.workspacePath,
      requested.conversationId,
      requested.id,
    ), (update) => followerUpdates.push(update));
    await vi.advanceTimersByTimeAsync(5);
    const toolCall = requested.assistant!.toolCalls![0];
    const approval = service.decideToolCall(chatToolDecisionInput(
      requested.workspacePath,
      requested.conversationId,
      requested.id,
      requested.assistant!.runId,
      requested.assistant!.attempt,
      toolCall.id,
      'approve',
    ));
    await vi.advanceTimersByTimeAsync(15);
    expect((await approval).message.assistant?.toolCalls?.[0].status).toBe('approved');
    await vi.advanceTimersByTimeAsync(140);
    const completed = await pending;
    await expect(following).resolves.toEqual(completed);

    expect(updates.map((update) => update.kind)).toEqual([
      'started',
      'thinkingDelta',
      'toolRequested',
      'toolApproved',
      'toolStarted',
      'toolSucceeded',
      'contentDelta',
      'usage',
      'completed',
    ]);
    expect(completed.message.assistant).toMatchObject({
      status: 'completed',
      toolCalls: [{ status: 'succeeded', result: { kind: 'success', durationMs: 65 } }],
    });
    expect(followerUpdates.map((update) => update.kind)).toEqual([
      'toolApproved',
      'toolStarted',
      'toolSucceeded',
      'contentDelta',
      'usage',
      'completed',
    ]);
  });

  it('records a rejected result and completes without executing the Mock tool', async () => {
    store.append(userMessage('message-tool-reject', CHAT_TOOL_APPROVAL_PROMPT_FIXTURE, 13));
    const pending = service.startResponse(startChatResponseInput(
      '/mock/workspace',
      'conversation-architecture',
      'message-tool-reject',
      'claude-sonnet',
      'plan',
    ), (update) => updates.push(update));
    await vi.advanceTimersByTimeAsync(105);
    const requested = updates.at(-1)!.message;
    const call = requested.assistant!.toolCalls![0];
    const rejection = service.decideToolCall(chatToolDecisionInput(
      requested.workspacePath,
      requested.conversationId,
      requested.id,
      requested.assistant!.runId,
      1,
      call.id,
      'reject',
    ));
    await vi.advanceTimersByTimeAsync(15);
    expect((await rejection).message.assistant?.toolCalls?.[0]).toMatchObject({ status: 'rejected', result: { kind: 'denied' } });
    await vi.advanceTimersByTimeAsync(55);
    const completed = await pending;
    expect(completed.message.assistant?.status).toBe('completed');
    expect(updates.map((update) => update.kind)).not.toContain('toolStarted');
    expect(completed.message.content).toContain('没有执行工具');
  });

  it('keeps tool execution failure as typed result and stops pending approval as cancelled', async () => {
    store.append(userMessage('message-tool-failure', CHAT_TOOL_FAILURE_PROMPT_FIXTURE, 13));
    const failing = service.startResponse(startChatResponseInput(
      '/mock/workspace',
      'conversation-architecture',
      'message-tool-failure',
      'gemini-pro',
      'ask',
    ), (update) => updates.push(update));
    await vi.advanceTimersByTimeAsync(105);
    const requested = updates.at(-1)!.message;
    const call = requested.assistant!.toolCalls![0];
    const approval = service.decideToolCall(chatToolDecisionInput(
      requested.workspacePath,
      requested.conversationId,
      requested.id,
      requested.assistant!.runId,
      1,
      call.id,
      'approve',
    ));
    await vi.advanceTimersByTimeAsync(15);
    await approval;
    await vi.advanceTimersByTimeAsync(155);
    const completed = await failing;
    expect(completed.message.assistant).toMatchObject({
      status: 'completed',
      toolCalls: [{ status: 'failed', result: { kind: 'error', error: 'Mock tool execution failed' } }],
    });

    store.append(userMessage('message-tool-stop', CHAT_TOOL_APPROVAL_PROMPT_FIXTURE, 15));
    updates = [];
    const stoppingRun = service.startResponse(startChatResponseInput(
      '/mock/workspace',
      'conversation-architecture',
      'message-tool-stop',
      'gpt-5-codex',
      'agent',
    ), (update) => updates.push(update));
    await vi.advanceTimersByTimeAsync(105);
    const waiting = updates.at(-1)!.message;
    const stop = service.stopResponse(chatResponseActionInput(
      waiting.workspacePath,
      waiting.conversationId,
      waiting.id,
    ));
    await vi.advanceTimersByTimeAsync(15);
    const [, stopped] = await Promise.all([stoppingRun, stop]);
    expect(stopped.message.assistant).toMatchObject({
      status: 'stopped',
      toolCalls: [{ status: 'cancelled', result: { kind: 'cancelled' } }],
    });
    expect(updates.at(-1)?.kind).toBe('toolCancelled');
  });

  it('converts an injected post-append runtime error into a visible failed terminal state', async () => {
    runtime.injectError('chatStreaming.contentDelta', new Error('chunk transport failed'));
    const pending = service.startResponse(startChatResponseInput(
      '/mock/workspace',
      'conversation-architecture',
      'message-architecture-user-11',
      'gemini-pro',
      'ask',
    ), (update) => updates.push(update));
    await vi.advanceTimersByTimeAsync(165);
    const result = await pending;

    expect(result.message.assistant).toMatchObject({
      status: 'failed',
      error: 'Error: chunk transport failed',
    });
    expect(result.message.assistant?.thinking).toContain('不会调用真实 provider');
    expect(result.message.content).toBe('');
    expect(updates.at(-1)?.kind).toBe('failed');

    service.reset();
    expect(store.nextSequence('/mock/workspace', 'conversation-architecture')).toBe(13);
  });

  it('rejects invalid starts, duplicate active scope and non-terminal retry without mutation', async () => {
    const invalidStarts = [
      startChatResponseInput('', 'conversation-architecture', 'message-architecture-user-11', 'gpt-5-codex', 'agent'),
      startChatResponseInput('/mock/workspace', 'conversation-architecture', 'missing', 'gpt-5-codex', 'agent'),
      startChatResponseInput('/mock/workspace', 'conversation-architecture', 'message-architecture-user-11', 'missing', 'agent'),
      // A legacy modeId is only interpreted when no Auto Work constraint was
      // sent, so send it alone to exercise the strict legacy-mode catalog.
      {
        ...startChatResponseInput('/mock/workspace', 'conversation-architecture', 'message-architecture-user-11', 'gpt-5-codex'),
        modeId: 'missing' as ChatComposerModeId,
      },
    ];
    for (const input of invalidStarts) {
      const rejection = expect(service.startResponse(input, vi.fn())).rejects.toMatchObject({
        code: expect.stringMatching(/VALIDATION_ERROR|NOT_FOUND/),
      });
      await vi.advanceTimersByTimeAsync(30);
      await rejection;
    }
    expect(store.nextSequence('/mock/workspace', 'conversation-architecture')).toBe(13);

    const active = service.startResponse(startChatResponseInput(
      '/mock/workspace',
      'conversation-architecture',
      'message-architecture-user-11',
      'gpt-5-codex',
      'agent',
    ), vi.fn());
    await vi.advanceTimersByTimeAsync(30);
    const duplicate = expect(service.startResponse(startChatResponseInput(
      '/mock/workspace',
      'conversation-architecture',
      'message-architecture-user-9',
      'gpt-5-codex',
      'agent',
    ), vi.fn())).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await vi.advanceTimersByTimeAsync(30);
    await duplicate;
    await vi.advanceTimersByTimeAsync(200);
    const completed = await active;

    const retry = expect(service.retryResponse(chatResponseActionInput(
      '/mock/workspace',
      'conversation-architecture',
      completed.message.id,
    ), vi.fn())).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await vi.advanceTimersByTimeAsync(25);
    await retry;
  });

  it('records a supplied legacy modeId as the audit intent when no Auto Work constraint is sent', async () => {
    const pending = service.startResponse({
      ...startChatResponseInput(
        '/mock/workspace',
        'conversation-architecture',
        'message-architecture-user-11',
        'gpt-5-codex',
      ),
      modeId: 'plan',
    }, vi.fn());
    await vi.advanceTimersByTimeAsync(260);
    const result = await pending;

    // Matches `chat_streaming_start`: a legacy mode is persisted as modeId and
    // never rewritten into an Auto Work constraint.
    expect(result.message.assistant?.modeId).toBe('plan');
    expect(result.message.assistant?.taskConstraint).toBeUndefined();
  });

  it('prefers an Auto Work taskConstraint over the legacy modeId it accompanies', async () => {
    const pending = service.startResponse(startChatResponseInput(
      '/mock/workspace',
      'conversation-architecture',
      'message-architecture-user-11',
      'gpt-5-codex',
      'plan',
    ), vi.fn());
    await vi.advanceTimersByTimeAsync(260);
    const result = await pending;

    expect(result.message.assistant?.modeId).toBeUndefined();
    expect(result.message.assistant?.taskConstraint).toEqual({
      requestedAction: 'plan',
      reviewPolicy: 'auto',
      writeAuthorization: 'notGranted',
    });
  });

  it('rejects a Model disabled in the shared Provider catalog', async () => {
    const geminiModel = modelStore.read().providers
      .find((provider) => provider.id === 'google')
      ?.models.find((model) => model.id === 'gemini-pro');
    modelStore.mutate({
      action: 'upsert-model',
      expectedRevision: 1,
      providerId: 'google',
      model: { ...geminiModel!, enabled: false },
    });
    const rejected = expect(service.startResponse(startChatResponseInput(
      '/mock/workspace',
      'conversation-architecture',
      'message-architecture-user-11',
      'gemini-pro',
      'agent',
    ), vi.fn())).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await vi.advanceTimersByTimeAsync(30);
    await rejected;
    expect(store.nextSequence('/mock/workspace', 'conversation-architecture')).toBe(13);
  });
});
