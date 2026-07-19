import type {
  AgentKind,
  AgentSettingsSnapshot,
  AgentTemplate,
  CreateAgentTemplateMutationInput,
  CreateDelegationRouteMutationInput,
  DelegationRoute,
  DelegationTriggerPolicy,
  RemoveAgentTemplateMutationInput,
  RemoveDelegationRouteMutationInput,
  SetAgentTemplateEnabledMutationInput,
  SetDefaultOrchestratorMutationInput,
  SetDelegationRouteEnabledMutationInput,
  UpdateAgentTemplateMutationInput,
  UpdateDelegationRouteMutationInput,
} from './agentSettings';

export interface AgentTemplateDraft {
  id: string;
  kind: AgentKind;
  enabled: boolean;
  displayName: string;
  role: string;
  description: string;
  instructions: string;
  preferredModelId: string;
}

export interface DelegationRouteDraft {
  id: string;
  label: string;
  enabled: boolean;
  sourceAgentId: string;
  targetAgentId: string;
  triggerPolicy: DelegationTriggerPolicy;
}

export function createEmptyAgentTemplateDraft(defaultModelId = ''): AgentTemplateDraft {
  return {
    id: '',
    kind: 'subagent',
    enabled: true,
    displayName: '',
    role: '',
    description: '',
    instructions: '',
    preferredModelId: defaultModelId,
  };
}

export function agentTemplateDraftFromTemplate(template: AgentTemplate): AgentTemplateDraft {
  return {
    id: template.id,
    kind: template.kind,
    enabled: template.enabled,
    displayName: template.displayName,
    role: template.role,
    description: template.description,
    instructions: template.instructions,
    preferredModelId: template.preferredModelId,
  };
}

export function agentTemplateDraftWithDefaultModel(
  draft: AgentTemplateDraft,
  defaultModelId: string,
): AgentTemplateDraft {
  return draft.preferredModelId ? draft : { ...draft, preferredModelId: defaultModelId };
}

export function createAgentTemplateMutation(
  snapshot: AgentSettingsSnapshot,
  draft: AgentTemplateDraft,
): CreateAgentTemplateMutationInput {
  return {
    action: 'create-template',
    expectedRevision: snapshot.revision,
    expectedModelCatalogRevision: snapshot.modelCatalogRevision,
    template: normalizedAgentTemplateDraft(draft),
  };
}

export function updateAgentTemplateMutation(
  snapshot: AgentSettingsSnapshot,
  templateId: string,
  draft: AgentTemplateDraft,
): UpdateAgentTemplateMutationInput {
  const normalized = normalizedAgentTemplateDraft(draft);
  return {
    action: 'update-template',
    expectedRevision: snapshot.revision,
    expectedModelCatalogRevision: snapshot.modelCatalogRevision,
    templateId,
    displayName: normalized.displayName,
    role: normalized.role,
    description: normalized.description,
    instructions: normalized.instructions,
    preferredModelId: normalized.preferredModelId,
  };
}

export function setAgentTemplateEnabledMutation(
  snapshot: AgentSettingsSnapshot,
  templateId: string,
  enabled: boolean,
): SetAgentTemplateEnabledMutationInput {
  return revisionedAgentMutation(snapshot, {
    action: 'set-template-enabled',
    templateId,
    enabled,
  });
}

export function removeAgentTemplateMutation(
  snapshot: AgentSettingsSnapshot,
  templateId: string,
): RemoveAgentTemplateMutationInput {
  return revisionedAgentMutation(snapshot, { action: 'remove-template', templateId });
}

export function setDefaultOrchestratorMutation(
  snapshot: AgentSettingsSnapshot,
  templateId: string,
): SetDefaultOrchestratorMutationInput {
  return revisionedAgentMutation(snapshot, { action: 'set-default-orchestrator', templateId });
}

export function createEmptyDelegationRouteDraft(
  sourceAgentId = '',
  targetAgentId = '',
): DelegationRouteDraft {
  return {
    id: '',
    label: '',
    enabled: true,
    sourceAgentId,
    targetAgentId,
    triggerPolicy: 'confirm',
  };
}

export function delegationRouteDraftFromRoute(route: DelegationRoute): DelegationRouteDraft {
  return { ...route };
}

export function createDelegationRouteMutation(
  snapshot: AgentSettingsSnapshot,
  draft: DelegationRouteDraft,
): CreateDelegationRouteMutationInput {
  return {
    action: 'create-route',
    expectedRevision: snapshot.revision,
    expectedModelCatalogRevision: snapshot.modelCatalogRevision,
    route: normalizedDelegationRouteDraft(draft),
  };
}

export function updateDelegationRouteMutation(
  snapshot: AgentSettingsSnapshot,
  routeId: string,
  draft: DelegationRouteDraft,
): UpdateDelegationRouteMutationInput {
  const normalized = normalizedDelegationRouteDraft(draft);
  return {
    action: 'update-route',
    expectedRevision: snapshot.revision,
    expectedModelCatalogRevision: snapshot.modelCatalogRevision,
    routeId,
    label: normalized.label,
    sourceAgentId: normalized.sourceAgentId,
    targetAgentId: normalized.targetAgentId,
    triggerPolicy: normalized.triggerPolicy,
  };
}

export function setDelegationRouteEnabledMutation(
  snapshot: AgentSettingsSnapshot,
  routeId: string,
  enabled: boolean,
): SetDelegationRouteEnabledMutationInput {
  return revisionedAgentMutation(snapshot, {
    action: 'set-route-enabled',
    routeId,
    enabled,
  });
}

export function removeDelegationRouteMutation(
  snapshot: AgentSettingsSnapshot,
  routeId: string,
): RemoveDelegationRouteMutationInput {
  return revisionedAgentMutation(snapshot, { action: 'remove-route', routeId });
}

function normalizedAgentTemplateDraft(draft: AgentTemplateDraft): AgentTemplateDraft {
  return {
    ...draft,
    id: draft.id.trim(),
    displayName: draft.displayName.trim(),
    role: draft.role.trim(),
    description: draft.description.trim(),
    instructions: draft.instructions.trim(),
    preferredModelId: draft.preferredModelId.trim(),
  };
}

function normalizedDelegationRouteDraft(draft: DelegationRouteDraft): DelegationRouteDraft {
  return {
    ...draft,
    id: draft.id.trim(),
    label: draft.label.trim(),
    sourceAgentId: draft.sourceAgentId.trim(),
    targetAgentId: draft.targetAgentId.trim(),
  };
}

function revisionedAgentMutation<T extends object>(
  snapshot: AgentSettingsSnapshot,
  input: T,
): T & Pick<SetAgentTemplateEnabledMutationInput, 'expectedRevision' | 'expectedModelCatalogRevision'> {
  return {
    ...input,
    expectedRevision: snapshot.revision,
    expectedModelCatalogRevision: snapshot.modelCatalogRevision,
  };
}
