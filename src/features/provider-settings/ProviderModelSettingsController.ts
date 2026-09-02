import type { ProviderModelSettingsService } from '../../contracts/ProviderModelSettingsService';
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
} from '../../domain/providerModelSettings';
import {
  cloneProviderModelImportPreview,
  cloneProviderModelSettingsSnapshot,
  providerModelImportPreviewValidationError,
  providerModelMutationValidationError,
  providerModelSettingsSnapshotValidationError,
} from '../../domain/providerModelSettings';
import { AppError } from '../../shared/types';

export class ProviderModelSettingsController {
  private readEpoch = 0;
  private mutationEpoch = 0;
  private previewEpoch = 0;
  private applyEpoch = 0;
  private discoveryEpoch = 0;

  constructor(private readonly service: ProviderModelSettingsService) {}

  cancelAll(): void {
    this.readEpoch += 1;
    this.mutationEpoch += 1;
    this.previewEpoch += 1;
    this.applyEpoch += 1;
    this.discoveryEpoch += 1;
  }

  async refresh(): Promise<ProviderModelSettingsSnapshot | null> {
    const epoch = ++this.readEpoch;
    try {
      const snapshot = await this.service.loadSettings();
      if (epoch !== this.readEpoch) return null;
      validateSnapshot(snapshot);
      return cloneProviderModelSettingsSnapshot(snapshot);
    } catch (error) {
      if (epoch !== this.readEpoch) return null;
      throw error;
    }
  }

  async mutate(input: ProviderModelMutationInput): Promise<ProviderModelSettingsSnapshot | null> {
    const inputError = providerModelMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const epoch = ++this.mutationEpoch;
    try {
      const snapshot = await this.service.mutateSettings(input);
      if (epoch !== this.mutationEpoch) return null;
      validateSnapshot(snapshot);
      validateResultRevision(snapshot.revision, input.expectedRevision);
      if (snapshot.revision !== input.expectedRevision) {
        this.previewEpoch += 1;
        this.applyEpoch += 1;
      }
      return cloneProviderModelSettingsSnapshot(snapshot);
    } catch (error) {
      if (epoch !== this.mutationEpoch) return null;
      throw error;
    }
  }

  async discoverModels(input: ProviderModelDiscoveryInput): Promise<ProviderModelDiscoveryResult | null> {
    if (!input.providerId.trim() || !input.baseUrl.trim()) {
      throw new AppError('VALIDATION_ERROR', 'Provider model discovery input is invalid');
    }
    const epoch = ++this.discoveryEpoch;
    try {
      if (!this.service.discoverModels) {
        throw new AppError('UNSUPPORTED_OPERATION', 'Provider model discovery is unavailable');
      }
      const result = await this.service.discoverModels({
        providerId: input.providerId,
        baseUrl: input.baseUrl,
        ...(input.credential === undefined ? {} : { credential: input.credential }),
      });
      if (epoch !== this.discoveryEpoch) return null;
      return {
        models: result.models.map((candidate) => ({ ...candidate })),
      };
    } catch (error) {
      if (epoch !== this.discoveryEpoch) return null;
      throw error;
    }
  }

  /** Catalog-only protocol prefill for manually typed model ids. */
  async suggestModelProtocol(
    providerId: string,
    modelId: string,
  ): Promise<ModelProtocolSuggestion | null> {
    if (!providerId.trim() || !modelId.trim()) {
      throw new AppError('VALIDATION_ERROR', 'Model protocol suggestion input is invalid');
    }
    if (!this.service.suggestModelProtocol) {
      throw new AppError('UNSUPPORTED_OPERATION', 'Model protocol suggestions are unavailable');
    }
    return this.service.suggestModelProtocol(providerId, modelId);
  }

  async previewImport(
    input: ProviderModelImportInput,
    expectedRevision: number,
  ): Promise<ProviderModelImportPreview | null> {
    if (!Number.isInteger(expectedRevision) || expectedRevision < 1) {
      throw new AppError('VALIDATION_ERROR', 'Provider import expected revision must be positive');
    }
    const epoch = ++this.previewEpoch;
    this.applyEpoch += 1;
    try {
      const preview = await this.service.previewImport(input);
      if (epoch !== this.previewEpoch) return null;
      const validationError = providerModelImportPreviewValidationError(preview);
      if (validationError) throw new AppError('IPC_ERROR', validationError);
      if (preview.baseRevision !== expectedRevision) {
        throw new AppError('IPC_ERROR', 'Provider import preview revision does not match current settings');
      }
      return cloneProviderModelImportPreview(preview);
    } catch (error) {
      if (epoch !== this.previewEpoch) return null;
      throw error;
    }
  }

  async applyImport(
    input: ApplyProviderModelImportInput,
  ): Promise<ApplyProviderModelImportResult | null> {
    if (!input.previewId.trim() || !Number.isInteger(input.expectedRevision) || input.expectedRevision < 1) {
      throw new AppError('VALIDATION_ERROR', 'Provider import apply input is invalid');
    }
    const epoch = ++this.applyEpoch;
    this.mutationEpoch += 1;
    this.previewEpoch += 1;
    try {
      const result = await this.service.applyImport(input);
      if (epoch !== this.applyEpoch) return null;
      validateSnapshot(result.snapshot);
      validateResultRevision(result.snapshot.revision, input.expectedRevision);
      return {
        snapshot: cloneProviderModelSettingsSnapshot(result.snapshot),
        clearedRoles: [...result.clearedRoles],
      };
    } catch (error) {
      if (epoch !== this.applyEpoch) return null;
      throw error;
    }
  }
}

function validateSnapshot(snapshot: ProviderModelSettingsSnapshot): void {
  const validationError = providerModelSettingsSnapshotValidationError(snapshot);
  if (validationError) throw new AppError('IPC_ERROR', validationError);
}

function validateResultRevision(received: number, expected: number): void {
  if (received !== expected && received !== expected + 1) {
    throw new AppError('IPC_ERROR', 'Provider settings result revision is invalid');
  }
}
