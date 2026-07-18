import type { Workspace, WorkspaceCatalog } from '../../domain/workspace';

export const defaultWorkspaceFixture: Workspace = {
  id: 'mock-default',
  name: 'Mock Project',
  path: '/mock/workspace',
  kind: 'default',
  status: 'available',
  lastOpenedAt: '2026-07-18T00:00:00.000Z',
};

export const initialWorkspaceCatalogFixture: WorkspaceCatalog = {
  projects: [defaultWorkspaceFixture],
  activePath: '/mock/workspace',
};

export function createWorkspaceFixture(
  id: string,
  path: string,
  lastOpenedAt: string,
): Workspace {
  const name = path.split('/').pop() || 'Unnamed';
  return {
    id,
    name,
    path,
    kind: 'managed',
    status: 'available',
    lastOpenedAt,
  };
}
