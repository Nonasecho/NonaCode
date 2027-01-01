import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { createFileTreeNodeInput, deleteFileTreeNodeInput, findFileTreeNode, renameFileTreeNodeInput, resolveWorkspaceFilePath, type FileTreeMutationResult, type FileTreeNode, type FileTreeNodeKind, type FileTreeSnapshot } from '../../domain/fileTree';
import { type Workspace } from '../../domain/workspace';
import { saveWorkspaceDocumentInput, workspaceDocumentScopeInput, type WorkspaceDocument } from '../../domain/workspaceDocument';
import { FileTreeController } from '../../features/files/FileTreeController';
import { WorkspaceDocumentController } from '../../features/files/WorkspaceDocumentController';
import { useWorkspaceDocumentDrafts } from '../../features/files/useWorkspaceDocumentDrafts';
import { workspaceDocumentDraftKey } from '../../features/files/workspaceDocumentDrafts';
import { WorkspaceFilesView, type FileTreeMutationAction } from '../../features/files/WorkspaceFilesView';
import type { Translate } from '../../i18n';
import type { AppServices } from '../createAppServices';

/**
 * State for the Files screen, lifted out of `AppShell`.
 *
 * The shell keeps calling this hook (rather than rendering a screen component that
 * owns its own state) for two reasons that the review's #1 has to respect:
 *
 * 1. the file tree, the open document and its unsaved draft must survive a switch to
 *    another view — `WorkspaceFilesView` is unmounted on every navigation, so state
 *    that lives in that subtree would be thrown away on the way out;
 * 2. the Git screen hands a path over to Files (`revealPath`), which needs a handle
 *    the shell can call, and a child component cannot be called from above.
 *
 * Everything the shell needs is therefore returned as data and callbacks: `viewProps`
 * is typed from the view's own props so the two cannot drift apart.
 */
export interface FilesScreenStateInput {
  services: AppServices;
  t: Translate;
  /** Whether the Files view is the active view; drives the initial tree load. */
  active: boolean;
  activeWorkspace: Workspace | null;
  /** Shared with the shell: navigation reads the same ref when it needs a path. */
  activeWorkspacePathRef: { current: string | null };
  /** Quotes the selected workspace-relative file/folder path into the chat composer. */
  onSendToChat?: (relativePath: string) => void;
}

export interface FilesScreenState {
  viewProps: ComponentProps<typeof WorkspaceFilesView>;
  /** The file-tree error the shell surfaces in its global notification. */
  error: string | null;
  documentSaving: boolean;
  dismissError: () => void;
  /** Resolves a workspace-relative path and selects it; false when it cannot. */
  revealPath: (relativePath: string) => boolean;
  /** Clears every projection; called when the active workspace changes. */
  reset: (nextActive: Workspace | null) => void;
  /** Refreshes the file tree when the Files inspector is currently open. */
  notifyExternalChange: () => void;
}

export function useFilesScreenState({
  services,
  t,
  active,
  activeWorkspace,
  activeWorkspacePathRef,
  onSendToChat,
}: FilesScreenStateInput): FilesScreenState {
  const [fileTreeSnapshot, setFileTreeSnapshot] = useState<FileTreeSnapshot | null>(null);
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [fileTreeLoading, setFileTreeLoading] = useState(false);
  const [fileTreeMutation, setFileTreeMutation] = useState<FileTreeMutationAction | null>(null);
  const [fileTreeError, setFileTreeError] = useState<string | null>(null);
  const [workspaceDocument, setWorkspaceDocument] = useState<WorkspaceDocument | null>(null);
  // Unsaved editor buffers live in their own hook; see useWorkspaceDocumentDrafts for why the
  // seam falls there and why `reset` below must not clear them.
  const {
    draftFor,
    prune: pruneDrafts,
    reconcileLoadedDocument,
    writeDraft,
    removeDraft,
  } = useWorkspaceDocumentDrafts();
  const [workspaceDocumentLoading, setWorkspaceDocumentLoading] = useState(false);
  const [workspaceDocumentSaving, setWorkspaceDocumentSaving] = useState(false);
  const [workspaceDocumentLoadError, setWorkspaceDocumentLoadError] = useState<string | null>(null);
  const [workspaceDocumentSaveError, setWorkspaceDocumentSaveError] = useState<string | null>(null);
  const selectedFilePathRef = useRef<string | null>(null);
  const fileTreeMutationTokenRef = useRef<symbol | null>(null);
  const workspaceDocumentSaveTokenRef = useRef<symbol | null>(null);
  const isMountedRef = useRef(true);
  const fileTreeController = useMemo(() => new FileTreeController(services.fileTree), [services.fileTree]);
  const fileTreeCapabilities = useMemo(() => fileTreeController.getCapabilities(), [fileTreeController]);
  const workspaceDocumentController = useMemo(
    () => new WorkspaceDocumentController(services.workspaceDocument),
    [services.workspaceDocument],
  );
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      fileTreeController.setActiveWorkspacePath(null);
      workspaceDocumentController.setActiveSelection(null, null);
    };
  }, [fileTreeController, workspaceDocumentController]);
  const selectedFileNode = useMemo(
    () => fileTreeSnapshot && selectedFilePath
      ? findFileTreeNode(fileTreeSnapshot.root, selectedFilePath)
      : null,
    [fileTreeSnapshot, selectedFilePath],
  );
  const selectedDocumentDraftKey = activeWorkspace && selectedFileNode?.kind === 'file'
    ? workspaceDocumentDraftKey(activeWorkspace.path, selectedFileNode.id)
    : null;
  const selectedDocumentDraft = selectedDocumentDraftKey
    ? draftFor(selectedDocumentDraftKey)
    : null;
  const visibleWorkspaceDocumentDraft = workspaceDocument?.editable
    ? selectedDocumentDraft?.content ?? workspaceDocument.content
    : null;
  const applyFileTreeMutationResult = useCallback((result: FileTreeMutationResult) => {
    selectedFilePathRef.current = result.selectedPath;
    setFileTreeSnapshot(result.snapshot);
    setSelectedFilePath(result.selectedPath);
    setFileTreeError(null);
    pruneDrafts(result.snapshot);
  }, []);

  const loadFileTree = useCallback(async (workspacePath: string, refresh = false) => {
    let completedCurrentRequest = false;
    setFileTreeLoading(true);
    setFileTreeError(null);
    try {
      const snapshot = refresh
        ? await fileTreeController.refresh({ workspacePath })
        : await fileTreeController.load({ workspacePath });
      if (snapshot === null || !isMountedRef.current) return;
      completedCurrentRequest = true;
      const currentSelection = selectedFilePathRef.current;
      const nextSelection = currentSelection && findFileTreeNode(snapshot.root, currentSelection)
        ? currentSelection
        : snapshot.root.path;
      selectedFilePathRef.current = nextSelection;
      setFileTreeSnapshot(snapshot);
      setSelectedFilePath(nextSelection);
      setFileTreeError(null);
      pruneDrafts(snapshot);
    } catch (cause) {
      if (!isMountedRef.current) return;
      completedCurrentRequest = true;
      if (fileTreeController.getActiveWorkspacePath() === workspacePath) {
        setFileTreeError(t('shell.error.fileTreeLoad'));
      }
    } finally {
      if (isMountedRef.current && completedCurrentRequest && fileTreeController.getActiveWorkspacePath() === workspacePath) {
        setFileTreeLoading(false);
      }
    }
  }, [fileTreeController, t]);

  useEffect(() => {
    if (!active) return;
    if (!activeWorkspace || activeWorkspace.status !== 'available') {
      fileTreeController.setActiveWorkspacePath(null);
      selectedFilePathRef.current = null;
      setFileTreeSnapshot(null);
      setSelectedFilePath(null);
      setFileTreeLoading(false);
      setFileTreeError(null);
      return;
    }
    fileTreeController.setActiveWorkspacePath(activeWorkspace.path);
    void loadFileTree(activeWorkspace.path);
  }, [active, activeWorkspace, fileTreeController, loadFileTree]);
  const loadWorkspaceDocument = useCallback(async (
    workspacePath: string,
    nodeId: string,
    path: string,
  ) => {
    let completedCurrentRequest = false;
    setWorkspaceDocument(null);
    setWorkspaceDocumentLoading(true);
    setWorkspaceDocumentLoadError(null);
    setWorkspaceDocumentSaveError(null);
    try {
      const document = await workspaceDocumentController.load(
        workspaceDocumentScopeInput(workspacePath, nodeId, path),
      );
      if (document === null || !isMountedRef.current) return;
      completedCurrentRequest = true;
      setWorkspaceDocument(document);
      reconcileLoadedDocument(document);
    } catch (cause) {
      if (!isMountedRef.current) return;
      completedCurrentRequest = true;
      if (workspaceDocumentController.isActiveSelection(workspacePath, nodeId, path)) {
        setWorkspaceDocumentLoadError(t('shell.error.documentLoad'));
      }
    } finally {
      if (
        isMountedRef.current
        && completedCurrentRequest
        && workspaceDocumentController.isActiveSelection(workspacePath, nodeId, path)
      ) {
        setWorkspaceDocumentLoading(false);
      }
    }
  }, [t, workspaceDocumentController]);

  useEffect(() => {
    if (!active) return;
    const workspacePath = activeWorkspace?.status === 'available' ? activeWorkspace.path : null;
    if (!workspacePath || selectedFileNode?.kind !== 'file') {
      workspaceDocumentController.setActiveSelection(workspacePath, null);
      workspaceDocumentSaveTokenRef.current = null;
      setWorkspaceDocument(null);
      setWorkspaceDocumentLoading(false);
      setWorkspaceDocumentSaving(false);
      setWorkspaceDocumentLoadError(null);
      setWorkspaceDocumentSaveError(null);
      return;
    }

    workspaceDocumentController.setActiveSelection(workspacePath, {
      nodeId: selectedFileNode.id,
      path: selectedFileNode.path,
    });
    workspaceDocumentSaveTokenRef.current = null;
    setWorkspaceDocumentSaving(false);
    void loadWorkspaceDocument(workspacePath, selectedFileNode.id, selectedFileNode.path);
  }, [
    active,
    activeWorkspace?.path,
    activeWorkspace?.status,
    loadWorkspaceDocument,
    selectedFileNode?.id,
    selectedFileNode?.kind,
    selectedFileNode?.path,
    workspaceDocumentController,
  ]);

  const retryWorkspaceDocument = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    if (!workspacePath || selectedFileNode?.kind !== 'file') return;
    workspaceDocumentController.setActiveSelection(workspacePath, {
      nodeId: selectedFileNode.id,
      path: selectedFileNode.path,
    });
    void loadWorkspaceDocument(workspacePath, selectedFileNode.id, selectedFileNode.path);
  }, [loadWorkspaceDocument, selectedFileNode, workspaceDocumentController]);

  const updateWorkspaceDocumentDraft = useCallback((content: string) => {
    if (!workspaceDocument?.editable || !selectedDocumentDraftKey) return;
    setWorkspaceDocumentSaveError(null);
    writeDraft(
      selectedDocumentDraftKey,
      content,
      workspaceDocument.content,
      workspaceDocument.revision,
    );
  }, [selectedDocumentDraftKey, workspaceDocument]);

  const revertWorkspaceDocument = useCallback(() => {
    if (!selectedDocumentDraftKey) return;
    removeDraft(selectedDocumentDraftKey);
    setWorkspaceDocumentSaveError(null);
  }, [selectedDocumentDraftKey]);

  const saveWorkspaceDocument = useCallback(async () => {
    if (
      !workspaceDocument?.editable
      || !selectedDocumentDraftKey
      || !selectedDocumentDraft
      || selectedDocumentDraft.content === workspaceDocument.content
      || workspaceDocumentSaveTokenRef.current
    ) {
      return;
    }
    const token = Symbol('workspace-document-save');
    workspaceDocumentSaveTokenRef.current = token;
    setWorkspaceDocumentSaving(true);
    setWorkspaceDocumentSaveError(null);
    try {
      const result = await workspaceDocumentController.save(saveWorkspaceDocumentInput(
        workspaceDocument.workspacePath,
        workspaceDocument.nodeId,
        workspaceDocument.path,
        selectedDocumentDraft.baseRevision,
        selectedDocumentDraft.content,
      ));
      if (result === null) return;
      setWorkspaceDocument(result.document);
      setFileTreeSnapshot(result.snapshot);
      selectedFilePathRef.current = result.document.path;
      setSelectedFilePath(result.document.path);
      removeDraft(selectedDocumentDraftKey);
      setWorkspaceDocumentLoadError(null);
      setWorkspaceDocumentSaveError(null);
    } catch (cause) {
      if (workspaceDocumentController.isActiveSelection(
        workspaceDocument.workspacePath,
        workspaceDocument.nodeId,
        workspaceDocument.path,
      )) {
        setWorkspaceDocumentSaveError(t('shell.error.documentSave'));
      }
    } finally {
      if (workspaceDocumentSaveTokenRef.current === token) {
        workspaceDocumentSaveTokenRef.current = null;
        setWorkspaceDocumentSaving(false);
      }
    }
  }, [
    selectedDocumentDraft,
    selectedDocumentDraftKey,
    t,
    workspaceDocument,
    workspaceDocumentController,
  ]);

  const selectFilePath = useCallback((path: string) => {
    if (
      workspaceDocumentSaveTokenRef.current
      || !fileTreeSnapshot
      || !findFileTreeNode(fileTreeSnapshot.root, path)
    ) return;
    selectedFilePathRef.current = path;
    setSelectedFilePath(path);
  }, [fileTreeSnapshot]);

  const runFileTreeMutation = useCallback(async (
    action: FileTreeMutationAction,
    workspacePath: string,
    operation: () => Promise<FileTreeMutationResult | null>,
  ): Promise<boolean> => {
    if (
      fileTreeMutationTokenRef.current ||
      workspaceDocumentSaveTokenRef.current ||
      fileTreeController.getActiveWorkspacePath() !== workspacePath
    ) {
      return false;
    }
    const token = Symbol(action);
    fileTreeMutationTokenRef.current = token;
    setFileTreeMutation(action);
    setFileTreeError(null);
    try {
      const result = await operation();
      if (result === null) return false;
      applyFileTreeMutationResult(result);
      return true;
    } catch (cause) {
      if (fileTreeController.getActiveWorkspacePath() === workspacePath) {
        setFileTreeError(t('shell.error.fileTreeMutation'));
      }
      return false;
    } finally {
      if (fileTreeMutationTokenRef.current === token) {
        fileTreeMutationTokenRef.current = null;
        setFileTreeMutation(null);
      }
    }
  }, [applyFileTreeMutationResult, fileTreeController, t]);

  const createFileTreeNode = useCallback((
    parentPath: string,
    kind: FileTreeNodeKind,
    name: string,
  ): Promise<boolean> => {
    const workspacePath = activeWorkspacePathRef.current;
    if (!workspacePath) return Promise.resolve(false);
    return runFileTreeMutation(
      'create',
      workspacePath,
      () => fileTreeController.create(createFileTreeNodeInput(workspacePath, parentPath, kind, name)),
    );
  }, [fileTreeController, runFileTreeMutation]);

  const renameFileTreeNode = useCallback((path: string, name: string): Promise<boolean> => {
    const workspacePath = activeWorkspacePathRef.current;
    if (!workspacePath) return Promise.resolve(false);
    return runFileTreeMutation(
      'rename',
      workspacePath,
      () => fileTreeController.rename(renameFileTreeNodeInput(workspacePath, path, name)),
    );
  }, [fileTreeController, runFileTreeMutation]);

  const deleteFileTreeNode = useCallback(async (node: FileTreeNode): Promise<boolean> => {
    const workspacePath = activeWorkspacePathRef.current;
    if (
      !workspacePath ||
      node.workspacePath !== workspacePath ||
      fileTreeMutationTokenRef.current ||
      workspaceDocumentSaveTokenRef.current ||
      fileTreeController.getActiveWorkspacePath() !== workspacePath
    ) {
      return false;
    }

    const token = Symbol('delete');
    fileTreeMutationTokenRef.current = token;
    setFileTreeMutation('delete');
    setFileTreeError(null);
    try {
      const confirmed = await services.platform.confirm.confirm(
        t('shell.confirm.deleteNode', { name: node.name }),
      );
      if (!confirmed) return false;
      const result = await fileTreeController.delete(deleteFileTreeNodeInput(workspacePath, node.path));
      if (result === null) return false;
      applyFileTreeMutationResult(result);
      return true;
    } catch (cause) {
      if (fileTreeController.getActiveWorkspacePath() === workspacePath) {
        setFileTreeError(t('shell.error.fileTreeMutation'));
      }
      return false;
    } finally {
      if (fileTreeMutationTokenRef.current === token) {
        fileTreeMutationTokenRef.current = null;
        setFileTreeMutation(null);
      }
    }
  }, [applyFileTreeMutationResult, fileTreeController, services.platform.confirm, t]);


  const revealPath = useCallback((relativePath: string) => {
    if (!activeWorkspace || activeWorkspace.status !== 'available') return false;
    const separator = fileTreeSnapshot?.separator ?? (activeWorkspace.path.includes('\\') ? '\\' : '/');
    const fullPath = resolveWorkspaceFilePath(activeWorkspace.path, relativePath, separator);
    // Set the selection before the Files view loads so `loadFileTree` preserves
    // it once the tree arrives; if the tree is already loaded, select directly.
    selectedFilePathRef.current = fullPath;
    setSelectedFilePath(fullPath);
    return true;
  }, [activeWorkspace, fileTreeSnapshot?.separator]);

  const dismissError = useCallback(() => {
    setFileTreeError(null);
  }, []);

  const reset = useCallback((nextActive: Workspace | null) => {
    fileTreeController.setActiveWorkspacePath(nextActive?.status === 'available' ? nextActive.path : null);
    workspaceDocumentController.setActiveSelection(nextActive?.status === 'available' ? nextActive.path : null, null);
    selectedFilePathRef.current = null;
    fileTreeMutationTokenRef.current = null;
    workspaceDocumentSaveTokenRef.current = null;
    setFileTreeSnapshot(null);
    setSelectedFilePath(null);
    setFileTreeLoading(false);
    setFileTreeMutation(null);
    setFileTreeError(null);
    setWorkspaceDocument(null);
    setWorkspaceDocumentLoading(false);
    setWorkspaceDocumentSaving(false);
    setWorkspaceDocumentLoadError(null);
    setWorkspaceDocumentSaveError(null);
  }, [fileTreeController, workspaceDocumentController]);

  const notifyExternalChange = useCallback(() => {
    if (
      !active
      || fileTreeMutationTokenRef.current
      || workspaceDocumentSaveTokenRef.current
    ) {
      return;
    }
    const workspacePath = activeWorkspacePathRef.current;
    if (!workspacePath) return;
    void loadFileTree(workspacePath, true);
  }, [active, activeWorkspacePathRef, loadFileTree]);

  const viewProps: ComponentProps<typeof WorkspaceFilesView> = {
    state: {
      workspace: activeWorkspace,
      snapshot: fileTreeSnapshot,
      capabilities: fileTreeCapabilities,
      selectedPath: selectedFilePath,
      loading: fileTreeLoading,
      mutation: fileTreeMutation,
      error: fileTreeError,
      document: workspaceDocument,
      documentDraft: visibleWorkspaceDocumentDraft,
      documentLoading: workspaceDocumentLoading,
      documentSaving: workspaceDocumentSaving,
      documentLoadError: workspaceDocumentLoadError,
      documentSaveError: workspaceDocumentSaveError,
    },
    actions: {
      onRefresh: () => {
        if (activeWorkspace) void loadFileTree(activeWorkspace.path, true);
      },
      onRetry: () => {
        if (activeWorkspace) void loadFileTree(activeWorkspace.path);
      },
      onSelect: selectFilePath,
      onCreate: createFileTreeNode,
      onRename: renameFileTreeNode,
      onDelete: deleteFileTreeNode,
      onDocumentRetry: retryWorkspaceDocument,
      onDocumentDraftChange: updateWorkspaceDocumentDraft,
      onDocumentSave: () => void saveWorkspaceDocument(),
      onDocumentRevert: revertWorkspaceDocument,
      onSendToChat,
    },
  };

  return {
    viewProps,
    error: fileTreeError,
    documentSaving: workspaceDocumentSaving,
    dismissError,
    revealPath,
    reset,
    notifyExternalChange,
  };
}