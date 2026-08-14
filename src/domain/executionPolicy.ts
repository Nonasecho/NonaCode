export type ExecutionIsolationMode = 'readonly' | 'worktree';
export type ExecutionApplyPolicy = 'none' | 'explicit' | 'auto';

export interface ExecutionPolicyCapabilities {
  configuration: 'simulated';
  execution: 'unavailable';
  worktrees: 'unavailable';
  apply: 'unavailable';
  persistence: 'session-only' | 'config';
  scope: 'workspace';
}

export interface StageExecutionPolicyPreference {
  stageId: string;
  mode: ExecutionIsolationMode;
  applyPolicy: ExecutionApplyPolicy;
  allowedOutputPaths: string[];
}

export interface ExecutionPolicyStageIdentity {
  id: string;
  enabled: boolean;
  required: boolean;
  label: string;
}

export interface ExecutionPolicyStage extends StageExecutionPolicyPreference {
  stageLabel: string;
  stageEnabled: boolean;
  stageRequired: boolean;
}

export interface ExecutionPolicyState {
  revision: number;
  preferences: StageExecutionPolicyPreference[];
}

export interface ExecutionPolicySnapshot {
  workspacePath: string;
  revision: number;
  stageWorkflowRevision: number;
  capabilities: ExecutionPolicyCapabilities;
  stages: ExecutionPolicyStage[];
}

export interface LoadExecutionPolicyInput {
  workspacePath: string;
}

export interface UpdateStageExecutionPolicyInput {
  workspacePath: string;
  expectedRevision: number;
  expectedStageWorkflowRevision: number;
  stageId: string;
  mode: ExecutionIsolationMode;
  applyPolicy: ExecutionApplyPolicy;
  allowedOutputPaths: string[];
}

export interface RestoreExecutionPolicyDefaultsInput {
  workspacePath: string;
  expectedRevision: number;
  expectedStageWorkflowRevision: number;
}

export interface RetriableExecutionPolicyOperation {
  action: 'restore-defaults';
  input: RestoreExecutionPolicyDefaultsInput;
}

export interface ExecutionPolicyOption<T extends string> {
  value: T;
  label: string;
  description: string;
}

export const MAX_EXECUTION_POLICY_WORKSPACE_PATH_LENGTH = 4_096;
export const MAX_EXECUTION_POLICY_STAGES = 32;
export const MAX_EXECUTION_POLICY_STAGE_ID_LENGTH = 64;
export const MAX_ALLOWED_OUTPUT_PATHS = 24;
export const MAX_ALLOWED_OUTPUT_PATH_LENGTH = 512;

export const EXECUTION_ISOLATION_MODE_OPTIONS: readonly ExecutionPolicyOption<ExecutionIsolationMode>[] = [
  {
    value: 'readonly',
    label: '只读',
    description: '仅描述只读隔离偏好，不创建工作树。',
  },
  {
    value: 'worktree',
    label: '工作树',
    description: '记录未来工作树隔离偏好，本次不会创建工作树。',
  },
];

export const EXECUTION_APPLY_POLICY_OPTIONS: readonly ExecutionPolicyOption<ExecutionApplyPolicy>[] = [
  {
    value: 'none',
    label: '不应用',
    description: '不记录允许输出路径，也不会应用文件。',
  },
  {
    value: 'explicit',
    label: '显式确认',
    description: '记录未来需要显式确认的应用偏好。',
  },
  {
    value: 'auto',
    label: '自动策略',
    description: '仅记录未来自动策略偏好，不会自动应用任何内容。',
  },
];

const EXECUTION_POLICY_CAPABILITIES: ExecutionPolicyCapabilities = {
  configuration: 'simulated',
  execution: 'unavailable',
  worktrees: 'unavailable',
  apply: 'unavailable',
  persistence: 'session-only',
  scope: 'workspace',
};

const STAGE_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

export function cloneStageExecutionPolicyPreference(
  preference: StageExecutionPolicyPreference,
): StageExecutionPolicyPreference {
  return { ...preference, allowedOutputPaths: [...preference.allowedOutputPaths] };
}

export function cloneExecutionPolicyState(state: ExecutionPolicyState): ExecutionPolicyState {
  return {
    revision: state.revision,
    preferences: state.preferences.map(cloneStageExecutionPolicyPreference),
  };
}

export function cloneExecutionPolicyStage(stage: ExecutionPolicyStage): ExecutionPolicyStage {
  return { ...stage, allowedOutputPaths: [...stage.allowedOutputPaths] };
}

export function cloneExecutionPolicySnapshot(snapshot: ExecutionPolicySnapshot): ExecutionPolicySnapshot {
  return {
    ...snapshot,
    capabilities: { ...snapshot.capabilities },
    stages: snapshot.stages.map(cloneExecutionPolicyStage),
  };
}

export function cloneUpdateStageExecutionPolicyInput(
  input: UpdateStageExecutionPolicyInput,
): UpdateStageExecutionPolicyInput {
  return { ...input, allowedOutputPaths: [...input.allowedOutputPaths] };
}

export function cloneRestoreExecutionPolicyDefaultsInput(
  input: RestoreExecutionPolicyDefaultsInput,
): RestoreExecutionPolicyDefaultsInput {
  return { ...input };
}

export function cloneRetriableExecutionPolicyOperation(
  operation: RetriableExecutionPolicyOperation,
): RetriableExecutionPolicyOperation {
  return executionPolicyRestoreRetryOperation(operation.input);
}

export function executionPolicyRestoreRetryOperation(
  input: RestoreExecutionPolicyDefaultsInput,
): RetriableExecutionPolicyOperation {
  return {
    action: 'restore-defaults',
    input: cloneRestoreExecutionPolicyDefaultsInput(input),
  };
}

export function normalizeAllowedOutputPath(value: string): string {
  return value.trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
}

export function normalizeAllowedOutputPathText(value: string): string[] {
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const line of value.split(/\r?\n/)) {
    const path = normalizeAllowedOutputPath(line);
    if (!path || seen.has(path)) continue;
    seen.add(path);
    normalized.push(path);
  }
  return normalized;
}

export function updateStageExecutionPolicyInput(
  snapshot: ExecutionPolicySnapshot,
  stageId: string,
  mode: ExecutionIsolationMode,
  applyPolicy: ExecutionApplyPolicy,
  allowedOutputPathText: string,
): UpdateStageExecutionPolicyInput {
  return {
    workspacePath: snapshot.workspacePath,
    expectedRevision: snapshot.revision,
    expectedStageWorkflowRevision: snapshot.stageWorkflowRevision,
    stageId: stageId.trim(),
    mode,
    applyPolicy,
    allowedOutputPaths: normalizeAllowedOutputPathText(allowedOutputPathText),
  };
}

export function restoreExecutionPolicyDefaultsInput(
  snapshot: ExecutionPolicySnapshot,
): RestoreExecutionPolicyDefaultsInput {
  return {
    workspacePath: snapshot.workspacePath,
    expectedRevision: snapshot.revision,
    expectedStageWorkflowRevision: snapshot.stageWorkflowRevision,
  };
}

export function projectExecutionPolicySnapshot(
  workspacePath: string,
  state: ExecutionPolicyState,
  stageWorkflowRevision: number,
  stages: readonly ExecutionPolicyStageIdentity[],
  defaults: readonly StageExecutionPolicyPreference[],
): ExecutionPolicySnapshot {
  const snapshot: ExecutionPolicySnapshot = {
    workspacePath,
    revision: state.revision,
    stageWorkflowRevision,
    capabilities: { ...EXECUTION_POLICY_CAPABILITIES },
    stages: stages.map((stage) => {
      const preference = state.preferences.find((candidate) => candidate.stageId === stage.id)
        ?? defaults.find((candidate) => candidate.stageId === stage.id)
        ?? defaultStageExecutionPolicyPreference(stage.id);
      return {
        ...cloneStageExecutionPolicyPreference(preference),
        stageLabel: stage.label,
        stageEnabled: stage.enabled,
        stageRequired: stage.required,
      };
    }),
  };
  return cloneExecutionPolicySnapshot(snapshot);
}

export function defaultStageExecutionPolicyPreference(stageId: string): StageExecutionPolicyPreference {
  return {
    stageId,
    mode: 'readonly',
    applyPolicy: 'none',
    allowedOutputPaths: [],
  };
}

export function executionPolicyLoadInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Execution policy load input must be an object';
  return workspacePathValidationError(value.workspacePath);
}

export function updateStageExecutionPolicyInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Execution policy update input must be an object';
  const baseError = policyMutationBaseValidationError(value);
  if (baseError) return baseError;
  const stageIdError = stageIdValidationError(value.stageId);
  if (stageIdError) return stageIdError;
  if (!isExecutionIsolationMode(value.mode)) return 'Execution isolation mode is invalid';
  if (!isExecutionApplyPolicy(value.applyPolicy)) return 'Execution apply policy is invalid';
  if (!Array.isArray(value.allowedOutputPaths)) return 'Allowed output paths must be an array';
  const preferenceError = stageExecutionPolicyPreferenceValidationError({
    stageId: value.stageId,
    mode: value.mode,
    applyPolicy: value.applyPolicy,
    allowedOutputPaths: value.allowedOutputPaths,
  });
  return preferenceError;
}

export function restoreExecutionPolicyDefaultsInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Execution policy restore input must be an object';
  return policyMutationBaseValidationError(value);
}

export function stageExecutionPolicyPreferenceValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Stage execution policy preference must be an object';
  const stageIdError = stageIdValidationError(value.stageId);
  if (stageIdError) return stageIdError;
  if (!isExecutionIsolationMode(value.mode)) return 'Execution isolation mode is invalid';
  if (!isExecutionApplyPolicy(value.applyPolicy)) return 'Execution apply policy is invalid';
  if (!Array.isArray(value.allowedOutputPaths)) return 'Allowed output paths must be an array';
  if (value.allowedOutputPaths.length > MAX_ALLOWED_OUTPUT_PATHS) {
    return `Allowed output paths exceed ${MAX_ALLOWED_OUTPUT_PATHS}`;
  }
  const seen = new Set<string>();
  for (const path of value.allowedOutputPaths) {
    const pathError = allowedOutputPathValidationError(path);
    if (pathError) return pathError;
    if (seen.has(path)) return 'Allowed output paths must be unique';
    seen.add(path);
  }
  if (value.mode === 'readonly' && (value.applyPolicy !== 'none' || value.allowedOutputPaths.length > 0)) {
    return 'Readonly policy requires none apply policy and no allowed output paths';
  }
  if (value.mode === 'worktree' && value.applyPolicy === 'none' && value.allowedOutputPaths.length > 0) {
    return 'Worktree none policy cannot include allowed output paths';
  }
  if (
    value.mode === 'worktree'
    && value.applyPolicy !== 'none'
    && value.allowedOutputPaths.length === 0
  ) {
    return 'Explicit or auto apply policy requires at least one allowed output path';
  }
  return null;
}

export function executionPolicyStateValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Execution policy state must be an object';
  if (!positiveInteger(value.revision)) return 'Execution policy revision must be a positive integer';
  if (!Array.isArray(value.preferences)) return 'Execution policy preferences must be an array';
  if (value.preferences.length > MAX_EXECUTION_POLICY_STAGES) {
    return `Execution policy preferences exceed ${MAX_EXECUTION_POLICY_STAGES}`;
  }
  const stageIds = new Set<string>();
  for (const preference of value.preferences) {
    const error = stageExecutionPolicyPreferenceValidationError(preference);
    if (error) return error;
    const stageId = (preference as StageExecutionPolicyPreference).stageId;
    if (stageIds.has(stageId)) return 'Execution policy preference Stage IDs must be unique';
    stageIds.add(stageId);
  }
  return null;
}

export function executionPolicySnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Execution policy snapshot must be an object';
  const workspaceError = workspacePathValidationError(value.workspacePath);
  if (workspaceError) return workspaceError;
  if (!positiveInteger(value.revision)) return 'Execution policy revision must be a positive integer';
  if (!positiveInteger(value.stageWorkflowRevision)) {
    return 'Stage workflow revision must be a positive integer';
  }
  const capabilityError = executionPolicyCapabilitiesValidationError(value.capabilities);
  if (capabilityError) return capabilityError;
  if (!Array.isArray(value.stages)) return 'Execution policy stages must be an array';
  if (value.stages.length > MAX_EXECUTION_POLICY_STAGES) {
    return `Execution policy stages exceed ${MAX_EXECUTION_POLICY_STAGES}`;
  }
  const stageIds = new Set<string>();
  for (const stage of value.stages) {
    const error = executionPolicyStageValidationError(stage);
    if (error) return error;
    const stageId = (stage as ExecutionPolicyStage).stageId;
    if (stageIds.has(stageId)) return 'Execution policy Stage IDs must be unique';
    stageIds.add(stageId);
  }
  return null;
}

export function executionIsolationModeLabel(mode: ExecutionIsolationMode): string {
  return optionLabel(EXECUTION_ISOLATION_MODE_OPTIONS, mode);
}

export function executionApplyPolicyLabel(policy: ExecutionApplyPolicy): string {
  return optionLabel(EXECUTION_APPLY_POLICY_OPTIONS, policy);
}

export function stageExecutionPolicyPreferencesEqual(
  left: StageExecutionPolicyPreference,
  right: StageExecutionPolicyPreference | undefined,
): boolean {
  return Boolean(right)
    && left.stageId === right?.stageId
    && left.mode === right.mode
    && left.applyPolicy === right.applyPolicy
    && left.allowedOutputPaths.length === right.allowedOutputPaths.length
    && left.allowedOutputPaths.every((path, index) => path === right.allowedOutputPaths[index]);
}

function executionPolicyStageValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Execution policy Stage must be an object';
  const preferenceError = stageExecutionPolicyPreferenceValidationError(value);
  if (preferenceError) return preferenceError;
  if (!canonicalText(value.stageLabel) || value.stageLabel.length > 80) {
    return 'Execution policy Stage label is invalid';
  }
  if (typeof value.stageEnabled !== 'boolean') return 'Execution policy Stage enabled state is invalid';
  if (typeof value.stageRequired !== 'boolean') return 'Execution policy Stage required state is invalid';
  return null;
}

function executionPolicyCapabilitiesValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Execution policy capabilities must be an object';
  if (value.configuration !== 'simulated') return 'Execution policy configuration capability is invalid';
  if (value.execution !== 'unavailable') return 'Execution policy execution capability is invalid';
  if (value.worktrees !== 'unavailable') return 'Execution policy worktree capability is invalid';
  if (value.apply !== 'unavailable') return 'Execution policy apply capability is invalid';
  if (value.persistence !== 'session-only' && value.persistence !== 'config') {
    return 'Execution policy persistence capability is invalid';
  }
  if (value.scope !== 'workspace') return 'Execution policy scope capability is invalid';
  return null;
}

function policyMutationBaseValidationError(value: Record<string, unknown>): string | null {
  const workspaceError = workspacePathValidationError(value.workspacePath);
  if (workspaceError) return workspaceError;
  if (!positiveInteger(value.expectedRevision)) {
    return 'Expected execution policy revision must be a positive integer';
  }
  if (!positiveInteger(value.expectedStageWorkflowRevision)) {
    return 'Expected Stage workflow revision must be a positive integer';
  }
  return null;
}

function allowedOutputPathValidationError(value: unknown): string | null {
  if (!canonicalText(value)) return 'Allowed output path must be non-empty and trimmed';
  if (value.length > MAX_ALLOWED_OUTPUT_PATH_LENGTH) {
    return `Allowed output path exceeds ${MAX_ALLOWED_OUTPUT_PATH_LENGTH} characters`;
  }
  if (value.includes('\0')) return 'Allowed output path cannot contain NUL';
  if (value.includes('\\')) return 'Allowed output path must use forward slashes';
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value)) {
    return 'Allowed output path must be workspace-relative';
  }
  if (normalizeAllowedOutputPath(value) !== value) return 'Allowed output path must be normalized';
  const segments = value.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    return 'Allowed output path cannot contain empty or traversal segments';
  }
  return null;
}

function workspacePathValidationError(value: unknown): string | null {
  if (!canonicalText(value)) return 'Workspace path must be non-empty and trimmed';
  if (value.length > MAX_EXECUTION_POLICY_WORKSPACE_PATH_LENGTH) {
    return `Workspace path exceeds ${MAX_EXECUTION_POLICY_WORKSPACE_PATH_LENGTH} characters`;
  }
  return null;
}

function stageIdValidationError(value: unknown): string | null {
  if (!canonicalText(value)) return 'Stage ID must be non-empty and trimmed';
  if (value.length > MAX_EXECUTION_POLICY_STAGE_ID_LENGTH || !STAGE_ID_PATTERN.test(value)) {
    return 'Stage ID is invalid';
  }
  return null;
}

function isExecutionIsolationMode(value: unknown): value is ExecutionIsolationMode {
  return value === 'readonly' || value === 'worktree';
}

function isExecutionApplyPolicy(value: unknown): value is ExecutionApplyPolicy {
  return value === 'none' || value === 'explicit' || value === 'auto';
}

function optionLabel<T extends string>(
  options: readonly ExecutionPolicyOption<T>[],
  value: T,
): string {
  return options.find((option) => option.value === value)?.label ?? value;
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
