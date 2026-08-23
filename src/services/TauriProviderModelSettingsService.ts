import { invoke } from '@tauri-apps/api/core';
import type { ProviderModelSettingsService } from '../contracts/ProviderModelSettingsService';
import type {
  ApplyProviderModelImportInput,
  ProviderModelImportInput,
  ProviderModelImportPreview,
  ProviderModelDiscoveryInput,
  ProviderModelDiscoveryResult,
  ProviderModelMutationInput,
  ProviderModelSettingsSnapshot,
} from '../domain/providerModelSettings';
import {
  mapProviderModelImportPreviewIpc,
  mapProviderModelSettingsSnapshotIpc,
} from '../adapters/tauri/mappers/providerModelSettingsMapper';
import { AppError, type AppErrorCode } from '../shared/types';

const PROVIDER_SETTINGS_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Provider settings network operation failed',
  IPC_ERROR: 'Provider settings command failed',
  VALIDATION_ERROR: 'Command input is invalid',
  NOT_FOUND: 'Requested resource was not found',
  CONFLICT: 'Command conflicts with current application state',
  PERMISSION_DENIED: 'Command was denied by the operating system',
  IO_ERROR: 'Command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Provider settings operation is unavailable',
  UNKNOWN_ERROR: 'Command failed',
};

export class TauriProviderModelSettingsService implements ProviderModelSettingsService {
  async loadSettings(): Promise<ProviderModelSettingsSnapshot> {
    return this.readSnapshot('provider_model_settings_load');
  }

  async discoverModels(input: ProviderModelDiscoveryInput): Promise<ProviderModelDiscoveryResult> {
    try {
      const response: unknown = await invoke('provider_model_settings_discover_models', {
        input: {
          providerId: input.providerId,
          baseUrl: input.baseUrl,
          ...(input.credential === undefined ? {} : { credential: input.credential }),
        },
      });
      return mapProviderModelDiscoveryResult(response);
    } catch (error) {
      throw normalizeProviderSettingsError(error);
    }
  }

  async mutateSettings(input: ProviderModelMutationInput): Promise<ProviderModelSettingsSnapshot> {
    try {
      return await this.readSnapshot('provider_model_settings_mutate', { input: cloneMutationInput(input) });
    } catch (error) {
      throw normalizeProviderSettingsError(error);
    }
  }

  async previewImport(input: ProviderModelImportInput): Promise<ProviderModelImportPreview> {
    try {
      const response: unknown = await invoke('provider_model_settings_preview_import', {
        input: { sourceText: input.sourceText },
      });
      return mapProviderModelImportPreviewIpc(response);
    } catch (error) {
      throw normalizeProviderSettingsError(error);
    }
  }

  async applyImport(input: ApplyProviderModelImportInput): Promise<ProviderModelSettingsSnapshot> {
    return this.readSnapshot('provider_model_settings_apply_import', {
      input: { previewId: input.previewId, expectedRevision: input.expectedRevision },
    });
  }

  private async readSnapshot(
    command: string,
    args?: Record<string, unknown>,
  ): Promise<ProviderModelSettingsSnapshot> {
    try {
      const response: unknown = args === undefined
        ? await invoke(command)
        : await invoke(command, args);
      return mapProviderModelSettingsSnapshotIpc(response);
    } catch (error) {
      throw normalizeProviderSettingsError(error);
    }
  }
}

function normalizeProviderSettingsError(error: unknown): AppError {
  const normalized = AppError.fromUnknown(error, 'IPC_ERROR');
  return new AppError(normalized.code, PROVIDER_SETTINGS_ERROR_MESSAGES[normalized.code]);
}

function cloneMutationInput(input: ProviderModelMutationInput): ProviderModelMutationInput {
  switch (input.action) {
    case 'create-provider':
      return {
        action: input.action,
        expectedRevision: input.expectedRevision,
        provider: {
          id: input.provider.id,
          displayName: input.provider.displayName,
          baseUrl: input.provider.baseUrl,
          protocol: input.provider.protocol,
        },
      };
    case 'upsert-model':
      return {
        action: input.action,
        expectedRevision: input.expectedRevision,
        providerId: input.providerId,
        model: {
          id: input.model.id,
          label: input.model.label,
          description: input.model.description,
          contextWindow: input.model.contextWindow,
          maxTokens: input.model.maxTokens,
          enabled: input.model.enabled,
        },
      };
    case 'update-provider':
      return {
        action: input.action,
        expectedRevision: input.expectedRevision,
        providerId: input.providerId,
        displayName: input.displayName,
        baseUrl: input.baseUrl,
        protocol: input.protocol,
      };
    case 'remove-provider':
      return {
        action: input.action,
        expectedRevision: input.expectedRevision,
        providerId: input.providerId,
      };
    case 'remove-model':
      return {
        action: input.action,
        expectedRevision: input.expectedRevision,
        providerId: input.providerId,
        modelId: input.modelId,
      };
    case 'set-default-model':
      return {
        action: input.action,
        expectedRevision: input.expectedRevision,
        modelId: input.modelId,
      };
    case 'set-credential':
      return {
        action: input.action,
        expectedRevision: input.expectedRevision,
        providerId: input.providerId,
        secret: input.secret,
      };
    case 'clear-credential':
      return {
        action: input.action,
        expectedRevision: input.expectedRevision,
        providerId: input.providerId,
      };
    default:
      return assertNever(input);
  }
}

function assertNever(value: never): never {
  void value;
  throw new AppError('VALIDATION_ERROR', 'Unknown Provider settings input');
}

function mapProviderModelDiscoveryResult(value: unknown): ProviderModelDiscoveryResult {
  if (typeof value !== 'object' || value === null || !('models' in value) || !Array.isArray(value.models)) {
    throw new AppError('IPC_ERROR', 'Invalid Provider model discovery payload');
  }
  return {
    models: value.models.map((candidate) => {
      if (typeof candidate !== 'object' || candidate === null || !('id' in candidate) || typeof candidate.id !== 'string') {
        throw new AppError('IPC_ERROR', 'Invalid Provider model discovery candidate');
      }
      const record = candidate as Record<string, unknown>;
      return {
        id: candidate.id,
        label: typeof record.label === 'string' ? record.label : null,
        contextWindow: typeof record.contextWindow === 'number' ? record.contextWindow : null,
        maxTokens: typeof record.maxTokens === 'number' ? record.maxTokens : null,
      };
    }),
  };
}
