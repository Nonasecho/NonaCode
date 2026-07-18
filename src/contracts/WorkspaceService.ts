import type { WorkspaceCatalog } from '../domain/workspace';

export interface WorkspaceService {
  list(): Promise<WorkspaceCatalog>;
  add(path: string): Promise<WorkspaceCatalog>;
  remove(path: string): Promise<WorkspaceCatalog>;
  setActive(path: string): Promise<WorkspaceCatalog>;
  refresh(): Promise<WorkspaceCatalog>;
}
