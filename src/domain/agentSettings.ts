import type { ProviderModelSettingsSnapshot } from './providerModelSettings';
import { projectProviderModelComposerCatalog } from './providerModelSettings';

export type AgentKind = 'orchestrator' | 'subagent';
export type AgentTemplateOrigin = 'built-in' | 'custom';
export type AgentModelBindingStatus = 'available' | 'fallback';
export type DelegationTriggerPolicy = 'explicit' | 'confirm';

export interface AgentSettingsCapabilities {
  catalog: 'simulated';
  delegation: 'simulated';
  execution: 'unavailable';
  persistence: 'session-only' | 'config';
}

export interface AgentModelOption {
  id: string;
  providerId: string;
  label: string;
  description: string;
}

export interface StoredAgentTemplate {
  id: string;
  kind: AgentKind;
  origin: AgentTemplateOrigin;
  enabled: boolean;
  displayName: string;
  role: string;
  description: string;
  instructions: string;
  preferredModelId: string;
}

export interface AgentTemplate extends StoredAgentTemplate {
  effectiveModelId: string;
  modelBindingStatus: AgentModelBindingStatus;
}

export interface DelegationRoute {
  id: string;
  label: string;
  enabled: boolean;
  sourceAgentId: string;
  targetAgentId: string;
  triggerPolicy: DelegationTriggerPolicy;
}

export interface AgentSettingsState {
  revision: number;
  defaultOrchestratorId: string;
  templates: StoredAgentTemplate[];
  routes: DelegationRoute[];
}

export interface AgentSettingsSnapshot {
  revision: number;
  modelCatalogRevision: number;
  capabilities: AgentSettingsCapabilities;
  defaultOrchestratorId: string;
  defaultModelId: string;
  availableModels: AgentModelOption[];
  templates: AgentTemplate[];
  routes: DelegationRoute[];
}

interface AgentSettingsMutationBase {
  expectedRevision: number;
  expectedModelCatalogRevision: number;
}

export interface CreateAgentTemplateMutationInput extends AgentSettingsMutationBase {
  action: 'create-template';
  template: {
    id: string;
    kind: AgentKind;
    enabled: boolean;
    displayName: string;
    role: string;
    description: string;
    instructions: string;
    preferredModelId: string;
  };
}

export interface UpdateAgentTemplateMutationInput extends AgentSettingsMutationBase {
  action: 'update-template';
  templateId: string;
  displayName: string;
  role: string;
  description: string;
  instructions: string;
  preferredModelId: string;
}

export interface SetAgentTemplateEnabledMutationInput extends AgentSettingsMutationBase {
  action: 'set-template-enabled';
  templateId: string;
  enabled: boolean;
}

export interface RemoveAgentTemplateMutationInput extends AgentSettingsMutationBase {
  action: 'remove-template';
  templateId: string;
}

export interface SetDefaultOrchestratorMutationInput extends AgentSettingsMutationBase {
  action: 'set-default-orchestrator';
  templateId: string;
}

export interface CreateDelegationRouteMutationInput extends AgentSettingsMutationBase {
  action: 'create-route';
  route: DelegationRoute;
}

export interface UpdateDelegationRouteMutationInput extends AgentSettingsMutationBase {
  action: 'update-route';
  routeId: string;
  label: string;
  sourceAgentId: string;
  targetAgentId: string;
  triggerPolicy: DelegationTriggerPolicy;
}

export interface SetDelegationRouteEnabledMutationInput extends AgentSettingsMutationBase {
  action: 'set-route-enabled';
  routeId: string;
  enabled: boolean;
}

export interface RemoveDelegationRouteMutationInput extends AgentSettingsMutationBase {
  action: 'remove-route';
  routeId: string;
}

export type AgentSettingsMutationInput =
  | CreateAgentTemplateMutationInput
  | UpdateAgentTemplateMutationInput
  | SetAgentTemplateEnabledMutationInput
  | RemoveAgentTemplateMutationInput
  | SetDefaultOrchestratorMutationInput
  | CreateDelegationRouteMutationInput
  | UpdateDelegationRouteMutationInput
  | SetDelegationRouteEnabledMutationInput
  | RemoveDelegationRouteMutationInput;

export type RetriableAgentSettingsMutationInput =
  | SetAgentTemplateEnabledMutationInput
  | RemoveAgentTemplateMutationInput
  | SetDefaultOrchestratorMutationInput
  | SetDelegationRouteEnabledMutationInput
  | RemoveDelegationRouteMutationInput;

export interface DelegationRequestInput {
  expectedRevision: number;
  expectedModelCatalogRevision: number;
  routeId: string;
  taskSummary: string;
}

export interface DelegationIdentitySnapshot {
  id: string;
  kind: AgentKind;
  displayName: string;
  role: string;
}

export interface DelegationReceipt {
  id: string;
  createdAt: string;
  outcome: 'simulated';
  executionOccurred: false;
  agentRevision: number;
  modelCatalogRevision: number;
  route: DelegationRoute;
  source: DelegationIdentitySnapshot;
  target: DelegationIdentitySnapshot;
  effectiveTargetModel: AgentModelOption;
  taskSummary: string;
}

export const MAX_AGENT_ID_LENGTH = 64;
export const MAX_AGENT_DISPLAY_NAME_LENGTH = 80;
export const MAX_AGENT_ROLE_LENGTH = 100;
export const MAX_AGENT_DESCRIPTION_LENGTH = 320;
export const MAX_AGENT_INSTRUCTIONS_LENGTH = 4_000;
export const MAX_DELEGATION_ROUTE_LABEL_LENGTH = 100;
export const MAX_DELEGATION_TASK_SUMMARY_LENGTH = 1_200;

const AGENT_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

const AGENT_KIND_LABELS: Readonly<Record<AgentKind, string>> = {
  orchestrator: 'Orchestrator',
  subagent: 'Subagent',
};

const AGENT_ORIGIN_LABELS: Readonly<Record<AgentTemplateOrigin, string>> = {
  'built-in': 'Built-in',
  custom: 'Custom',
};

const DELEGATION_TRIGGER_LABELS: Readonly<Record<DelegationTriggerPolicy, string>> = {
  explicit: 'Explicit only',
  confirm: 'Confirm first',
};

export function agentKindLabel(kind: AgentKind): string {
  return AGENT_KIND_LABELS[kind];
}

export function agentTemplateOriginLabel(origin: AgentTemplateOrigin): string {
  return AGENT_ORIGIN_LABELS[origin];
}

export function delegationTriggerPolicyLabel(policy: DelegationTriggerPolicy): string {
  return DELEGATION_TRIGGER_LABELS[policy];
}

export function cloneAgentModelOption(model: AgentModelOption): AgentModelOption {
  // Composer catalog models carry a credentialReady flag that belongs to the
  // Chat Composer slice; the Agent catalog DTO does not include it, so the
  // clone narrows to the AgentModelOption fields to keep Mock/Tauri parity.
  return {
    id: model.id,
    providerId: model.providerId,
    label: model.label,
    description: model.description,
  };
}

export function cloneStoredAgentTemplate(template: StoredAgentTemplate): StoredAgentTemplate {
  return { ...template };
}

export function cloneAgentTemplate(template: AgentTemplate): AgentTemplate {
  return { ...template };
}

export function cloneDelegationRoute(route: DelegationRoute): DelegationRoute {
  return { ...route };
}

export function cloneAgentSettingsState(state: AgentSettingsState): AgentSettingsState {
  return {
    revision: state.revision,
    defaultOrchestratorId: state.defaultOrchestratorId,
    templates: state.templates.map(cloneStoredAgentTemplate),
    routes: state.routes.map(cloneDelegationRoute),
  };
}

export function cloneAgentSettingsSnapshot(snapshot: AgentSettingsSnapshot): AgentSettingsSnapshot {
  return {
    revision: snapshot.revision,
    modelCatalogRevision: snapshot.modelCatalogRevision,
    capabilities: { ...snapshot.capabilities },
    defaultOrchestratorId: snapshot.defaultOrchestratorId,
    defaultModelId: snapshot.defaultModelId,
    availableModels: snapshot.availableModels.map(cloneAgentModelOption),
    templates: snapshot.templates.map(cloneAgentTemplate),
    routes: snapshot.routes.map(cloneDelegationRoute),
  };
}

export function cloneAgentSettingsMutation(input: AgentSettingsMutationInput): AgentSettingsMutationInput {
  switch (input.action) {
    case 'create-template':
      return { ...input, template: { ...input.template } };
    case 'create-route':
      return { ...input, route: { ...input.route } };
    case 'update-template':
    case 'set-template-enabled':
    case 'remove-template':
    case 'set-default-orchestrator':
    case 'update-route':
    case 'set-route-enabled':
    case 'remove-route':
      return { ...input };
    default:
      return assertNever(input);
  }
}

export function cloneRetriableAgentSettingsMutation(
  input: AgentSettingsMutationInput,
): RetriableAgentSettingsMutationInput | null {
  switch (input.action) {
    case 'create-template':
    case 'update-template':
    case 'create-route':
    case 'update-route':
      return null;
    case 'set-template-enabled':
    case 'remove-template':
    case 'set-default-orchestrator':
    case 'set-route-enabled':
    case 'remove-route':
      return { ...input };
    default:
      return assertNever(input);
  }
}

export function cloneDelegationRequest(input: DelegationRequestInput): DelegationRequestInput {
  return { ...input };
}

export function cloneDelegationIdentity(identity: DelegationIdentitySnapshot): DelegationIdentitySnapshot {
  return { ...identity };
}

export function cloneDelegationReceipt(receipt: DelegationReceipt): DelegationReceipt {
  return {
    ...receipt,
    route: cloneDelegationRoute(receipt.route),
    source: cloneDelegationIdentity(receipt.source),
    target: cloneDelegationIdentity(receipt.target),
    effectiveTargetModel: cloneAgentModelOption(receipt.effectiveTargetModel),
  };
}

export function projectAgentSettingsSnapshot(
  state: AgentSettingsState,
  providerSnapshot: ProviderModelSettingsSnapshot,
): AgentSettingsSnapshot {
  const composerCatalog = projectProviderModelComposerCatalog(providerSnapshot);
  const availableModels = composerCatalog.models.map(cloneAgentModelOption);
  const availableIds = new Set(availableModels.map((model) => model.id));
  const templates = state.templates.map((template): AgentTemplate => {
    const preferredAvailable = availableIds.has(template.preferredModelId);
    return {
      ...cloneStoredAgentTemplate(template),
      effectiveModelId: preferredAvailable ? template.preferredModelId : composerCatalog.defaultModelId,
      modelBindingStatus: preferredAvailable ? 'available' : 'fallback',
    };
  });
  const snapshot: AgentSettingsSnapshot = {
    revision: state.revision,
    modelCatalogRevision: providerSnapshot.revision,
    capabilities: {
      catalog: 'simulated',
      delegation: 'simulated',
      execution: 'unavailable',
      persistence: 'session-only',
    },
    defaultOrchestratorId: state.defaultOrchestratorId,
    defaultModelId: composerCatalog.defaultModelId,
    availableModels,
    templates,
    routes: state.routes.map(cloneDelegationRoute),
  };
  const error = agentSettingsSnapshotValidationError(snapshot);
  if (error) throw new Error(error);
  return snapshot;
}

export function agentSettingsMutationValidationError(input: AgentSettingsMutationInput): string | null {
  const revisionError = revisionsValidationError(input);
  if (revisionError) return revisionError;
  switch (input.action) {
    case 'create-template':
      return storedTemplateValidationError({ ...input.template, origin: 'custom' });
    case 'update-template': {
      const idError = agentIdValidationError(input.templateId, 'Agent template');
      if (idError) return idError;
      return editableTemplateFieldsValidationError(input);
    }
    case 'set-template-enabled':
      return agentIdValidationError(input.templateId, 'Agent template')
        ?? (typeof input.enabled === 'boolean' ? null : 'Agent enabled state must be boolean');
    case 'remove-template':
    case 'set-default-orchestrator':
      return agentIdValidationError(input.templateId, 'Agent template');
    case 'create-route':
      return delegationRouteValidationError(input.route);
    case 'update-route': {
      const idError = agentIdValidationError(input.routeId, 'Delegation route');
      if (idError) return idError;
      return delegationRouteValidationError({
        id: input.routeId,
        label: input.label,
        enabled: true,
        sourceAgentId: input.sourceAgentId,
        targetAgentId: input.targetAgentId,
        triggerPolicy: input.triggerPolicy,
      });
    }
    case 'set-route-enabled':
      return agentIdValidationError(input.routeId, 'Delegation route')
        ?? (typeof input.enabled === 'boolean' ? null : 'Delegation route enabled state must be boolean');
    case 'remove-route':
      return agentIdValidationError(input.routeId, 'Delegation route');
    default:
      return assertNever(input);
  }
}

export function delegationRequestValidationError(input: DelegationRequestInput): string | null {
  const revisionError = revisionsValidationError(input);
  if (revisionError) return revisionError;
  const routeError = agentIdValidationError(input.routeId, 'Delegation route');
  if (routeError) return routeError;
  return requiredTextValidationError(
    input.taskSummary,
    MAX_DELEGATION_TASK_SUMMARY_LENGTH,
    'Delegation task summary',
  );
}

export function agentSettingsSnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Agent settings snapshot must be an object';
  if (!isPositiveInteger(value.revision)) return 'Agent settings revision must be positive';
  if (!isPositiveInteger(value.modelCatalogRevision)) return 'Agent Model catalog revision must be positive';
  if (!isRecord(value.capabilities)) return 'Agent settings capabilities must be an object';
  if (
    value.capabilities.catalog !== 'simulated'
    || value.capabilities.delegation !== 'simulated'
    || value.capabilities.execution !== 'unavailable'
    || (value.capabilities.persistence !== 'session-only' && value.capabilities.persistence !== 'config')
  ) {
    return 'Agent settings capabilities are invalid';
  }
  const defaultOrchestratorError = agentIdValidationError(value.defaultOrchestratorId, 'Default orchestrator');
  if (defaultOrchestratorError) return defaultOrchestratorError;
  const defaultModelError = agentIdValidationError(value.defaultModelId, 'Default Model');
  if (defaultModelError) return defaultModelError;
  if (!Array.isArray(value.availableModels) || value.availableModels.length === 0) {
    return 'Agent settings require available Models';
  }

  const modelIds = new Set<string>();
  for (const modelValue of value.availableModels) {
    const modelError = agentModelOptionValidationError(modelValue);
    if (modelError) return modelError;
    const modelId = (modelValue as AgentModelOption).id;
    if (modelIds.has(modelId)) return 'Agent settings Model IDs must be unique';
    modelIds.add(modelId);
  }
  if (!modelIds.has(value.defaultModelId as string)) return 'Agent settings default Model must be available';

  if (!Array.isArray(value.templates) || value.templates.length === 0) {
    return 'Agent settings require Agent templates';
  }
  const templates = new Map<string, AgentTemplate>();
  for (const templateValue of value.templates) {
    const templateError = agentTemplateValidationError(templateValue, modelIds, value.defaultModelId as string);
    if (templateError) return templateError;
    const template = templateValue as AgentTemplate;
    if (templates.has(template.id)) return 'Agent template IDs must be unique';
    templates.set(template.id, template);
  }
  const defaultOrchestrator = templates.get(value.defaultOrchestratorId as string);
  if (!defaultOrchestrator || defaultOrchestrator.kind !== 'orchestrator' || !defaultOrchestrator.enabled) {
    return 'Agent settings default orchestrator must be enabled';
  }

  if (!Array.isArray(value.routes)) return 'Delegation routes must be an array';
  const routeIds = new Set<string>();
  const routePairs = new Set<string>();
  for (const routeValue of value.routes) {
    const routeError = delegationRouteValidationError(routeValue);
    if (routeError) return routeError;
    const route = routeValue as DelegationRoute;
    if (routeIds.has(route.id)) return 'Delegation route IDs must be unique';
    routeIds.add(route.id);
    const source = templates.get(route.sourceAgentId);
    const target = templates.get(route.targetAgentId);
    if (!source || source.kind !== 'orchestrator') return 'Delegation route source must be an orchestrator';
    if (!target || target.kind !== 'subagent') return 'Delegation route target must be a Subagent';
    if (source.id === target.id) return 'Delegation route cannot target its source';
    const pair = `${source.id}\u0000${target.id}`;
    if (routePairs.has(pair)) return 'Delegation source and target pairs must be unique';
    routePairs.add(pair);
  }
  return null;
}

export function delegationReceiptValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Delegation receipt must be an object';
  const idError = agentIdValidationError(value.id, 'Delegation receipt');
  if (idError) return idError;
  if (!isCanonicalIsoTimestamp(value.createdAt)) return 'Delegation receipt timestamp is invalid';
  if (value.outcome !== 'simulated' || value.executionOccurred !== false) {
    return 'Delegation receipt execution state is invalid';
  }
  if (!isPositiveInteger(value.agentRevision) || !isPositiveInteger(value.modelCatalogRevision)) {
    return 'Delegation receipt revisions must be positive';
  }
  const routeError = delegationRouteValidationError(value.route);
  if (routeError) return routeError;
  const route = value.route as DelegationRoute;
  if (!route.enabled) return 'Delegation receipt route must be enabled';
  const sourceError = delegationIdentityValidationError(value.source, 'source');
  if (sourceError) return sourceError;
  const targetError = delegationIdentityValidationError(value.target, 'target');
  if (targetError) return targetError;
  const source = value.source as DelegationIdentitySnapshot;
  const target = value.target as DelegationIdentitySnapshot;
  if (source.kind !== 'orchestrator' || target.kind !== 'subagent') {
    return 'Delegation receipt identity kinds are invalid';
  }
  if (route.sourceAgentId !== source.id || route.targetAgentId !== target.id) {
    return 'Delegation receipt identities do not match the route';
  }
  const modelError = agentModelOptionValidationError(value.effectiveTargetModel);
  if (modelError) return modelError;
  return requiredTextValidationError(
    value.taskSummary,
    MAX_DELEGATION_TASK_SUMMARY_LENGTH,
    'Delegation task summary',
  );
}

function agentTemplateValidationError(
  value: unknown,
  availableModelIds: ReadonlySet<string>,
  defaultModelId: string,
): string | null {
  if (!isRecord(value)) return 'Agent template must be an object';
  const storedError = storedTemplateValidationError(value);
  if (storedError) return storedError;
  if (value.modelBindingStatus !== 'available' && value.modelBindingStatus !== 'fallback') {
    return 'Agent Model binding status is invalid';
  }
  const effectiveError = agentIdValidationError(value.effectiveModelId, 'Effective Model');
  if (effectiveError) return effectiveError;
  const preferredAvailable = availableModelIds.has(value.preferredModelId as string);
  if (preferredAvailable) {
    if (value.modelBindingStatus !== 'available' || value.effectiveModelId !== value.preferredModelId) {
      return 'Available Agent Model binding is inconsistent';
    }
  } else if (value.modelBindingStatus !== 'fallback' || value.effectiveModelId !== defaultModelId) {
    return 'Fallback Agent Model binding is inconsistent';
  }
  if (!availableModelIds.has(value.effectiveModelId as string)) {
    return 'Effective Agent Model must be available';
  }
  return null;
}

function storedTemplateValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Agent template must be an object';
  const idError = agentIdValidationError(value.id, 'Agent template');
  if (idError) return idError;
  if (value.kind !== 'orchestrator' && value.kind !== 'subagent') return 'Agent template kind is invalid';
  if (value.origin !== 'built-in' && value.origin !== 'custom') return 'Agent template origin is invalid';
  if (typeof value.enabled !== 'boolean') return 'Agent enabled state must be boolean';
  return editableTemplateFieldsValidationError(value);
}

function editableTemplateFieldsValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Agent template fields must be an object';
  return requiredTextValidationError(
    value.displayName,
    MAX_AGENT_DISPLAY_NAME_LENGTH,
    'Agent display name',
  )
    ?? requiredTextValidationError(value.role, MAX_AGENT_ROLE_LENGTH, 'Agent role')
    ?? optionalTextValidationError(value.description, MAX_AGENT_DESCRIPTION_LENGTH, 'Agent description')
    ?? requiredTextValidationError(value.instructions, MAX_AGENT_INSTRUCTIONS_LENGTH, 'Agent instructions')
    ?? agentIdValidationError(value.preferredModelId, 'Preferred Model');
}

function delegationRouteValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Delegation route must be an object';
  const idError = agentIdValidationError(value.id, 'Delegation route');
  if (idError) return idError;
  const labelError = requiredTextValidationError(
    value.label,
    MAX_DELEGATION_ROUTE_LABEL_LENGTH,
    'Delegation route label',
  );
  if (labelError) return labelError;
  if (typeof value.enabled !== 'boolean') return 'Delegation route enabled state must be boolean';
  const sourceError = agentIdValidationError(value.sourceAgentId, 'Delegation source');
  if (sourceError) return sourceError;
  const targetError = agentIdValidationError(value.targetAgentId, 'Delegation target');
  if (targetError) return targetError;
  if (value.triggerPolicy !== 'explicit' && value.triggerPolicy !== 'confirm') {
    return 'Delegation trigger policy is invalid';
  }
  return null;
}

function delegationIdentityValidationError(value: unknown, owner: string): string | null {
  if (!isRecord(value)) return `Delegation ${owner} identity must be an object`;
  const idError = agentIdValidationError(value.id, `Delegation ${owner}`);
  if (idError) return idError;
  if (value.kind !== 'orchestrator' && value.kind !== 'subagent') {
    return `Delegation ${owner} kind is invalid`;
  }
  return requiredTextValidationError(
    value.displayName,
    MAX_AGENT_DISPLAY_NAME_LENGTH,
    `Delegation ${owner} display name`,
  ) ?? requiredTextValidationError(value.role, MAX_AGENT_ROLE_LENGTH, `Delegation ${owner} role`);
}

function agentModelOptionValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Agent Model option must be an object';
  return agentIdValidationError(value.id, 'Agent Model')
    ?? agentIdValidationError(value.providerId, 'Agent Model Provider')
    ?? requiredTextValidationError(value.label, 80, 'Agent Model label')
    ?? optionalTextValidationError(value.description, 320, 'Agent Model description');
}

function revisionsValidationError(value: {
  expectedRevision: number;
  expectedModelCatalogRevision: number;
}): string | null {
  if (!isPositiveInteger(value.expectedRevision)) return 'Agent settings expected revision must be positive';
  if (!isPositiveInteger(value.expectedModelCatalogRevision)) {
    return 'Agent Model catalog expected revision must be positive';
  }
  return null;
}

function agentIdValidationError(value: unknown, label: string): string | null {
  if (!canonicalText(value)) return `${label} ID is required and must be trimmed`;
  if ((value as string).length > MAX_AGENT_ID_LENGTH) return `${label} ID is too long`;
  if (!AGENT_ID_PATTERN.test(value as string)) return `${label} ID contains unsupported characters`;
  return null;
}

function requiredTextValidationError(value: unknown, maxLength: number, label: string): string | null {
  if (!canonicalText(value)) return `${label} is required and must be trimmed`;
  if ((value as string).length > maxLength) return `${label} is too long`;
  return null;
}

function optionalTextValidationError(value: unknown, maxLength: number, label: string): string | null {
  if (typeof value !== 'string' || value.trim() !== value) return `${label} must be trimmed`;
  if (value.length > maxLength) return `${label} is too long`;
  return null;
}

function canonicalText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

function isPositiveInteger(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0;
}

function isCanonicalIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertNever(value: never): never {
  throw new Error(`Unhandled Agent settings value: ${String(value)}`);
}
