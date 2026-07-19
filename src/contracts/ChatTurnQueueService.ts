import type { ChatComposerScopeInput, SendChatMessageInput } from '../domain/chatComposer';
import type {
  ChatTurnQueueActionInput,
  ChatTurnQueueBlockInput,
  ChatTurnQueueClaimResult,
  ChatTurnQueueEnqueueResult,
  ChatTurnQueueSnapshot,
} from '../domain/chatTurnQueue';

export interface ChatTurnQueueService {
  list(input: ChatComposerScopeInput): Promise<ChatTurnQueueSnapshot>;
  enqueue(input: SendChatMessageInput): Promise<ChatTurnQueueEnqueueResult>;
  remove(input: ChatTurnQueueActionInput): Promise<ChatTurnQueueSnapshot>;
  pause(input: ChatComposerScopeInput): Promise<ChatTurnQueueSnapshot>;
  resume(input: ChatComposerScopeInput): Promise<ChatTurnQueueSnapshot>;
  claimNext(input: ChatComposerScopeInput): Promise<ChatTurnQueueClaimResult>;
  complete(input: ChatTurnQueueActionInput): Promise<ChatTurnQueueSnapshot>;
  block(input: ChatTurnQueueBlockInput): Promise<ChatTurnQueueSnapshot>;
}

export interface ChatTurnQueueSnapshotSource {
  getSnapshot(input: ChatComposerScopeInput): ChatTurnQueueSnapshot;
}
