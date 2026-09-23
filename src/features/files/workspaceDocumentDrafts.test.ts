import { describe, expect, it } from 'vitest';
import { cloneInitialFileTreeFixtures } from '../../mocks/fixtures/fileTreeFixtures';
import {
  collectFileTreeNodeIds,
  pruneWorkspaceDocumentDrafts,
  workspaceDocumentDraftKey,
  type WorkspaceDocumentDraft,
} from './workspaceDocumentDrafts';

const workspaceSnapshot = cloneInitialFileTreeFixtures()[0];

function draft(content: string): WorkspaceDocumentDraft {
  return { content, baseRevision: 1 };
}

describe('workspaceDocumentDrafts', () => {
  it('keys drafts by workspace and node identity', () => {
    expect(workspaceDocumentDraftKey('/mock/workspace', 'file-root-readme'))
      .toBe('/mock/workspace\u0000file-root-readme');
    expect(workspaceDocumentDraftKey('/mock/workspace', 'file-root-readme'))
      .not.toBe(workspaceDocumentDraftKey('/mock/other', 'file-root-readme'));
  });

  it('collects every descendant node id of a snapshot', () => {
    const nodeIds = new Set<string>();
    collectFileTreeNodeIds(workspaceSnapshot.root, nodeIds);

    expect(nodeIds.has(workspaceSnapshot.root.id)).toBe(true);
    expect(nodeIds.has('file-app-shell')).toBe(true);
    expect(nodeIds.has('file-config-agents')).toBe(true);
    // Nodes of a different workspace must never be collected.
    expect(nodeIds.has('file-posix-index')).toBe(false);
  });

  it('drops drafts whose node disappeared and keeps the surviving buffers', () => {
    const drafts = new Map<string, WorkspaceDocumentDraft>([
      [workspaceDocumentDraftKey('/mock/workspace', 'file-app-shell'), draft('kept')],
      [workspaceDocumentDraftKey('/mock/workspace', 'file-deleted'), draft('dropped')],
    ]);

    const pruned = pruneWorkspaceDocumentDrafts(drafts, workspaceSnapshot);

    expect([...pruned.entries()]).toEqual([
      [workspaceDocumentDraftKey('/mock/workspace', 'file-app-shell'), draft('kept')],
    ]);
    // The input map is never mutated in place.
    expect(drafts.size).toBe(2);
  });

  it('keeps the map identity when no draft needs pruning', () => {
    const drafts = new Map<string, WorkspaceDocumentDraft>([
      [workspaceDocumentDraftKey('/mock/workspace', 'file-app-shell'), draft('kept')],
      [workspaceDocumentDraftKey('/home/user/projects/posix-project', 'file-posix-index'), draft('other scope')],
    ]);

    expect(pruneWorkspaceDocumentDrafts(drafts, workspaceSnapshot)).toBe(drafts);
  });
});
