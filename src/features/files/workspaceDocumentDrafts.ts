import type { FileTreeNode, FileTreeSnapshot } from '../../domain/fileTree';

/**
 * An unsaved editor buffer for one file-tree node. Drafts are keyed by
 * workspace + node so they survive selection, refresh and rename.
 */
export interface WorkspaceDocumentDraft {
  content: string;
  baseRevision: number;
}

export function workspaceDocumentDraftKey(workspacePath: string, nodeId: string): string {
  return workspacePath + '\u0000' + nodeId;
}

/**
 * Drops drafts whose node no longer exists in the refreshed snapshot and keeps
 * the identity of the map when nothing changed, so React state stays stable.
 */
export function pruneWorkspaceDocumentDrafts(
  drafts: Map<string, WorkspaceDocumentDraft>,
  snapshot: FileTreeSnapshot,
): Map<string, WorkspaceDocumentDraft> {
  const nodeIds = new Set<string>();
  collectFileTreeNodeIds(snapshot.root, nodeIds);
  const prefix = snapshot.workspacePath + '\u0000';
  let next: Map<string, WorkspaceDocumentDraft> | null = null;
  for (const key of drafts.keys()) {
    if (!key.startsWith(prefix)) continue;
    const nodeId = key.slice(prefix.length);
    if (!nodeIds.has(nodeId)) {
      next ??= new Map(drafts);
      next.delete(key);
    }
  }
  return next ?? drafts;
}

export function collectFileTreeNodeIds(node: FileTreeNode, nodeIds: Set<string>): void {
  nodeIds.add(node.id);
  node.children.forEach((child) => collectFileTreeNodeIds(child, nodeIds));
}
