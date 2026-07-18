export interface WorkspaceProjectIpcDto {
  id: string;
  name: string;
  path: string;
  kind: string;
  status: string;
  lastOpenedAt: string | null;
}

export interface WorkspaceCatalogIpcDto {
  projects: WorkspaceProjectIpcDto[];
  activePath: string;
}

export interface WorkspacePathIpcArgs extends Record<string, unknown> {
  path: string;
}
