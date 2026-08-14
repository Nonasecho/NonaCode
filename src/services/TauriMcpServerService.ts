import { invoke } from '@tauri-apps/api/core';
import type { McpServerService } from '../contracts/McpServerService';
import type {
  McpServerCapabilities,
  McpServerCreateInput,
  McpServerCreateResult,
  McpServerDeleteInput,
  McpServerDeleteResult,
  McpServerDiagnoseInput,
  McpServerDisableInput,
  McpServerEnableInput,
  McpServerListToolsInput,
  McpServerRestartInput,
  McpServerSnapshot,
  McpServerTestInput,
  McpServerToolsResult,
  McpServerUpdateInput,
  McpServerUpdateResult,
} from '../domain/mcpServer';
import { mcpServerTauriCapabilities } from '../domain/mcpServer';
import {
  mapMcpServerCreateResultIpc,
  mapMcpServerDeleteResultIpc,
  mapMcpServerSnapshotIpc,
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

  // Task 8.2.2 owns lifecycle, connection tests, diagnostics, and tool
  // discovery. These never touch the transport on this route.
  async enable(input: McpServerEnableInput): Promise<never> {
    void input;
    throw AppError.unsupported('mcpServer.enable');
  }

  async disable(input: McpServerDisableInput): Promise<never> {
    void input;
    throw AppError.unsupported('mcpServer.disable');
  }

  async restart(input: McpServerRestartInput): Promise<never> {
    void input;
    throw AppError.unsupported('mcpServer.restart');
  }

  async testConnection(input: McpServerTestInput): Promise<never> {
    void input;
    throw AppError.unsupported('mcpServer.testConnection');
  }

  async diagnose(input: McpServerDiagnoseInput): Promise<never> {
    void input;
    throw AppError.unsupported('mcpServer.diagnose');
  }

  async listTools(input: McpServerListToolsInput): Promise<never> {
    void input;
    throw AppError.unsupported('mcpServer.listTools');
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

function normalizeMcpServerError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, MCP_SERVER_ERROR_MESSAGES[code]);
}
