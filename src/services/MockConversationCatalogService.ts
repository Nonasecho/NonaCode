import type { ConversationCatalogService } from '../contracts/ConversationCatalogService';
import type {
  ConversationDeleteResult,
  ConversationGitBinding,
  ConversationListInput,
  ConversationPage,
  ConversationScopedInput,
  ConversationSummary,
  CreateConversationInput,
  ProvisionConversationWorktreeInput,
  ReleaseConversationWorktreeInput,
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
  createLocalGitBindingFixture,
  createWorktreeGitBindingFixture,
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
    this.state.clearGitBinding(conversation.id);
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

  async getGitBinding(input: ConversationScopedInput): Promise<ConversationGitBinding> {
    await this.prepare('conversation.gitBinding.get', 15);
    const { conversation } = this.state.findConversation(input);
    return this.state.getGitBinding(conversation.workspacePath, conversation.id);
  }

  async provisionWorktree(input: ProvisionConversationWorktreeInput): Promise<ConversationGitBinding> {
    await this.prepare('conversation.worktree.provision', 35);
    const { conversation } = this.state.findConversation(input);
    return this.state.provisionWorktree(
      conversation.workspacePath,
      conversation.id,
      conversation.title,
      input.branchName ?? null,
      this.runtime.isoNow(),
    );
  }

  async releaseWorktree(input: ReleaseConversationWorktreeInput): Promise<ConversationGitBinding> {
    await this.prepare('conversation.worktree.release', 30);
    const { conversation } = this.state.findConversation(input);
    return this.state.releaseWorktree(conversation.workspacePath, conversation.id, Boolean(input.force));
  }

  async mergeWorktree(input: ConversationScopedInput): Promise<ConversationGitBinding> {
    await this.prepare('conversation.worktree.merge', 40);
    const { conversation } = this.state.findConversation(input);
    return this.state.mergeWorktree(conversation.workspacePath, conversation.id);
  }

  async resetCliSession(input: ConversationScopedInput): Promise<void> {
    await this.prepare('conversation.cliSession.reset', 20);
    this.state.findConversation(input);
  }

  private async prepare(operation: string, delayMs: number): Promise<void> {
    this.runtime.logEvent(operation);
    this.runtime.maybeThrow(operation);
    await this.runtime.delay(delayMs);
  }

}

export class MockConversationCatalogState {
  private stores = new Map<string, ConversationStoreFixture>();
  private gitBindings = new Map<string, ConversationGitBinding>();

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
    this.gitBindings = new Map();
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

  getGitBinding(workspacePath: string, conversationId: string): ConversationGitBinding {
    const existing = this.gitBindings.get(conversationId);
    if (existing) {
      return { ...existing };
    }
    return createLocalGitBindingFixture(workspacePath, conversationId);
  }

  provisionWorktree(
    workspacePath: string,
    conversationId: string,
    title: string,
    requestedBranch: string | null,
    nowIso: string,
  ): ConversationGitBinding {
    const slug = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 20) || 'session';
    const shortId = conversationId.replace(/[^a-z0-9]/gi, '').slice(0, 6).toLowerCase() || '000000';
    const branchName = requestedBranch?.trim() || `nona/${slug}-${shortId}`;
    const worktreePath = `${workspacePath}/.nonacode-worktrees/${shortId}`;
    const binding = createWorktreeGitBindingFixture(
      workspacePath,
      conversationId,
      worktreePath,
      branchName,
      nowIso,
    );
    this.gitBindings.set(conversationId, binding);
    return { ...binding };
  }

  releaseWorktree(workspacePath: string, conversationId: string, force: boolean): ConversationGitBinding {
    const existing = this.gitBindings.get(conversationId);
    if (existing && existing.dirtyCount > 0 && !force) {
      throw new AppError('CONFLICT', `WORKTREE_DIRTY: Worktree has ${existing.dirtyCount} uncommitted changes`);
    }
    this.gitBindings.delete(conversationId);
    return this.getGitBinding(workspacePath, conversationId);
  }

  mergeWorktree(workspacePath: string, conversationId: string): ConversationGitBinding {
    const existing = this.gitBindings.get(conversationId);
    if (!existing) {
      throw new AppError('VALIDATION_ERROR', 'Conversation is not bound to an active isolated worktree');
    }
    this.gitBindings.delete(conversationId);
    return this.getGitBinding(workspacePath, conversationId);
  }

  clearGitBinding(conversationId: string): void {
    this.gitBindings.delete(conversationId);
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
