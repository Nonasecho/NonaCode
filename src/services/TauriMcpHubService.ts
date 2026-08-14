import { invoke } from '@tauri-apps/api/core';
import type { McpHubService } from '../contracts/McpHubService';
import type {
  McpHubBrowseInput,
  McpHubBrowseResult,
  McpHubCapabilities,
  McpHubInstallInput,
  McpHubInstallResult,
} from '../domain/mcpHub';
import { mcpHubTauriCapabilities } from '../domain/mcpHub';
import {
  mapMcpHubBrowseResultIpc,
  mapMcpHubInstallResultIpc,
} from '../adapters/tauri/mappers/mcpHubMapper';
import { AppError, type AppErrorCode } from '../shared/types';

// MCP Hub catalog fields come from the app-owned fixture cache; entry names
// and summaries never cross the error boundary, so every error message is a
// code-owned constant (see ipc-convention.md authored-content rule).
const MCP_HUB_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'MCP Hub network operation failed',
  IPC_ERROR: 'MCP Hub command failed',
  VALIDATION_ERROR: 'MCP Hub input is invalid',
  NOT_FOUND: 'Requested MCP Hub resource was not found',
  CONFLICT: 'MCP Hub command conflicts with current application state',
  PERMISSION_DENIED: 'MCP Hub command was denied by the operating system',
  IO_ERROR: 'MCP Hub command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'MCP Hub operation is unavailable',
  UNKNOWN_ERROR: 'MCP Hub command failed',
};

export class TauriMcpHubService implements McpHubService {
  /**
   * The real backend's capability projection is static for this route (config
   * DB catalog, simulated install, network disabled); it is returned
   * synchronously the same way TauriSkillLibraryService reports its Tauri
   * capabilities, while browse/install go over IPC.
   */
  getCapabilities(): McpHubCapabilities {
    return { ...mcpHubTauriCapabilities };
  }

  async browse(input: McpHubBrowseInput): Promise<McpHubBrowseResult> {
    try {
      const response: unknown = await invoke('mcp_hub_browse', {
        input: {
          query: input.query,
          categoryId: input.categoryId,
        },
      });
      return mapMcpHubBrowseResultIpc(response);
    } catch (error) {
      throw normalizeMcpHubError(error);
    }
  }

  async install(input: McpHubInstallInput): Promise<McpHubInstallResult> {
    try {
      const response: unknown = await invoke('mcp_hub_install', {
        input: {
          action: input.action,
          entryId: input.entryId,
          expectedRevision: input.expectedRevision,
        },
      });
      return mapMcpHubInstallResultIpc(response);
    } catch (error) {
      throw normalizeMcpHubError(error);
    }
  }
}

function normalizeMcpHubError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, MCP_HUB_ERROR_MESSAGES[code]);
}
