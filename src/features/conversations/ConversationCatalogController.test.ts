import { describe, expect, it, vi } from 'vitest';
import type { ConversationCatalogService } from '../../contracts/ConversationCatalogService';
import type { ConversationSummary } from '../../domain/conversation';
import { AppError } from '../../shared/types';
import { ConversationCatalogController } from './ConversationCatalogController';

const conversation: ConversationSummary = {
  id: 'conversation-1',
  workspacePath: '/mock/workspace',
  title: 'Conversation',
  preview: 'Preview',
  createdAt: '2026-07-18T00:00:00.000Z',
  updatedAt: '2026-07-18T00:00:00.000Z',
  pinned: false,
  unreadCount: 1,
  shareState: 'private',
};

function createService(overrides: Partial<ConversationCatalogService> = {}): ConversationCatalogService {
  return {
    list: vi.fn().mockResolvedValue({
      workspacePath: '/mock/workspace',
      items: [conversation],
      activeConversationId: conversation.id,
      nextCursor: null,
      total: 1,
    }),
    select: vi.fn().mockResolvedValue(conversation),
    create: vi.fn().mockResolvedValue(conversation),
    rename: vi.fn().mockResolvedValue(conversation),
    delete: vi.fn().mockResolvedValue({ removedConversationId: conversation.id, activeConversationId: null }),
    setPinned: vi.fn().mockResolvedValue(conversation),
    setShared: vi.fn().mockResolvedValue(conversation),
    ...overrides,
  };
}

describe('ConversationCatalogController', () => {
  it('rejects requests outside the active workspace', async () => {
    const service = createService();
    const controller = new ConversationCatalogController(service);
    controller.setActiveWorkspacePath('/mock/workspace');

    await expect(controller.list({ workspacePath: '/other' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    } satisfies Partial<AppError>);
    expect(service.list).not.toHaveBeenCalled();
  });

  it('drops a late successful response after a workspace switch', async () => {
    let resolveList!: (value: Awaited<ReturnType<ConversationCatalogService['list']>>) => void;
    const service = createService({
      list: vi.fn().mockImplementation(
        () => new Promise((resolve) => {
          resolveList = resolve;
        }),
      ),
    });
    const controller = new ConversationCatalogController(service);
    controller.setActiveWorkspacePath('/mock/workspace');
    const pending = controller.list({ workspacePath: '/mock/workspace' });

    controller.setActiveWorkspacePath('/home/user/projects/posix-project');
    resolveList({
      workspacePath: '/mock/workspace',
      items: [conversation],
      activeConversationId: conversation.id,
      nextCursor: null,
      total: 1,
    });

    await expect(pending).resolves.toBeNull();
  });

  it('drops a late rejection after a newer request starts in the same workspace', async () => {
    let rejectFirst!: (reason: Error) => void;
    const service = createService({
      list: vi.fn()
        .mockImplementationOnce(
          () => new Promise((_, reject) => {
            rejectFirst = reject;
          }),
        )
        .mockResolvedValueOnce({
          workspacePath: '/mock/workspace',
          items: [conversation],
          activeConversationId: conversation.id,
          nextCursor: null,
          total: 1,
        }),
    });
    const controller = new ConversationCatalogController(service);
    controller.setActiveWorkspacePath('/mock/workspace');
    const first = controller.list({ workspacePath: '/mock/workspace' });
    const second = controller.list({ workspacePath: '/mock/workspace' });
    rejectFirst(new Error('late list failure'));

    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toMatchObject({ total: 1 });
  });

  it('delegates mutations and keeps the active workspace guard', async () => {
    const service = createService();
    const controller = new ConversationCatalogController(service);
    controller.setActiveWorkspacePath('/mock/workspace');

    await expect(controller.rename({
      workspacePath: '/mock/workspace',
      conversationId: conversation.id,
      title: 'Renamed',
    })).resolves.toEqual(conversation);
    expect(service.rename).toHaveBeenCalledWith({
      workspacePath: '/mock/workspace',
      conversationId: conversation.id,
      title: 'Renamed',
    });
  });

  it('drops a mutation result when the workspace changes in flight', async () => {
    let resolveRename!: (value: ConversationSummary) => void;
    const service = createService({
      rename: vi.fn().mockImplementation(
        () => new Promise<ConversationSummary>((resolve) => {
          resolveRename = resolve;
        }),
      ),
    });
    const controller = new ConversationCatalogController(service);
    controller.setActiveWorkspacePath('/mock/workspace');
    const pending = controller.rename({
      workspacePath: '/mock/workspace',
      conversationId: conversation.id,
      title: 'Late rename',
    });

    controller.setActiveWorkspacePath('/other');
    resolveRename(conversation);
    await expect(pending).resolves.toBeNull();
  });
});
