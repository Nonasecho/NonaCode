import type { Workspace, WorkspaceCatalog } from '../../domain/workspace';

/**
 * Default workspace fixture — the managed root project.
 */
export const defaultWorkspaceFixture: Workspace = {
  id: 'mock-default',
  name: 'Mock Project',
  path: '/mock/workspace',
  kind: 'default',
  status: 'available',
  lastOpenedAt: '2026-07-18T00:00:00.000Z',
};

/**
 * Managed workspace with a POSIX path.
 */
export const managedPosixWorkspaceFixture: Workspace = {
  id: 'mock-managed-posix',
  name: 'posix-project',
  path: '/home/user/projects/posix-project',
  kind: 'managed',
  status: 'available',
  lastOpenedAt: '2026-07-18T00:00:00.000Z',
};

/**
 * Managed workspace with a Windows drive path.
 */
export const managedWindowsWorkspaceFixture: Workspace = {
  id: 'mock-managed-windows',
  name: 'WindowsProject',
  path: 'D:\\code\\WindowsProject',
  kind: 'managed',
  status: 'available',
  lastOpenedAt: '2026-07-18T00:00:00.000Z',
};

/**
 * History workspace — opened from a past session, no longer active.
 */
export const historyWorkspaceFixture: Workspace = {
  id: 'mock-history',
  name: 'legacy-project',
  path: '/home/user/projects/legacy-project',
  kind: 'history',
  status: 'available',
  lastOpenedAt: '2026-07-17T12:00:00.000Z',
};

/**
 * Missing workspace — directory no longer exists on disk.
 */
export const missingWorkspaceFixture: Workspace = {
  id: 'mock-missing',
  name: 'deleted-project',
  path: '/home/user/projects/deleted-project',
  kind: 'managed',
  status: 'missing',
  lastOpenedAt: '2026-07-16T08:00:00.000Z',
};

/**
 * Initial catalog fixture for MockWorkspaceService.
 * Contains default + managed (POSIX + Windows) + history + missing.
 */
export const initialWorkspaceCatalogFixture: WorkspaceCatalog = {
  projects: [
    defaultWorkspaceFixture,
    managedPosixWorkspaceFixture,
    managedWindowsWorkspaceFixture,
    historyWorkspaceFixture,
    missingWorkspaceFixture,
  ],
  activePath: '/mock/workspace',
};

/**
 * Extract the final segment of a filesystem path as the workspace name,
 * handling both POSIX (`/`) and Windows (`\`) path separators.
 */
export function createWorkspaceFixture(
  id: string,
  path: string,
  lastOpenedAt: string,
): Workspace {
  const segments = path.split(/[\\/]/);
  const name = segments[segments.length - 1] || 'Unnamed';
  return {
    id,
    name,
    path,
    kind: 'managed',
    status: 'available',
    lastOpenedAt,
  };
}
