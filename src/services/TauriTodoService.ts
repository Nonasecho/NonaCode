import { invoke } from '@tauri-apps/api/core';
import type { TodoService } from '../contracts/TodoService';
import type { LoadTodosInput, TodoMutationInput, TodoSnapshot } from '../domain/todo';
import type { TodoMutationIpcArgs, TodoLoadIpcArgs } from '../adapters/tauri/ipc/todo';
import { mapTodoSnapshotIpc } from '../adapters/tauri/mappers/todoMapper';
import { AppError, type AppErrorCode } from '../shared/types';

/**
 * Todo titles, descriptions, and ids are user-authored content, and the
 * backend text (including the workspace path) must never re-enter the
 * application: only the validated error code is preserved, messages use
 * code-owned constants, and context is dropped.
 */
const TODO_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Todo operation failed',
  IPC_ERROR: 'Todo command failed',
  VALIDATION_ERROR: 'Todo input is invalid',
  NOT_FOUND: 'Requested Todo item was not found',
  CONFLICT: 'Todo command conflicts with current application state',
  PERMISSION_DENIED: 'Todo command was denied by the operating system',
  IO_ERROR: 'Todo command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Todo operation is unavailable',
  UNKNOWN_ERROR: 'Todo command failed',
};

export class TauriTodoService implements TodoService {
  async loadTodos(input: LoadTodosInput): Promise<TodoSnapshot> {
    requireScope(input.workspacePath);
    const args: TodoLoadIpcArgs = {
      input: { workspacePath: input.workspacePath },
    };
    try {
      const response: unknown = await invoke('execution_coordination_todo_load', args);
      const snapshot = mapTodoSnapshotIpc(response);
      if (snapshot.workspacePath !== input.workspacePath) {
        throw new AppError('IPC_ERROR', TODO_ERROR_MESSAGES.IPC_ERROR);
      }
      return snapshot;
    } catch (error) {
      throw normalizeTodoError(error);
    }
  }

  async mutateTodo(input: TodoMutationInput): Promise<TodoSnapshot> {
    requireScope(input.workspacePath);
    const args = todoMutationArgs(input);
    try {
      const response: unknown = await invoke('execution_coordination_todo_mutate', args);
      const snapshot = mapTodoSnapshotIpc(response);
      if (snapshot.workspacePath !== input.workspacePath) {
        throw new AppError('IPC_ERROR', TODO_ERROR_MESSAGES.IPC_ERROR);
      }
      return snapshot;
    } catch (error) {
      throw normalizeTodoError(error);
    }
  }
}

function todoMutationArgs(input: TodoMutationInput): TodoMutationIpcArgs {
  switch (input.action) {
    case 'create-todo':
      return {
        input: {
          action: 'create-todo',
          workspacePath: input.workspacePath,
          expectedRevision: input.expectedRevision,
          title: input.title,
          description: input.description,
        },
      };
    case 'update-todo':
      return {
        input: {
          action: 'update-todo',
          workspacePath: input.workspacePath,
          expectedRevision: input.expectedRevision,
          todoId: input.todoId,
          title: input.title,
          description: input.description,
        },
      };
    case 'set-status':
      return {
        input: {
          action: 'set-status',
          workspacePath: input.workspacePath,
          expectedRevision: input.expectedRevision,
          todoId: input.todoId,
          status: input.status,
        },
      };
    case 'remove-todo':
      return {
        input: {
          action: 'remove-todo',
          workspacePath: input.workspacePath,
          expectedRevision: input.expectedRevision,
          todoId: input.todoId,
        },
      };
    default:
      return assertNever(input);
  }
}

function requireScope(workspacePath: string): void {
  if (!workspacePath.trim()) {
    throw new AppError('VALIDATION_ERROR', 'Todo workspace path is required');
  }
}

function normalizeTodoError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, TODO_ERROR_MESSAGES[code]);
}

function assertNever(value: never): never {
  throw new Error(`Unhandled Todo mutation: ${String(value)}`);
}
