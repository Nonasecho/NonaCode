import { useCallback, useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';
import type { Workspace, WorkspaceCatalog } from '../../domain/workspace';
import type { Translate } from '../../i18n';
import type { AppServices } from '../createAppServices';

/**
 * The workspace catalog lifecycle: one applier, the initial load, and the four mutations.
 *
 * The cluster the plan calls W is the only one where "cohesive" means a real call graph rather
 * than a shared handle: `applyWorkspaceCatalog` is the hub every mutator funnels into, and the
 * four mutators are four spellings of one protocol - take the in-flight slot, bump the request
 * epoch, mark the mutation, clear the error, run the service call, apply the catalog if the
 * epoch still holds, release the slot. That protocol is what this module owns, which is why the
 * mutators belong together and why `workspaceOperationRef` moves here rather than being
 * injected: these four callbacks are its only readers and writers in the whole shell.
 *
 * The seam is drawn by read order, not by taste. The four state slots - the catalog, the loading
 * flag, the mutation marker and the error - stay in the shell, because the shell reads them
 * before this hook could be called (`activeWorkspace` is derived from the catalog at the top of
 * the component, and `workspaceInteractionDisabled` / `pipelineCreationDisabled` are computed
 * before the screen hooks exist) and because the sidebar and the workbench render them. So the
 * shell keeps the state and injects the setters; this module owns only the transitions.
 *
 * Three behaviours that were implicit in the shell and are now the module's contract:
 *
 * 1. The epoch is a supersede token, and the `finally` block is part of it. A request applies
 *    its catalog, reports its error and clears the mutation marker only while its own epoch is
 *    still current, so a slow response can neither overwrite a newer one's outcome nor clear a
 *    newer request's in-flight marker. The initial load shares that epoch space with the
 *    mutations, which is what keeps it from clobbering a catalog an add or refresh already
 *    applied. `catalogRequestEpoch` is injected because pipeline creation (cluster P) bumps the
 *    same counter to supersede an in-flight catalog read.
 * 2. `applyWorkspaceCatalog` returns whether it applied anything, and `selectWorkspace`
 *    propagates that boolean. It is behaviour rather than a convenience: the pending-conversation
 *    flow (cluster C) rolls its pending path back when a selection reports false.
 * 3. The in-flight guard is the same three-part test in all four mutators, and it includes
 *    `pipelineScreen.creation.ref`: a workspace mutation must not start while a pipeline
 *    creation is between its own `begin` and `end`, because both flows own the same catalog.
 *
 * The W <-> C edge is `pendingConversationSubmissionsRef`, and it is injected rather than owned.
 * Applying a catalog has to drop in-flight first-message submissions - one started against the
 * previous workspace must not resolve into the new one - while `submitPendingConversation` needs
 * the ref to de-duplicate concurrent sends. Neither side can take it private: here it would have
 * to be handed back out through the return shape, and there it would be unreachable from the
 * applier. This follows the repo's existing "the shell holds the ref, the hook receives it"
 * shape; when C is extracted, the shell injects this same ref into both modules.
 *
 * The initial load effect lives here because it is the applier's only caller outside the
 * mutators and it owns the same epoch space and the same loading flag. The effect that mirrors
 * the derived `activeWorkspace` path into `activeWorkspacePathRef` deliberately does not: the
 * plan records it as possibly redundant with the write inside the applier, that redundancy is
 * unverified, and removing it would be a behaviour change - so it stays in the shell untouched.
 */
export interface WorkspaceCatalogStateInput {
  services: AppServices;
  t: Translate;
  /** The applied catalog, read for `activePath`; the shell owns the state and its setter. */
  workspaceCatalog: WorkspaceCatalog | null;
  setWorkspaceCatalog: (catalog: WorkspaceCatalog) => void;
  workspaceLoading: boolean;
  setWorkspaceLoading: (loading: boolean) => void;
  /** The shell-local mutation marker and error slot, both surfaced by the sidebar. */
  setWorkspaceMutation: (mutation: string | null) => void;
  setWorkspaceError: (message: string | null) => void;
  /** The chat error slot, cleared when a new catalog makes the old failure irrelevant. */
  setChatStreamingError: (message: string | null) => void;
  /** W <-> P: pipeline creation bumps this to supersede an in-flight catalog read. */
  catalogRequestEpoch: MutableRefObject<number>;
  /** W <-> C: see the module note - injected, because neither cluster can own it privately. */
  pendingConversationSubmissionsRef: MutableRefObject<Map<string, symbol>>;
  activeWorkspacePathRef: MutableRefObject<string | null>;
  activeConversationIdRef: MutableRefObject<string | null>;
  pendingNewConversationPathRef: MutableRefObject<string | null>;
  setPendingNewConversationPath: (path: string | null) => void;
  /** Whether this build has a chat runtime; it decides what a new catalog means for chat. */
  chatRuntimeAvailable: boolean;
  /** The screen handles whose workspace-switch projection this module drives. */
  stageScreen?: { rebind: (nextWorkspacePath: string | null) => void };
  executionScreen?: { rebind: (nextWorkspacePath: string | null) => void };
  chatRuntime: {
    resetForWorkspace: (workspacePath: string | null, runtimeAvailable: boolean) => void;
  };
  chatContextScreen: {
    reset: () => void;
    setScope: (workspacePath: string | null, conversationId: string | null) => void;
  };
  filesScreen: { reset: (nextActive: Workspace | null) => void };
  gitScreen: { reset: (nextActive: Workspace | null) => void };
  pipelineScreen?: {
    reset: (nextActive: Workspace | null) => void;
    /** The pipeline creation window the mutation guard has to respect. */
    creation: { ref: MutableRefObject<boolean> };
  };
  conversationCatalog: {
    resetForWorkspace: (workspacePath: string | null, runtimeAvailable: boolean) => void;
  };
}

export interface WorkspaceCatalogState {
  /**
   * Adopts a catalog read, refusing it when a newer request has superseded it. The boolean is
   * the caller's answer to "did this still count" and is consumed by `selectWorkspace`.
   */
  applyWorkspaceCatalog: (catalog: WorkspaceCatalog, epoch: number) => boolean;
  addWorkspace: () => Promise<void>;
  refreshWorkspaces: () => Promise<void>;
  selectWorkspace: (workspace: Workspace) => Promise<boolean>;
  removeWorkspace: (workspace: Workspace) => Promise<void>;
}

export function useWorkspaceCatalogState({
  services,
  t,
  workspaceCatalog,
  setWorkspaceCatalog,
  workspaceLoading,
  setWorkspaceLoading,
  setWorkspaceMutation,
  setWorkspaceError,
  setChatStreamingError,
  catalogRequestEpoch,
  pendingConversationSubmissionsRef,
  activeWorkspacePathRef,
  activeConversationIdRef,
  pendingNewConversationPathRef,
  setPendingNewConversationPath,
  chatRuntimeAvailable,
  stageScreen,
  executionScreen,
  chatRuntime,
  chatContextScreen,
  filesScreen,
  gitScreen,
  pipelineScreen,
  conversationCatalog,
}: WorkspaceCatalogStateInput): WorkspaceCatalogState {
  // The in-flight slot of the mutation protocol. Only the four mutators below touch it, so it
  // is the one piece of W's state that genuinely belongs to this module.
  const workspaceOperationRef = useRef(false);

  const applyWorkspaceCatalog = useCallback((catalog: WorkspaceCatalog, epoch: number) => {
    if (epoch !== catalogRequestEpoch.current) {
      return false;
    }

    const nextActive = catalog.projects.find((workspace) => workspace.path === catalog.activePath) ?? null;
    const nextStageWorkspacePath = nextActive?.status === 'available' ? nextActive.path : null;
    stageScreen?.rebind(nextStageWorkspacePath);
    executionScreen?.rebind(nextStageWorkspacePath);
    const chatRuntimeWorkspacePath = chatRuntimeAvailable ? nextActive?.path ?? null : null;
    chatRuntime.resetForWorkspace(nextActive?.path ?? null, chatRuntimeAvailable);
    chatContextScreen.setScope(chatRuntimeWorkspacePath, null);
    filesScreen.reset(nextActive);
    gitScreen.reset(nextActive);
    activeWorkspacePathRef.current = nextActive?.path ?? null;
    activeConversationIdRef.current = null;
    if (pendingNewConversationPathRef.current !== nextActive?.path) {
      pendingNewConversationPathRef.current = null;
      setPendingNewConversationPath(null);
    }
    pendingConversationSubmissionsRef.current.clear();
    pipelineScreen?.reset(nextActive);
    conversationCatalog.resetForWorkspace(nextActive?.path ?? null, nextActive?.status === 'available');
    chatContextScreen.reset();
    setChatStreamingError(null);
    setWorkspaceCatalog(catalog);
    setWorkspaceError(null);
    return true;
  }, [executionScreen?.rebind, chatRuntime.resetForWorkspace, chatRuntimeAvailable, conversationCatalog.resetForWorkspace, gitScreen.reset, chatContextScreen.reset, chatContextScreen.setScope, filesScreen.reset, pipelineScreen?.reset, stageScreen?.rebind]);

  useEffect(() => {
    const epoch = ++catalogRequestEpoch.current;
    services.workspace
      .list()
      .then((catalog) => {
        applyWorkspaceCatalog(catalog, epoch);
      })
      .catch((err) => {
        if (epoch === catalogRequestEpoch.current) {
          setWorkspaceError(t('shell.error.workspaceLoad'));
        }
      })
      .finally(() => {
        if (epoch === catalogRequestEpoch.current) {
          setWorkspaceLoading(false);
        }
      });
  }, [applyWorkspaceCatalog, services.workspace, t]);

  const addWorkspace = useCallback(async () => {
    if (workspaceOperationRef.current || pipelineScreen?.creation.ref.current || workspaceLoading) {
      return;
    }

    workspaceOperationRef.current = true;
    const epoch = ++catalogRequestEpoch.current;
    setWorkspaceMutation('__add__');
    setWorkspaceError(null);
    try {
      const selectedPath = await services.platform.directory.pickDirectory(t('shell.workspace.addTitle'));
      if (!selectedPath) {
        return;
      }
      const catalog = await services.workspace.add(selectedPath);
      applyWorkspaceCatalog(catalog, epoch);
    } catch (err) {
      if (epoch === catalogRequestEpoch.current) {
        setWorkspaceError(t('shell.error.workspaceAdd'));
      }
    } finally {
      workspaceOperationRef.current = false;
      if (epoch === catalogRequestEpoch.current) {
        setWorkspaceMutation(null);
      }
    }
  }, [applyWorkspaceCatalog, services.platform.directory, services.workspace, workspaceLoading, t]);

  const refreshWorkspaces = useCallback(async () => {
    if (workspaceOperationRef.current || pipelineScreen?.creation.ref.current || workspaceLoading) {
      return;
    }

    workspaceOperationRef.current = true;
    const epoch = ++catalogRequestEpoch.current;
    setWorkspaceMutation('__refresh__');
    setWorkspaceError(null);
    try {
      const catalog = await services.workspace.refresh();
      applyWorkspaceCatalog(catalog, epoch);
    } catch (err) {
      if (epoch === catalogRequestEpoch.current) {
        setWorkspaceError(t('shell.error.workspaceRefresh'));
      }
    } finally {
      workspaceOperationRef.current = false;
      if (epoch === catalogRequestEpoch.current) {
        setWorkspaceMutation(null);
      }
    }
  }, [applyWorkspaceCatalog, services.workspace, t, workspaceLoading]);

  const selectWorkspace = useCallback(
    async (workspace: Workspace): Promise<boolean> => {
      if (workspace.path === workspaceCatalog?.activePath) {
        return workspace.status === 'available';
      }
      if (
        workspaceOperationRef.current ||
        pipelineScreen?.creation.ref.current ||
        workspaceLoading ||
        workspace.status !== 'available'
      ) {
        return false;
      }

      workspaceOperationRef.current = true;
      const epoch = ++catalogRequestEpoch.current;
      setWorkspaceMutation(workspace.path);
      setWorkspaceError(null);
      try {
        const catalog = await services.workspace.setActive(workspace.path);
        return applyWorkspaceCatalog(catalog, epoch);
      } catch (err) {
        if (epoch === catalogRequestEpoch.current) {
          setWorkspaceError(t('shell.error.workspaceSelect'));
        }
        return false;
      } finally {
        workspaceOperationRef.current = false;
        if (epoch === catalogRequestEpoch.current) {
          setWorkspaceMutation(null);
        }
      }
    },
    [applyWorkspaceCatalog, services.workspace, t, workspaceCatalog?.activePath, workspaceLoading],
  );

  const removeWorkspace = useCallback(
    async (workspace: Workspace) => {
      // The default workspace is not removable, and this guard returns *before* the prompt so no
      // confirmation is ever raised for one. The sidebar hides that workspace's remove button
      // (`workspace.kind !== 'default'`), so this is the flow's own defence rather than the
      // visible one - today it is reachable only by a caller that hands in a default workspace.
      if (
        workspaceOperationRef.current ||
        pipelineScreen?.creation.ref.current ||
        workspaceLoading ||
        workspace.kind === 'default'
      ) {
        return;
      }
      const confirmed = await services.platform.confirm.confirm(
        t('shell.confirm.removeWorkspace', { name: workspace.name }),
      );
      if (!confirmed) {
        return;
      }

      workspaceOperationRef.current = true;
      const epoch = ++catalogRequestEpoch.current;
      setWorkspaceMutation(workspace.path);
      setWorkspaceError(null);
      try {
        const catalog = await services.workspace.remove(workspace.path);
        applyWorkspaceCatalog(catalog, epoch);
      } catch (err) {
        if (epoch === catalogRequestEpoch.current) {
          setWorkspaceError(t('shell.error.workspaceRemove'));
        }
      } finally {
        workspaceOperationRef.current = false;
        if (epoch === catalogRequestEpoch.current) {
          setWorkspaceMutation(null);
        }
      }
    },
    [applyWorkspaceCatalog, services.platform.confirm, services.workspace, t, workspaceLoading],
  );

  return {
    applyWorkspaceCatalog,
    addWorkspace,
    refreshWorkspaces,
    selectWorkspace,
    removeWorkspace,
  };
}
