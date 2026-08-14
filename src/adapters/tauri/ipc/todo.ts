export interface TodoCapabilitiesIpcDto {
  mutations: string;
  execution: string;
  persistence: string;
  scope: string;
}

export interface TodoItemIpcDto {
  id: string;
  title: string;
  description: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface TodoSnapshotIpcDto {
  workspacePath: string;
  revision: number;
  capabilities: TodoCapabilitiesIpcDto;
  items: TodoItemIpcDto[];
}

export interface TodoLoadIpcArgs extends Record<string, unknown> {
  input: {
    workspacePath: string;
  };
}

export interface TodoCreateIpcArgs extends Record<string, unknown> {
  input: {
    action: 'create-todo';
    workspacePath: string;
    expectedRevision: number;
    title: string;
    description: string;
  };
}

export interface TodoUpdateIpcArgs extends Record<string, unknown> {
  input: {
    action: 'update-todo';
    workspacePath: string;
    expectedRevision: number;
    todoId: string;
    title: string;
    description: string;
  };
}

export interface TodoSetStatusIpcArgs extends Record<string, unknown> {
  input: {
    action: 'set-status';
    workspacePath: string;
    expectedRevision: number;
    todoId: string;
    status: string;
  };
}

export interface TodoRemoveIpcArgs extends Record<string, unknown> {
  input: {
    action: 'remove-todo';
    workspacePath: string;
    expectedRevision: number;
    todoId: string;
  };
}

export type TodoMutationIpcArgs =
  | TodoCreateIpcArgs
  | TodoUpdateIpcArgs
  | TodoSetStatusIpcArgs
  | TodoRemoveIpcArgs;
