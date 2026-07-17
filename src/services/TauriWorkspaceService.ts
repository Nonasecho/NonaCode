import { invoke } from '@tauri-apps/api/core';
import type { WorkspaceService, WorkspaceCatalog } from '../shared/workspace';
import { AppError } from '../shared/types';

/**
 * Tauri IPC 实现的工作空间服务
 */
export class TauriWorkspaceService implements WorkspaceService {
  async list(): Promise<WorkspaceCatalog> {
    try {
      return await invoke<WorkspaceCatalog>('list_workspace_projects');
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }

  async add(path: string): Promise<WorkspaceCatalog> {
    try {
      return await invoke<WorkspaceCatalog>('add_workspace_project', { path });
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }

  async remove(path: string): Promise<WorkspaceCatalog> {
    try {
      return await invoke<WorkspaceCatalog>('remove_workspace_project', { path });
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }

  async setActive(path: string): Promise<WorkspaceCatalog> {
    try {
      return await invoke<WorkspaceCatalog>('set_active_workspace_project', { path });
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }

  async refresh(): Promise<WorkspaceCatalog> {
    try {
      return await invoke<WorkspaceCatalog>('refresh_workspace_projects');
    } catch (error) {
      throw AppError.fromUnknown(error, 'IPC_ERROR');
    }
  }
}
