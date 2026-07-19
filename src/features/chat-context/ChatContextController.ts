import type { ChatContextService } from '../../contracts/ChatContextService';
import type { ChatComposerScopeInput } from '../../domain/chatComposer';
import {
  chatContextCheckpointIsValid,
  chatContextStateFollows,
  chatContextStateIsValid,
  type ChatContextCompactionInput,
  type ChatContextCompactionListener,
  type ChatContextCompactionResult,
  type ChatContextScopeState,
} from '../../domain/chatContext';
import { AppError } from '../../shared/types';

export class ChatContextController {
  private activeWorkspacePath: string | null = null;
  private activeConversationId: string | null = null;
  private listEpoch = 0;
  private actionEpoch = 0;
  private followEpoch = 0;
  private readonly latestByScope = new Map<string, ChatContextScopeState>();

  constructor(private readonly service: ChatContextService) {}

  setActiveScope(workspacePath: string | null, conversationId: string | null): void {
    if (workspacePath === this.activeWorkspacePath && conversationId === this.activeConversationId) return;
    this.activeWorkspacePath = workspacePath;
    this.activeConversationId = conversationId;
    this.listEpoch += 1;
    this.actionEpoch += 1;
    this.followEpoch += 1;
  }

  cancelPending(): void {
    this.listEpoch += 1;
    this.actionEpoch += 1;
    this.followEpoch += 1;
  }

  async getScopeState(input: ChatComposerScopeInput): Promise<ChatContextScopeState | null> {
    this.assertActiveScope(input);
    const epoch = ++this.listEpoch;
    try {
      const state = await this.service.getScopeState(input);
      this.validateAndRecord(state, input);
      return this.isCurrent(this.listEpoch, epoch, input) ? state : null;
    } catch (cause) {
      if (!this.isCurrent(this.listEpoch, epoch, input)) return null;
      throw cause;
    }
  }

  async compact(
    input: ChatContextCompactionInput,
    onUpdate: ChatContextCompactionListener,
  ): Promise<ChatContextCompactionResult | null> {
    this.assertActiveScope(input);
    const epoch = ++this.actionEpoch;
    try {
      const result = await this.service.compact(input, (update) => {
        this.validateResult({ ...input, state: update.state, checkpoint: update.checkpoint }, input);
        if (this.isCurrent(this.actionEpoch, epoch, input)) onUpdate(update);
      });
      this.validateResult(result, input);
      return this.isCurrent(this.actionEpoch, epoch, input) ? result : null;
    } catch (cause) {
      if (!this.isCurrent(this.actionEpoch, epoch, input)) return null;
      throw cause;
    }
  }

  async followScope(input: ChatComposerScopeInput): Promise<ChatContextCompactionResult | null> {
    this.assertActiveScope(input);
    const epoch = ++this.followEpoch;
    try {
      const result = await this.service.followScope(input);
      if (result) this.validateResult(result, input);
      return this.isCurrent(this.followEpoch, epoch, input) ? result : null;
    } catch (cause) {
      if (!this.isCurrent(this.followEpoch, epoch, input)) return null;
      throw cause;
    }
  }

  private validateResult(result: ChatContextCompactionResult, input: ChatComposerScopeInput): void {
    this.validateAndRecord(result.state, input);
    if (
      result.workspacePath !== input.workspacePath ||
      result.conversationId !== input.conversationId ||
      !chatContextCheckpointIsValid(result.checkpoint) ||
      result.state.activeCheckpoint?.id !== result.checkpoint.id ||
      JSON.stringify(result.state.activeCheckpoint) !== JSON.stringify(result.checkpoint)
    ) {
      throw new AppError('IPC_ERROR', 'Chat context service returned an invalid compaction result');
    }
  }

  private validateAndRecord(state: ChatContextScopeState, input: ChatComposerScopeInput): void {
    if (
      state.workspacePath !== input.workspacePath ||
      state.conversationId !== input.conversationId ||
      !chatContextStateIsValid(state)
    ) {
      throw new AppError('IPC_ERROR', 'Chat context service returned an invalid scope state');
    }
    const key = scopeKey(input);
    const previous = this.latestByScope.get(key);
    if (previous && !chatContextStateFollows(previous, state)) {
      throw new AppError('IPC_ERROR', 'Chat context service returned an invalid generation transition');
    }
    this.latestByScope.set(key, state);
  }

  private assertActiveScope(input: ChatComposerScopeInput): void {
    if (
      input.workspacePath !== this.activeWorkspacePath ||
      input.conversationId !== this.activeConversationId
    ) {
      throw new AppError('VALIDATION_ERROR', 'Chat context request is outside the active scope');
    }
  }

  private isCurrent(currentEpoch: number, expectedEpoch: number, input: ChatComposerScopeInput): boolean {
    return currentEpoch === expectedEpoch &&
      input.workspacePath === this.activeWorkspacePath &&
      input.conversationId === this.activeConversationId;
  }
}

function scopeKey(input: ChatComposerScopeInput): string {
  return `${input.workspacePath}\u0000${input.conversationId}`;
}
