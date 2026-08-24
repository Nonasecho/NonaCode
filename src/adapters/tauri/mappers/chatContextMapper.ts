import type {
  ChatContextBudget,
  ChatContextCheckpoint,
  ChatContextCompactionResult,
  ChatContextCompactionTrigger,
  ChatContextCompactionUpdate,
  ChatContextCompactionUpdateKind,
  ChatContextCheckpointStatus,
  ChatContextInjectionStatus,
  ChatContextScopeState,
  ChatContextSourceKind,
  ChatContextSourceSnapshot,
  ChatContextStatus,
} from '../../../domain/chatContext';
import {
  CHAT_CONTEXT_SOURCE_ORDER,
} from '../../../domain/chatContext';
import { AppError } from '../../../shared/types';
import {
  expectArray,
  expectBoolean,
  expectEnum,
  expectNullableNumber,
  expectNullableString,
  expectNumber,
  expectRecord,
  expectRecordField,
  expectString,
  expectValueArray,
  type WireRecord,
} from './validation';

const CHAT_CONTEXT_STATUSES = ['healthy', 'warning', 'critical', 'compacting', 'failed'] as const satisfies readonly ChatContextStatus[];
const CHAT_CONTEXT_SOURCE_KINDS = CHAT_CONTEXT_SOURCE_ORDER as readonly ChatContextSourceKind[];
const CHAT_CONTEXT_INJECTION_STATUSES = ['included', 'deferred', 'excluded'] as const satisfies readonly ChatContextInjectionStatus[];
const CHAT_CONTEXT_COMPACTION_TRIGGERS = ['manual', 'automatic'] as const satisfies readonly ChatContextCompactionTrigger[];
const CHAT_CONTEXT_CHECKPOINT_STATUSES = ['compacting', 'completed', 'failed'] as const satisfies readonly ChatContextCheckpointStatus[];
const CHAT_CONTEXT_COMPACTION_UPDATE_KINDS = ['started', 'completed', 'failed'] as const satisfies readonly ChatContextCompactionUpdateKind[];

/**
 * Map a backend scope-state projection into a detached domain value. Budget
 * consistency (usedTokens === sum(sources.tokens)) is guaranteed by the Rust
 * store by construction, so the mapper decodes shapes only.
 */
export function mapChatContextScopeStateIpc(value: unknown): ChatContextScopeState {
  const context = 'chat context scope state';
  const dto = expectRecord(value, context);
  return {
    workspacePath: expectString(dto, 'workspacePath', context),
    conversationId: expectString(dto, 'conversationId', context),
    generation: expectNumber(dto, 'generation', context),
    status: expectEnum(dto, 'status', CHAT_CONTEXT_STATUSES, context),
    automaticCompactionPending: expectBoolean(dto, 'automaticCompactionPending', context),
    budget: mapChatContextBudgetIpc(expectRecordField(dto, 'budget', context), context),
    sources: mapChatContextSourceSnapshotArrayIpc(expectArray(dto, 'sources', context), context),
    activeCheckpoint: readNullableCheckpoint(dto, 'activeCheckpoint', context),
    checkpoints: mapChatContextCheckpointArrayIpc(expectArray(dto, 'checkpoints', context), context),
    // Older backends do not send the flag; absent means "configured".
    contextWindowKnown: dto.contextWindowKnown === undefined
      ? true
      : expectBoolean(dto, 'contextWindowKnown', context),
  };
}

/**
 * Map a Channel-delivered compaction update into a detached domain update.
 */
export function mapChatContextCompactionUpdateIpc(value: unknown): ChatContextCompactionUpdate {
  const context = 'chat context compaction update';
  const dto = expectRecord(value, context);
  return {
    kind: expectEnum(dto, 'kind', CHAT_CONTEXT_COMPACTION_UPDATE_KINDS, context),
    state: mapChatContextScopeStateIpc(expectRecordField(dto, 'state', context)),
    checkpoint: mapChatContextCheckpointIpc(expectRecordField(dto, 'checkpoint', context)),
  };
}

/**
 * Map the terminal compaction result. The scope is checked by the service
 * against the request so a mismatched backend cannot reach the application.
 */
export function mapChatContextCompactionResultIpc(value: unknown): ChatContextCompactionResult {
  const context = 'chat context compaction result';
  const dto = expectRecord(value, context);
  const workspacePath = expectString(dto, 'workspacePath', context);
  const conversationId = expectString(dto, 'conversationId', context);
  return {
    workspacePath,
    conversationId,
    state: mapChatContextScopeStateIpc(expectRecordField(dto, 'state', context)),
    checkpoint: mapChatContextCheckpointIpc(expectRecordField(dto, 'checkpoint', context)),
  };
}

function mapChatContextBudgetIpc(record: WireRecord, context: string): ChatContextBudget {
  const fieldContext = `${context} budget`;
  return {
    maxTokens: expectNumber(record, 'maxTokens', fieldContext),
    usedTokens: expectNumber(record, 'usedTokens', fieldContext),
    remainingTokens: expectNumber(record, 'remainingTokens', fieldContext),
    reservedTokens: expectNumber(record, 'reservedTokens', fieldContext),
    warningAtTokens: expectNumber(record, 'warningAtTokens', fieldContext),
    criticalAtTokens: expectNumber(record, 'criticalAtTokens', fieldContext),
    projectedQueuedTokens: expectNumber(record, 'projectedQueuedTokens', fieldContext),
  };
}

function mapChatContextSourceSnapshotIpc(value: unknown, context: string): ChatContextSourceSnapshot {
  const dto = expectRecord(value, context);
  return {
    kind: expectEnum(dto, 'kind', CHAT_CONTEXT_SOURCE_KINDS, context),
    label: expectString(dto, 'label', context),
    description: expectString(dto, 'description', context),
    tokens: expectNumber(dto, 'tokens', context),
    injectionStatus: expectEnum(dto, 'injectionStatus', CHAT_CONTEXT_INJECTION_STATUSES, context),
  };
}

function mapChatContextSourceSnapshotArrayIpc(value: unknown[], context: string): ChatContextSourceSnapshot[] {
  return value.map((entry, index) => mapChatContextSourceSnapshotIpc(entry, `${context} sources[${index}]`));
}

function mapChatContextCheckpointIpc(value: unknown, context = 'chat context checkpoint'): ChatContextCheckpoint {
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    generation: expectNumber(dto, 'generation', context),
    trigger: expectEnum(dto, 'trigger', CHAT_CONTEXT_COMPACTION_TRIGGERS, context),
    status: expectEnum(dto, 'status', CHAT_CONTEXT_CHECKPOINT_STATUSES, context),
    compactedThroughSequence: expectNumber(dto, 'compactedThroughSequence', context),
    beforeTokens: expectNumber(dto, 'beforeTokens', context),
    afterTokens: expectNullableNumber(dto, 'afterTokens', context),
    summary: expectString(dto, 'summary', context),
    retainedFacts: mapStringArrayIpc(expectArray(dto, 'retainedFacts', context), context),
    sources: mapChatContextSourceSnapshotArrayIpc(expectArray(dto, 'sources', context), context),
    startedAt: expectString(dto, 'startedAt', context),
    endedAt: expectNullableString(dto, 'endedAt', context),
    error: expectNullableString(dto, 'error', context),
  };
}

function mapChatContextCheckpointArrayIpc(value: unknown[], context: string): ChatContextCheckpoint[] {
  return value.map((entry, index) => mapChatContextCheckpointIpc(entry, `${context} checkpoints[${index}]`));
}

function mapStringArrayIpc(value: unknown[], context: string): string[] {
  const items = expectValueArray(value, context);
  return items.map((entry, index) => {
    if (typeof entry !== 'string') {
      throw new AppError('IPC_ERROR', `Invalid ${context} payload: retainedFacts[${index}] must be a string`, {
        context,
        index,
      });
    }
    return entry;
  });
}

function readNullableCheckpoint(record: WireRecord, key: string, context: string): ChatContextCheckpoint | null {
  const fieldContext = `${context} ${key}`;
  const value = readField(record, key, fieldContext);
  if (value === null) return null;
  return mapChatContextCheckpointIpc(value);
}

// Local copy of the field reader so the mapper can branch on null before
// delegating to expectRecord. Mirrors the helper in validation.ts.
function readField(record: WireRecord, key: string, context: string): unknown {
  let descriptor: PropertyDescriptor | undefined;
  try {
    descriptor = Object.getOwnPropertyDescriptor(record, key);
  } catch {
    throw new AppError('IPC_ERROR', `Invalid ${context} payload: ${key} must be a readable data property`, {
      context,
      field: key,
    });
  }
  if (!descriptor) {
    throw new AppError('IPC_ERROR', `Invalid ${context} payload: ${key} must be present`, {
      context,
      field: key,
    });
  }
  if (!('value' in descriptor)) {
    throw new AppError('IPC_ERROR', `Invalid ${context} payload: ${key} must be a data property`, {
      context,
      field: key,
    });
  }
  return descriptor.value;
}
