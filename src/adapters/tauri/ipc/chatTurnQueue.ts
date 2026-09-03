import type {
  ChatComposerScopeInput,
  SendChatMessageInput,
} from '../../../domain/chatComposer';
import type { TaskConstraint } from '../../../domain/autoWork';
import type {
  ChatComposerContext,
} from '../../../domain/chatComposer';
import type {
  ChatTurnQueueActionInput,
  ChatTurnQueueBlockInput,
} from '../../../domain/chatTurnQueue';
import type { ChatComposerAttachment } from '../../../domain/chatComposer';

export type ChatQueuedTurnStatusIpcDto = 'queued' | 'sending' | 'blocked';

export interface ChatComposerContextIpcDto {
  workingDirectory: string;
  modelId: string;
  /** Deprecated legacy field; omitted by new Auto Work payloads. */
  modeId?: import('../../../domain/chatComposer').ChatComposerModeId;
  taskConstraint?: TaskConstraint;
  attachments: ChatComposerAttachment[];
}

export interface ChatQueuedTurnIpcDto {
  id: string;
  workspacePath: string;
  conversationId: string;
  content: string;
  context: ChatComposerContextIpcDto;
  estimatedTokens: number;
  position: number;
  status: ChatQueuedTurnStatusIpcDto;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChatTurnQueueSnapshotIpcDto {
  workspacePath: string;
  conversationId: string;
  paused: boolean;
  items: ChatQueuedTurnIpcDto[];
}

export interface ChatTurnQueueEnqueueResultIpcDto {
  workspacePath: string;
  conversationId: string;
  item: ChatQueuedTurnIpcDto;
  acceptedContext: ChatComposerContextIpcDto;
  snapshot: ChatTurnQueueSnapshotIpcDto;
}

export interface ChatTurnQueueClaimResultIpcDto {
  workspacePath: string;
  conversationId: string;
  item: ChatQueuedTurnIpcDto | null;
  snapshot: ChatTurnQueueSnapshotIpcDto;
}

export interface ChatTurnQueueScopeIpcArgs extends Record<string, unknown> {
  input: ChatComposerScopeInput;
}

export interface ChatTurnQueueEnqueueIpcArgs extends Record<string, unknown> {
  input: SendChatMessageInput;
}

export interface ChatTurnQueueActionIpcArgs extends Record<string, unknown> {
  input: ChatTurnQueueActionInput;
}

export interface ChatTurnQueueBlockIpcArgs extends Record<string, unknown> {
  input: ChatTurnQueueBlockInput;
}

export type { ChatComposerContext };
