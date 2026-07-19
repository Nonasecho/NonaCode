import {
  cloneChatComposerContext,
  type ChatComposerContext,
  type ChatComposerScopeInput,
  type SendChatMessageInput,
  type SendChatMessageResult,
} from './chatComposer';
import type { ChatStreamingResult, ChatStreamingUpdate } from './chatStreaming';

export type ChatQueuedTurnStatus = 'queued' | 'sending' | 'blocked';

export interface ChatQueuedTurn extends ChatComposerScopeInput {
  id: string;
  content: string;
  context: ChatComposerContext;
  estimatedTokens: number;
  position: number;
  status: ChatQueuedTurnStatus;
  createdAt: string;
  updatedAt: string;
  error: string | null;
}

export interface ChatTurnQueueSnapshot extends ChatComposerScopeInput {
  paused: boolean;
  items: ChatQueuedTurn[];
}

export interface ChatTurnQueueActionInput extends ChatComposerScopeInput {
  queueItemId: string;
}

export interface ChatTurnQueueEnqueueResult extends ChatComposerScopeInput {
  item: ChatQueuedTurn;
  acceptedContext: ChatComposerContext;
  snapshot: ChatTurnQueueSnapshot;
}

export interface ChatTurnQueueClaimResult extends ChatComposerScopeInput {
  item: ChatQueuedTurn | null;
  snapshot: ChatTurnQueueSnapshot;
}

export interface ChatTurnQueueBlockInput extends ChatTurnQueueActionInput {
  error: string;
}

export interface ChatTurnQueueConsumeResult extends ChatComposerScopeInput {
  queue: ChatTurnQueueSnapshot;
  sent: SendChatMessageResult;
  terminal: ChatStreamingResult;
}

export interface ChatTurnQueueUpdate {
  queue: ChatTurnQueueSnapshot;
  streaming?: ChatStreamingUpdate;
}

export type ChatTurnQueueListener = (update: ChatTurnQueueUpdate) => void;

export function chatTurnQueueActionInput(
  workspacePath: string,
  conversationId: string,
  queueItemId: string,
): ChatTurnQueueActionInput {
  return { workspacePath, conversationId, queueItemId };
}

export function chatTurnQueueBlockInput(
  workspacePath: string,
  conversationId: string,
  queueItemId: string,
  error: string,
): ChatTurnQueueBlockInput {
  return { workspacePath, conversationId, queueItemId, error };
}

export function cloneChatQueuedTurn(item: ChatQueuedTurn): ChatQueuedTurn {
  return {
    ...item,
    context: cloneChatComposerContext(item.context),
  };
}

export function cloneChatTurnQueueSnapshot(snapshot: ChatTurnQueueSnapshot): ChatTurnQueueSnapshot {
  return {
    ...snapshot,
    items: snapshot.items.map(cloneChatQueuedTurn),
  };
}

export function queuedTurnSendInput(item: ChatQueuedTurn): SendChatMessageInput {
  return {
    workspacePath: item.workspacePath,
    conversationId: item.conversationId,
    content: item.content,
    context: cloneChatComposerContext(item.context),
  };
}
