import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_CHAT_MESSAGE_LENGTH,
  chatComposerScopeInput,
  createAndSendChatMessageInput,
  sendChatMessageInput,
  type ChatComposerContext,
} from '../domain/chatComposer';
import { MockChatMessageStore } from '../mocks/chatMessageStore';
import { MockProviderModelStore } from '../mocks/MockProviderModelStore';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { MockChatComposerService } from './MockChatComposerService';
import {
  MockConversationCatalogService,
  MockConversationCatalogState,
} from './MockConversationCatalogService';

async function settle<T>(pending: Promise<T>, ms: number): Promise<T> {
  await vi.advanceTimersByTimeAsync(ms);
  return pending;
}

describe('MockChatComposerService', () => {
  let runtime: ScenarioRuntime;
  let store: MockChatMessageStore;
  let modelStore: MockProviderModelStore;
  let conversationState: MockConversationCatalogState;
  let conversationCatalog: MockConversationCatalogService;
  let service: MockChatComposerService;

  beforeEach(() => {
    vi.useFakeTimers();
    runtime = new ScenarioRuntime();
    store = new MockChatMessageStore();
    modelStore = new MockProviderModelStore(runtime);
    conversationState = new MockConversationCatalogState();
    conversationCatalog = new MockConversationCatalogService(runtime, undefined, conversationState);
    service = new MockChatComposerService(runtime, store, modelStore, conversationState);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads detached Auto Work configuration without a legacy mode catalog', async () => {
    const known = await settle(service.loadConfiguration(chatComposerScopeInput(
      '/mock/workspace',
      'conversation-architecture',
    )), 45);
    expect(known.models.map((model) => model.id)).toEqual(['claude-sonnet', 'gpt-5-codex', 'gemini-pro', 'local-code']);
    expect(known.modes).toEqual([]);
    expect(known.defaultContext).not.toHaveProperty('modeId');
    expect(known.workingDirectories).toHaveLength(3);
    expect(known.attachmentCandidates.length).toBeGreaterThan(4);
    known.models[0].label = 'mutated';

    const reloaded = await settle(service.loadConfiguration(chatComposerScopeInput(
      '/mock/workspace',
      'conversation-architecture',
    )), 45);
    expect(reloaded.models[0].label).toBe('Claude Sonnet');

    const dynamic = await settle(service.loadConfiguration(chatComposerScopeInput(
      '/workspace/new-project',
      'conversation-new',
    )), 45);
    expect(dynamic.workingDirectories).toEqual([{ path: '/workspace/new-project', label: 'Workspace root' }]);
    expect(dynamic.attachmentCandidates).toEqual([]);
  });

  it('sends a trimmed deterministic user message with a canonical Auto Work context', async () => {
    const configuration = await settle(service.loadConfiguration(chatComposerScopeInput(
      '/mock/workspace',
      'conversation-architecture',
    )), 45);
    const callerAttachment = { ...configuration.attachmentCandidates[0], name: 'forged.md' };
    const context: ChatComposerContext = {
      workingDirectory: configuration.workingDirectories[1].path,
      modelId: configuration.models[1].id,
      taskConstraint: { requestedAction: 'plan', reviewPolicy: 'strict' },
      attachments: [callerAttachment],
    };
    const result = await settle(service.sendMessage(sendChatMessageInput(
      '/mock/workspace',
      'conversation-architecture',
      '  Review the composer contract  ',
      context,
    )), 70);

    expect(result.message).toMatchObject({
      id: 'message-user-1',
      role: 'user',
      content: 'Review the composer contract',
      createdAt: '2026-07-18T00:00:00.000Z',
      sequence: 13,
    });
    expect(result.acceptedContext.attachments[0].name).toBe('README.md');
    expect(result.acceptedContext.taskConstraint).toEqual({ requestedAction: 'plan', reviewPolicy: 'strict' });
    expect(result.acceptedContext).not.toHaveProperty('modeId');
    expect(store.listMessages().at(-1)).toEqual(result.message);
    result.message.content = 'mutated';
    expect(store.listMessages().at(-1)?.content).toBe('Review the composer contract');
    expect(runtime.getEvents()).toEqual(['chatComposer.loadConfiguration', 'chatComposer.sendMessage']);
  });

  it('atomically creates a conversation and its sequence-one user message', async () => {
    const configuration = await settle(service.loadConfiguration(chatComposerScopeInput(
      'D:\\code\\WindowsProject',
      '__pending__',
    )), 45);
    const result = await settle(service.createAndSendMessage(createAndSendChatMessageInput(
      'D:\\code\\WindowsProject',
      '  First atomic message  ',
      configuration.defaultContext,
    )), 70);

    expect(result.conversation).toMatchObject({
      id: 'mock-conversation-1',
      workspacePath: 'D:\\code\\WindowsProject',
      title: 'First atomic message',
      preview: 'First atomic message',
    });
    expect(result.sendResult).toMatchObject({
      conversationId: result.conversation.id,
      message: {
        conversationId: result.conversation.id,
        content: 'First atomic message',
        sequence: 1,
      },
    });
    const page = await settle(conversationCatalog.list({
      workspacePath: 'D:\\code\\WindowsProject',
    }), 50);
    expect(page.items.map((item) => item.id)).toEqual([result.conversation.id]);
    expect(page.activeConversationId).toBe(result.conversation.id);

    service.reset();
    const resetPage = await settle(conversationCatalog.list({
      workspacePath: 'D:\\code\\WindowsProject',
    }), 50);
    expect(resetPage).toMatchObject({ items: [], activeConversationId: null, total: 0 });
  });

  it('leaves the conversation catalog unchanged when atomic validation fails', async () => {
    const configuration = await settle(service.loadConfiguration(chatComposerScopeInput(
      'D:\\code\\WindowsProject',
      '__pending__',
    )), 45);
    const rejected = expect(service.createAndSendMessage(createAndSendChatMessageInput(
      'D:\\code\\WindowsProject',
      'First invalid message',
      { ...configuration.defaultContext, modelId: 'missing-model' },
    ))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await vi.advanceTimersByTimeAsync(70);
    await rejected;

    const page = await settle(conversationCatalog.list({
      workspacePath: 'D:\\code\\WindowsProject',
    }), 50);
    expect(page).toMatchObject({ items: [], activeConversationId: null, total: 0 });
  });

  it('does not append when the runtime injects a send failure and reset restores fixtures', async () => {
    const configuration = await settle(service.loadConfiguration(chatComposerScopeInput(
      '/mock/workspace',
      'conversation-architecture',
    )), 45);
    const initialCount = store.listMessages().length;
    runtime.injectError('chatComposer.sendMessage', new Error('send failed'));
    await expect(service.sendMessage(sendChatMessageInput(
      '/mock/workspace',
      'conversation-architecture',
      'Do not append',
      configuration.defaultContext,
    ))).rejects.toThrow('send failed');
    expect(store.listMessages()).toHaveLength(initialCount);

    runtime.clearError('chatComposer.sendMessage');
    await settle(service.sendMessage(sendChatMessageInput(
      '/mock/workspace',
      'conversation-architecture',
      'Append then reset',
      configuration.defaultContext,
    )), 70);
    expect(store.listMessages()).toHaveLength(initialCount + 1);
    service.reset();
    expect(store.listMessages()).toHaveLength(initialCount);
  });

  it('rejects invalid scope, content, selected context, and a malformed legacy mode without append', async () => {
    const configuration = await settle(service.loadConfiguration(chatComposerScopeInput(
      '/mock/workspace',
      'conversation-architecture',
    )), 45);
    const initialCount = store.listMessages().length;
    const invalidInputs = [
      sendChatMessageInput('', 'conversation-architecture', 'message', configuration.defaultContext),
      sendChatMessageInput('/mock/workspace', 'conversation-architecture', '   ', configuration.defaultContext),
      sendChatMessageInput('/mock/workspace', 'conversation-architecture', 'x'.repeat(MAX_CHAT_MESSAGE_LENGTH + 1), configuration.defaultContext),
      sendChatMessageInput('/mock/workspace', 'conversation-architecture', 'message', { ...configuration.defaultContext, workingDirectory: '/other' }),
      sendChatMessageInput('/mock/workspace', 'conversation-architecture', 'message', { ...configuration.defaultContext, modelId: 'missing' }),
      sendChatMessageInput('/mock/workspace', 'conversation-architecture', 'message', { ...configuration.defaultContext, modeId: 'missing' as ChatComposerContext['modeId'] }),
      sendChatMessageInput('/mock/workspace', 'conversation-architecture', 'message', { ...configuration.defaultContext, attachments: [{ ...configuration.attachmentCandidates[0], id: 'missing' }] }),
      sendChatMessageInput('/mock/workspace', 'conversation-architecture', 'message', { ...configuration.defaultContext, attachments: [configuration.attachmentCandidates[0], configuration.attachmentCandidates[0]] }),
      sendChatMessageInput('/mock/workspace', 'conversation-architecture', 'message', { ...configuration.defaultContext, attachments: configuration.attachmentCandidates.slice(0, 5) }),
      sendChatMessageInput('/mock/workspace', 'conversation-architecture', 'message', { ...configuration.defaultContext, attachments: [configuration.attachmentCandidates[3], configuration.attachmentCandidates[5]] }),
    ];

    for (const input of invalidInputs) {
      const pending = expect(service.sendMessage(input)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await vi.advanceTimersByTimeAsync(70);
      await pending;
    }
    expect(store.listMessages()).toHaveLength(initialCount);
  });

  it('loads and validates against the current shared Provider model catalog', async () => {
    const claudeSonnet = modelStore.read().providers
      .find((provider) => provider.id === 'anthropic')
      ?.models.find((model) => model.id === 'claude-sonnet');
    modelStore.mutate({
      action: 'upsert-model',
      expectedRevision: 1,
      providerId: 'anthropic',
      model: { ...claudeSonnet!, enabled: false },
    });
    const configuration = await settle(service.loadConfiguration(chatComposerScopeInput(
      '/mock/workspace',
      'conversation-architecture',
    )), 45);

    expect(configuration.models.map((model) => model.id)).toEqual(['gpt-5-codex', 'gemini-pro', 'local-code']);
    expect(configuration.defaultContext.modelId).toBe('gpt-5-codex');

    const rejected = expect(service.sendMessage(sendChatMessageInput(
      '/mock/workspace',
      'conversation-architecture',
      'Unavailable model',
      { ...configuration.defaultContext, modelId: 'claude-sonnet' },
    ))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await vi.advanceTimersByTimeAsync(70);
    await rejected;
  });
});
