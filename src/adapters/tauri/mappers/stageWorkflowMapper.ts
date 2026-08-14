import type {
  StageDefinition,
  StageModelBindingStatus,
  StageModelOption,
  StageSkillOption,
  StageWorkflowSnapshot,
} from '../../../domain/stageWorkflow';
import { stageWorkflowSnapshotValidationError } from '../../../domain/stageWorkflow';
import type { SkillLibraryHealth } from '../../../domain/skillLibrary';
import { AppError } from '../../../shared/types';
import {
  expectArray,
  expectBoolean,
  expectEnum,
  expectNumber,
  expectRecord,
  expectRecordField,
  expectString,
} from './validation';

const CONFIGURATION_CAPABILITIES = ['simulated'] as const;
const SKILL_BINDING_CAPABILITIES = ['simulated'] as const;
const EXECUTION_CAPABILITIES = ['unavailable'] as const;
const PERSISTENCE_CAPABILITIES = ['session-only', 'config'] as const;
const SCOPE_CAPABILITIES = ['workspace'] as const;
const MODEL_BINDING_STATUSES = ['available', 'fallback'] as const satisfies readonly StageModelBindingStatus[];
const SKILL_HEALTH_VALUES = ['ready', 'needs-attention', 'invalid'] as const satisfies readonly SkillLibraryHealth[];

export function mapStageWorkflowSnapshotIpc(value: unknown): StageWorkflowSnapshot {
  const context = 'stage workflow snapshot';
  const dto = expectRecord(value, context);
  const capabilities = expectRecordField(dto, 'capabilities', context);
  const snapshot: StageWorkflowSnapshot = {
    workspacePath: expectString(dto, 'workspacePath', context),
    revision: expectNumber(dto, 'revision', context),
    modelCatalogRevision: expectNumber(dto, 'modelCatalogRevision', context),
    skillCatalogRevision: expectNumber(dto, 'skillCatalogRevision', context),
    capabilities: {
      configuration: expectEnum(
        capabilities,
        'configuration',
        CONFIGURATION_CAPABILITIES,
        'stage workflow capabilities',
      ),
      skillBinding: expectEnum(
        capabilities,
        'skillBinding',
        SKILL_BINDING_CAPABILITIES,
        'stage workflow capabilities',
      ),
      execution: expectEnum(
        capabilities,
        'execution',
        EXECUTION_CAPABILITIES,
        'stage workflow capabilities',
      ),
      persistence: expectEnum(
        capabilities,
        'persistence',
        PERSISTENCE_CAPABILITIES,
        'stage workflow capabilities',
      ),
      scope: expectEnum(capabilities, 'scope', SCOPE_CAPABILITIES, 'stage workflow capabilities'),
    },
    defaultModelId: expectString(dto, 'defaultModelId', context),
    availableModels: expectArray(dto, 'availableModels', context).map(mapModelOption),
    availableSkills: expectArray(dto, 'availableSkills', context).map((skill) => mapSkillOption(skill, 'stage workflow available skill')),
    stages: expectArray(dto, 'stages', context).map(mapStageDefinition),
  };
  const validationError = stageWorkflowSnapshotValidationError(snapshot);
  if (validationError) throw invalidDomain(context, validationError);
  return snapshot;
}

function mapModelOption(value: unknown, index: number): StageModelOption {
  const context = `stage workflow model ${index}`;
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    providerId: expectString(dto, 'providerId', context),
    label: expectString(dto, 'label', context),
    description: expectString(dto, 'description', context),
  };
}

function mapSkillOption(value: unknown, context: string): StageSkillOption {
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    name: expectString(dto, 'name', context),
    description: expectString(dto, 'description', context),
    enabled: expectBoolean(dto, 'enabled', context),
    health: expectEnum(dto, 'health', SKILL_HEALTH_VALUES, context),
  };
}

function mapStageDefinition(value: unknown, index: number): StageDefinition {
  const context = `stage workflow stage ${index}`;
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    enabled: expectBoolean(dto, 'enabled', context),
    required: expectBoolean(dto, 'required', context),
    label: expectString(dto, 'label', context),
    description: expectString(dto, 'description', context),
    preferredModelId: expectString(dto, 'preferredModelId', context),
    skillIds: expectArray(dto, 'skillIds', context).map(
      (skillId, skillIndex) => expectSkillId(skillId, context, skillIndex),
    ),
    effectiveModelId: expectString(dto, 'effectiveModelId', context),
    modelBindingStatus: expectEnum(
      dto,
      'modelBindingStatus',
      MODEL_BINDING_STATUSES,
      context,
    ),
    availableSkills: expectArray(dto, 'availableSkills', context).map(
      (skill) => mapSkillOption(skill, `${context} available skill`),
    ),
  };
}

function expectSkillId(value: unknown, context: string, index: number): string {
  if (typeof value !== 'string') {
    throw new AppError('IPC_ERROR', `Invalid ${context} payload: skillIds must be strings`, {
      context,
      field: `skillIds[${index}]`,
      expected: 'a string',
    });
  }
  return value;
}

function invalidDomain(context: string, detail: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
