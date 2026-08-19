import type { ConversationCatalogService } from '../contracts/ConversationCatalogService';
import type {
  ConversationDeleteResult,
  ConversationListInput,
  ConversationPage,
  ConversationScopedInput,
  ConversationSummary,
  CreateConversationInput,
  RenameConversationInput,
  SetConversationPinnedInput,
  SetConversationSharedInput,
} from '../domain/conversation';
import { sortConversationSummaries } from '../domain/conversation';
import {
  createConversationFixture,
  createConversationPageFixture,
  createConversationStoreFixture,
  createEmptyConversationStoreFixture,
  DEFAULT_CONVERSATION_TITLE,
  initialConversationCatalogFixture,
  type ConversationStoreFixture,
  type ConversationWorkspaceFixture,
} from '../mocks/fixtures/conversationFixtures';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

const DEFAULT_PAGE_SIZE = 4;
const MAX_PAGE_SIZE = 50;

export class MockConversationCatalogService implements ConversationCatalogService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly fixtures: readonly ConversationWorkspaceFixture[] = initialConversationCatalogFixture,
    private readonly state: MockConversationCatalogState = new MockConversationCatalogState(fixtures),
  ) {}

  reset(): void {
    this.state.reset(this.fixtures);
  }

  async list(input: ConversationListInput): Promise<ConversationPage> {
    await this.prepare('conversation.list', 50);
    const workspacePath = requireText(input.workspacePath, 'workspace path');
    const limit = input.limit ?? DEFAULT_PAGE_SIZE;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
      throw new AppError('VALIDATION_ERROR', `Conversation page limit must be between 1 and ${MAX_PAGE_SIZE}`);
    }
    const offset = parseCursor(input.cursor);
    const store = this.state.ensureStore(workspacePath);
    const sorted = sortConversationSummaries(store.conversations);
    if (offset > sorted.length) {
      throw new AppError('VALIDATION_ERROR', 'Conversation cursor is outside the current catalog');
    }
    const items = sorted.slice(offset, offset + limit).map(cloneConversation);
    const nextOffset = offset + items.length;
    return createConversationPageFixture(
      workspacePath,
      items,
      store.activeConversationId,
      nextOffset < sorted.length ? String(nextOffset) : null,
      sorted.length,
    );
  }

  async select(input: ConversationScopedInput): Promise<ConversationSummary> {
    await this.prepare('conversation.select', 35);
    const { store, conversation } = this.state.findConversation(input);
    store.activeConversationId = conversation.id;
    conversation.unreadCount = 0;
    return cloneConversation(conversation);
  }

  async create(input: CreateConversationInput): Promise<ConversationSummary> {
    await this.prepare('conversation.create', 60);
    const workspacePath = requireText(input.workspacePath, 'workspace path');
    const title = input.title === undefined ? DEFAULT_CONVERSATION_TITLE : requireText(input.title, 'conversation title');
    const now = this.runtime.isoNow();
    const created = createConversationFixture(this.runtime.nextId('mock-conversation'), workspacePath, title, now);
    this.state.insert(created);
    return cloneConversation(created);
  }

  async rename(input: RenameConversationInput): Promise<ConversationSummary> {
    await this.prepare('conversation.rename', 45);
    const { conversation } = this.state.findConversation(input);
    conversation.title = requireText(input.title, 'conversation title');
    conversation.updatedAt = this.runtime.isoNow();
    return cloneConversation(conversation);
  }

  async delete(input: ConversationScopedInput): Promise<ConversationDeleteResult> {
    await this.prepare('conversation.delete', 45);
    const { store, conversation } = this.state.findConversation(input);
    store.conversations = store.conversations.filter((item) => item.id !== conversation.id);
    if (store.activeConversationId === conversation.id) {
      store.activeConversationId = sortConversationSummaries(store.conversations)[0]?.id ?? null;
    }
    return {
      removedConversationId: conversation.id,
      activeConversationId: store.activeConversationId,
    };
  }

  async setPinned(input: SetConversationPinnedInput): Promise<ConversationSummary> {
    await this.prepare('conversation.pin', 40);
    const { conversation } = this.state.findConversation(input);
    conversation.pinned = input.pinned;
    conversation.updatedAt = this.runtime.isoNow();
    return cloneConversation(conversation);
  }

  async setShared(input: SetConversationSharedInput): Promise<ConversationSummary> {
    await this.prepare('conversation.share', 40);
    const { conversation } = this.state.findConversation(input);
    conversation.shareState = input.shared ? 'shared' : 'private';
    conversation.updatedAt = this.runtime.isoNow();
    return cloneConversation(conversation);
  }

  private async prepare(operation: string, delayMs: number): Promise<void> {
    this.runtime.logEvent(operation);
    this.runtime.maybeThrow(operation);
    await this.runtime.delay(delayMs);
  }

}

export class MockConversationCatalogState {
  private stores = new Map<string, ConversationStoreFixture>();

  constructor(fixtures: readonly ConversationWorkspaceFixture[] = initialConversationCatalogFixture) {
    this.reset(fixtures);
  }

  reset(fixtures: readonly ConversationWorkspaceFixture[] = initialConversationCatalogFixture): void {
    this.stores = new Map(
      fixtures.map((fixture) => [
        fixture.workspacePath,
        createConversationStoreFixture(fixture.activeConversationId, fixture.conversations),
      ]),
    );
  }

  ensureStore(workspacePath: string): ConversationStoreFixture {
    const existing = this.stores.get(workspacePath);
    if (existing) {
      return existing;
    }
    const created = createEmptyConversationStoreFixture();
    this.stores.set(workspacePath, created);
    return created;
  }

  findConversation(input: ConversationScopedInput): {
    store: ConversationStoreFixture;
    conversation: ConversationSummary;
  } {
    const workspacePath = requireText(input.workspacePath, 'workspace path');
    const conversationId = requireText(input.conversationId, 'conversation ID');
    const store = this.ensureStore(workspacePath);
    const conversation = store.conversations.find((item) => item.id === conversationId);
    if (!conversation) {
      throw new AppError('NOT_FOUND', `Conversation not found: ${conversationId}`);
    }
    return { store, conversation };
  }

  insert(conversation: ConversationSummary): void {
    const store = this.ensureStore(conversation.workspacePath);
    store.conversations.unshift(conversation);
    store.activeConversationId = conversation.id;
  }

  createAtomically<T>(conversation: ConversationSummary, operation: () => T): T {
    const store = this.ensureStore(conversation.workspacePath);
    const previousActiveConversationId = store.activeConversationId;
    this.insert(conversation);
    try {
      return operation();
    } catch (error) {
      store.conversations = store.conversations.filter((item) => item.id !== conversation.id);
      store.activeConversationId = previousActiveConversationId;
      throw error;
    }
  }
}

function cloneConversation(conversation: ConversationSummary): ConversationSummary {
  return { ...conversation };
}

function requireText(value: string, field: string): string {
  const normalized = value.trim();
  if (!normalized) {
    throw new AppError('VALIDATION_ERROR', `${field} is required`);
  }
  return normalized;
}

function parseCursor(cursor: string | null | undefined): number {
  if (cursor === undefined || cursor === null) {
    return 0;
  }
  if (!/^\d+$/.test(cursor)) {
    throw new AppError('VALIDATION_ERROR', 'Conversation cursor is invalid');
  }
  return Number(cursor);
}
