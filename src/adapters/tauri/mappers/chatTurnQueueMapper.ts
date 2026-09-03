import type {
  ChatQueuedTurn,
  ChatTurnQueueClaimResult,
  ChatTurnQueueEnqueueResult,
  ChatTurnQueueSnapshot,
} from '../../../domain/chatTurnQueue';
import { REQUESTED_ACTIONS, REVIEW_POLICIES } from '../../../domain/autoWork';
import {
  cloneChatComposerContext,
  type ChatComposerContext,
} from '../../../domain/chatComposer';
import { cloneChatQueuedTurn } from '../../../domain/chatTurnQueue';
import { AppError } from '../../../shared/types';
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

const CHAT_COMPOSER_MODE_IDS = ['agent', 'plan', 'ask'] as const;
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

function mapChatComposerContext(value: unknown, context: string): ChatComposerContext {
  const dto = expectRecord(value, context);
  const mapped: ChatComposerContext = {
    workingDirectory: expectString(dto, 'workingDirectory', context),
    modelId: expectString(dto, 'modelId', context),
    attachments: expectArray(dto, 'attachments', context).map((attachment, index) => (
      mapAttachment(attachment, `${context} attachment ${index}`)
    )),
  };
  // Legacy queue records keep modeId as an audit/intent field. New Auto Work
  // records omit it; a supplied legacy value still has to be valid.
  if (Object.prototype.hasOwnProperty.call(dto, 'modeId')) {
    mapped.modeId = expectEnum(dto, 'modeId', CHAT_COMPOSER_MODE_IDS, context);
  }
  if (Object.prototype.hasOwnProperty.call(dto, 'taskConstraint')) {
    const constraint = expectRecord(dto.taskConstraint, `${context} taskConstraint`);
    mapped.taskConstraint = {
      requestedAction: expectEnum(
        constraint,
        'requestedAction',
        REQUESTED_ACTIONS,
        `${context} taskConstraint`,
      ),
      reviewPolicy: expectEnum(
        constraint,
        'reviewPolicy',
        REVIEW_POLICIES,
        `${context} taskConstraint`,
      ),
    };
  }
  if (mapped.modeId !== undefined && mapped.taskConstraint !== undefined) {
    const legacyConstraint = legacyTaskConstraint(mapped.modeId);
    if (legacyConstraint.requestedAction !== mapped.taskConstraint.requestedAction ||
        legacyConstraint.reviewPolicy !== mapped.taskConstraint.reviewPolicy) {
      throw invalidDomain(context, 'legacy mode conflicts with taskConstraint');
    }
  }
  return cloneChatComposerContext(mapped);
}

function legacyTaskConstraint(modeId: ChatComposerContext['modeId']): NonNullable<ChatComposerContext['taskConstraint']> {
  switch (modeId) {
    case 'plan':
      return { requestedAction: 'plan', reviewPolicy: 'auto' };
    case 'ask':
      return { requestedAction: 'answer', reviewPolicy: 'auto' };
    case 'agent':
    default:
      return { requestedAction: 'auto', reviewPolicy: 'auto' };
  }
}

function mapAttachment(value: unknown, context: string) {
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    name: expectString(dto, 'name', context),
    path: expectString(dto, 'path', context),
    mimeType: expectString(dto, 'mimeType', context),
    sizeBytes: expectNumber(dto, 'sizeBytes', context),
  };
}

function invalidDomain(context: string, detail: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
