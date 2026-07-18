import { describe, expect, it, vi } from 'vitest';
import type { ChatComposerService } from '../../contracts/ChatComposerService';
import {
  chatComposerScopeInput,
  sendChatMessageInput,
  type ChatComposerConfiguration,
  type SendChatMessageResult,
} from '../../domain/chatComposer';
import { ChatComposerController } from './ChatComposerController';

const configuration: ChatComposerConfiguration = {
  workspacePath: '/mock/workspace',
  conversationId: 'conversation-1',
  models: [{ id: 'model-1', providerId: 'provider-1', label: 'Model', description: 'Model' }],
  modes: [{ id: 'agent', label: 'Agent', description: 'Agent' }],
  workingDirectories: [{ path: '/mock/workspace', label: 'Root' }],
  attachmentCandidates: [],
  defaultContext: {
    workingDirectory: '/mock/workspace',
    modelId: 'model-1',
    modeId: 'agent',
    attachments: [],
  },
};

const sendResult: SendChatMessageResult = {
  workspacePath: '/mock/workspace',
  conversationId: 'conversation-1',
  message: {
    id: 'message-1',
    workspacePath: '/mock/workspace',
    conversationId: 'conversation-1',
    role: 'user',
    content: 'Hello',
    createdAt: '2026-07-18T00:00:00.000Z',
    sequence: 1,
  },
  acceptedContext: configuration.defaultContext,
};

function createService(overrides: Partial<ChatComposerService> = {}): ChatComposerService {
  return {
    loadConfiguration: vi.fn().mockResolvedValue(configuration),
    sendMessage: vi.fn().mockResolvedValue(sendResult),
    ...overrides,
  };
}

describe('ChatComposerController', () => {
  it('guards active scope and delegates configuration/send independently', async () => {
    const service = createService();
    const controller = new ChatComposerController(service);
    controller.setActiveScope('/mock/workspace', 'conversation-1');
    const scope = chatComposerScopeInput('/mock/workspace', 'conversation-1');
    const send = sendChatMessageInput('/mock/workspace', 'conversation-1', 'Hello', configuration.defaultContext);

    await expect(controller.loadConfiguration(scope)).resolves.toEqual(configuration);
    await expect(controller.sendMessage(send)).resolves.toEqual(sendResult);
    expect(service.loadConfiguration).toHaveBeenCalledWith(scope);
    expect(service.sendMessage).toHaveBeenCalledWith(send);

    await expect(controller.loadConfiguration(chatComposerScopeInput(
      '/mock/workspace',
      'conversation-2',
    ))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('drops stale configuration success and failure after scope/replacement changes', async () => {
    let resolveFirst!: (value: ChatComposerConfiguration) => void;
    let rejectSecond!: (reason: Error) => void;
    const service = createService({
      loadConfiguration: vi.fn()
        .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
        .mockImplementationOnce(() => new Promise((_, reject) => { rejectSecond = reject; }))
        .mockResolvedValueOnce(configuration),
    });
    const controller = new ChatComposerController(service);
    controller.setActiveScope('/mock/workspace', 'conversation-1');
    const scope = chatComposerScopeInput('/mock/workspace', 'conversation-1');
    const first = controller.loadConfiguration(scope);
    const second = controller.loadConfiguration(scope);
    const third = controller.loadConfiguration(scope);
    resolveFirst(configuration);
    rejectSecond(new Error('late configuration failure'));

    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toBeNull();
    await expect(third).resolves.toEqual(configuration);
  });

  it('drops stale send success and failure after scope/replacement changes', async () => {
    let resolveFirst!: (value: SendChatMessageResult) => void;
    let rejectSecond!: (reason: Error) => void;
    const service = createService({
      sendMessage: vi.fn()
        .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
        .mockImplementationOnce(() => new Promise((_, reject) => { rejectSecond = reject; }))
        .mockResolvedValueOnce(sendResult),
    });
    const controller = new ChatComposerController(service);
    controller.setActiveScope('/mock/workspace', 'conversation-1');
    const send = sendChatMessageInput('/mock/workspace', 'conversation-1', 'Hello', configuration.defaultContext);
    const first = controller.sendMessage(send);
    const second = controller.sendMessage(send);
    const third = controller.sendMessage(send);
    resolveFirst(sendResult);
    rejectSecond(new Error('late send failure'));

    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toBeNull();
    await expect(third).resolves.toEqual(sendResult);
  });

  it('drops pending work on a workspace/conversation change', async () => {
    let resolveConfiguration!: (value: ChatComposerConfiguration) => void;
    const controller = new ChatComposerController(createService({
      loadConfiguration: vi.fn().mockImplementation(() => new Promise((resolve) => {
        resolveConfiguration = resolve;
      })),
    }));
    controller.setActiveScope('/mock/workspace', 'conversation-1');
    const pending = controller.loadConfiguration(chatComposerScopeInput('/mock/workspace', 'conversation-1'));
    controller.setActiveScope('/other', 'conversation-2');
    resolveConfiguration(configuration);
    await expect(pending).resolves.toBeNull();
  });

  it('rejects invalid configuration and send output', async () => {
    const invalidConfiguration = { ...configuration, workspacePath: '/other' };
    const invalidSend = { ...sendResult, message: { ...sendResult.message, role: 'assistant' as const } };
    const controller = new ChatComposerController(createService({
      loadConfiguration: vi.fn().mockResolvedValue(invalidConfiguration),
      sendMessage: vi.fn().mockResolvedValue(invalidSend),
    }));
    controller.setActiveScope('/mock/workspace', 'conversation-1');

    await expect(controller.loadConfiguration(chatComposerScopeInput(
      '/mock/workspace',
      'conversation-1',
    ))).rejects.toMatchObject({ code: 'IPC_ERROR' });
    await expect(controller.sendMessage(sendChatMessageInput(
      '/mock/workspace',
      'conversation-1',
      'Hello',
      configuration.defaultContext,
    ))).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });
});
