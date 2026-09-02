import type {
  ApplyProviderModelImportInput,
  ApplyProviderModelImportResult,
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
  /** Catalog-only protocol prefill for the model form (advisory, overridable). */
  suggestModelProtocol?(providerId: string, modelId: string): Promise<ModelProtocolSuggestion | null>;
  mutateSettings(input: ProviderModelMutationInput): Promise<ProviderModelSettingsSnapshot>;
  previewImport(input: ProviderModelImportInput): Promise<ProviderModelImportPreview>;
  applyImport(input: ApplyProviderModelImportInput): Promise<ApplyProviderModelImportResult>;
}
