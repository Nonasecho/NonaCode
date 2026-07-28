import type {
  AgentKind,
  AgentModelBindingStatus,
  AgentModelOption,
  AgentSettingsSnapshot,
  AgentTemplate,
  AgentTemplateOrigin,
  DelegationIdentitySnapshot,
  DelegationReceipt,
  DelegationRoute,
  DelegationTriggerPolicy,
} from '../../../domain/agentSettings';
import {
  agentSettingsSnapshotValidationError,
  delegationReceiptValidationError,
} from '../../../domain/agentSettings';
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

const AGENT_KINDS = ['orchestrator', 'subagent'] as const satisfies readonly AgentKind[];
const AGENT_ORIGINS = ['built-in', 'custom'] as const satisfies readonly AgentTemplateOrigin[];
const MODEL_BINDING_STATUSES = ['available', 'fallback'] as const satisfies readonly AgentModelBindingStatus[];
const TRIGGER_POLICIES = ['explicit', 'confirm'] as const satisfies readonly DelegationTriggerPolicy[];
const CATALOG_CAPABILITIES = ['simulated'] as const;
const DELEGATION_CAPABILITIES = ['simulated'] as const;
const EXECUTION_CAPABILITIES = ['unavailable'] as const;
const PERSISTENCE_CAPABILITIES = ['config'] as const;
const DELEGATION_OUTCOMES = ['simulated'] as const;

export function mapAgentSettingsSnapshotIpc(value: unknown): AgentSettingsSnapshot {
  const context = 'agent settings snapshot';
  const dto = expectRecord(value, context);
  const capabilities = expectRecordField(dto, 'capabilities', context);
  const snapshot: AgentSettingsSnapshot = {
    revision: expectNumber(dto, 'revision', context),
    modelCatalogRevision: expectNumber(dto, 'modelCatalogRevision', context),
    capabilities: {
      catalog: expectEnum(capabilities, 'catalog', CATALOG_CAPABILITIES, 'agent settings capabilities'),
      delegation: expectEnum(
        capabilities,
        'delegation',
        DELEGATION_CAPABILITIES,
        'agent settings capabilities',
      ),
      execution: expectEnum(
        capabilities,
        'execution',
        EXECUTION_CAPABILITIES,
        'agent settings capabilities',
      ),
      persistence: expectEnum(
        capabilities,
        'persistence',
        PERSISTENCE_CAPABILITIES,
        'agent settings capabilities',
      ),
    },
    defaultOrchestratorId: expectString(dto, 'defaultOrchestratorId', context),
    defaultModelId: expectString(dto, 'defaultModelId', context),
    availableModels: expectArray(dto, 'availableModels', context).map(mapModel),
    templates: expectArray(dto, 'templates', context).map(mapTemplate),
    routes: expectArray(dto, 'routes', context).map(mapRoute),
  };
  const validationError = agentSettingsSnapshotValidationError(snapshot);
  if (validationError) throw invalidDomain(context, validationError);
  return snapshot;
}

export function mapDelegationReceiptIpc(value: unknown): DelegationReceipt {
  const context = 'delegation receipt';
  const dto = expectRecord(value, context);
  const receipt: DelegationReceipt = {
    id: expectString(dto, 'id', context),
    createdAt: expectString(dto, 'createdAt', context),
    outcome: expectEnum(dto, 'outcome', DELEGATION_OUTCOMES, context),
    executionOccurred: expectBoolean(dto, 'executionOccurred', context) as false,
    agentRevision: expectNumber(dto, 'agentRevision', context),
    modelCatalogRevision: expectNumber(dto, 'modelCatalogRevision', context),
    route: mapRoute(expectRecordField(dto, 'route', context), 0),
    source: mapIdentity(expectRecordField(dto, 'source', context), 'source'),
    target: mapIdentity(expectRecordField(dto, 'target', context), 'target'),
    effectiveTargetModel: mapModel(expectRecordField(dto, 'effectiveTargetModel', context), 0),
    taskSummary: expectString(dto, 'taskSummary', context),
  };
  const validationError = delegationReceiptValidationError(receipt);
  if (validationError) throw invalidDomain(context, validationError);
  return receipt;
}

function mapModel(value: unknown, index: number): AgentModelOption {
  const context = `agent settings model ${index}`;
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    providerId: expectString(dto, 'providerId', context),
    label: expectString(dto, 'label', context),
    description: expectString(dto, 'description', context),
  };
}

function mapTemplate(value: unknown, index: number): AgentTemplate {
  const context = `agent settings template ${index}`;
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    kind: expectEnum(dto, 'kind', AGENT_KINDS, context),
    origin: expectEnum(dto, 'origin', AGENT_ORIGINS, context),
    enabled: expectBoolean(dto, 'enabled', context),
    displayName: expectString(dto, 'displayName', context),
    role: expectString(dto, 'role', context),
    description: expectString(dto, 'description', context),
    instructions: expectString(dto, 'instructions', context),
    preferredModelId: expectString(dto, 'preferredModelId', context),
    effectiveModelId: expectString(dto, 'effectiveModelId', context),
    modelBindingStatus: expectEnum(
      dto,
      'modelBindingStatus',
      MODEL_BINDING_STATUSES,
      context,
    ),
  };
}

function mapRoute(value: unknown, index: number): DelegationRoute {
  const context = `delegation route ${index}`;
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    label: expectString(dto, 'label', context),
    enabled: expectBoolean(dto, 'enabled', context),
    sourceAgentId: expectString(dto, 'sourceAgentId', context),
    targetAgentId: expectString(dto, 'targetAgentId', context),
    triggerPolicy: expectEnum(dto, 'triggerPolicy', TRIGGER_POLICIES, context),
  };
}

function mapIdentity(
  dto: Record<string, unknown>,
  owner: 'source' | 'target',
): DelegationIdentitySnapshot {
  const context = `delegation ${owner} identity`;
  return {
    id: expectString(dto, 'id', context),
    kind: expectEnum(dto, 'kind', AGENT_KINDS, context),
    displayName: expectString(dto, 'displayName', context),
    role: expectString(dto, 'role', context),
  };
}

function invalidDomain(context: string, detail: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
