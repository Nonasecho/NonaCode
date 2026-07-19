import type {
  ApplyProviderModelImportInput,
  ProviderModelImportInput,
  ProviderModelImportPreview,
  ProviderModelMutationInput,
  ProviderModelSettingsSnapshot,
} from '../domain/providerModelSettings';

export interface ProviderModelSettingsService {
  loadSettings(): Promise<ProviderModelSettingsSnapshot>;
  mutateSettings(input: ProviderModelMutationInput): Promise<ProviderModelSettingsSnapshot>;
  previewImport(input: ProviderModelImportInput): Promise<ProviderModelImportPreview>;
  applyImport(input: ApplyProviderModelImportInput): Promise<ProviderModelSettingsSnapshot>;
}
