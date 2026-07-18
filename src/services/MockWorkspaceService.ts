import type { WorkspaceService } from '../contracts/WorkspaceService';
import type { Workspace, WorkspaceCatalog } from '../domain/workspace';
import { AppError } from '../shared/types';

export class MockWorkspaceService implements WorkspaceService {
  private projects: Workspace[] = [
    {
      id: 'mock-default',
      name: 'Mock Project',
      path: '/mock/workspace',
      kind: 'default',
      status: 'available',
      lastOpenedAt: new Date().toISOString(),
    },
  ];
  private activePath = '/mock/workspace';

  async list(): Promise<WorkspaceCatalog> {
    await new Promise((resolve) => setTimeout(resolve, 50));
    return {
      projects: [...this.projects],
      activePath: this.activePath,
    };
  }

  async add(path: string): Promise<WorkspaceCatalog> {
    await new Promise((resolve) => setTimeout(resolve, 100));

    if (this.projects.some((p) => p.path === path)) {
      throw new AppError('VALIDATION_ERROR', 'Workspace already exists');
    }

    const newWorkspace: Workspace = {
      id: `mock-${Date.now()}`,
      name: path.split('/').pop() || 'Unnamed',
      path,
      kind: 'managed',
      status: 'available',
      lastOpenedAt: new Date().toISOString(),
    };

    this.projects.push(newWorkspace);
    this.activePath = path;

    return {
      projects: [...this.projects],
      activePath: this.activePath,
    };
  }

  async remove(path: string): Promise<WorkspaceCatalog> {
    await new Promise((resolve) => setTimeout(resolve, 100));

    const workspace = this.projects.find((p) => p.path === path);
    if (!workspace) {
      throw new AppError('NOT_FOUND', 'Workspace not found');
    }

    if (workspace.kind === 'default') {
      throw new AppError('VALIDATION_ERROR', 'Cannot remove default workspace');
    }

    this.projects = this.projects.filter((p) => p.path !== path);

    if (this.activePath === path) {
      this.activePath = this.projects[0]?.path || '';
    }

    return {
      projects: [...this.projects],
      activePath: this.activePath,
    };
  }

  async setActive(path: string): Promise<WorkspaceCatalog> {
    await new Promise((resolve) => setTimeout(resolve, 50));

    const workspace = this.projects.find((p) => p.path === path);
    if (!workspace) {
      throw new AppError('NOT_FOUND', 'Workspace not found');
    }

    if (workspace.status !== 'available') {
      throw new AppError('VALIDATION_ERROR', 'Workspace is not available');
    }

    this.activePath = path;

    return {
      projects: [...this.projects],
      activePath: this.activePath,
    };
  }

  async refresh(): Promise<WorkspaceCatalog> {
    await new Promise((resolve) => setTimeout(resolve, 100));

    return {
      projects: [...this.projects],
      activePath: this.activePath,
    };
  }
}
