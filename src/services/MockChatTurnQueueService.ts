import type { ChatTurnQueueService, ChatTurnQueueSnapshotSource } from '../contracts/ChatTurnQueueService';
import { chatComposerScopeInput, type ChatComposerScopeInput, type SendChatMessageInput } from '../domain/chatComposer';
import {
  type ChatQueuedTurn,
  type ChatTurnQueueActionInput,
  type ChatTurnQueueBlockInput,
  type ChatTurnQueueClaimResult,
  type ChatTurnQueueEnqueueResult,
  type ChatTurnQueueSnapshot,
} from '../domain/chatTurnQueue';
import { canonicalizeChatSubmission, requireChatText } from '../mocks/chatComposerValidation';
import { createChatComposerConfigurationFixture } from '../mocks/fixtures/chatComposerFixtures';
import { MockProviderModelStore, type ProviderModelCatalogSource } from '../mocks/MockProviderModelStore';
import {
  createChatQueuedTurnFixture,
  createChatTurnQueueEnqueueResultFixture,
  createChatTurnQueueSnapshotFixture,
} from '../mocks/fixtures/chatTurnQueueFixtures';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

interface MutableChatTurnQueue {
  paused: boolean;
  items: ChatQueuedTurn[];
}

export class MockChatTurnQueueService implements ChatTurnQueueService, ChatTurnQueueSnapshotSource {
  private readonly queues = new Map<string, MutableChatTurnQueue>();

  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly modelCatalog: ProviderModelCatalogSource = new MockProviderModelStore(runtime),
  ) {}

  async list(input: ChatComposerScopeInput): Promise<ChatTurnQueueSnapshot> {
    await this.prepare('chatTurnQueue.list', 15);
    const scope = validateScope(input);
    return this.snapshot(scope.workspacePath, scope.conversationId);
  }

  getSnapshot(input: ChatComposerScopeInput): ChatTurnQueueSnapshot {
    const scope = validateScope(input);
    return this.snapshot(scope.workspacePath, scope.conversationId);
  }

  async enqueue(input: SendChatMessageInput): Promise<ChatTurnQueueEnqueueResult> {
    await this.prepare('chatTurnQueue.enqueue', 25);
    const workspacePath = requireChatText(input.workspacePath, 'workspace path');
    const conversationId = requireChatText(input.conversationId, 'conversation ID');
    const submission = canonicalizeChatSubmission(input, createChatComposerConfigurationFixture(
      workspacePath,
      conversationId,
      this.modelCatalog.getComposerCatalog(),
    ));
    const queue = this.queue(submission.workspacePath, submission.conversationId);
    const item = createChatQueuedTurnFixture(
      this.runtime.nextId('queued-turn'),
      submission,
      this.runtime.isoNow(),
    );
    queue.items.push(item);
    const snapshot = this.snapshot(submission.workspacePath, submission.conversationId);
    return createChatTurnQueueEnqueueResultFixture(snapshot.items.at(-1)!, snapshot);
  }

  async remove(input: ChatTurnQueueActionInput): Promise<ChatTurnQueueSnapshot> {
    await this.prepare('chatTurnQueue.remove', 15);
    const scope = validateScope(input);
    const queueItemId = requireChatText(input.queueItemId, 'queue item ID');
    const queue = this.queue(scope.workspacePath, scope.conversationId);
    const index = queue.items.findIndex((item) => item.id === queueItemId);
    if (index < 0) throw new AppError('NOT_FOUND', 'Queued turn not found');
    if (queue.items[index].status === 'sending') {
      throw new AppError('VALIDATION_ERROR', 'A sending queued turn cannot be removed');
    }
    queue.items.splice(index, 1);
    return this.snapshot(scope.workspacePath, scope.conversationId);
  }

  async pause(input: ChatComposerScopeInput): Promise<ChatTurnQueueSnapshot> {
    await this.prepare('chatTurnQueue.pause', 10);
    const scope = validateScope(input);
    this.queue(scope.workspacePath, scope.conversationId).paused = true;
    return this.snapshot(scope.workspacePath, scope.conversationId);
  }

  async resume(input: ChatComposerScopeInput): Promise<ChatTurnQueueSnapshot> {
    await this.prepare('chatTurnQueue.resume', 10);
    const scope = validateScope(input);
    const queue = this.queue(scope.workspacePath, scope.conversationId);
    queue.paused = false;
    const blocked = queue.items.find((item) => item.status === 'blocked');
    if (blocked) {
      blocked.status = 'queued';
      blocked.updatedAt = this.runtime.isoNow();
      blocked.error = null;
    }
    return this.snapshot(scope.workspacePath, scope.conversationId);
  }

  async claimNext(input: ChatComposerScopeInput): Promise<ChatTurnQueueClaimResult> {
    await this.prepare('chatTurnQueue.claimNext', 5);
    const scope = validateScope(input);
    const queue = this.queue(scope.workspacePath, scope.conversationId);
    if (queue.paused) {
      return { ...scope, item: null, snapshot: this.snapshot(scope.workspacePath, scope.conversationId) };
    }
    if (queue.items.some((item) => item.status === 'sending')) {
      throw new AppError('VALIDATION_ERROR', 'A queued turn is already sending');
    }
    const head = queue.items[0];
    if (!head || head.status !== 'queued') {
      return { ...scope, item: null, snapshot: this.snapshot(scope.workspacePath, scope.conversationId) };
    }
    head.status = 'sending';
    head.updatedAt = this.runtime.isoNow();
    const snapshot = this.snapshot(scope.workspacePath, scope.conversationId);
    return { ...scope, item: snapshot.items[0], snapshot };
  }

  async complete(input: ChatTurnQueueActionInput): Promise<ChatTurnQueueSnapshot> {
    await this.prepare('chatTurnQueue.complete', 5);
    const { scope, queue, item } = this.requireHead(input, 'sending');
    if (queue.items[0].id !== item.id) {
      throw new AppError('VALIDATION_ERROR', 'Only the FIFO queue head can complete');
    }
    queue.items.shift();
    return this.snapshot(scope.workspacePath, scope.conversationId);
  }

  async block(input: ChatTurnQueueBlockInput): Promise<ChatTurnQueueSnapshot> {
    await this.prepare('chatTurnQueue.block', 5);
    const { scope, queue, item } = this.requireHead(input, 'sending');
    const error = requireChatText(input.error, 'queue error');
    item.status = 'blocked';
    item.error = error;
    item.updatedAt = this.runtime.isoNow();
    queue.paused = true;
    return this.snapshot(scope.workspacePath, scope.conversationId);
  }

  reset(): void {
    this.queues.clear();
  }

  private requireHead(
    input: ChatTurnQueueActionInput,
    status: ChatQueuedTurn['status'],
  ): { scope: ChatComposerScopeInput; queue: MutableChatTurnQueue; item: ChatQueuedTurn } {
    const scope = validateScope(input);
    const queueItemId = requireChatText(input.queueItemId, 'queue item ID');
    const queue = this.queue(scope.workspacePath, scope.conversationId);
    const item = queue.items.find((candidate) => candidate.id === queueItemId);
    if (!item) throw new AppError('NOT_FOUND', 'Queued turn not found');
    if (item.status !== status) throw new AppError('VALIDATION_ERROR', `Queued turn must be ${status}`);
    return { scope, queue, item };
  }

  private queue(workspacePath: string, conversationId: string): MutableChatTurnQueue {
    const key = scopeKey(workspacePath, conversationId);
    let queue = this.queues.get(key);
    if (!queue) {
      queue = { paused: false, items: [] };
      this.queues.set(key, queue);
    }
    return queue;
  }

  private snapshot(workspacePath: string, conversationId: string): ChatTurnQueueSnapshot {
    const queue = this.queue(workspacePath, conversationId);
    return createChatTurnQueueSnapshotFixture(
      workspacePath,
      conversationId,
      queue.paused,
      queue.items,
    );
  }

  private async prepare(operation: string, delayMs: number): Promise<void> {
    this.runtime.logEvent(operation);
    this.runtime.maybeThrow(operation);
    await this.runtime.delay(delayMs);
  }
}

function validateScope(input: ChatComposerScopeInput): ChatComposerScopeInput {
  return chatComposerScopeInput(
    requireChatText(input.workspacePath, 'workspace path'),
    requireChatText(input.conversationId, 'conversation ID'),
  );
}

function scopeKey(workspacePath: string, conversationId: string): string {
  return `${workspacePath}\u0000${conversationId}`;
}
