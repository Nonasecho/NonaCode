import { invoke } from '@tauri-apps/api/core';
import type { McpServerService } from '../contracts/McpServerService';
import type {
  McpServerCapabilities,
  McpServerCreateInput,
  McpServerCreateResult,
  McpServerDeleteInput,
  McpServerDeleteResult,
  McpServerDiagnoseInput,
  McpServerDiagnoseResult,
  McpServerDisableInput,
  McpServerDisableResult,
  McpServerEnableInput,
  McpServerEnableResult,
  McpServerListToolsInput,
  McpServerRestartInput,
  McpServerRestartResult,
  McpServerSnapshot,
  McpServerTestInput,
  McpServerTestResult,
  McpServerToolsResult,
  McpServerUpdateInput,
  McpServerUpdateResult,
} from '../domain/mcpServer';
import { mcpServerTauriCapabilities } from '../domain/mcpServer';
import {
  mapMcpServerCreateResultIpc,
  mapMcpServerDeleteResultIpc,
  mapMcpServerDiagnoseResultIpc,
  mapMcpServerDisableResultIpc,
  mapMcpServerEnableResultIpc,
  mapMcpServerRestartResultIpc,
  mapMcpServerSnapshotIpc,
  mapMcpServerTestResultIpc,
  mapMcpServerToolsResultIpc,
  mapMcpServerUpdateResultIpc,
} from '../adapters/tauri/mappers/mcpServerMapper';
import { AppError, type AppErrorCode } from '../shared/types';

// MCP Server drafts carry authored env/header values that can be secrets, so
// every error message is a code-owned constant (see ipc-convention.md
// authored-content/secret rule); the mapper never exposes the raw wire text.
const MCP_SERVER_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'MCP Server network operation failed',
  IPC_ERROR: 'MCP Server command failed',
  VALIDATION_ERROR: 'MCP Server input is invalid',
  NOT_FOUND: 'Requested MCP Server resource was not found',
  CONFLICT: 'MCP Server command conflicts with current application state',
  PERMISSION_DENIED: 'MCP Server command was denied by the operating system',
  IO_ERROR: 'MCP Server command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'MCP Server operation is unavailable',
  UNKNOWN_ERROR: 'MCP Server command failed',
};

export class TauriMcpServerService implements McpServerService {
  /**
   * The real backend's capability projection is static for this route (config
   * DB catalog, real configuration mutations; lifecycle/tools/diagnostics
   * stay Task 8.2.2), returned synchronously like TauriMcpHubService while
   * load/create/update/delete go over IPC.
   */
  getCapabilities(): McpServerCapabilities {
    return { ...mcpServerTauriCapabilities };
  }

  async load(): Promise<McpServerSnapshot> {
    try {
      const response: unknown = await invoke('mcp_server_load');
      return mapMcpServerSnapshotIpc(response);
    } catch (error) {
      throw normalizeMcpServerError(error);
    }
  }

  async create(input: McpServerCreateInput): Promise<McpServerCreateResult> {
    try {
      const response: unknown = await invoke('mcp_server_create', {
        input: {
          action: input.action,
          expectedCatalogRevision: input.expectedCatalogRevision,
          draft: projectDraft(input.draft),
        },
      });
      return mapMcpServerCreateResultIpc(response);
    } catch (error) {
      throw normalizeMcpServerError(error);
    }
  }

  async update(input: McpServerUpdateInput): Promise<McpServerUpdateResult> {
    try {
      const response: unknown = await invoke('mcp_server_update', {
        input: {
          action: input.action,
          serverId: input.serverId,
          expectedServerRevision: input.expectedServerRevision,
          draft: projectDraft(input.draft),
        },
      });
      return mapMcpServerUpdateResultIpc(response);
    } catch (error) {
      throw normalizeMcpServerError(error);
    }
  }

  async delete(input: McpServerDeleteInput): Promise<McpServerDeleteResult> {
    try {
      const response: unknown = await invoke('mcp_server_delete', {
        input: {
          action: input.action,
          serverId: input.serverId,
          expectedCatalogRevision: input.expectedCatalogRevision,
          expectedServerRevision: input.expectedServerRevision,
        },
      });
      return mapMcpServerDeleteResultIpc(response);
    } catch (error) {
      throw normalizeMcpServerError(error);
    }
  }

  // Task 8.2.2 lifecycle/tools/diagnostics: simulated state transitions and
  // fixture projections on the real backend. Inputs are projected onto the
  // closed target-operation wire shape; results come back through the runtime
  // mappers.
  async enable(input: McpServerEnableInput): Promise<McpServerEnableResult> {
    try {
      const response: unknown = await invoke('mcp_server_enable', {
        input: projectTargetOperation(input),
      });
      return mapMcpServerEnableResultIpc(response);
    } catch (error) {
      throw normalizeMcpServerError(error);
    }
  }

  async disable(input: McpServerDisableInput): Promise<McpServerDisableResult> {
    try {
      const response: unknown = await invoke('mcp_server_disable', {
        input: projectTargetOperation(input),
      });
      return mapMcpServerDisableResultIpc(response);
    } catch (error) {
      throw normalizeMcpServerError(error);
    }
  }

  async restart(input: McpServerRestartInput): Promise<McpServerRestartResult> {
    try {
      const response: unknown = await invoke('mcp_server_restart', {
        input: projectTargetOperation(input),
      });
      return mapMcpServerRestartResultIpc(response);
    } catch (error) {
      throw normalizeMcpServerError(error);
    }
  }

  async testConnection(input: McpServerTestInput): Promise<McpServerTestResult> {
    try {
      const response: unknown = await invoke('mcp_server_test_connection', {
        input: projectTargetOperation(input),
      });
      return mapMcpServerTestResultIpc(response);
    } catch (error) {
      throw normalizeMcpServerError(error);
    }
  }

  async diagnose(input: McpServerDiagnoseInput): Promise<McpServerDiagnoseResult> {
    try {
      const response: unknown = await invoke('mcp_server_diagnose', {
        input: projectTargetOperation(input),
      });
      return mapMcpServerDiagnoseResultIpc(response);
    } catch (error) {
      throw normalizeMcpServerError(error);
    }
  }

  async listTools(input: McpServerListToolsInput): Promise<McpServerToolsResult> {
    try {
      const response: unknown = await invoke('mcp_server_list_tools', {
        input: projectTargetOperation(input),
      });
      return mapMcpServerToolsResultIpc(response);
    } catch (error) {
      throw normalizeMcpServerError(error);
    }
  }
}

/**
 * Closed projection of the caller-owned draft onto the declared wire shape.
 * Unknown properties (including any stray `secret` field) never reach invoke.
 */
function projectDraft(draft: McpServerCreateInput['draft']): {
  name: string;
  description: string | null;
  sourceEntryId: string | null;
  transport: Record<string, unknown>;
} {
  const transport: Record<string, unknown> = { kind: draft.transport.kind };
  if (draft.transport.kind === 'stdio') {
    transport.command = draft.transport.command;
    transport.arguments = [...draft.transport.arguments];
    transport.workingDirectory = draft.transport.workingDirectory;
    transport.environment = draft.transport.environment.map((change) => ({
      name: change.name,
      action: change.action,
      ...(change.action === 'set' ? { value: change.value } : {}),
    }));
  } else {
    transport.url = draft.transport.url;
    transport.headers = draft.transport.headers.map((change) => ({
      name: change.name,
      action: change.action,
      ...(change.action === 'set' ? { value: change.value } : {}),
    }));
  }
  return {
    name: draft.name,
    description: draft.description,
    sourceEntryId: draft.sourceEntryId,
    transport,
  };
}

/**
 * Closed projection of a target-operation input onto the declared wire shape.
 * Unknown properties (including any stray `secret` field) never reach invoke.
 */
function projectTargetOperation(input: {
  action: string;
  serverId: string;
  expectedServerRevision: number;
}): {
  action: string;
  serverId: string;
  expectedServerRevision: number;
} {
  return {
    action: input.action,
    serverId: input.serverId,
    expectedServerRevision: input.expectedServerRevision,
  };
}

function normalizeMcpServerError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, MCP_SERVER_ERROR_MESSAGES[code]);
}
