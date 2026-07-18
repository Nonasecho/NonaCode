import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../shared/types';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { MockConversationCatalogService } from './MockConversationCatalogService';

async function settle<T>(pending: Promise<T>, ms: number): Promise<T> {
  await vi.advanceTimersByTimeAsync(ms);
  return pending;
}

describe('MockConversationCatalogService', () => {
  let runtime: ScenarioRuntime;
  let service: MockConversationCatalogService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-18T00:00:00.000Z'));
    runtime = new ScenarioRuntime();
    service = new MockConversationCatalogService(runtime);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('sorts pinned conversations first and paginates deterministically', async () => {
    const first = await settle(service.list({ workspacePath: '/mock/workspace', limit: 2 }), 50);
    expect(first.items.map((item) => item.id)).toEqual(['conversation-architecture', 'conversation-untracked-file']);
    expect(first.nextCursor).toBe('2');
    expect(first.total).toBe(5);

    const second = await settle(service.list({ workspacePath: '/mock/workspace', cursor: first.nextCursor, limit: 2 }), 50);
    expect(second.items.map((item) => item.id)).toEqual(['conversation-pipeline', 'conversation-test-gate']);
    expect(second.nextCursor).toBe('4');
  });

  it('isolates stores and returns an explicit empty page for a workspace without conversations', async () => {
    const empty = await settle(service.list({ workspacePath: 'D:\\code\\WindowsProject' }), 50);
    expect(empty).toMatchObject({ items: [], activeConversationId: null, nextCursor: null, total: 0 });

    const posix = await settle(service.list({ workspacePath: '/home/user/projects/posix-project' }), 50);
    expect(posix.items).toHaveLength(1);
    expect(posix.items[0].workspacePath).toBe('/home/user/projects/posix-project');
  });

  it('creates, selects, renames, pins, shares and deletes with deterministic fallback', async () => {
    const created = await settle(service.create({ workspacePath: 'D:\\code\\WindowsProject' }), 60);
    expect(created).toMatchObject({
      id: 'mock-conversation-1',
      title: '新建会话',
      shareState: 'private',
    });

    const renamed = await settle(service.rename({
      workspacePath: 'D:\\code\\WindowsProject',
      conversationId: created.id,
      title: 'Windows notes',
    }), 45);
    expect(renamed.title).toBe('Windows notes');

    await settle(service.setPinned({
      workspacePath: 'D:\\code\\WindowsProject',
      conversationId: created.id,
      pinned: true,
    }), 40);
    const shared = await settle(service.setShared({
      workspacePath: 'D:\\code\\WindowsProject',
      conversationId: created.id,
      shared: true,
    }), 40);
    expect(shared.shareState).toBe('shared');

    const selected = await settle(service.select({
      workspacePath: 'D:\\code\\WindowsProject',
      conversationId: created.id,
    }), 35);
    expect(selected.unreadCount).toBe(0);

    const deleted = await settle(service.delete({
      workspacePath: 'D:\\code\\WindowsProject',
      conversationId: created.id,
    }), 45);
    expect(deleted).toEqual({ removedConversationId: created.id, activeConversationId: null });
    expect(runtime.getEvents()).toEqual([
      'conversation.create',
      'conversation.rename',
      'conversation.pin',
      'conversation.share',
      'conversation.select',
      'conversation.delete',
    ]);
  });

  it('reorders pinned conversations and chooses the sorted fallback after active deletion', async () => {
    runtime.step(1000);
    await settle(service.setPinned({
      workspacePath: '/mock/workspace',
      conversationId: 'conversation-untracked-file',
      pinned: true,
    }), 40);
    const reordered = await settle(service.list({ workspacePath: '/mock/workspace', limit: 5 }), 50);
    expect(reordered.items[0].id).toBe('conversation-untracked-file');

    const deleted = await settle(service.delete({
      workspacePath: '/mock/workspace',
      conversationId: 'conversation-architecture',
    }), 45);
    expect(deleted.activeConversationId).toBe('conversation-untracked-file');
  });

  it('preserves data on injected mutation failure and records operation events', async () => {
    runtime.injectError('conversation.rename', new AppError('NETWORK_ERROR', 'rename failed'));
    const pending = service.rename({
      workspacePath: '/mock/workspace',
      conversationId: 'conversation-architecture',
      title: 'Should not persist',
    });

    await expect(pending).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    expect(runtime.getEvents()).toEqual(['conversation.rename']);
    runtime.clearError('conversation.rename');
    const page = await settle(service.list({ workspacePath: '/mock/workspace', limit: 1 }), 50);
    expect(page.items[0].title).toBe('Project Architecture Overview');
  });

  it('resets store state to fixtures without sharing mutations between instances', async () => {
    const second = new MockConversationCatalogService(runtime);
    const created = await settle(service.create({ workspacePath: '/mock/workspace', title: 'Local change' }), 60);
    expect(created.title).toBe('Local change');

    service.reset();
    const restored = await settle(service.list({ workspacePath: '/mock/workspace', limit: 10 }), 50);
    const untouched = await settle(second.list({ workspacePath: '/mock/workspace', limit: 10 }), 50);
    expect(restored.items.some((item) => item.title === 'Local change')).toBe(false);
    expect(untouched.items.some((item) => item.title === 'Local change')).toBe(false);
  });

  it('rejects malformed cursors, titles and unknown conversations', async () => {
    const malformedCursor = expect(service.list({ workspacePath: '/mock/workspace', cursor: 'bad' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await vi.advanceTimersByTimeAsync(50);
    await malformedCursor;

    const emptyTitle = expect(service.create({ workspacePath: '/mock/workspace', title: ' ' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await vi.advanceTimersByTimeAsync(60);
    await emptyTitle;

    const unknownConversation = expect(service.delete({
      workspacePath: '/mock/workspace',
      conversationId: 'missing',
    })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await vi.advanceTimersByTimeAsync(45);
    await unknownConversation;
  });
});
