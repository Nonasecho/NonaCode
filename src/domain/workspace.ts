export type WorkspaceKind = 'default' | 'managed' | 'history';
export type WorkspaceStatus = 'available' | 'missing';

export interface Workspace {
  id: string;
  name: string;
  path: string;
  kind: WorkspaceKind;
  status: WorkspaceStatus;
  lastOpenedAt: string | null;
}

export interface WorkspaceCatalog {
  projects: Workspace[];
  activePath: string;
}
