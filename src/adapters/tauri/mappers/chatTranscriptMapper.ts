import type {
  ChatAttachment,
  ChatMessage,
  ChatMessageRole,
  ChatTranscriptPage,
} from '../../../domain/chatTranscript';
import type {
  ChatAssistantResponseSnapshot,
  ChatAssistantResponseStatus,
  ChatAssistantUsage,
  ChatPhaseEntry,
  ChatRequestPayload,
} from '../../../domain/chatStreaming';
import type { ChatComposerModeId } from '../../../domain/chatComposer';
import type { AcceptedTaskConstraint } from '../../../domain/autoWork';
import {
  REQUESTED_ACTIONS,
  REVIEW_POLICIES,
  WORK_PATHS,
  WRITE_AUTHORIZATIONS,
} from '../../../domain/autoWork';
import type {
  ChatToolCallSnapshot,
  ChatToolCallStatus,
  ChatToolDefinition,
  ChatToolInputField,
  ChatToolResult,
  ChatToolResultKind,
} from '../../../domain/chatTools';
import {
  expectArray,
  expectBoolean,
  expectEnum,
  expectNullableString,
  expectNumber,
  expectRecord,
  expectString,
  type WireRecord,
} from './validation';

const CHAT_MESSAGE_ROLES = ['user', 'assistant'] as const satisfies readonly ChatMessageRole[];

const CHAT_ASSISTANT_STATUSES = [
  'pending',
  'thinking',
  'streaming',
  'awaitingApproval',
  'toolRunning',
  'completed',
  'stopped',
  'failed',
] as const satisfies readonly ChatAssistantResponseStatus[];

const CHAT_COMPOSER_MODE_IDS = ['agent', 'plan', 'ask'] as const satisfies readonly ChatComposerModeId[];

const CHAT_TOOL_CALL_STATUSES = [
  'awaitingApproval',
  'approved',
  'rejected',
  'running',
  'succeeded',
  'failed',
  'cancelled',
] as const satisfies readonly ChatToolCallStatus[];

const CHAT_TOOL_RESULT_KINDS = ['success', 'error', 'denied', 'cancelled'] as const satisfies readonly ChatToolResultKind[];

function hasField(record: WireRecord, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function mapUsage(record: WireRecord, context: string): ChatAssistantUsage | null {
  if (record.usage === null) return null;
  const usage = expectRecord(record.usage, `${context} usage`);
  return {
    inputTokens: expectNumber(usage, 'inputTokens', `${context} usage`),
    outputTokens: expectNumber(usage, 'outputTokens', `${context} usage`),
    totalTokens: expectNumber(usage, 'totalTokens', `${context} usage`),
    elapsedMs: expectNumber(usage, 'elapsedMs', `${context} usage`),
  };
}

function mapToolDefinition(value: unknown, context: string): ChatToolDefinition {
  const tool = expectRecord(value, context);
  return {
    id: expectString(tool, 'id', context),
    label: expectString(tool, 'label', context),
    description: expectString(tool, 'description', context),
  };
}

function mapToolInputField(value: unknown, context: string): ChatToolInputField {
  const field = expectRecord(value, context);
  return {
    name: expectString(field, 'name', context),
    label: expectString(field, 'label', context),
    value: expectString(field, 'value', context),
    sensitive: expectBoolean(field, 'sensitive', context),
  };
}

function mapToolResult(value: unknown, context: string): ChatToolResult | null {
  if (value === null) return null;
  const result = expectRecord(value, context);
  return {
    kind: expectEnum(result, 'kind', CHAT_TOOL_RESULT_KINDS, context),
    summary: expectString(result, 'summary', context),
    output: expectNullableString(result, 'output', context),
    error: expectNullableString(result, 'error', context),
    durationMs: expectNumber(result, 'durationMs', context),
  };
}

function mapToolCall(value: unknown, context: string): ChatToolCallSnapshot {
  const call = expectRecord(value, context);
  return {
    id: expectString(call, 'id', context),
    assistantMessageId: expectString(call, 'assistantMessageId', context),
    runId: expectString(call, 'runId', context),
    attempt: expectNumber(call, 'attempt', context),
    tool: mapToolDefinition(call.tool, `${context} tool`),
    inputFields: expectArray(call, 'inputFields', context)
      .map((field, index) => mapToolInputField(field, `${context} input field ${index}`)),
    approvalReason: expectString(call, 'approvalReason', context),
    status: expectEnum(call, 'status', CHAT_TOOL_CALL_STATUSES, context),
    requestedAt: expectString(call, 'requestedAt', context),
    decidedAt: expectNullableString(call, 'decidedAt', context),
    startedAt: expectNullableString(call, 'startedAt', context),
    endedAt: expectNullableString(call, 'endedAt', context),
    result: mapToolResult(call.result, `${context} result`),
  };
}

function mapAssistantSnapshot(value: unknown, context: string): ChatAssistantResponseSnapshot {
  const snapshot = expectRecord(value, context);
  const mapped: ChatAssistantResponseSnapshot = {
    triggerMessageId: expectString(snapshot, 'triggerMessageId', context),
    runId: expectString(snapshot, 'runId', context),
    attempt: expectNumber(snapshot, 'attempt', context),
    status: expectEnum(snapshot, 'status', CHAT_ASSISTANT_STATUSES, context),
    thinking: expectString(snapshot, 'thinking', context),
    modelId: expectString(snapshot, 'modelId', context),
    usage: mapUsage(snapshot, context),
    startedAt: expectString(snapshot, 'startedAt', context),
    updatedAt: expectString(snapshot, 'updatedAt', context),
    endedAt: expectNullableString(snapshot, 'endedAt', context),
    error: expectNullableString(snapshot, 'error', context),
  };
  if (hasField(snapshot, 'modeId')) {
    mapped.modeId = expectEnum(snapshot, 'modeId', CHAT_COMPOSER_MODE_IDS, context);
  }
  if (hasField(snapshot, 'toolCalls')) {
    mapped.toolCalls = expectArray(snapshot, 'toolCalls', context)
      .map((call, index) => mapToolCall(call, `${context} tool call ${index}`));
  }
  if (hasField(snapshot, 'taskPolicy')) {
    const taskPolicy = expectString(snapshot, 'taskPolicy', context);
    if (taskPolicy !== 'auto-work') throw new Error(`Invalid ${context} taskPolicy`);
    mapped.taskPolicy = taskPolicy;
  }
  if (hasField(snapshot, 'taskConstraint')) {
    const constraint = expectRecord(snapshot.taskConstraint, `${context} task constraint`);
    mapped.taskConstraint = {
      requestedAction: expectEnum(
        constraint,
        'requestedAction',
        REQUESTED_ACTIONS,
        `${context} task constraint`,
      ),
      reviewPolicy: expectEnum(
        constraint,
        'reviewPolicy',
        REVIEW_POLICIES,
        `${context} task constraint`,
      ),
      writeAuthorization: expectEnum(
        constraint,
        'writeAuthorization',
        WRITE_AUTHORIZATIONS,
        `${context} task constraint`,
      ),
    } satisfies AcceptedTaskConstraint;
  }
  if (hasField(snapshot, 'startModelId')) {
    mapped.startModelId = expectString(snapshot, 'startModelId', context);
  }
  if (hasField(snapshot, 'workPath')) {
    mapped.workPath = expectEnum(snapshot, 'workPath', WORK_PATHS, context);
  }
  if (hasField(snapshot, 'phaseLog')) {
    mapped.phaseLog = expectArray(snapshot, 'phaseLog', context).map((entry, index) =>
      mapPhaseEntry(entry, `${context} phase log ${index}`));
  }
  if (hasField(snapshot, 'requestPayload')) {
    mapped.requestPayload = mapRequestPayload(snapshot.requestPayload, `${context} request payload`);
  }
  if (hasField(snapshot, 'stopReason')) {
    mapped.stopReason = expectString(snapshot, 'stopReason', context);
  }
  return mapped;
}

function mapRequestPayload(value: unknown, context: string): ChatRequestPayload {
  const payload = expectRecord(value, context);
  const mapped: ChatRequestPayload = {
    system: expectNullableString(payload, 'system', context),
    mode: expectString(payload, 'mode', context),
    tools: expectArray(payload, 'tools', context).map((value, index) => {
      const tool = expectRecord(value, `${context} tool ${index}`);
      return {
        name: expectString(tool, 'name', `${context} tool ${index}`),
        description: expectString(tool, 'description', `${context} tool ${index}`),
        hasSchema: expectBoolean(tool, 'hasSchema', `${context} tool ${index}`),
      };
    }),
    messages: expectArray(payload, 'messages', context).map((value, index) => {
      const message = expectRecord(value, `${context} message ${index}`);
      return {
        role: expectString(message, 'role', `${context} message ${index}`),
        contentExcerpt: expectString(message, 'contentExcerpt', `${context} message ${index}`),
        toolCallCount: expectNumber(message, 'toolCallCount', `${context} message ${index}`),
      };
    }),
    triggerExcerpt: expectString(payload, 'triggerExcerpt', context),
  };
  if (hasField(payload, 'attempt')) mapped.attempt = expectNumber(payload, 'attempt', context);
  if (hasField(payload, 'turnIndex')) mapped.turnIndex = expectNumber(payload, 'turnIndex', context);
  if (hasField(payload, 'phase')) mapped.phase = expectString(payload, 'phase', context);
  if (hasField(payload, 'providerId')) mapped.providerId = expectString(payload, 'providerId', context);
  if (hasField(payload, 'modelId')) mapped.modelId = expectString(payload, 'modelId', context);
  return mapped;
}

function mapPhaseEntry(value: unknown, context: string): ChatPhaseEntry {
  const entry = expectRecord(value, context);
  return {
    attempt: expectNumber(entry, 'attempt', context),
    turnIndex: expectNumber(entry, 'turnIndex', context),
    phase: expectString(entry, 'phase', context),
    providerId: expectString(entry, 'providerId', context),
    modelId: expectString(entry, 'modelId', context),
    routeSource: expectString(entry, 'routeSource', context),
    startedAt: expectString(entry, 'startedAt', context),
    endedAt: expectNullableString(entry, 'endedAt', context),
    status: expectString(entry, 'status', context),
    usage: mapUsage(entry, context),
    workPath: expectNullableString(entry, 'workPath', context),
    reviewDepth: expectNullableString(entry, 'reviewDepth', context),
    decisionSource: expectNullableString(entry, 'decisionSource', context),
    warningCode: expectNullableString(entry, 'warningCode', context),
  };
}

export function mapChatMessageIpc(value: unknown, index?: number): ChatMessage {
  const context = index === undefined ? 'chat message' : `chat transcript item ${index}`;
  const dto = expectRecord(value, context);
  const message: ChatMessage = {
    id: expectString(dto, 'id', context),
    workspacePath: expectString(dto, 'workspacePath', context),
    conversationId: expectString(dto, 'conversationId', context),
    role: expectEnum(dto, 'role', CHAT_MESSAGE_ROLES, context),
    content: expectString(dto, 'content', context),
    createdAt: expectString(dto, 'createdAt', context),
    sequence: expectNumber(dto, 'sequence', context),
  };
  if (hasField(dto, 'assistant')) {
    message.assistant = mapAssistantSnapshot(dto.assistant, `${context} assistant`);
  }
  if (hasField(dto, 'attachments')) {
    message.attachments = expectArray(dto, 'attachments', context).map((item, i) =>
      mapChatAttachment(item, `${context} attachments[${i}]`),
    );
  }
  return message;
}

function mapChatAttachment(value: unknown, context: string): ChatAttachment {
  const dto = expectRecord(value, context);
  return {
    sha256: expectString(dto, 'sha256', context),
    name: expectString(dto, 'name', context),
    mediaType: expectString(dto, 'mediaType', context),
  };
}

export function mapChatTranscriptPageIpc(value: unknown): ChatTranscriptPage {
  const context = 'chat transcript page';
  const dto = expectRecord(value, context);
  return {
    workspacePath: expectString(dto, 'workspacePath', context),
    conversationId: expectString(dto, 'conversationId', context),
    items: expectArray(dto, 'items', context).map((item, index) => mapChatMessageIpc(item, index)),
    olderCursor: expectNullableString(dto, 'olderCursor', context),
    total: expectNumber(dto, 'total', context),
  };
}
