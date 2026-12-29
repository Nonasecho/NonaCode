import type {
  ApplyProviderModelImportInput,
  ApplyProviderModelImportResult,
  CliAgentDetection,
  ModelProtocolSuggestion,
  ProviderModelImportInput,
  ProviderModelImportPreview,
  ProviderModelDiscoveryInput,
  ProviderModelDiscoveryResult,
  ProviderModelMutationInput,
  ProviderModelSettingsSnapshot,
} from '../domain/providerModelSettings';

export interface ProviderModelSettingsService {
  loadSettings(): Promise<ProviderModelSettingsSnapshot>;
  discoverModels?(input: ProviderModelDiscoveryInput): Promise<ProviderModelDiscoveryResult>;
  /** Detect installed local coding CLIs (`claude`, `codex`) and their binary paths. */
  detectCliAgents?(): Promise<CliAgentDetection[]>;
  /** Catalog-only protocol prefill for the model form (advisory, overridable). */
  suggestModelProtocol?(providerId: string, modelId: string): Promise<ModelProtocolSuggestion | null>;
  mutateSettings(input: ProviderModelMutationInput): Promise<ProviderModelSettingsSnapshot>;
  previewImport(input: ProviderModelImportInput): Promise<ProviderModelImportPreview>;
  applyImport(input: ApplyProviderModelImportInput): Promise<ApplyProviderModelImportResult>;
}
