import { invoke } from '@tauri-apps/api/core';
import type { WorkspaceService } from '../contracts/WorkspaceService';
import type { WorkspaceCatalog } from '../domain/workspace';
import type {
  WorkspaceCatalogIpcDto,
  WorkspacePathIpcArgs,
} from '../adapters/tauri/ipc/workspace';
import { mapWorkspaceCatalogIpc } from '../adapters/tauri/mappers/workspaceMapper';
import { AppError } from '../shared/types';

export class TauriWorkspaceService implements WorkspaceService {
  async list(): Promise<WorkspaceCatalog> {
    return this.readCatalog('list_workspace_projects');
  }

  async add(path: string): Promise<WorkspaceCatalog> {
    return this.readCatalog('add_workspace_project', { path });
  }

  async remove(path: string): Promise<WorkspaceCatalog> {
    return this.readCatalog('remove_workspace_project', { path });
  }

  async setActive(path: string): Promise<WorkspaceCatalog> {
    return this.readCatalog('set_active_workspace_project', { path });
  }

  async refresh(): Promise<WorkspaceCatalog> {
    return this.readCatalog('refresh_workspace_projects');
  }

  private async readCatalog(command: string, args?: WorkspacePathIpcArgs): Promise<WorkspaceCatalog> {
    try {
      const response = args
        ? await invoke<WorkspaceCatalogIpcDto>(command, args)
        : await invoke<WorkspaceCatalogIpcDto>(command);
      return mapWorkspaceCatalogIpc(response);
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }
}
