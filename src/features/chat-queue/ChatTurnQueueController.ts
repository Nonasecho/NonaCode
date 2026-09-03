import type { ChatComposerService } from '../../contracts/ChatComposerService';
import type { ChatStreamingService } from '../../contracts/ChatStreamingService';
import type { ChatTurnQueueService } from '../../contracts/ChatTurnQueueService';
import {
  type ChatComposerContext,
  type ChatComposerScopeInput,
  type SendChatMessageInput,
} from '../../domain/chatComposer';
import { startChatResponseInput } from '../../domain/chatStreaming';
import {
  chatTurnQueueActionInput,
  chatTurnQueueBlockInput,
  queuedTurnSendInput,
  type ChatQueuedTurn,
  type ChatTurnQueueActionInput,
  type ChatTurnQueueConsumeResult,
  type ChatTurnQueueEnqueueResult,
  type ChatTurnQueueListener,
  type ChatTurnQueueSnapshot,
} from '../../domain/chatTurnQueue';
import { REQUESTED_ACTIONS, REVIEW_POLICIES } from '../../domain/autoWork';
import { AppError } from '../../shared/types';
import { ChatComposerController } from '../chat-composer/ChatComposerController';
import { ChatStreamingController } from '../chat-streaming/ChatStreamingController';

export class ChatTurnQueueController {
  private activeWorkspacePath: string | null = null;
  private activeConversationId: string | null = null;
  private listEpoch = 0;
  private actionEpoch = 0;
  private consumeEpoch = 0;
  private consumeProjectionEpoch = 0;

  constructor(
    private readonly queueService: ChatTurnQueueService,
    private readonly composerService: ChatComposerService,
    private readonly streamingService: ChatStreamingService,
  ) {}

  setActiveScope(workspacePath: string | null, conversationId: string | null): void {
    if (workspacePath === this.activeWorkspacePath && conversationId === this.activeConversationId) return;
    this.activeWorkspacePath = workspacePath;
    this.activeConversationId = conversationId;
    this.listEpoch += 1;
    this.actionEpoch += 1;
    this.consumeEpoch += 1;
  }

  cancelPending(): void {
    this.listEpoch += 1;
    this.actionEpoch += 1;
    this.consumeEpoch += 1;
    this.consumeProjectionEpoch += 1;
  }

  async list(input: ChatComposerScopeInput): Promise<ChatTurnQueueSnapshot | null> {
    this.assertActiveScope(input);
    const epoch = ++this.listEpoch;
    try {
      const snapshot = await this.queueService.list(input);
      if (!this.isCurrent(this.listEpoch, epoch, input)) return null;
      validateQueueSnapshot(snapshot, input);
      return snapshot;
    } catch (error) {
      if (!this.isCurrent(this.listEpoch, epoch, input)) return null;
      throw error;
    }
  }

  async enqueue(input: SendChatMessageInput): Promise<ChatTurnQueueEnqueueResult | null> {
    this.assertActiveScope(input);
    const epoch = ++this.actionEpoch;
    try {
      const result = await this.queueService.enqueue(input);
      if (!this.isCurrent(this.actionEpoch, epoch, input)) return null;
      validateEnqueueResult(result, input);
      return result;
    } catch (error) {
      if (!this.isCurrent(this.actionEpoch, epoch, input)) return null;
      throw error;
    }
  }

  remove(input: ChatTurnQueueActionInput): Promise<ChatTurnQueueSnapshot | null> {
    return this.runSnapshotAction(input, () => this.queueService.remove(input));
  }

  pause(input: ChatComposerScopeInput): Promise<ChatTurnQueueSnapshot | null> {
    return this.runSnapshotAction(input, () => this.queueService.pause(input));
  }

  resume(input: ChatComposerScopeInput): Promise<ChatTurnQueueSnapshot | null> {
    return this.runSnapshotAction(input, () => this.queueService.resume(input));
  }

  async consumeNext(
    input: ChatComposerScopeInput,
    onUpdate: ChatTurnQueueListener,
    blockedError: string,
  ): Promise<ChatTurnQueueConsumeResult | null> {
    this.assertActiveScope(input);
    const epoch = ++this.consumeEpoch;
    const projectionEpoch = this.consumeProjectionEpoch;
    let claimed: ChatQueuedTurn | null = null;
    let sent = false;
    try {
      const claim = await this.queueService.claimNext(input);
      validateQueueSnapshot(claim.snapshot, input);
      if (!claim.item) return null;
      claimed = claim.item;
      if (
        claim.snapshot.items[0]?.id !== claimed.id ||
        claimed.status !== 'sending'
      ) {
        throw new AppError('IPC_ERROR', 'Chat queue service returned an invalid claim');
      }
      this.forwardQueueUpdate(projectionEpoch, input, onUpdate, claim.snapshot);

      const composer = new ChatComposerController(this.composerService);
      composer.setActiveScope(input.workspacePath, input.conversationId);
      const sendResult = await composer.sendMessage(queuedTurnSendInput(claimed));
      if (!sendResult) throw new AppError('IPC_ERROR', 'Queued composer send resolved stale unexpectedly');
      sent = true;

      const queue = await this.queueService.complete(chatTurnQueueActionInput(
        input.workspacePath,
        input.conversationId,
        claimed.id,
      ));
      validateQueueSnapshot(queue, input);
      this.forwardQueueUpdate(projectionEpoch, input, onUpdate, queue);

      const streaming = new ChatStreamingController(this.streamingService);
      streaming.setActiveScope(input.workspacePath, input.conversationId);
      const terminal = await streaming.startResponse(startChatResponseInput(
        input.workspacePath,
        input.conversationId,
        sendResult.message.id,
        sendResult.acceptedContext.modelId,
        sendResult.acceptedContext.taskConstraint ?? sendResult.acceptedContext.modeId,
      ), (update) => {
        if (this.canProject(projectionEpoch, input)) onUpdate({ queue, streaming: update });
      });
      if (!terminal) throw new AppError('IPC_ERROR', 'Queued assistant response resolved stale unexpectedly');
      if (!this.isCurrent(this.consumeEpoch, epoch, input)) return null;
      return { ...input, queue, sent: sendResult, terminal };
    } catch (error) {
      if (claimed && !sent) {
        try {
          const blocked = await this.queueService.block(chatTurnQueueBlockInput(
            input.workspacePath,
            input.conversationId,
            claimed.id,
            blockedError,
          ));
          validateQueueSnapshot(blocked, input);
          this.forwardQueueUpdate(projectionEpoch, input, onUpdate, blocked);
        } catch {
          // Preserve the original send/validation error; queue service tests own block failures.
        }
      }
      if (!this.isCurrent(this.consumeEpoch, epoch, input)) return null;
      throw error;
    }
  }

  private async runSnapshotAction(
    input: ChatComposerScopeInput,
    operation: () => Promise<ChatTurnQueueSnapshot>,
  ): Promise<ChatTurnQueueSnapshot | null> {
    this.assertActiveScope(input);
    const epoch = ++this.actionEpoch;
    try {
      const snapshot = await operation();
      if (!this.isCurrent(this.actionEpoch, epoch, input)) return null;
      validateQueueSnapshot(snapshot, input);
      return snapshot;
    } catch (error) {
      if (!this.isCurrent(this.actionEpoch, epoch, input)) return null;
      throw error;
    }
  }

  private forwardQueueUpdate(
    projectionEpoch: number,
    input: ChatComposerScopeInput,
    listener: ChatTurnQueueListener,
    queue: ChatTurnQueueSnapshot,
  ): void {
    if (this.canProject(projectionEpoch, input)) listener({ queue });
  }

  private canProject(projectionEpoch: number, input: ChatComposerScopeInput): boolean {
    return projectionEpoch === this.consumeProjectionEpoch &&
      input.workspacePath === this.activeWorkspacePath &&
      input.conversationId === this.activeConversationId;
  }

  private assertActiveScope(input: ChatComposerScopeInput): void {
    if (
      input.workspacePath !== this.activeWorkspacePath ||
      input.conversationId !== this.activeConversationId
    ) {
      throw new AppError('VALIDATION_ERROR', 'Chat queue request is outside the active scope');
    }
  }

  private isCurrent(
    currentEpoch: number,
    expectedEpoch: number,
    input: ChatComposerScopeInput,
  ): boolean {
    return currentEpoch === expectedEpoch &&
      input.workspacePath === this.activeWorkspacePath &&
      input.conversationId === this.activeConversationId;
  }
}

function validateEnqueueResult(result: ChatTurnQueueEnqueueResult, input: SendChatMessageInput): void {
  validateQueueSnapshot(result.snapshot, input);
  if (
    result.workspacePath !== input.workspacePath ||
    result.conversationId !== input.conversationId ||
    result.item.workspacePath !== input.workspacePath ||
    result.item.conversationId !== input.conversationId ||
    result.item.content !== input.content.trim() ||
    result.item.status !== 'queued' ||
    !sameContext(result.item.context, result.acceptedContext) ||
    !result.snapshot.items.some((item) => item.id === result.item.id)
  ) {
    throw new AppError('IPC_ERROR', 'Chat queue service returned an invalid enqueue result');
  }
}

export function validateQueueSnapshot(
  snapshot: ChatTurnQueueSnapshot,
  input: ChatComposerScopeInput,
): void {
  if (snapshot.workspacePath !== input.workspacePath || snapshot.conversationId !== input.conversationId) {
    throw new AppError('IPC_ERROR', 'Chat queue service returned an invalid snapshot scope');
  }
  const ids = new Set<string>();
  let sending = 0;
  let blocked = 0;
  for (let index = 0; index < snapshot.items.length; index += 1) {
    const item = snapshot.items[index];
    if (
      ids.has(item.id) ||
      !item.id.trim() ||
      item.workspacePath !== input.workspacePath ||
      item.conversationId !== input.conversationId ||
      !item.content.trim() ||
      item.content !== item.content.trim() ||
      item.position !== index + 1 ||
      !item.createdAt.trim() ||
      !item.updatedAt.trim() ||
      !Number.isInteger(item.estimatedTokens) ||
      item.estimatedTokens < 0 ||
      !contextIsValid(item.context) ||
      (item.status === 'blocked' ? !item.error : item.error !== null)
    ) {
      throw new AppError('IPC_ERROR', 'Chat queue service returned an invalid queued turn');
    }
    ids.add(item.id);
    if (item.status === 'sending') sending += 1;
    if (item.status === 'blocked') blocked += 1;
  }
  if (sending > 1 || blocked > 1 || (sending === 1 && snapshot.items[0]?.status !== 'sending') || (blocked === 1 && snapshot.items[0]?.status !== 'blocked')) {
    throw new AppError('IPC_ERROR', 'Chat queue service returned an invalid FIFO state');
  }
}

function contextIsValid(context: ChatComposerContext): boolean {
  const constraint = context.taskConstraint;
  return Boolean(context.workingDirectory.trim()) &&
    Boolean(context.modelId.trim()) &&
    Boolean(context.modeId === undefined || context.modeId.trim()) &&
    (constraint === undefined || (
      REQUESTED_ACTIONS.includes(constraint.requestedAction) &&
      REVIEW_POLICIES.includes(constraint.reviewPolicy)
    )) &&
    new Set(context.attachments.map((item) => item.id)).size === context.attachments.length;
}

function sameContext(left: ChatComposerContext, right: ChatComposerContext): boolean {
  const leftConstraint = left.taskConstraint ?? { requestedAction: 'auto' as const, reviewPolicy: 'auto' as const };
  const rightConstraint = right.taskConstraint ?? { requestedAction: 'auto' as const, reviewPolicy: 'auto' as const };
  return left.workingDirectory === right.workingDirectory &&
    left.modelId === right.modelId &&
    left.modeId === right.modeId &&
    leftConstraint.requestedAction === rightConstraint.requestedAction &&
    leftConstraint.reviewPolicy === rightConstraint.reviewPolicy &&
    left.attachments.length === right.attachments.length &&
    left.attachments.every((item, index) => {
      const candidate = right.attachments[index];
      return item.id === candidate.id &&
        item.name === candidate.name &&
        item.path === candidate.path &&
        item.mimeType === candidate.mimeType &&
        item.sizeBytes === candidate.sizeBytes;
    });
}
