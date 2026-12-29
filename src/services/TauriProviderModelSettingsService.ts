import { invoke } from '@tauri-apps/api/core';
import type { ProviderModelSettingsService } from '../contracts/ProviderModelSettingsService';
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
  RemoteDaemonHealth,
} from '../domain/providerModelSettings';
import {
  mapCliAgentDetectionsIpc,
  mapProviderModelDiscoveryResultIpc,
  mapApplyProviderModelImportResultIpc,
  mapProviderModelImportPreviewIpc,
  mapProviderModelSettingsSnapshotIpc,
  mapRemoteDaemonHealthIpc,
} from '../adapters/tauri/mappers/providerModelSettingsMapper';
import { AppError, type AppErrorCode } from '../shared/types';
import { MODEL_PROTOCOLS, MODEL_PROTOCOL_SUGGESTION_SOURCES } from '../domain/providerModelSettings';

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

  async detectCliAgents(): Promise<CliAgentDetection[]> {
    try {
      const response: unknown = await invoke('provider_model_settings_detect_cli_agents');
      return mapCliAgentDetectionsIpc(response);
    } catch (error) {
      throw normalizeProviderSettingsError(error);
    }
  }

  async probeRemoteDaemon(endpointUrl: string, token: string): Promise<RemoteDaemonHealth> {
    try {
      const response: unknown = await invoke('provider_model_settings_probe_remote_daemon', {
        endpointUrl,
        token,
      });
      return mapRemoteDaemonHealthIpc(response);
    } catch (error) {
      throw normalizeProviderSettingsError(error);
    }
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
      return mapProviderModelDiscoveryResultIpc(response);
    } catch (error) {
      throw normalizeProviderSettingsError(error);
    }
  }

  async suggestModelProtocol(providerId: string, modelId: string): Promise<ModelProtocolSuggestion | null> {
    try {
      const response: unknown = await invoke('provider_model_settings_suggest_model_protocol', {
        input: { providerId, modelId },
      });
      if (response === null) return null;
      return mapProtocolSuggestion(response, 'model protocol suggestion');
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

  async applyImport(input: ApplyProviderModelImportInput): Promise<ApplyProviderModelImportResult> {
    try {
      const response: unknown = await invoke('provider_model_settings_apply_import', {
        input: { previewId: input.previewId, expectedRevision: input.expectedRevision },
      });
      return mapApplyProviderModelImportResultIpc(response);
    } catch (error) {
      throw normalizeProviderSettingsError(error);
    }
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
          protocol: input.model.protocol,
        },
      };
    case 'update-provider':
      return {
        action: input.action,
        expectedRevision: input.expectedRevision,
        providerId: input.providerId,
        displayName: input.displayName,
        baseUrl: input.baseUrl,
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
    case 'set-model-roles':
      return {
        action: input.action,
        expectedRevision: input.expectedRevision,
        roles: {
          judge: input.roles.judge,
          direct: input.roles.direct,
          plan: input.roles.plan,
          execute: input.roles.execute,
          review: input.roles.review,
          search: input.roles.search,
        },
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

function mapProtocolSuggestion(value: unknown, context: string): ModelProtocolSuggestion {
  if (typeof value !== 'object' || value === null) {
    throw new AppError('IPC_ERROR', `Invalid ${context} payload`);
  }
  const record = value as Record<string, unknown>;
  const protocol = record.protocol;
  const source = record.source;
  if (
    typeof protocol !== 'string'
    || !MODEL_PROTOCOLS.includes(protocol as ModelProtocolSuggestion['protocol'])
    || typeof source !== 'string'
    || !MODEL_PROTOCOL_SUGGESTION_SOURCES.includes(source as ModelProtocolSuggestion['source'])
    || typeof record.catalogVersion !== 'string'
    || record.catalogVersion.length === 0
  ) {
    throw new AppError('IPC_ERROR', `Invalid ${context} payload`);
  }
  return {
    protocol: protocol as ModelProtocolSuggestion['protocol'],
    source: source as ModelProtocolSuggestion['source'],
    catalogVersion: record.catalogVersion,
  };
}
