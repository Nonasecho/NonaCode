/**
 * 工作空间相关类型和服务契约
 */

export type WorkspaceKind = 'default' | 'managed' | 'history';
export type WorkspaceStatus = 'available' | 'missing';

/**
 * 工作空间实体
 */
export interface Workspace {
  id: string;
  name: string;
  path: string;
  kind: WorkspaceKind;
  status: WorkspaceStatus;
  lastOpenedAt: string | null;
}

/**
 * 工作空间目录（含活跃工作空间指针）
 */
export interface WorkspaceCatalog {
  projects: Workspace[];
  activePath: string;
}

/**
 * 工作空间服务契约
 */
export interface WorkspaceService {
  /**
   * 列出所有工作空间
   */
  list(): Promise<WorkspaceCatalog>;

  /**
   * 添加工作空间
   */
  add(path: string): Promise<WorkspaceCatalog>;

  /**
   * 移除工作空间（不删除磁盘文件）
   */
  remove(path: string): Promise<WorkspaceCatalog>;

  /**
   * 设置活跃工作空间
   */
  setActive(path: string): Promise<WorkspaceCatalog>;

  /**
   * 刷新工作空间状态（检查磁盘可用性）
   */
  refresh(): Promise<WorkspaceCatalog>;
}
