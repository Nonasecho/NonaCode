export interface AgentSettingsCapabilitiesIpcDto {
  catalog: string;
  delegation: string;
  execution: string;
  persistence: string;
}

export interface AgentModelOptionIpcDto {
  id: string;
  providerId: string;
  label: string;
  description: string;
}

export interface AgentTemplateIpcDto {
  id: string;
  kind: string;
  origin: string;
  enabled: boolean;
  displayName: string;
  role: string;
  description: string;
  instructions: string;
  preferredModelId: string;
  effectiveModelId: string;
  modelBindingStatus: string;
}

export interface DelegationRouteIpcDto {
  id: string;
  label: string;
  enabled: boolean;
  sourceAgentId: string;
  targetAgentId: string;
  triggerPolicy: string;
}

export interface AgentSettingsSnapshotIpcDto {
  revision: number;
  modelCatalogRevision: number;
  capabilities: AgentSettingsCapabilitiesIpcDto;
  defaultOrchestratorId: string;
  defaultModelId: string;
  availableModels: AgentModelOptionIpcDto[];
  templates: AgentTemplateIpcDto[];
  routes: DelegationRouteIpcDto[];
}

export interface DelegationIdentitySnapshotIpcDto {
  id: string;
  kind: string;
  displayName: string;
  role: string;
}

export interface DelegationReceiptIpcDto {
  id: string;
  createdAt: string;
  outcome: string;
  executionOccurred: boolean;
  agentRevision: number;
  modelCatalogRevision: number;
  route: DelegationRouteIpcDto;
  source: DelegationIdentitySnapshotIpcDto;
  target: DelegationIdentitySnapshotIpcDto;
  effectiveTargetModel: AgentModelOptionIpcDto;
  taskSummary: string;
}

export interface AgentSettingsMutationIpcArgs extends Record<string, unknown> {
  input: Record<string, unknown>;
}

export interface DelegationTestIpcArgs extends Record<string, unknown> {
  input: {
    expectedRevision: number;
    expectedModelCatalogRevision: number;
    routeId: string;
    taskSummary: string;
  };
}
