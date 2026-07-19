import type { ProviderModelSettingsSnapshot } from './providerModelSettings';
import {
  projectProviderModelComposerCatalog,
  providerModelSettingsSnapshotValidationError,
} from './providerModelSettings';

export type StageModelBindingStatus = 'available' | 'fallback';

export interface StageWorkflowCapabilities {
  configuration: 'simulated';
  execution: 'unavailable';
  persistence: 'session-only';
  scope: 'workspace';
}

export type StageWorkflowConfigurationNoticeKind = 'no-enabled-stages' | 'no-required-stages';

export interface StageWorkflowConfigurationNotice {
  kind: StageWorkflowConfigurationNoticeKind;
  title: string;
  description: string;
}

export interface StageModelOption {
  id: string;
  providerId: string;
  label: string;
  description: string;
}

export interface StoredStageDefinition {
  id: string;
  enabled: boolean;
  required: boolean;
  label: string;
  description: string;
  preferredModelId: string;
}

export interface StageDefinition extends StoredStageDefinition {
  effectiveModelId: string;
  modelBindingStatus: StageModelBindingStatus;
}

export interface StageWorkflowState {
  revision: number;
  stages: StoredStageDefinition[];
}

export interface StageWorkflowSnapshot {
  workspacePath: string;
  revision: number;
  modelCatalogRevision: number;
  capabilities: StageWorkflowCapabilities;
  defaultModelId: string;
  availableModels: StageModelOption[];
  stages: StageDefinition[];
}

export interface LoadStageWorkflowInput {
  workspacePath: string;
}

interface StageWorkflowMutationBase {
  workspacePath: string;
  expectedRevision: number;
  expectedModelCatalogRevision: number;
}

export interface CreateStageMutationInput extends StageWorkflowMutationBase {
  action: 'create-stage';
  stage: StoredStageDefinition;
}

export interface UpdateStageMutationInput extends StageWorkflowMutationBase {
  action: 'update-stage';
  stageId: string;
  label: string;
  description: string;
  preferredModelId: string;
}

export interface RemoveStageMutationInput extends StageWorkflowMutationBase {
  action: 'remove-stage';
  stageId: string;
}

export interface ToggleStageMutationInput extends StageWorkflowMutationBase {
  action: 'toggle-stage';
  stageId: string;
  enabled: boolean;
}

export interface SetStageRequiredMutationInput extends StageWorkflowMutationBase {
  action: 'set-stage-required';
  stageId: string;
  required: boolean;
}

export interface ReorderStageMutationInput extends StageWorkflowMutationBase {
  action: 'reorder-stage';
  stageId: string;
  targetIndex: number;
}

export type StageWorkflowMutationInput =
  | CreateStageMutationInput
  | UpdateStageMutationInput
  | RemoveStageMutationInput
  | ToggleStageMutationInput
  | SetStageRequiredMutationInput
  | ReorderStageMutationInput;

export type RetriableStageWorkflowMutationInput =
  | RemoveStageMutationInput
  | ToggleStageMutationInput
  | SetStageRequiredMutationInput
  | ReorderStageMutationInput;

export interface RestoreStageWorkflowDefaultsInput extends StageWorkflowMutationBase {}

export type RetriableStageWorkflowOperation =
  | { operation: 'mutation'; input: RetriableStageWorkflowMutationInput }
  | { operation: 'restore-defaults'; input: RestoreStageWorkflowDefaultsInput };

export const MAX_STAGE_WORKSPACE_PATH_LENGTH = 4_096;
export const MAX_STAGE_WORKFLOW_STAGES = 32;
export const MAX_STAGE_ID_LENGTH = 64;
export const MAX_STAGE_LABEL_LENGTH = 80;
export const MAX_STAGE_DESCRIPTION_LENGTH = 320;

const STAGE_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

export function cloneStoredStageDefinition(stage: StoredStageDefinition): StoredStageDefinition {
  return { ...stage };
}

export function cloneStageDefinition(stage: StageDefinition): StageDefinition {
  return { ...stage };
}

export function cloneStageWorkflowState(state: StageWorkflowState): StageWorkflowState {
  return {
    revision: state.revision,
    stages: state.stages.map(cloneStoredStageDefinition),
  };
}

export function cloneStageWorkflowSnapshot(snapshot: StageWorkflowSnapshot): StageWorkflowSnapshot {
  return {
    workspacePath: snapshot.workspacePath,
    revision: snapshot.revision,
    modelCatalogRevision: snapshot.modelCatalogRevision,
    capabilities: { ...snapshot.capabilities },
    defaultModelId: snapshot.defaultModelId,
    availableModels: snapshot.availableModels.map((model) => ({ ...model })),
    stages: snapshot.stages.map(cloneStageDefinition),
  };
}

export function cloneStageWorkflowMutationInput(
  input: StageWorkflowMutationInput,
): StageWorkflowMutationInput {
  switch (input.action) {
    case 'create-stage':
      return { ...input, stage: cloneStoredStageDefinition(input.stage) };
    case 'update-stage':
    case 'remove-stage':
    case 'toggle-stage':
    case 'set-stage-required':
    case 'reorder-stage':
      return { ...input };
    default:
      return assertNever(input);
  }
}

export function cloneRetriableStageWorkflowMutation(
  input: StageWorkflowMutationInput,
): RetriableStageWorkflowMutationInput | null {
  switch (input.action) {
    case 'create-stage':
    case 'update-stage':
      return null;
    case 'remove-stage':
    case 'toggle-stage':
    case 'set-stage-required':
    case 'reorder-stage':
      return { ...input };
    default:
      return assertNever(input);
  }
}

export function cloneRetriableStageWorkflowOperation(
  operation: RetriableStageWorkflowOperation,
): RetriableStageWorkflowOperation {
  return operation.operation === 'mutation'
    ? { operation: 'mutation', input: { ...operation.input } }
    : { operation: 'restore-defaults', input: { ...operation.input } };
}

export function projectStageWorkflowSnapshot(
  workspacePath: string,
  state: StageWorkflowState,
  providerSnapshot: ProviderModelSettingsSnapshot,
): StageWorkflowSnapshot {
  const workspaceError = workspacePathValidationError(workspacePath);
  if (workspaceError) throw new Error(workspaceError);
  const stateError = stageWorkflowStateValidationError(state);
  if (stateError) throw new Error(stateError);
  const providerError = providerModelSettingsSnapshotValidationError(providerSnapshot);
  if (providerError) throw new Error(providerError);

  const catalog = projectProviderModelComposerCatalog(providerSnapshot);
  const availableIds = new Set(catalog.models.map((model) => model.id));
  const snapshot: StageWorkflowSnapshot = {
    workspacePath,
    revision: state.revision,
    modelCatalogRevision: providerSnapshot.revision,
    capabilities: {
      configuration: 'simulated',
      execution: 'unavailable',
      persistence: 'session-only',
      scope: 'workspace',
    },
    defaultModelId: catalog.defaultModelId,
    availableModels: catalog.models.map((model) => ({ ...model })),
    stages: state.stages.map((stage) => {
      const preferredAvailable = availableIds.has(stage.preferredModelId);
      return {
        ...stage,
        effectiveModelId: preferredAvailable ? stage.preferredModelId : catalog.defaultModelId,
        modelBindingStatus: preferredAvailable ? 'available' : 'fallback',
      };
    }),
  };
  const validationError = stageWorkflowSnapshotValidationError(snapshot);
  if (validationError) throw new Error(validationError);
  return cloneStageWorkflowSnapshot(snapshot);
}

export function stageWorkflowLoadInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Stage workflow load input must be an object';
  return workspacePathValidationError(value.workspacePath);
}

export function stageWorkflowMutationValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Stage workflow mutation must be an object';
  const baseError = mutationBaseValidationError(value);
  if (baseError) return baseError;
  switch (value.action) {
    case 'create-stage':
      return stageDefinitionValidationError(value.stage);
    case 'update-stage':
      return stageIdValidationError(value.stageId)
        ?? requiredTextValidationError(value.label, MAX_STAGE_LABEL_LENGTH, 'Stage label')
        ?? optionalTextValidationError(value.description, MAX_STAGE_DESCRIPTION_LENGTH, 'Stage description')
        ?? modelIdValidationError(value.preferredModelId);
    case 'remove-stage':
      return stageIdValidationError(value.stageId);
    case 'toggle-stage':
      return stageIdValidationError(value.stageId)
        ?? (typeof value.enabled === 'boolean' ? null : 'Stage enabled state must be boolean');
    case 'set-stage-required':
      return stageIdValidationError(value.stageId)
        ?? (typeof value.required === 'boolean' ? null : 'Stage required state must be boolean');
    case 'reorder-stage':
      return stageIdValidationError(value.stageId)
        ?? (
          Number.isInteger(value.targetIndex)
          && (value.targetIndex as number) >= 0
          && (value.targetIndex as number) < MAX_STAGE_WORKFLOW_STAGES
            ? null
            : 'Stage target index is invalid'
        );
    default:
      return 'Stage workflow mutation action is invalid';
  }
}

export function stageWorkflowRestoreDefaultsInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Stage workflow restore input must be an object';
  return mutationBaseValidationError(value);
}

export function stageDefinitionValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Stage definition must be an object';
  return stageIdValidationError(value.id)
    ?? (typeof value.enabled === 'boolean' ? null : 'Stage enabled state must be boolean')
    ?? (typeof value.required === 'boolean' ? null : 'Stage required state must be boolean')
    ?? requiredTextValidationError(value.label, MAX_STAGE_LABEL_LENGTH, 'Stage label')
    ?? optionalTextValidationError(value.description, MAX_STAGE_DESCRIPTION_LENGTH, 'Stage description')
    ?? modelIdValidationError(value.preferredModelId);
}

export function stageWorkflowStateValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Stage workflow state must be an object';
  if (!isPositiveInteger(value.revision)) return 'Stage workflow revision must be positive';
  if (!Array.isArray(value.stages) || value.stages.length > MAX_STAGE_WORKFLOW_STAGES) {
    return 'Stage workflow Stage count is invalid';
  }
  const stageIds = new Set<string>();
  for (const stageValue of value.stages) {
    const stageError = stageDefinitionValidationError(stageValue);
    if (stageError) return stageError;
    const stageId = (stageValue as StoredStageDefinition).id;
    if (stageIds.has(stageId)) return 'Stage IDs must be unique within a workspace';
    stageIds.add(stageId);
  }
  return null;
}

export function stageWorkflowSnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Stage workflow snapshot must be an object';
  const workspaceError = workspacePathValidationError(value.workspacePath);
  if (workspaceError) return workspaceError;
  if (!isPositiveInteger(value.revision)) return 'Stage workflow revision must be positive';
  if (!isPositiveInteger(value.modelCatalogRevision)) {
    return 'Stage workflow Model catalog revision must be positive';
  }
  if (!isRecord(value.capabilities)) return 'Stage workflow capabilities must be an object';
  if (
    value.capabilities.configuration !== 'simulated'
    || value.capabilities.execution !== 'unavailable'
    || value.capabilities.persistence !== 'session-only'
    || value.capabilities.scope !== 'workspace'
  ) {
    return 'Stage workflow capabilities are invalid';
  }
  const defaultModelError = modelIdValidationError(value.defaultModelId);
  if (defaultModelError) return defaultModelError;
  if (!Array.isArray(value.availableModels) || value.availableModels.length === 0) {
    return 'Stage workflow requires available Models';
  }
  const modelIds = new Set<string>();
  for (const modelValue of value.availableModels) {
    const modelError = modelOptionValidationError(modelValue);
    if (modelError) return modelError;
    const modelId = (modelValue as StageModelOption).id;
    if (modelIds.has(modelId)) return 'Stage workflow Model IDs must be unique';
    modelIds.add(modelId);
  }
  if (!modelIds.has(value.defaultModelId as string)) {
    return 'Stage workflow default Model must be available';
  }
  if (!Array.isArray(value.stages) || value.stages.length > MAX_STAGE_WORKFLOW_STAGES) {
    return 'Stage workflow Stage count is invalid';
  }
  const stageIds = new Set<string>();
  for (const stageValue of value.stages) {
    const stageError = projectedStageValidationError(
      stageValue,
      modelIds,
      value.defaultModelId as string,
    );
    if (stageError) return stageError;
    const stageId = (stageValue as StageDefinition).id;
    if (stageIds.has(stageId)) return 'Stage IDs must be unique within a workspace';
    stageIds.add(stageId);
  }
  return null;
}

export function stageRequirementLabel(required: boolean): string {
  return required ? '必经阶段' : '可选阶段';
}

export function stageAvailabilityLabel(enabled: boolean): string {
  return enabled ? '已启用' : '已停用';
}

export function stageModelBindingStatusLabel(status: StageModelBindingStatus): string {
  switch (status) {
    case 'available':
      return '首选 Model 可用';
    case 'fallback':
      return '使用默认 Model 回退';
    default:
      return assertNever(status);
  }
}

export function stageWorkflowConfigurationNotice(
  stages: readonly StageDefinition[],
): StageWorkflowConfigurationNotice | null {
  if (stages.length === 0) return null;
  if (!stages.some((stage) => stage.enabled)) {
    return {
      kind: 'no-enabled-stages',
      title: '所有 Stage 已停用',
      description: '此配置在 A06 中有效，但不会启动执行；启用 Stage 仍只修改当前会话配置。',
    };
  }
  if (!stages.some((stage) => stage.required)) {
    return {
      kind: 'no-required-stages',
      title: '所有 Stage 均为可选',
      description: '此配置在 A06 中有效；A06 不判断执行就绪状态。',
    };
  }
  return null;
}

function projectedStageValidationError(
  value: unknown,
  availableModelIds: ReadonlySet<string>,
  defaultModelId: string,
): string | null {
  const storedError = stageDefinitionValidationError(value);
  if (storedError) return storedError;
  if (!isRecord(value)) return 'Stage definition must be an object';
  if (value.modelBindingStatus !== 'available' && value.modelBindingStatus !== 'fallback') {
    return 'Stage Model binding status is invalid';
  }
  const effectiveError = modelIdValidationError(value.effectiveModelId);
  if (effectiveError) return effectiveError;
  const preferredAvailable = availableModelIds.has(value.preferredModelId as string);
  if (preferredAvailable) {
    if (value.modelBindingStatus !== 'available' || value.effectiveModelId !== value.preferredModelId) {
      return 'Available Stage Model binding is inconsistent';
    }
  } else if (value.modelBindingStatus !== 'fallback' || value.effectiveModelId !== defaultModelId) {
    return 'Fallback Stage Model binding is inconsistent';
  }
  if (!availableModelIds.has(value.effectiveModelId as string)) {
    return 'Effective Stage Model must be available';
  }
  return null;
}

function modelOptionValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Stage Model option must be an object';
  return modelIdValidationError(value.id)
    ?? modelIdValidationError(value.providerId)
    ?? requiredTextValidationError(value.label, 80, 'Stage Model label')
    ?? optionalTextValidationError(value.description, 320, 'Stage Model description');
}

function mutationBaseValidationError(value: Record<string, unknown>): string | null {
  return workspacePathValidationError(value.workspacePath)
    ?? (isPositiveInteger(value.expectedRevision)
      ? null
      : 'Stage workflow expected revision must be positive')
    ?? (isPositiveInteger(value.expectedModelCatalogRevision)
      ? null
      : 'Stage Model catalog expected revision must be positive');
}

function workspacePathValidationError(value: unknown): string | null {
  if (
    typeof value !== 'string'
    || value.length === 0
    || value !== value.trim()
    || value.length > MAX_STAGE_WORKSPACE_PATH_LENGTH
  ) {
    return 'Stage workflow workspace path is required, trimmed, and bounded';
  }
  return null;
}

function stageIdValidationError(value: unknown): string | null {
  if (
    !canonicalText(value)
    || (value as string).length > MAX_STAGE_ID_LENGTH
    || !STAGE_ID_PATTERN.test(value as string)
  ) {
    return 'Stage ID is invalid';
  }
  return null;
}

function modelIdValidationError(value: unknown): string | null {
  if (!canonicalText(value) || (value as string).length > 96 || !STAGE_ID_PATTERN.test(value as string)) {
    return 'Stage Model ID is invalid';
  }
  return null;
}

function requiredTextValidationError(value: unknown, maxLength: number, label: string): string | null {
  if (!canonicalText(value)) return `${label} is required and must be trimmed`;
  return (value as string).length <= maxLength ? null : `${label} is too long`;
}

function optionalTextValidationError(value: unknown, maxLength: number, label: string): string | null {
  if (typeof value !== 'string' || value !== value.trim()) return `${label} must be trimmed`;
  return value.length <= maxLength ? null : `${label} is too long`;
}

function canonicalText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value === value.trim();
}

function isPositiveInteger(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertNever(value: never): never {
  throw new Error(`Unhandled Stage workflow value: ${String(value)}`);
}
