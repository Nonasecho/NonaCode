import { useCallback, useState } from 'react';

import type { FileTreeSnapshot } from '../../domain/fileTree';
import type { WorkspaceDocument } from '../../domain/workspaceDocument';
import {
  pruneWorkspaceDocumentDrafts,
  workspaceDocumentDraftKey,
  type WorkspaceDocumentDraft,
} from './workspaceDocumentDrafts';

/**
 * The unsaved editor buffers of the Files screen, lifted out of
 * `app/screens/useFilesScreenState` (item #8, small batch).
 *
 * The seam is real and was verified from the code rather than taken from the plan's
 * "six write sites" description: the draft map is read in exactly one place - the buffer
 * of the selected node - and written in five, and none of those writes reads or calls
 * another. Each write is a pure function of arguments its caller already holds (a tree
 * snapshot, a freshly loaded document, or a key plus the saved text and revision), so this
 * module needs no parent handle injected at all. That is what keeps every caller
 * dependency array byte-identical to what it was before the split: the commands below are
 * all created with an empty dependency array, so their identity never changes for the
 * lifetime of the hook, and a caller may hold one across renders.
 *
 * What stays with the parent is everything that spans the drafts and the rest of the
 * screen: `selectedDocumentDraftKey` (which needs the workspace and the selected tree
 * node), the projection that mixes a buffer with the loaded document, and `reset`, which
 * deliberately does NOT clear drafts - they are keyed by workspace + node precisely so
 * they survive navigation, selection changes and workspace switches, and only the two
 * functions that know better (`prune`, `removeDraft`) drop one.
 */
export interface WorkspaceDocumentDraftsHandle {
  /** The buffer for one workspace+node key, or null when that node has no unsaved edit. */
  draftFor: (key: string) => WorkspaceDocumentDraft | null;
  /** Drops buffers whose node no longer exists in a refreshed tree snapshot. */
  prune: (snapshot: FileTreeSnapshot) => void;
  /** Re-bases the buffer of a freshly loaded document, or drops it when it now matches. */
  reconcileLoadedDocument: (document: WorkspaceDocument) => void;
  /** Records an edit, or drops the buffer when the edit matches the saved text again. */
  writeDraft: (
    key: string,
    content: string,
    savedContent: string | null,
    savedRevision: number,
  ) => void;
  /** Forgets one buffer, after an explicit revert or a completed save. */
  removeDraft: (key: string) => void;
}

export function useWorkspaceDocumentDrafts(): WorkspaceDocumentDraftsHandle {
  const [drafts, setDrafts] = useState(() => new Map<string, WorkspaceDocumentDraft>());

  const draftFor = useCallback((key: string) => drafts.get(key) ?? null, [drafts]);

  const prune = useCallback((snapshot: FileTreeSnapshot) => {
    setDrafts((current) => pruneWorkspaceDocumentDrafts(current, snapshot));
  }, []);

  const reconcileLoadedDocument = useCallback((document: WorkspaceDocument) => {
    const key = workspaceDocumentDraftKey(document.workspacePath, document.nodeId);
    setDrafts((current) => {
      const draft = current.get(key);
      if (!draft) return current;
      const next = new Map(current);
      if (draft.content === document.content) {
        next.delete(key);
      } else if (draft.baseRevision !== document.revision) {
        next.set(key, { ...draft, baseRevision: document.revision });
      }
      return next;
    });
  }, []);

  const writeDraft = useCallback((
    key: string,
    content: string,
    savedContent: string | null,
    savedRevision: number,
  ) => {
    setDrafts((current) => {
      const next = new Map(current);
      if (content === savedContent) {
        next.delete(key);
      } else {
        next.set(key, {
          content,
          // An existing buffer keeps the revision it was edited against; a new one starts
          // from the revision the caller just loaded.
          baseRevision: current.get(key)?.baseRevision ?? savedRevision,
        });
      }
      return next;
    });
  }, []);

  const removeDraft = useCallback((key: string) => {
    setDrafts((current) => {
      if (!current.has(key)) return current;
      const next = new Map(current);
      next.delete(key);
      return next;
    });
  }, []);

  return { draftFor, prune, reconcileLoadedDocument, writeDraft, removeDraft };
}
