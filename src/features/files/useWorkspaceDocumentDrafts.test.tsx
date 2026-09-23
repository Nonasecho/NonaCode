import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { WorkspaceDocument } from '../../domain/workspaceDocument';
import { cloneInitialFileTreeFixtures } from '../../mocks/fixtures/fileTreeFixtures';
import { workspaceDocumentDraftKey } from './workspaceDocumentDrafts';
import { useWorkspaceDocumentDrafts } from './useWorkspaceDocumentDrafts';

const workspaceSnapshot = cloneInitialFileTreeFixtures()[0];
const workspacePath = workspaceSnapshot.workspacePath;
const otherWorkspacePath = '/home/user/projects/posix-project';
const key = workspaceDocumentDraftKey(workspacePath, 'file-app-shell');

/** Only `workspacePath`, `nodeId`, `content` and `revision` are read; the rest keeps the fixture coherent. */
function loadedDocument(overrides: Partial<WorkspaceDocument> = {}): WorkspaceDocument {
  const merged: WorkspaceDocument = {
    workspacePath,
    nodeId: 'file-app-shell',
    path: '',
    name: 'app-shell.ts',
    kind: 'code',
    mimeType: 'text/typescript',
    language: 'typescript',
    encoding: 'utf-8',
    editable: true,
    content: 'saved text',
    image: null,
    revision: 3,
    modifiedAt: '2026-07-18T00:00:00.000Z',
    sizeBytes: 10,
    ...overrides,
  };
  return { ...merged, path: `${merged.workspacePath}/${merged.nodeId}` };
}

describe('useWorkspaceDocumentDrafts', () => {
  it('keeps one buffer per workspace+node key, starting from the loaded revision', () => {
    const { result } = renderHook(() => useWorkspaceDocumentDrafts());
    expect(result.current.draftFor(key)).toBeNull();

    act(() => result.current.writeDraft(key, 'edited', 'saved text', 3));
    expect(result.current.draftFor(key)).toEqual({ content: 'edited', baseRevision: 3 });

    const otherKey = workspaceDocumentDraftKey(otherWorkspacePath, 'file-app-shell');
    act(() => result.current.writeDraft(otherKey, 'other scope', null, 1));
    expect(result.current.draftFor(key)).toEqual({ content: 'edited', baseRevision: 3 });
    expect(result.current.draftFor(otherKey)).toEqual({ content: 'other scope', baseRevision: 1 });
  });

  it('drops a buffer when the edit matches the saved text again', () => {
    const { result } = renderHook(() => useWorkspaceDocumentDrafts());

    act(() => result.current.writeDraft(key, 'edited', 'saved text', 3));
    act(() => result.current.writeDraft(key, 'saved text', 'saved text', 3));

    expect(result.current.draftFor(key)).toBeNull();
  });

  it('keeps the revision an existing buffer was edited against', () => {
    const { result } = renderHook(() => useWorkspaceDocumentDrafts());

    act(() => result.current.writeDraft(key, 'first edit', 'saved text', 3));
    // A later load of a newer revision must not re-base an edit that is still unsaved.
    act(() => result.current.writeDraft(key, 'second edit', 'saved text', 9));

    expect(result.current.draftFor(key)).toEqual({ content: 'second edit', baseRevision: 3 });
  });

  it('re-bases a buffer onto a freshly loaded revision and drops it once it matches', () => {
    const { result } = renderHook(() => useWorkspaceDocumentDrafts());

    act(() => result.current.writeDraft(key, 'edited', 'saved text', 3));
    act(() => result.current.reconcileLoadedDocument(loadedDocument({ revision: 5 })));
    expect(result.current.draftFor(key)).toEqual({ content: 'edited', baseRevision: 5 });

    act(() => result.current.reconcileLoadedDocument(
      loadedDocument({ content: 'edited', revision: 5 }),
    ));
    expect(result.current.draftFor(key)).toBeNull();
  });

  it('leaves buffers of other nodes and workspaces alone when reconciling', () => {
    const { result } = renderHook(() => useWorkspaceDocumentDrafts());
    const untouchedKey = workspaceDocumentDraftKey(workspacePath, 'file-src-main');
    const otherKey = workspaceDocumentDraftKey(otherWorkspacePath, 'file-posix-index');

    act(() => result.current.writeDraft(untouchedKey, 'untouched', 'saved text', 1));
    act(() => result.current.writeDraft(otherKey, 'other scope', 'saved text', 1));
    act(() => result.current.reconcileLoadedDocument(loadedDocument({ nodeId: 'file-root-readme' })));
    act(() => result.current.reconcileLoadedDocument(
      loadedDocument({ nodeId: 'file-root-readme', workspacePath: otherWorkspacePath }),
    ));

    expect(result.current.draftFor(untouchedKey)).toEqual({ content: 'untouched', baseRevision: 1 });
    expect(result.current.draftFor(otherKey)).toEqual({ content: 'other scope', baseRevision: 1 });
  });

  it('prunes only the buffers whose node left the snapshot', () => {
    const { result } = renderHook(() => useWorkspaceDocumentDrafts());
    const keptKey = workspaceDocumentDraftKey(workspacePath, 'file-app-shell');
    const deletedKey = workspaceDocumentDraftKey(workspacePath, 'file-deleted');
    const otherKey = workspaceDocumentDraftKey(otherWorkspacePath, 'file-posix-index');

    act(() => result.current.writeDraft(keptKey, 'kept', 'saved text', 1));
    act(() => result.current.writeDraft(deletedKey, 'dropped', 'saved text', 1));
    act(() => result.current.writeDraft(otherKey, 'other scope', 'saved text', 1));
    act(() => result.current.prune(workspaceSnapshot));

    expect(result.current.draftFor(keptKey)).toEqual({ content: 'kept', baseRevision: 1 });
    expect(result.current.draftFor(deletedKey)).toBeNull();
    expect(result.current.draftFor(otherKey)).toEqual({ content: 'other scope', baseRevision: 1 });
  });

  it('forgets a single buffer for an explicit revert or a completed save', () => {
    const { result } = renderHook(() => useWorkspaceDocumentDrafts());
    const untouchedKey = workspaceDocumentDraftKey(workspacePath, 'file-src-main');

    act(() => result.current.writeDraft(key, 'edited', 'saved text', 3));
    act(() => result.current.writeDraft(untouchedKey, 'untouched', 'saved text', 1));
    act(() => result.current.removeDraft(key));

    expect(result.current.draftFor(key)).toBeNull();
    expect(result.current.draftFor(untouchedKey)).toEqual({ content: 'untouched', baseRevision: 1 });

    // Removing a buffer that is already gone stays a no-op.
    act(() => result.current.removeDraft(key));
    expect(result.current.draftFor(untouchedKey)).toEqual({ content: 'untouched', baseRevision: 1 });
  });

  it('keeps the write commands identity-stable so callers can hold them across renders', () => {
    const { result } = renderHook(() => useWorkspaceDocumentDrafts());
    const first = result.current;

    act(() => result.current.writeDraft(key, 'edited', 'saved text', 3));

    // The four commands used inside caller callbacks never change identity; `draftFor` reads
    // the current map, so it is the one member that must be re-read every render.
    expect(result.current.prune).toBe(first.prune);
    expect(result.current.reconcileLoadedDocument).toBe(first.reconcileLoadedDocument);
    expect(result.current.writeDraft).toBe(first.writeDraft);
    expect(result.current.removeDraft).toBe(first.removeDraft);
    expect(result.current.draftFor).not.toBe(first.draftFor);
  });
});
