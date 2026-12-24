import type {
  ChatQueuedTurn,
  ChatTurnQueueClaimResult,
  ChatTurnQueueEnqueueResult,
  ChatTurnQueueSnapshot,
} from '../../../domain/chatTurnQueue';
import { cloneChatQueuedTurn } from '../../../domain/chatTurnQueue';
import { AppError } from '../../../shared/types';
import { mapChatComposerContext } from './chatComposerMapper';
import {
  expectArray,
  expectBoolean,
  expectEnum,
  expectNullableString,
  expectNumber,
  expectRecord,
  expectRecordField,
  expectString,
  type WireRecord,
} from './validation';

const CHAT_QUEUED_TURN_STATUSES = ['queued', 'sending', 'blocked'] as const;

export interface ChatTurnQueueScope {
  workspacePath: string;
  conversationId: string;
}

export function mapChatTurnQueueSnapshotIpc(
  value: unknown,
  input: ChatTurnQueueScope,
): ChatTurnQueueSnapshot {
  const context = 'ChatTurnQueue snapshot';
  const dto = expectRecord(value, context);
  const workspacePath = expectString(dto, 'workspacePath', context);
  const conversationId = expectString(dto, 'conversationId', context);
  // Guard against a backend serving a different scope than the request so a
  // mismatched workspace or conversation cannot reach the application.
  if (workspacePath !== input.workspacePath || conversationId !== input.conversationId) {
    throw invalidDomain(context, 'scope mismatch');
  }
  const snapshot: ChatTurnQueueSnapshot = {
    workspacePath,
    conversationId,
    paused: expectBoolean(dto, 'paused', context),
    items: expectArray(dto, 'items', context).map((item, index) => (
      mapChatQueuedTurnIpc(item, `${context} item ${index}`)
    )),
  };
  return snapshot;
}

export function mapChatQueuedTurnIpc(value: unknown, context: string): ChatQueuedTurn {
  const dto = expectRecord(value, context);
  const mapped: ChatQueuedTurn = {
    id: expectString(dto, 'id', context),
    workspacePath: expectString(dto, 'workspacePath', context),
    conversationId: expectString(dto, 'conversationId', context),
    content: expectString(dto, 'content', context),
    context: mapChatComposerContext(dto.context, `${context} context`),
    estimatedTokens: expectNumber(dto, 'estimatedTokens', context),
    position: expectNumber(dto, 'position', context),
    status: expectEnum(dto, 'status', CHAT_QUEUED_TURN_STATUSES, context),
    error: expectNullableString(dto, 'error', context),
    createdAt: expectString(dto, 'createdAt', context),
    updatedAt: expectString(dto, 'updatedAt', context),
  };
  return cloneChatQueuedTurn(mapped);
}

export function mapChatTurnQueueEnqueueResultIpc(
  value: unknown,
  input: { workspacePath: string; conversationId: string },
): ChatTurnQueueEnqueueResult {
  const context = 'ChatTurnQueue enqueue result';
  const dto = expectRecord(value, context);
  const workspacePath = expectString(dto, 'workspacePath', context);
  const conversationId = expectString(dto, 'conversationId', context);
  if (workspacePath !== input.workspacePath || conversationId !== input.conversationId) {
    throw invalidDomain(context, 'scope mismatch');
  }
  const item = mapChatQueuedTurnIpc(expectRecordField(dto, 'item', context), `${context} item`);
  const acceptedContext = mapChatComposerContext(dto.acceptedContext, `${context} acceptedContext`);
  const snapshot = mapChatTurnQueueSnapshotIpc(
    expectRecordField(dto, 'snapshot', context),
    input,
  );
  const result: ChatTurnQueueEnqueueResult = {
    workspacePath,
    conversationId,
    item,
    acceptedContext,
    snapshot,
  };
  return result;
}

export function mapChatTurnQueueClaimResultIpc(
  value: unknown,
  input: { workspacePath: string; conversationId: string },
): ChatTurnQueueClaimResult {
  const context = 'ChatTurnQueue claim result';
  const dto = expectRecord(value, context);
  const workspacePath = expectString(dto, 'workspacePath', context);
  const conversationId = expectString(dto, 'conversationId', context);
  if (workspacePath !== input.workspacePath || conversationId !== input.conversationId) {
    throw invalidDomain(context, 'scope mismatch');
  }
  const rawItem = dto.item;
  const item = rawItem === null
    ? null
    : mapChatQueuedTurnIpc(expectRecord(rawItem, `${context} item`), `${context} item`);
  const snapshot = mapChatTurnQueueSnapshotIpc(
    expectRecordField(dto, 'snapshot', context),
    input,
  );
  return {
    workspacePath,
    conversationId,
    item,
    snapshot,
  };
}

function invalidDomain(context: string, detail: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
