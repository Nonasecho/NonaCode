export interface ProviderCredentialStateIpcDto {
  status: string;
  source: string | null;
  updatedAt: string | null;
}

export interface ProviderModelDefinitionIpcDto {
  id: string;
  providerId: string;
  label: string;
  description: string;
  contextWindow: number | null;
  maxTokens: number | null;
  temperature: number | null;
  topP: number | null;
  enabled: boolean;
  protocol: string;
}

export interface ProviderDefinitionIpcDto {
  id: string;
  kind: string;
  displayName: string;
  baseUrl: string;
  credential: ProviderCredentialStateIpcDto;
  models: ProviderModelDefinitionIpcDto[];
}

export interface ModelProtocolSuggestionIpcDto {
  protocol: string;
  source: string;
  catalogVersion: string;
}

export interface ProviderModelDiscoveryCandidateIpcDto {
  id: string;
  label: string | null;
  contextWindow: number | null;
  maxTokens: number | null;
  protocolSuggestion: ModelProtocolSuggestionIpcDto | null;
}

export interface ProviderModelDiscoveryResultIpcDto {
  models: ProviderModelDiscoveryCandidateIpcDto[];
}

export interface ModelProtocolSuggestionIpcArgs extends Record<string, unknown> {
  input: {
    providerId: string;
    modelId: string;
  };
}

export interface ProviderModelSettingsSnapshotIpcDto {
  revision: number;
  capabilities: {
    mutations: string;
    credentials: string;
    import: string;
  };
  defaultModelId: string;
  modelRoles: ModelRolesIpcDto;
  providers: ProviderDefinitionIpcDto[];
}

export interface ModelRolesIpcDto {
  judge: string | null;
  direct: string | null;
  plan: string | null;
  execute: string | null;
  review: string | null;
  search: string | null;
}

export interface ProviderModelImportIssueIpcDto {
  code: string;
  message: string;
  providerId: string | null;
  modelId: string | null;
}

export interface ProviderModelImportPreviewIpcDto {
  id: string;
  baseRevision: number;
  canApply: boolean;
  hasChanges: boolean;
  counts: {
    providersCreated: number;
    providersUpdated: number;
    modelsCreated: number;
    modelsUpdated: number;
    unchanged: number;
    credentialChanges: number;
  };
  conflicts: ProviderModelImportIssueIpcDto[];
  warnings: ProviderModelImportIssueIpcDto[];
  clearedRoles: string[];
}

export interface ApplyProviderModelImportResultIpcDto {
  snapshot: ProviderModelSettingsSnapshotIpcDto;
  clearedRoles: string[];
}

export interface ProviderModelMutationIpcArgs extends Record<string, unknown> {
  input: Record<string, unknown>;
}

export interface ProviderModelImportIpcArgs extends Record<string, unknown> {
  input: Record<string, unknown>;
}
