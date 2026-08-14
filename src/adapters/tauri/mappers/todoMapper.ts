import type { TodoItem, TodoSnapshot } from '../../../domain/todo';
import { todoSnapshotValidationError } from '../../../domain/todo';
import { AppError } from '../../../shared/types';
import {
  expectArray,
  expectEnum,
  expectNumber,
  expectRecord,
  expectRecordField,
  expectString,
} from './validation';

const MUTATIONS_CAPABILITIES = ['simulated'] as const;
const EXECUTION_CAPABILITIES = ['unavailable'] as const;
const PERSISTENCE_CAPABILITIES = ['session-only', 'config'] as const;
const SCOPE_CAPABILITIES = ['workspace'] as const;
const TODO_STATUSES = ['pending', 'in-progress', 'completed', 'cancelled'] as const;

export function mapTodoSnapshotIpc(value: unknown): TodoSnapshot {
  const context = 'todo snapshot';
  const record = expectRecord(value, context);

  const capabilitiesContext = `${context} capabilities`;
  const capabilitiesRecord = expectRecordField(record, 'capabilities', context);
  const capabilities = {
    mutations: expectEnum(capabilitiesRecord, 'mutations', MUTATIONS_CAPABILITIES, capabilitiesContext),
    execution: expectEnum(capabilitiesRecord, 'execution', EXECUTION_CAPABILITIES, capabilitiesContext),
    persistence: expectEnum(capabilitiesRecord, 'persistence', PERSISTENCE_CAPABILITIES, capabilitiesContext),
    scope: expectEnum(capabilitiesRecord, 'scope', SCOPE_CAPABILITIES, capabilitiesContext),
  };

  const items: TodoItem[] = expectArray(record, 'items', context).map((itemValue, index) => {
    const itemContext = `${context} item ${index}`;
    const itemRecord = expectRecord(itemValue, itemContext);
    return {
      id: expectString(itemRecord, 'id', itemContext),
      title: expectString(itemRecord, 'title', itemContext),
      description: expectString(itemRecord, 'description', itemContext),
      status: expectEnum(itemRecord, 'status', TODO_STATUSES, itemContext),
      createdAt: expectString(itemRecord, 'createdAt', itemContext),
      updatedAt: expectString(itemRecord, 'updatedAt', itemContext),
    };
  });

  const snapshot: TodoSnapshot = {
    workspacePath: expectString(record, 'workspacePath', context),
    revision: expectNumber(record, 'revision', context),
    capabilities,
    items,
  };

  const error = todoSnapshotValidationError(snapshot);
  if (error) {
    throw invalidDomain(context, error);
  }
  return snapshot;
}

function invalidDomain(context: string, detail: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
