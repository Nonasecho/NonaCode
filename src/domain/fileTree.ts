export type FileTreePathSeparator = '/' | '\\';
export type FileTreeNodeKind = 'directory' | 'file';

export interface FileTreeCapabilities {
  source: 'mock-scenario' | 'filesystem';
  persistence: 'memory' | 'filesystem';
  content: 'deferred';
}

export const fileTreeTauriCapabilities: FileTreeCapabilities = {
  source: 'filesystem',
  persistence: 'filesystem',
  content: 'deferred',
};

export interface FileTreeNode {
  id: string;
  workspacePath: string;
  parentPath: string | null;
  path: string;
  name: string;
  kind: FileTreeNodeKind;
  modifiedAt: string;
  sizeBytes: number | null;
  children: FileTreeNode[];
}

export interface FileTreeSnapshot {
  workspacePath: string;
  separator: FileTreePathSeparator;
  revision: number;
  root: FileTreeNode;
}

export interface FileTreeScopeInput {
  workspacePath: string;
}

export interface CreateFileTreeNodeInput extends FileTreeScopeInput {
  parentPath: string;
  kind: FileTreeNodeKind;
  name: string;
}

export interface RenameFileTreeNodeInput extends FileTreeScopeInput {
  path: string;
  name: string;
}

export interface DeleteFileTreeNodeInput extends FileTreeScopeInput {
  path: string;
}

export interface FileTreeMutationResult extends FileTreeScopeInput {
  snapshot: FileTreeSnapshot;
  selectedPath: string;
}

export function fileTreeScopeInput(workspacePath: string): FileTreeScopeInput {
  return { workspacePath };
}

export function createFileTreeNodeInput(
  workspacePath: string,
  parentPath: string,
  kind: FileTreeNodeKind,
  name: string,
): CreateFileTreeNodeInput {
  return { workspacePath, parentPath, kind, name };
}

export function renameFileTreeNodeInput(
  workspacePath: string,
  path: string,
  name: string,
): RenameFileTreeNodeInput {
  return { workspacePath, path, name };
}

export function deleteFileTreeNodeInput(workspacePath: string, path: string): DeleteFileTreeNodeInput {
  return { workspacePath, path };
}

export function cloneFileTreeNode(node: FileTreeNode): FileTreeNode {
  return {
    ...node,
    children: node.children.map(cloneFileTreeNode),
  };
}

export function cloneFileTreeSnapshot(snapshot: FileTreeSnapshot): FileTreeSnapshot {
  return {
    ...snapshot,
    root: cloneFileTreeNode(snapshot.root),
  };
}

export function cloneFileTreeMutationResult(result: FileTreeMutationResult): FileTreeMutationResult {
  return {
    ...result,
    snapshot: cloneFileTreeSnapshot(result.snapshot),
  };
}

export function fileTreeNameValidationError(
  name: string,
  separator: FileTreePathSeparator,
): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'File name is required';
  if (trimmed === '.' || trimmed === '..') return 'File name cannot be a traversal segment';
  if (trimmed.includes('/') || trimmed.includes('\\')) return 'File name must be one path segment';
  if (separator === '\\' && /^[a-zA-Z]:/.test(trimmed)) return 'File name cannot be an absolute drive path';
  return null;
}

export function joinFileTreePath(
  parentPath: string,
  name: string,
  separator: FileTreePathSeparator,
): string {
  const error = fileTreeNameValidationError(name, separator);
  if (error) throw new Error(error);
  const canonicalName = name.trim();
  return parentPath.endsWith(separator)
    ? `${parentPath}${canonicalName}`
    : `${parentPath}${separator}${canonicalName}`;
}

/**
 * Resolve a workspace-relative path (e.g. a Git change path, normally
 * `/`-separated) onto the absolute file-tree path. Unlike `joinFileTreePath`
 * this accepts multi-segment relative paths and normalizes separators to the
 * file tree's platform separator, so a change like `src/main.rs` resolves to
 * `C:\project\src\main.rs`.
 */
export function resolveWorkspaceFilePath(
  workspacePath: string,
  relativePath: string,
  separator: FileTreePathSeparator,
): string {
  const root = workspacePath.trim().replace(/[/\\]+$/, '');
  const normalized = relativePath.trim().replace(/[/\\]/g, separator);
  if (!normalized) return root;
  return `${root}${separator}${normalized}`;
}

export function fileTreeBaseName(path: string, separator: FileTreePathSeparator): string {
  const withoutTrailing = trimTrailingSeparators(path, separator);
  const index = withoutTrailing.lastIndexOf(separator);
  return index < 0 ? withoutTrailing : withoutTrailing.slice(index + 1);
}

export function fileTreeParentPath(path: string, separator: FileTreePathSeparator): string | null {
  const withoutTrailing = trimTrailingSeparators(path, separator);
  if (separator === '\\' && /^[a-zA-Z]:\\$/.test(withoutTrailing)) return null;
  const index = withoutTrailing.lastIndexOf(separator);
  if (index < 0) return null;
  if (separator === '\\' && index === 2 && /^[a-zA-Z]:/.test(withoutTrailing)) {
    return withoutTrailing.slice(0, 3);
  }
  if (separator === '/' && index === 0) return '/';
  return withoutTrailing.slice(0, index);
}

export function fileTreeSiblingKey(name: string, separator: FileTreePathSeparator): string {
  return separator === '\\' ? name.toLowerCase() : name;
}

export function compareFileTreeNodes(
  left: FileTreeNode,
  right: FileTreeNode,
  separator: FileTreePathSeparator,
): number {
  if (left.kind !== right.kind) return left.kind === 'directory' ? -1 : 1;
  const leftName = fileTreeSiblingKey(left.name, separator);
  const rightName = fileTreeSiblingKey(right.name, separator);
  return compareStrings(leftName, rightName) || compareStrings(left.id, right.id);
}

export function sortFileTreeChildren(node: FileTreeNode, separator: FileTreePathSeparator): void {
  node.children.sort((left, right) => compareFileTreeNodes(left, right, separator));
}

export function findFileTreeNode(root: FileTreeNode, path: string): FileTreeNode | null {
  if (root.path === path) return root;
  for (const child of root.children) {
    const match = findFileTreeNode(child, path);
    if (match) return match;
  }
  return null;
}

export function findFileTreeParent(root: FileTreeNode, path: string): FileTreeNode | null {
  for (const child of root.children) {
    if (child.path === path) return root;
    const parent = findFileTreeParent(child, path);
    if (parent) return parent;
  }
  return null;
}

export function fileTreeSnapshotValidationError(
  snapshot: FileTreeSnapshot,
  expectedWorkspacePath: string = snapshot.workspacePath,
): string | null {
  if (!snapshot.workspacePath || snapshot.workspacePath !== expectedWorkspacePath) {
    return 'File tree workspace does not match the requested workspace';
  }
  if (!Number.isInteger(snapshot.revision) || snapshot.revision < 1) {
    return 'File tree revision must be a positive integer';
  }
  if (snapshot.root.workspacePath !== snapshot.workspacePath || snapshot.root.path !== snapshot.workspacePath) {
    return 'File tree root must match the workspace path';
  }
  if (snapshot.root.parentPath !== null || snapshot.root.kind !== 'directory' || snapshot.root.sizeBytes !== null) {
    return 'File tree root must be an immutable directory';
  }

  const ids = new Set<string>();
  const paths = new Set<string>();
  return validateNode(snapshot.root, null, snapshot, ids, paths);
}

function validateNode(
  node: FileTreeNode,
  parent: FileTreeNode | null,
  snapshot: FileTreeSnapshot,
  ids: Set<string>,
  paths: Set<string>,
): string | null {
  if (!node.id || ids.has(node.id)) return 'File tree node IDs must be unique and non-empty';
  ids.add(node.id);
  if (!node.path || paths.has(node.path)) return 'File tree node paths must be unique and non-empty';
  paths.add(node.path);
  if (node.workspacePath !== snapshot.workspacePath) return 'File tree node belongs to another workspace';
  if (!node.name.trim()) return 'File tree node name is required';
  if (node.name !== node.name.trim()) return 'File tree node name must be canonical';
  if (!node.modifiedAt) return 'File tree node modified time is required';

  if (parent) {
    const nameError = fileTreeNameValidationError(node.name, snapshot.separator);
    if (nameError) return nameError;
    if (node.parentPath !== parent.path) return 'File tree node parent path is invalid';
    if (node.path !== joinFileTreePath(parent.path, node.name, snapshot.separator)) {
      return 'File tree node path does not match its parent and name';
    }
  }

  if (node.kind === 'file') {
    if (node.children.length > 0) return 'File nodes cannot have children';
    if (!Number.isInteger(node.sizeBytes) || (node.sizeBytes ?? -1) < 0) {
      return 'File size must be a non-negative integer';
    }
    return null;
  }

  if (node.sizeBytes !== null) return 'Directory size must be null';
  const expected = [...node.children].sort((left, right) => (
    compareFileTreeNodes(left, right, snapshot.separator)
  ));
  if (expected.some((child, index) => child.id !== node.children[index]?.id)) {
    return 'Directory children must use deterministic directory-first ordering';
  }
  const siblingNames = new Set<string>();
  for (const child of node.children) {
    const key = fileTreeSiblingKey(child.name, snapshot.separator);
    if (siblingNames.has(key)) return 'Sibling names must be unique for the path style';
    siblingNames.add(key);
    const error = validateNode(child, node, snapshot, ids, paths);
    if (error) return error;
  }
  return null;
}

function trimTrailingSeparators(path: string, separator: FileTreePathSeparator): string {
  let end = path.length;
  while (end > 1 && path[end - 1] === separator) {
    if (separator === '\\' && end === 3 && /^[a-zA-Z]:\\$/.test(path.slice(0, end))) break;
    end -= 1;
  }
  return path.slice(0, end);
}

function compareStrings(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
