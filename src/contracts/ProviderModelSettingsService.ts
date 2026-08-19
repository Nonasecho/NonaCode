import type {
  ApplyProviderModelImportInput,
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
  mutateSettings(input: ProviderModelMutationInput): Promise<ProviderModelSettingsSnapshot>;
  previewImport(input: ProviderModelImportInput): Promise<ProviderModelImportPreview>;
  applyImport(input: ApplyProviderModelImportInput): Promise<ProviderModelSettingsSnapshot>;
}
