export type TodoStatus = 'pending' | 'in-progress' | 'completed' | 'cancelled';

export interface TodoCapabilities {
  mutations: 'simulated';
  execution: 'unavailable';
  persistence: 'session-only' | 'config';
  scope: 'workspace';
}

export interface TodoItem {
  id: string;
  title: string;
  description: string;
  status: TodoStatus;
  createdAt: string;
  updatedAt: string;
}

export interface TodoState {
  revision: number;
  items: TodoItem[];
}

export interface TodoSnapshot {
  workspacePath: string;
  revision: number;
  capabilities: TodoCapabilities;
  items: TodoItem[];
}

export interface LoadTodosInput {
  workspacePath: string;
}

interface TodoMutationBase {
  workspacePath: string;
  expectedRevision: number;
}

export interface CreateTodoMutationInput extends TodoMutationBase {
  action: 'create-todo';
  title: string;
  description: string;
}

export interface UpdateTodoMutationInput extends TodoMutationBase {
  action: 'update-todo';
  todoId: string;
  title: string;
  description: string;
}

export interface SetTodoStatusMutationInput extends TodoMutationBase {
  action: 'set-status';
  todoId: string;
  status: TodoStatus;
}

export interface RemoveTodoMutationInput extends TodoMutationBase {
  action: 'remove-todo';
  todoId: string;
}

export type TodoMutationInput =
  | CreateTodoMutationInput
  | UpdateTodoMutationInput
  | SetTodoStatusMutationInput
  | RemoveTodoMutationInput;

export type RetriableTodoMutationInput = SetTodoStatusMutationInput | RemoveTodoMutationInput;

export interface TodoStatusOption {
  value: TodoStatus;
  label: string;
  tone: TodoStatusTone;
}

export type TodoStatusTone = 'default' | 'muted' | 'success' | 'warning';

export const MAX_TODO_WORKSPACE_PATH_LENGTH = 4_096;
export const MAX_TODO_ID_LENGTH = 128;
export const MAX_TODO_TITLE_LENGTH = 160;
export const MAX_TODO_DESCRIPTION_LENGTH = 2_000;
export const MAX_TODO_ITEMS = 200;

export const TODO_STATUS_OPTIONS: readonly TodoStatusOption[] = [
  { value: 'pending', label: '待处理', tone: 'default' },
  { value: 'in-progress', label: '进行中', tone: 'warning' },
  { value: 'completed', label: '已完成', tone: 'success' },
  { value: 'cancelled', label: '已取消', tone: 'muted' },
];

const TODO_CAPABILITIES: TodoCapabilities = {
  mutations: 'simulated',
  execution: 'unavailable',
  persistence: 'session-only',
  scope: 'workspace',
};

const TODO_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

const TODO_TRANSITIONS: Readonly<Record<TodoStatus, readonly TodoStatus[]>> = {
  pending: ['in-progress', 'cancelled'],
  'in-progress': ['pending', 'completed', 'cancelled'],
  completed: ['pending'],
  cancelled: ['pending'],
};

export function cloneTodoItem(item: TodoItem): TodoItem {
  return { ...item };
}

export function cloneTodoState(state: TodoState): TodoState {
  return { revision: state.revision, items: state.items.map(cloneTodoItem) };
}

export function cloneTodoSnapshot(snapshot: TodoSnapshot): TodoSnapshot {
  return {
    ...snapshot,
    capabilities: { ...snapshot.capabilities },
    items: snapshot.items.map(cloneTodoItem),
  };
}

export function cloneTodoMutationInput(input: TodoMutationInput): TodoMutationInput {
  switch (input.action) {
    case 'create-todo':
    case 'update-todo':
    case 'set-status':
    case 'remove-todo':
      return { ...input };
    default:
      return assertNever(input);
  }
}

export function cloneRetriableTodoMutation(
  input: TodoMutationInput,
): RetriableTodoMutationInput | null {
  switch (input.action) {
    case 'create-todo':
    case 'update-todo':
      return null;
    case 'set-status':
    case 'remove-todo':
      return { ...input };
    default:
      return assertNever(input);
  }
}

export function normalizeTodoTitle(value: string): string {
  return value.trim();
}

export function normalizeTodoDescription(value: string): string {
  return value.trim();
}

export function createTodoMutationInput(
  snapshot: TodoSnapshot,
  title: string,
  description: string,
): CreateTodoMutationInput {
  return {
    action: 'create-todo',
    workspacePath: snapshot.workspacePath,
    expectedRevision: snapshot.revision,
    title: normalizeTodoTitle(title),
    description: normalizeTodoDescription(description),
  };
}

export function updateTodoMutationInput(
  snapshot: TodoSnapshot,
  todoId: string,
  title: string,
  description: string,
): UpdateTodoMutationInput {
  return {
    action: 'update-todo',
    workspacePath: snapshot.workspacePath,
    expectedRevision: snapshot.revision,
    todoId: todoId.trim(),
    title: normalizeTodoTitle(title),
    description: normalizeTodoDescription(description),
  };
}

export function setTodoStatusMutationInput(
  snapshot: TodoSnapshot,
  todoId: string,
  status: TodoStatus,
): SetTodoStatusMutationInput {
  return {
    action: 'set-status',
    workspacePath: snapshot.workspacePath,
    expectedRevision: snapshot.revision,
    todoId: todoId.trim(),
    status,
  };
}

export function removeTodoMutationInput(
  snapshot: TodoSnapshot,
  todoId: string,
): RemoveTodoMutationInput {
  return {
    action: 'remove-todo',
    workspacePath: snapshot.workspacePath,
    expectedRevision: snapshot.revision,
    todoId: todoId.trim(),
  };
}

export function projectTodoSnapshot(workspacePath: string, state: TodoState): TodoSnapshot {
  return cloneTodoSnapshot({
    workspacePath,
    revision: state.revision,
    capabilities: { ...TODO_CAPABILITIES },
    items: state.items.map(cloneTodoItem),
  });
}

export function todoLoadInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Todo load input must be an object';
  return workspacePathValidationError(value.workspacePath);
}

export function todoMutationInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Todo mutation input must be an object';
  const baseError = todoMutationBaseValidationError(value);
  if (baseError) return baseError;
  switch (value.action) {
    case 'create-todo':
      return authoredTodoValidationError(value.title, value.description);
    case 'update-todo': {
      const idError = todoIdValidationError(value.todoId);
      return idError ?? authoredTodoValidationError(value.title, value.description);
    }
    case 'set-status': {
      const idError = todoIdValidationError(value.todoId);
      if (idError) return idError;
      return isTodoStatus(value.status) ? null : 'Todo status is invalid';
    }
    case 'remove-todo':
      return todoIdValidationError(value.todoId);
    default:
      return 'Todo mutation action is invalid';
  }
}

export function todoItemValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Todo item must be an object';
  const idError = todoIdValidationError(value.id);
  if (idError) return idError;
  const authoredError = authoredTodoValidationError(value.title, value.description);
  if (authoredError) return authoredError;
  if (!isTodoStatus(value.status)) return 'Todo status is invalid';
  if (!canonicalIsoTimestamp(value.createdAt)) return 'Todo creation time must be a canonical ISO timestamp';
  if (!canonicalIsoTimestamp(value.updatedAt)) return 'Todo update time must be a canonical ISO timestamp';
  if (Date.parse(value.updatedAt) < Date.parse(value.createdAt)) {
    return 'Todo update time cannot precede creation time';
  }
  return null;
}

export function todoStateValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Todo state must be an object';
  if (!positiveInteger(value.revision)) return 'Todo revision must be a positive integer';
  if (!Array.isArray(value.items)) return 'Todo items must be an array';
  if (value.items.length > MAX_TODO_ITEMS) return `Todo items exceed ${MAX_TODO_ITEMS}`;
  return todoItemsValidationError(value.items);
}

export function todoSnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Todo snapshot must be an object';
  const workspaceError = workspacePathValidationError(value.workspacePath);
  if (workspaceError) return workspaceError;
  if (!positiveInteger(value.revision)) return 'Todo revision must be a positive integer';
  const capabilityError = todoCapabilitiesValidationError(value.capabilities);
  if (capabilityError) return capabilityError;
  if (!Array.isArray(value.items)) return 'Todo items must be an array';
  if (value.items.length > MAX_TODO_ITEMS) return `Todo items exceed ${MAX_TODO_ITEMS}`;
  return todoItemsValidationError(value.items);
}

export function todoStatusTransitionAllowed(current: TodoStatus, next: TodoStatus): boolean {
  const transitions = TODO_TRANSITIONS[current];
  return Boolean(transitions) && (current === next || transitions.includes(next));
}

export function availableTodoStatusTransitions(status: TodoStatus): TodoStatus[] {
  return [...(TODO_TRANSITIONS[status] ?? [])];
}

export function todoStatusLabel(status: TodoStatus): string {
  return TODO_STATUS_OPTIONS.find((option) => option.value === status)?.label ?? status;
}

export function todoStatusTone(status: TodoStatus): TodoStatusTone {
  return TODO_STATUS_OPTIONS.find((option) => option.value === status)?.tone ?? 'default';
}

function todoItemsValidationError(items: unknown[]): string | null {
  const ids = new Set<string>();
  let previousCreatedAt: number | null = null;
  for (const item of items) {
    const error = todoItemValidationError(item);
    if (error) return error;
    const typed = item as TodoItem;
    if (ids.has(typed.id)) return 'Todo IDs must be unique';
    ids.add(typed.id);
    const createdAt = Date.parse(typed.createdAt);
    if (previousCreatedAt !== null && createdAt < previousCreatedAt) {
      return 'Todos must remain in creation order';
    }
    previousCreatedAt = createdAt;
  }
  return null;
}

function todoCapabilitiesValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Todo capabilities must be an object';
  if (value.mutations !== 'simulated') return 'Todo mutation capability is invalid';
  if (value.execution !== 'unavailable') return 'Todo execution capability is invalid';
  if (value.persistence !== 'session-only' && value.persistence !== 'config') {
    return 'Todo persistence capability is invalid';
  }
  if (value.scope !== 'workspace') return 'Todo scope capability is invalid';
  return null;
}

function todoMutationBaseValidationError(value: Record<string, unknown>): string | null {
  const workspaceError = workspacePathValidationError(value.workspacePath);
  if (workspaceError) return workspaceError;
  if (!positiveInteger(value.expectedRevision)) {
    return 'Expected Todo revision must be a positive integer';
  }
  return null;
}

function authoredTodoValidationError(title: unknown, description: unknown): string | null {
  if (!canonicalText(title)) return 'Todo title must be non-empty and trimmed';
  if (title.length > MAX_TODO_TITLE_LENGTH) {
    return `Todo title exceeds ${MAX_TODO_TITLE_LENGTH} characters`;
  }
  if (typeof description !== 'string' || description.trim() !== description) {
    return 'Todo description must be trimmed';
  }
  if (description.length > MAX_TODO_DESCRIPTION_LENGTH) {
    return `Todo description exceeds ${MAX_TODO_DESCRIPTION_LENGTH} characters`;
  }
  return null;
}

function workspacePathValidationError(value: unknown): string | null {
  if (!canonicalText(value)) return 'Workspace path must be non-empty and trimmed';
  if (value.length > MAX_TODO_WORKSPACE_PATH_LENGTH) {
    return `Workspace path exceeds ${MAX_TODO_WORKSPACE_PATH_LENGTH} characters`;
  }
  return null;
}

function todoIdValidationError(value: unknown): string | null {
  if (!canonicalText(value)) return 'Todo ID must be non-empty and trimmed';
  if (value.length > MAX_TODO_ID_LENGTH || !TODO_ID_PATTERN.test(value)) return 'Todo ID is invalid';
  return null;
}

function isTodoStatus(value: unknown): value is TodoStatus {
  return value === 'pending'
    || value === 'in-progress'
    || value === 'completed'
    || value === 'cancelled';
}

function canonicalIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function canonicalText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertNever(value: never): never {
  throw new Error(`Unhandled Todo mutation: ${String(value)}`);
}
