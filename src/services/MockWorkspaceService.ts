import type { WorkspaceService } from '../contracts/WorkspaceService';
import type { Workspace, WorkspaceCatalog } from '../domain/workspace';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { initialWorkspaceCatalogFixture, createWorkspaceFixture } from '../mocks/fixtures/workspaceFixture';
import { AppError } from '../shared/types';

export class MockWorkspaceService implements WorkspaceService {
  private projects: Workspace[];
  private activePath: string;

  constructor(private readonly runtime: ScenarioRuntimeLike) {
    this.projects = initialWorkspaceCatalogFixture.projects.map((project) => ({ ...project }));
    this.activePath = initialWorkspaceCatalogFixture.activePath;
  }

  private snapshot(): WorkspaceCatalog {
    return {
      projects: this.projects.map((project) => ({ ...project })),
      activePath: this.activePath,
    };
  }

  async list(): Promise<WorkspaceCatalog> {
    this.runtime.logEvent('workspace.list');
    this.runtime.maybeThrow('workspace.list');
    await this.runtime.delay(50);
    return this.snapshot();
  }

  async add(path: string): Promise<WorkspaceCatalog> {
    this.runtime.logEvent('workspace.add');
    this.runtime.maybeThrow('workspace.add');
    await this.runtime.delay(100);

    if (this.projects.some((p) => p.path === path)) {
      throw new AppError('VALIDATION_ERROR', 'Workspace already exists');
    }

    const newWorkspace = createWorkspaceFixture(
      this.runtime.nextId('mock-ws'),
      path,
      this.runtime.isoNow(),
    );

    this.projects.push(newWorkspace);
    this.activePath = path;

    return this.snapshot();
  }

  async remove(path: string): Promise<WorkspaceCatalog> {
    this.runtime.logEvent('workspace.remove');
    this.runtime.maybeThrow('workspace.remove');
    await this.runtime.delay(100);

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

    return this.snapshot();
  }

  async setActive(path: string): Promise<WorkspaceCatalog> {
    this.runtime.logEvent('workspace.setActive');
    this.runtime.maybeThrow('workspace.setActive');
    await this.runtime.delay(50);

    const workspace = this.projects.find((p) => p.path === path);
    if (!workspace) {
      throw new AppError('NOT_FOUND', 'Workspace not found');
    }

    if (workspace.status !== 'available') {
      throw new AppError('VALIDATION_ERROR', 'Workspace is not available');
    }

    this.activePath = path;

    return this.snapshot();
  }

  async refresh(): Promise<WorkspaceCatalog> {
    this.runtime.logEvent('workspace.refresh');
    this.runtime.maybeThrow('workspace.refresh');
    await this.runtime.delay(100);

    return this.snapshot();
  }
}
