import { describe, expect, it, vi } from 'vitest';
import type { ChatTranscriptService } from '../../contracts/ChatTranscriptService';
import type { ChatTranscriptPage } from '../../domain/chatTranscript';
import { chatTranscriptInput } from '../../domain/chatTranscript';
import { ChatTranscriptController } from './ChatTranscriptController';

const page: ChatTranscriptPage = {
  workspacePath: '/mock/workspace',
  conversationId: 'conversation-1',
  items: [{
    id: 'message-1',
    workspacePath: '/mock/workspace',
    conversationId: 'conversation-1',
    role: 'user',
    content: 'Hello',
    createdAt: '2026-07-18T00:00:00.000Z',
    sequence: 1,
  }],
  olderCursor: null,
  total: 1,
};

function createService(overrides: Partial<ChatTranscriptService> = {}): ChatTranscriptService {
  return {
    listMessages: vi.fn().mockResolvedValue(page),
    ...overrides,
  };
}

describe('ChatTranscriptController', () => {
  it('delegates requests within the active scope', async () => {
    const service = createService();
    const controller = new ChatTranscriptController(service);
    controller.setActiveScope('/mock/workspace', 'conversation-1');
    const input = chatTranscriptInput('/mock/workspace', 'conversation-1', '3', 2);

    await expect(controller.listMessages(input)).resolves.toEqual(page);
    expect(service.listMessages).toHaveBeenCalledWith(input);
  });

  it('rejects a request outside the active workspace or conversation', async () => {
    const service = createService();
    const controller = new ChatTranscriptController(service);
    controller.setActiveScope('/mock/workspace', 'conversation-1');

    await expect(controller.listMessages(chatTranscriptInput(
      '/mock/workspace',
      'conversation-2',
    ))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(service.listMessages).not.toHaveBeenCalled();
  });

  it('drops late success after the active scope changes', async () => {
    let resolveRequest!: (value: ChatTranscriptPage) => void;
    const service = createService({
      listMessages: vi.fn().mockImplementation(() => new Promise((resolve) => {
        resolveRequest = resolve;
      })),
    });
    const controller = new ChatTranscriptController(service);
    controller.setActiveScope('/mock/workspace', 'conversation-1');
    const pending = controller.listMessages(chatTranscriptInput('/mock/workspace', 'conversation-1'));

    controller.setActiveScope('/mock/workspace', 'conversation-2');
    resolveRequest(page);
    await expect(pending).resolves.toBeNull();
  });

  it('drops late failure after a replacement request starts', async () => {
    let rejectFirst!: (reason: Error) => void;
    const service = createService({
      listMessages: vi.fn()
        .mockImplementationOnce(() => new Promise((_, reject) => {
          rejectFirst = reject;
        }))
        .mockResolvedValueOnce(page),
    });
    const controller = new ChatTranscriptController(service);
    controller.setActiveScope('/mock/workspace', 'conversation-1');
    const input = chatTranscriptInput('/mock/workspace', 'conversation-1');
    const first = controller.listMessages(input);
    const second = controller.listMessages(input);
    rejectFirst(new Error('late failure'));

    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toEqual(page);
  });

  it('rejects mismatched, duplicate, unordered and impossible service pages', async () => {
    const secondMessage = { ...page.items[0], id: 'message-2', sequence: 2 };
    const invalidPages: ChatTranscriptPage[] = [
      { ...page, workspacePath: '/other' },
      { ...page, items: [page.items[0], { ...page.items[0] }], total: 2 },
      { ...page, items: [secondMessage, page.items[0]], total: 2 },
      { ...page, total: 0 },
    ];

    for (const invalidPage of invalidPages) {
      const controller = new ChatTranscriptController(createService({
        listMessages: vi.fn().mockResolvedValue(invalidPage),
      }));
      controller.setActiveScope('/mock/workspace', 'conversation-1');
      await expect(controller.listMessages(chatTranscriptInput(
        '/mock/workspace',
        'conversation-1',
      ))).rejects.toMatchObject({ code: 'IPC_ERROR' });
    }
  });
});
