import { invoke } from '@tauri-apps/api/core';
import type { AgentCatalogService } from '../contracts/AgentCatalogService';
import type {
  AgentSettingsMutationInput,
  AgentSettingsSnapshot,
} from '../domain/agentSettings';
import { mapAgentSettingsSnapshotIpc } from '../adapters/tauri/mappers/agentSettingsMapper';
import { AppError, type AppErrorCode } from '../shared/types';

const AGENT_CATALOG_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Agent catalog network operation failed',
  IPC_ERROR: 'Agent catalog command failed',
  VALIDATION_ERROR: 'Agent catalog input is invalid',
  NOT_FOUND: 'Requested Agent catalog resource was not found',
  CONFLICT: 'Agent catalog command conflicts with current application state',
  PERMISSION_DENIED: 'Agent catalog command was denied by the operating system',
  IO_ERROR: 'Agent catalog command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Agent catalog operation is unavailable',
  UNKNOWN_ERROR: 'Agent catalog command failed',
};

export class TauriAgentCatalogService implements AgentCatalogService {
  async loadCatalog(): Promise<AgentSettingsSnapshot> {
    try {
      const response: unknown = await invoke('agent_catalog_load');
      return mapAgentSettingsSnapshotIpc(response);
    } catch (error) {
      throw normalizeAgentCatalogError(error);
    }
  }

  async mutateCatalog(input: AgentSettingsMutationInput): Promise<AgentSettingsSnapshot> {
    try {
      const response: unknown = await invoke('agent_catalog_mutate', {
        input: projectAgentMutationInput(input),
      });
      return mapAgentSettingsSnapshotIpc(response);
    } catch (error) {
      throw normalizeAgentCatalogError(error);
    }
  }
}

function normalizeAgentCatalogError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, AGENT_CATALOG_ERROR_MESSAGES[code]);
}

function projectAgentMutationInput(input: AgentSettingsMutationInput): Record<string, unknown> {
  const revisions = {
    expectedRevision: input.expectedRevision,
    expectedModelCatalogRevision: input.expectedModelCatalogRevision,
  };
  switch (input.action) {
    case 'create-template':
      return {
        action: input.action,
        ...revisions,
        template: {
          id: input.template.id,
          kind: input.template.kind,
          enabled: input.template.enabled,
          displayName: input.template.displayName,
          role: input.template.role,
          description: input.template.description,
          instructions: input.template.instructions,
          preferredModelId: input.template.preferredModelId,
        },
      };
    case 'update-template':
      return {
        action: input.action,
        ...revisions,
        templateId: input.templateId,
        displayName: input.displayName,
        role: input.role,
        description: input.description,
        instructions: input.instructions,
        preferredModelId: input.preferredModelId,
      };
    case 'set-template-enabled':
      return { action: input.action, ...revisions, templateId: input.templateId, enabled: input.enabled };
    case 'remove-template':
    case 'set-default-orchestrator':
      return { action: input.action, ...revisions, templateId: input.templateId };
    case 'create-route':
      return {
        action: input.action,
        ...revisions,
        route: {
          id: input.route.id,
          label: input.route.label,
          enabled: input.route.enabled,
          sourceAgentId: input.route.sourceAgentId,
          targetAgentId: input.route.targetAgentId,
          triggerPolicy: input.route.triggerPolicy,
        },
      };
    case 'update-route':
      return {
        action: input.action,
        ...revisions,
        routeId: input.routeId,
        label: input.label,
        sourceAgentId: input.sourceAgentId,
        targetAgentId: input.targetAgentId,
        triggerPolicy: input.triggerPolicy,
      };
    case 'set-route-enabled':
      return { action: input.action, ...revisions, routeId: input.routeId, enabled: input.enabled };
    case 'remove-route':
      return { action: input.action, ...revisions, routeId: input.routeId };
    default:
      return assertNever(input);
  }
}

function assertNever(value: never): never {
  void value;
  throw new AppError('VALIDATION_ERROR', 'Unknown Agent catalog input');
}
