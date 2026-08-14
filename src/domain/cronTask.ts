import { Cron, CronPattern } from 'croner';

import { AppError } from '../shared/types';

export const CRON_TASK_TIMEZONE = 'Etc/UTC';
export const CRON_TASK_KINDS = ['bash', 'http', 'prompt'] as const;
export const CRON_HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export const CRON_TASK_MUTATION_ACTIONS = ['create', 'update', 'delete', 'enable', 'disable'] as const;

export const CRON_TASK_BOUNDS = {
  name: 120,
  description: 1_000,
  script: 20_000,
  workingDirectory: 1_000,
  url: 2_048,
  headers: 50,
  headerName: 200,
  headerValue: 8_000,
  body: 50_000,
  prompt: 20_000,
} as const;

export type CronTaskId = string;
export type CronTaskKind = (typeof CRON_TASK_KINDS)[number];
export type CronHttpMethod = (typeof CRON_HTTP_METHODS)[number];
export type CronTaskMutationAction = (typeof CRON_TASK_MUTATION_ACTIONS)[number];

export interface CronTaskCapabilities {
  adapter: 'mock-scenario' | 'tauri';
  persistence: 'session-only' | 'config';
  scheduler: 'simulated';
  mutations: 'simulated';
  hostExecution: 'disabled';
  networkAccess: 'disabled';
  modelExecution: 'disabled';
  logs: 'simulated';
  results: 'simulated';
  promptHandoff: 'simulated';
}

export interface CronBashAction {
  kind: 'bash';
  script: string;
  workingDirectory: string | null;
}

export interface CronHttpHeader {
  name: string;
  value: string;
}

export interface CronHttpAction {
  kind: 'http';
  method: CronHttpMethod;
  url: string;
  headers: CronHttpHeader[];
  body: string | null;
}

export interface CronPromptAction {
  kind: 'prompt';
  prompt: string;
  workingDirectory: string | null;
}

export type CronTaskAction = CronBashAction | CronHttpAction | CronPromptAction;

export interface CronTaskDraft {
  name: string;
  description: string | null;
  cronExpression: string;
  remainingRuns: number | null;
  action: CronTaskAction;
}

export interface CronTask extends CronTaskDraft {
  id: CronTaskId;
  revision: number;
  enabled: boolean;
  nextRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CronTaskSnapshot {
  catalogRevision: number;
  capabilities: CronTaskCapabilities;
  tasks: CronTask[];
}

export interface CronTaskCreateInput {
  action: 'create';
  expectedCatalogRevision: number;
  enabled: boolean;
  draft: CronTaskDraft;
}

export interface CronTaskUpdateInput {
  action: 'update';
  taskId: CronTaskId;
  expectedCatalogRevision: number;
  expectedTaskRevision: number;
  draft: CronTaskDraft;
}

export interface CronTaskDeleteInput {
  action: 'delete';
  taskId: CronTaskId;
  expectedCatalogRevision: number;
  expectedTaskRevision: number;
}

export interface CronTaskEnableInput {
  action: 'enable';
  taskId: CronTaskId;
  expectedCatalogRevision: number;
  expectedTaskRevision: number;
}

export interface CronTaskDisableInput {
  action: 'disable';
  taskId: CronTaskId;
  expectedCatalogRevision: number;
  expectedTaskRevision: number;
}

export type CronTaskMutationInput =
  | CronTaskCreateInput
  | CronTaskUpdateInput
  | CronTaskDeleteInput
  | CronTaskEnableInput
  | CronTaskDisableInput;

export type RetriableCronTaskMutationInput =
  | CronTaskDeleteInput
  | CronTaskEnableInput
  | CronTaskDisableInput;

export interface CronTaskMutationResult {
  action: CronTaskMutationAction;
  taskId: CronTaskId;
  snapshot: CronTaskSnapshot;
}

export const CRON_TASK_CAPABILITIES: CronTaskCapabilities = Object.freeze({
  adapter: 'mock-scenario',
  persistence: 'session-only',
  scheduler: 'simulated',
  mutations: 'simulated',
  hostExecution: 'disabled',
  networkAccess: 'disabled',
  modelExecution: 'disabled',
  logs: 'simulated',
  results: 'simulated',
  promptHandoff: 'simulated',
});

export function normalizeCronExpression(value: string): string {
  return value.trim().split(/\s+/u).filter(Boolean).join(' ');
}

export function cronExpressionValidationError(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value !== normalizeCronExpression(value)) {
    return 'Cron expression must be normalized';
  }
  if (value.split(' ').length !== 5) return 'Cron expression must contain exactly five fields';
  try {
    new CronPattern(value, CRON_TASK_TIMEZONE, { mode: '5-part' });
    return null;
  } catch {
    return 'Cron expression is invalid';
  }
}

export function nextCronOccurrence(expression: string, reference: Date): string {
  if (cronExpressionValidationError(expression) || Number.isNaN(reference.getTime())) {
    throw new AppError('VALIDATION_ERROR', 'Cron schedule is invalid');
  }
  const job = new Cron(expression, {
    mode: '5-part',
    timezone: CRON_TASK_TIMEZONE,
    paused: true,
  });
  const next = job.nextRun(reference);
  if (!next) throw new AppError('VALIDATION_ERROR', 'Cron schedule has no next occurrence');
  return next.toISOString();
}

export function projectCronTaskNextRunAt(
  expression: string,
  enabled: boolean,
  remainingRuns: number | null,
  reference: Date,
): string | null {
  if (!enabled || remainingRuns === 0) return null;
  return nextCronOccurrence(expression, reference);
}

export function normalizeCronTaskDraft(value: CronTaskDraft): CronTaskDraft {
  return {
    name: value.name.trim(),
    description: normalizeNullableText(value.description),
    cronExpression: normalizeCronExpression(value.cronExpression),
    remainingRuns: value.remainingRuns,
    action: normalizeCronTaskAction(value.action),
  };
}

export function cronTaskDraftValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Cron task draft must be an object';
  return canonicalRequiredTextValidationError(value.name, CRON_TASK_BOUNDS.name, 'Cron task name')
    ?? canonicalNullableTextValidationError(value.description, CRON_TASK_BOUNDS.description, 'Cron task description')
    ?? cronExpressionValidationError(value.cronExpression)
    ?? authoredRemainingRunsValidationError(value.remainingRuns)
    ?? cronTaskActionValidationError(value.action);
}

export function cronTaskActionValidationError(value: unknown): string | null {
  if (!isRecord(value) || !includes(CRON_TASK_KINDS, value.kind)) {
    return 'Cron task action kind is invalid';
  }
  switch (value.kind) {
    case 'bash':
      return authoredMultilineValidationError(value.script, CRON_TASK_BOUNDS.script, 'Cron bash script')
        ?? canonicalNullableTextValidationError(
          value.workingDirectory,
          CRON_TASK_BOUNDS.workingDirectory,
          'Cron working directory',
        );
    case 'http': {
      if (!includes(CRON_HTTP_METHODS, value.method)) return 'Cron HTTP method is invalid';
      const urlError = httpUrlValidationError(value.url);
      if (urlError) return urlError;
      if (!Array.isArray(value.headers) || value.headers.length > CRON_TASK_BOUNDS.headers) {
        return 'Cron HTTP headers are invalid';
      }
      const names = new Set<string>();
      for (const header of value.headers) {
        if (!isRecord(header)) return 'Cron HTTP header is invalid';
        const nameError = canonicalRequiredTextValidationError(
          header.name,
          CRON_TASK_BOUNDS.headerName,
          'Cron HTTP header name',
        );
        if (nameError) return nameError;
        if (typeof header.value !== 'string' || header.value.length > CRON_TASK_BOUNDS.headerValue) {
          return 'Cron HTTP header value is invalid';
        }
        const normalizedName = (header.name as string).toLocaleLowerCase('en-US');
        if (names.has(normalizedName)) return 'Cron HTTP header names must be unique';
        names.add(normalizedName);
      }
      return authoredNullableMultilineValidationError(value.body, CRON_TASK_BOUNDS.body, 'Cron HTTP body');
    }
    case 'prompt':
      return authoredMultilineValidationError(value.prompt, CRON_TASK_BOUNDS.prompt, 'Cron prompt')
        ?? canonicalNullableTextValidationError(
          value.workingDirectory,
          CRON_TASK_BOUNDS.workingDirectory,
          'Cron working directory',
        );
  }
}

export function cronTaskValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Cron task must be an object';
  const identityError = cronTaskIdValidationError(value.id)
    ?? positiveIntegerValidationError(value.revision, 'Cron task revision')
    ?? (typeof value.enabled === 'boolean' ? null : 'Cron task enabled state is invalid')
    ?? canonicalRemainingRunsValidationError(value.remainingRuns)
    ?? isoTimestampValidationError(value.createdAt, 'Cron task created timestamp')
    ?? isoTimestampValidationError(value.updatedAt, 'Cron task updated timestamp');
  if (identityError) return identityError;

  const draftError = cronTaskDraftValidationError({
    name: value.name,
    description: value.description,
    cronExpression: value.cronExpression,
    remainingRuns: value.remainingRuns === 0 ? null : value.remainingRuns,
    action: value.action,
  });
  if (draftError) return draftError;
  if (value.remainingRuns === 0 && value.enabled) return 'Exhausted Cron task cannot be enabled';
  if (value.nextRunAt !== null && isoTimestampValidationError(value.nextRunAt, 'Cron task next-run timestamp')) {
    return 'Cron task next-run timestamp is invalid';
  }
  if ((!value.enabled || value.remainingRuns === 0) && value.nextRunAt !== null) {
    return 'Inactive Cron task cannot have a next run';
  }
  if (value.enabled && value.remainingRuns !== 0 && value.nextRunAt === null) {
    return 'Enabled Cron task must have a next run';
  }
  return null;
}

export function cronTaskSnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Cron task snapshot must be an object';
  const revisionError = positiveIntegerValidationError(value.catalogRevision, 'Cron task catalog revision');
  if (revisionError) return revisionError;
  const capabilityError = cronTaskCapabilitiesValidationError(value.capabilities);
  if (capabilityError) return capabilityError;
  if (!Array.isArray(value.tasks)) return 'Cron task snapshot tasks are invalid';
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const task of value.tasks) {
    const error = cronTaskValidationError(task);
    if (error) return error;
    const typedTask = task as unknown as CronTask;
    if (ids.has(typedTask.id)) return 'Cron task IDs must be unique';
    const normalizedName = typedTask.name.toLocaleLowerCase('en-US');
    if (names.has(normalizedName)) return 'Cron task names must be unique';
    ids.add(typedTask.id);
    names.add(normalizedName);
  }
  return null;
}

export function cronTaskMutationInputValidationError(value: unknown): string | null {
  if (!isRecord(value) || !includes(CRON_TASK_MUTATION_ACTIONS, value.action)) {
    return 'Cron task mutation action is invalid';
  }
  const catalogError = positiveIntegerValidationError(
    value.expectedCatalogRevision,
    'Cron task expected catalog revision',
  );
  if (catalogError) return catalogError;
  switch (value.action) {
    case 'create':
      return (typeof value.enabled === 'boolean' ? null : 'Cron task create enabled state is invalid')
        ?? cronTaskDraftValidationError(value.draft);
    case 'update':
      return targetInputValidationError(value) ?? cronTaskDraftValidationError(value.draft);
    case 'delete':
    case 'enable':
    case 'disable':
      return targetInputValidationError(value);
  }
}

export function cronTaskMutationResultValidationError(value: unknown): string | null {
  if (!isRecord(value) || !includes(CRON_TASK_MUTATION_ACTIONS, value.action)) {
    return 'Cron task mutation result action is invalid';
  }
  return cronTaskIdValidationError(value.taskId) ?? cronTaskSnapshotValidationError(value.snapshot);
}

export function cronTaskMutationResultCorrespondenceError(
  input: CronTaskMutationInput,
  result: CronTaskMutationResult,
): string | null {
  if (result.action !== input.action) return 'Cron task mutation result action does not match request';
  if (input.action !== 'create' && result.taskId !== input.taskId) {
    return 'Cron task mutation result target does not match request';
  }
  const resultTask = result.snapshot.tasks.find((task) => task.id === result.taskId);
  if (input.action === 'delete') {
    if (resultTask) return 'Deleted Cron task remains in result';
    return result.snapshot.catalogRevision === input.expectedCatalogRevision + 1
      ? null
      : 'Cron task delete result revision is invalid';
  }
  if (!resultTask) return 'Cron task mutation result target is missing';
  if (input.action === 'create') {
    if (result.snapshot.catalogRevision !== input.expectedCatalogRevision + 1 || resultTask.revision !== 1) {
      return 'Cron task create result revision is invalid';
    }
    return resultTask.enabled === input.enabled && draftsEqual(resultTask, input.draft)
      ? null
      : 'Cron task create result does not match request';
  }
  if (result.snapshot.catalogRevision !== input.expectedCatalogRevision
    || resultTask.revision !== input.expectedTaskRevision + 1) {
    return 'Cron task mutation result revision is invalid';
  }
  if (input.action === 'update' && !draftsEqual(resultTask, input.draft)) {
    return 'Cron task update result does not match request';
  }
  if (input.action === 'enable' && !resultTask.enabled) return 'Cron task enable result is invalid';
  if (input.action === 'disable' && resultTask.enabled) return 'Cron task disable result is invalid';
  return null;
}

export function createCronTaskCreateInput(
  expectedCatalogRevision: number,
  draft: CronTaskDraft,
  enabled: boolean,
): CronTaskCreateInput {
  return validatedMutationInput({
    action: 'create',
    expectedCatalogRevision,
    enabled,
    draft: normalizeCronTaskDraft(draft),
  }) as CronTaskCreateInput;
}

export function createCronTaskUpdateInput(
  task: Pick<CronTask, 'id' | 'revision'>,
  expectedCatalogRevision: number,
  draft: CronTaskDraft,
): CronTaskUpdateInput {
  return validatedMutationInput({
    action: 'update',
    taskId: task.id,
    expectedCatalogRevision,
    expectedTaskRevision: task.revision,
    draft: normalizeCronTaskDraft(draft),
  }) as CronTaskUpdateInput;
}

export function createCronTaskTargetInput(
  action: 'delete',
  task: Pick<CronTask, 'id' | 'revision'>,
  expectedCatalogRevision: number,
): CronTaskDeleteInput;
export function createCronTaskTargetInput(
  action: 'enable',
  task: Pick<CronTask, 'id' | 'revision'>,
  expectedCatalogRevision: number,
): CronTaskEnableInput;
export function createCronTaskTargetInput(
  action: 'disable',
  task: Pick<CronTask, 'id' | 'revision'>,
  expectedCatalogRevision: number,
): CronTaskDisableInput;
export function createCronTaskTargetInput(
  action: 'delete' | 'enable' | 'disable',
  task: Pick<CronTask, 'id' | 'revision'>,
  expectedCatalogRevision: number,
): CronTaskDeleteInput | CronTaskEnableInput | CronTaskDisableInput {
  return validatedMutationInput({
    action,
    taskId: task.id,
    expectedCatalogRevision,
    expectedTaskRevision: task.revision,
  }) as CronTaskDeleteInput | CronTaskEnableInput | CronTaskDisableInput;
}

export function cloneCronTaskAction(action: CronTaskAction): CronTaskAction {
  switch (action.kind) {
    case 'bash':
      return { kind: 'bash', script: action.script, workingDirectory: action.workingDirectory };
    case 'http':
      return {
        kind: 'http',
        method: action.method,
        url: action.url,
        headers: action.headers.map((header) => ({ name: header.name, value: header.value })),
        body: action.body,
      };
    case 'prompt':
      return { kind: 'prompt', prompt: action.prompt, workingDirectory: action.workingDirectory };
  }
}

export function cloneCronTaskDraft(draft: CronTaskDraft): CronTaskDraft {
  return {
    name: draft.name,
    description: draft.description,
    cronExpression: draft.cronExpression,
    remainingRuns: draft.remainingRuns,
    action: cloneCronTaskAction(draft.action),
  };
}

export function cloneCronTask(task: CronTask): CronTask {
  return {
    id: task.id,
    revision: task.revision,
    enabled: task.enabled,
    nextRunAt: task.nextRunAt,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    ...cloneCronTaskDraft(task),
  };
}

export function cloneCronTaskSnapshot(snapshot: CronTaskSnapshot): CronTaskSnapshot {
  return {
    catalogRevision: snapshot.catalogRevision,
    capabilities: { ...snapshot.capabilities },
    tasks: snapshot.tasks.map(cloneCronTask),
  };
}

export function cloneCronTaskMutationInput(input: CronTaskMutationInput): CronTaskMutationInput {
  switch (input.action) {
    case 'create':
      return { ...input, draft: cloneCronTaskDraft(input.draft) };
    case 'update':
      return { ...input, draft: cloneCronTaskDraft(input.draft) };
    case 'delete':
    case 'enable':
    case 'disable':
      return { ...input };
  }
}

export function cloneRetriableCronTaskMutationInput(
  input: CronTaskMutationInput,
): RetriableCronTaskMutationInput | null {
  switch (input.action) {
    case 'delete':
    case 'enable':
    case 'disable':
      return { ...input };
    case 'create':
    case 'update':
      return null;
  }
}

export function cloneCronTaskMutationResult(result: CronTaskMutationResult): CronTaskMutationResult {
  return {
    action: result.action,
    taskId: result.taskId,
    snapshot: cloneCronTaskSnapshot(result.snapshot),
  };
}

export function cronTaskFromDraft(
  id: CronTaskId,
  draft: CronTaskDraft,
  enabled: boolean,
  timestamp: string,
  reference: Date,
  revision = 1,
): CronTask {
  const normalized = normalizeCronTaskDraft(draft);
  const error = cronTaskDraftValidationError(normalized);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  if (enabled && normalized.remainingRuns === 0) {
    throw new AppError('VALIDATION_ERROR', 'Exhausted Cron task cannot be enabled');
  }
  const task: CronTask = {
    id,
    revision,
    enabled,
    nextRunAt: projectCronTaskNextRunAt(
      normalized.cronExpression,
      enabled,
      normalized.remainingRuns,
      reference,
    ),
    createdAt: timestamp,
    updatedAt: timestamp,
    ...normalized,
  };
  const taskError = cronTaskValidationError(task);
  if (taskError) throw new AppError('VALIDATION_ERROR', taskError);
  return task;
}

function normalizeCronTaskAction(action: CronTaskAction): CronTaskAction {
  switch (action.kind) {
    case 'bash':
      return {
        kind: 'bash',
        script: action.script,
        workingDirectory: normalizeNullableText(action.workingDirectory),
      };
    case 'http':
      return {
        kind: 'http',
        method: action.method,
        url: action.url.trim(),
        headers: action.headers.map((header) => ({ name: header.name.trim(), value: header.value })),
        body: normalizeNullableMultiline(action.body),
      };
    case 'prompt':
      return {
        kind: 'prompt',
        prompt: action.prompt,
        workingDirectory: normalizeNullableText(action.workingDirectory),
      };
  }
}

function validatedMutationInput(input: CronTaskMutationInput): CronTaskMutationInput {
  const error = cronTaskMutationInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return cloneCronTaskMutationInput(input);
}

function cronTaskCapabilitiesValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Cron task capabilities are invalid';
  if ((value.adapter !== 'mock-scenario' && value.adapter !== 'tauri')
    || (value.persistence !== 'session-only' && value.persistence !== 'config')) {
    return 'Cron task capabilities are invalid';
  }
  for (const [key, expected] of Object.entries(CRON_TASK_CAPABILITIES)) {
    if (key === 'adapter' || key === 'persistence') continue;
    if (value[key] !== expected) return 'Cron task capabilities are invalid';
  }
  return null;
}

function targetInputValidationError(value: Record<string, unknown>): string | null {
  return cronTaskIdValidationError(value.taskId)
    ?? positiveIntegerValidationError(value.expectedTaskRevision, 'Cron task expected revision');
}

function cronTaskIdValidationError(value: unknown): string | null {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,99}$/u.test(value)
    ? null
    : 'Cron task ID is invalid';
}

function canonicalRequiredTextValidationError(value: unknown, max: number, label: string): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= max && value === value.trim()
    ? null
    : `${label} is invalid`;
}

function canonicalNullableTextValidationError(value: unknown, max: number, label: string): string | null {
  if (value === null) return null;
  return canonicalRequiredTextValidationError(value, max, label);
}

function authoredMultilineValidationError(value: unknown, max: number, label: string): string | null {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max
    ? null
    : `${label} is invalid`;
}

function authoredNullableMultilineValidationError(value: unknown, max: number, label: string): string | null {
  if (value === null) return null;
  return authoredMultilineValidationError(value, max, label);
}

function authoredRemainingRunsValidationError(value: unknown): string | null {
  return value === null || (Number.isInteger(value) && (value as number) > 0)
    ? null
    : 'Cron task remaining runs must be a positive integer or unlimited';
}

function canonicalRemainingRunsValidationError(value: unknown): string | null {
  return value === null || (Number.isInteger(value) && (value as number) >= 0)
    ? null
    : 'Cron task remaining runs are invalid';
}

function httpUrlValidationError(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > CRON_TASK_BOUNDS.url || value !== value.trim()) {
    return 'Cron HTTP URL is invalid';
  }
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? null : 'Cron HTTP URL is invalid';
  } catch {
    return 'Cron HTTP URL is invalid';
  }
}

function positiveIntegerValidationError(value: unknown, label: string): string | null {
  return Number.isInteger(value) && (value as number) > 0 ? null : `${label} must be positive`;
}

function isoTimestampValidationError(value: unknown, label: string): string | null {
  if (typeof value !== 'string') return `${label} is invalid`;
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date.toISOString() === value ? null : `${label} is invalid`;
}

function normalizeNullableText(value: string | null): string | null {
  const normalized = value?.trim() ?? '';
  return normalized.length > 0 ? normalized : null;
}

function normalizeNullableMultiline(value: string | null): string | null {
  return value !== null && value.trim().length > 0 ? value : null;
}

function draftsEqual(task: CronTask, draft: CronTaskDraft): boolean {
  return JSON.stringify(cloneCronTaskDraft(task)) === JSON.stringify(cloneCronTaskDraft(draft));
}

function includes<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && values.includes(value as T);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
