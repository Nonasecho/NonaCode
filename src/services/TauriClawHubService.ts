import { invoke } from '@tauri-apps/api/core';
import type { ClawHubService } from '../contracts/ClawHubService';
import type {
  ClawHubBrowseInput,
  ClawHubBrowseResult,
  ClawHubCapabilities,
  ClawHubDetail,
  ClawHubDetailInput,
  ClawHubMutationInput,
  ClawHubMutationResult,
} from '../domain/clawHub';
import { clawHubTauriCapabilities } from '../domain/clawHub';
import type {
  ClawHubBrowseIpcArgs,
  ClawHubDetailIpcArgs,
  ClawHubMutationIpcArgs,
} from '../adapters/tauri/ipc/clawHub';
import {
  mapClawHubBrowseResultIpc,
  mapClawHubDetailIpc,
  mapClawHubMutationResultIpc,
} from '../adapters/tauri/mappers/clawHubMapper';
import { AppError, type AppErrorCode } from '../shared/types';

// ClawHub candidates are code-owned fixture content, but mutation inputs carry
// installed Skill identities that could identify private catalog state, so
// errors keep a validated code plus a code-owned message and drop context
// (see ipc-convention.md secret/private-payload rule).
const CLAW_HUB_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'ClawHub network operation failed',
  IPC_ERROR: 'ClawHub command failed',
  VALIDATION_ERROR: 'ClawHub input is invalid',
  NOT_FOUND: 'Requested ClawHub resource was not found',
  CONFLICT: 'ClawHub command conflicts with current application state',
  PERMISSION_DENIED: 'ClawHub command was denied by the operating system',
  IO_ERROR: 'ClawHub command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'ClawHub operation is unavailable',
  UNKNOWN_ERROR: 'ClawHub command failed',
};

export class TauriClawHubService implements ClawHubService {
  /**
   * The real backend's capability projection is static for this route (config
   * DB catalog cache, fixture details, simulated installation/update/conflict
   * resolution synced to the canonical Skill library), returned synchronously
   * like TauriMcpHubService while browse/loadDetail/mutate go over IPC.
   */
  getCapabilities(): ClawHubCapabilities {
    return { ...clawHubTauriCapabilities };
  }

  async browse(input: ClawHubBrowseInput): Promise<ClawHubBrowseResult> {
    const args: ClawHubBrowseIpcArgs = {
      input: {
        query: input.query,
        sort: input.sort,
      },
    };
    try {
      const response: unknown = await invoke('claw_hub_browse', args);
      return mapClawHubBrowseResultIpc(response);
    } catch (error) {
      throw normalizeClawHubError(error);
    }
  }

  async loadDetail(input: ClawHubDetailInput): Promise<ClawHubDetail> {
    const args: ClawHubDetailIpcArgs = {
      input: {
        entryId: input.entryId,
        expectedCatalogRevision: input.expectedCatalogRevision,
      },
    };
    try {
      const response: unknown = await invoke('claw_hub_load_detail', args);
      return mapClawHubDetailIpc(response);
    } catch (error) {
      throw normalizeClawHubError(error);
    }
  }

  async mutate(input: ClawHubMutationInput): Promise<ClawHubMutationResult> {
    const args: ClawHubMutationIpcArgs = {
      input: {
        action: input.action,
        entryId: input.entryId,
        targetVersion: input.targetVersion,
        conflictPolicy: input.conflictPolicy,
        expectedCatalogRevision: input.expectedCatalogRevision,
        expectedLibraryCatalogRevision: input.expectedLibraryCatalogRevision,
        expectedInstalledSkillId: input.expectedInstalledSkillId,
        expectedInstalledSkillRevision: input.expectedInstalledSkillRevision,
      },
    };
    try {
      const response: unknown = await invoke('claw_hub_mutate', args);
      return mapClawHubMutationResultIpc(response);
    } catch (error) {
      throw normalizeClawHubError(error);
    }
  }
}

function normalizeClawHubError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, CLAW_HUB_ERROR_MESSAGES[code]);
}
