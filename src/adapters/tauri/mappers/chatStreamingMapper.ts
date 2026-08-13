import type {
  ChatStreamingResult,
  ChatStreamingUpdate,
  ChatStreamingUpdateKind,
} from '../../../domain/chatStreaming';
import type {
  ChatToolDecisionResult,
  ChatToolScopeState,
} from '../../../domain/chatTools';
import { AppError } from '../../../shared/types';
import {
  expectEnum,
  expectRecord,
  expectString,
  type WireRecord,
} from './validation';
import { mapChatMessageIpc } from './chatTranscriptMapper';
const CHAT_STREAMING_UPDATE_KINDS = [
  'started',
  'retryStarted',
  'thinkingDelta',
  'contentDelta',
  'usage',
  'toolRequested',
  'toolApproved',
  'toolRejected',
  'toolStarted',
  'toolSucceeded',
  'toolFailed',
  'toolCancelled',
  'completed',
  'stopped',
  'failed',
] as const satisfies readonly ChatStreamingUpdateKind[];

/**
 * Map a Channel-delivered stream event into a detached domain update. Reuses
 * the transcript mapper so the assistant snapshot, tool calls, and message
 * envelope share one decoding path with the rest of the chat surface.
 */
export function mapStreamEventIpc(value: unknown): ChatStreamingUpdate {
  const context = 'stream event';
  const dto = expectRecord(value, context);
  return {
    kind: expectEnum(dto, 'kind', CHAT_STREAMING_UPDATE_KINDS, context),
    message: mapChatMessageIpc(expectRecordField(dto, 'message', context)),
  };
}

/**
 * Map the terminal streaming result. The scope is checked by the service
 * against the request so a mismatched backend cannot reach the application.
 */
export function mapChatStreamingResultIpc(value: unknown): ChatStreamingResult {
  const context = 'chat streaming result';
  const dto = expectRecord(value, context);
  return {
    workspacePath: expectString(dto, 'workspacePath', context),
    conversationId: expectString(dto, 'conversationId', context),
    message: mapChatMessageIpc(expectRecordField(dto, 'message', context)),
  };
}

/**
 * Map the tool-approval scope state. `message` is null when the scope is idle.
 */
export function mapChatToolScopeStateIpc(value: unknown): ChatToolScopeState {
  const context = 'chat tool scope state';
  const dto = expectRecord(value, context);
  const workspacePath = expectString(dto, 'workspacePath', context);
  const conversationId = expectString(dto, 'conversationId', context);
  const message = readNullableField(dto, 'message', context);
  return {
    workspacePath,
    conversationId,
    message: message === null ? null : mapChatMessageIpc(message),
  };
}

/**
 * Map the tool-decision result.
 */
export function mapChatToolDecisionResultIpc(value: unknown): ChatToolDecisionResult {
  const context = 'chat tool decision result';
  const dto = expectRecord(value, context);
  return {
    workspacePath: expectString(dto, 'workspacePath', context),
    conversationId: expectString(dto, 'conversationId', context),
    message: mapChatMessageIpc(expectRecordField(dto, 'message', context)),
  };
}

function expectRecordField(record: WireRecord, key: string, context: string): unknown {
  const fieldContext = `${context} ${key}`;
  return expectRecord(record[key] as unknown, fieldContext);
}

function readNullableField(record: WireRecord, key: string, context: string): unknown {
  if (!Object.prototype.hasOwnProperty.call(record, key)) {
    throw invalidPayload(context, key, 'present');
  }
  const value = record[key] as unknown;
  if (value === null) return null;
  return expectRecord(value, `${context} ${key}`);
}

function invalidPayload(context: string, field: string, expected: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload: ${field} must be ${expected}`, {
    context,
    field,
    expected,
  });
}
