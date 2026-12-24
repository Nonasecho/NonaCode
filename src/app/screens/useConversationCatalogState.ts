import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { type Workspace } from '../../domain/workspace';
import { conversationListInput, conversationScopedInput, renameConversationInput, setConversationPinnedInput, setConversationSharedInput, type ConversationSummary } from '../../domain/conversation';
import { type HistoryMessageSegment } from '../../domain/historySearch';
import { ConversationCatalogController } from '../../features/conversations/ConversationCatalogController';
import { HistorySearchController } from '../../features/history-search/HistorySearchController';
import type { Translate } from '../../i18n';
import type { AppServices } from '../createAppServices';

/**
 * The conversation catalog: the list, its paging window, the mutation/error slots and the
 * history-search panel state - plus the two controllers that own them.
 *
 * The last cluster of the AppShell split. Its outward edges are small because the shell keeps
 * two things that only look like catalog state: the "first message creates the conversation"
 * flow (`submitPendingConversation`, which drives the chat runtime and the composer's pending
 * scope) and `pendingNewConversationPath`, which the composer renders. Both talk to the catalog
 * through commands - `prependConversation`, `clearSelection`, `refresh` - instead of touching
 * its state.
 */
export interface ConversationCatalogInput {
  services: AppServices;
  t: Translate;
  activeWorkspace: Workspace | null;
  activeWorkspacePathRef: MutableRefObject<string | null>;
  /** The composer's pending-first-message marker: it suppresses the list's authoritative active id. */
  pendingNewConversationPathRef: MutableRefObject<string | null>;
  /** Activating a real conversation cancels pending-new mode. */
  setPendingNewConversationPath: (workspacePath: string | null) => void;
}

export function useConversationCatalogState({
  services,
  t,
  activeWorkspace,
  activeWorkspacePathRef,
  pendingNewConversationPathRef,
  setPendingNewConversationPath,
}: ConversationCatalogInput) {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationTotal, setConversationTotal] = useState(0);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);

  const [conversationNextCursor, setConversationNextCursor] = useState<string | null>(null);
  const [conversationLoading, setConversationLoading] = useState(false);
  const [conversationCatalogReady, setConversationCatalogReady] = useState(false);
  const [conversationLoadingMore, setConversationLoadingMore] = useState(false);
  const [conversationMutation, setConversationMutation] = useState<string | null>(null);
  const [conversationError, setConversationError] = useState<string | null>(null);
  const [historySearchOpen, setHistorySearchOpen] = useState(false);
  const [locatedHistorySegment, setLocatedHistorySegment] = useState<HistoryMessageSegment | null>(null);

  const isMountedRef = useRef(true);

  const conversationController = useMemo(
    () => new ConversationCatalogController(services.conversationCatalog),
    [services.conversationCatalog],
  );
  const historySearchController = useMemo(
    () => new HistorySearchController(services.historySearch),
    [services.historySearch],
  );

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      conversationController.setActiveWorkspacePath(null);
    };
  }, [conversationController]);

/** Same predicate as the shell's `workspaceReady`: only an available workspace may search. */
const workspaceReady = activeWorkspace?.status === 'available';

  const refreshConversations = useCallback(async (workspacePath: string, cursor?: string | null) => {
    const loadingMore = cursor !== undefined && cursor !== null;
    let completedCurrentRequest = false;
    if (loadingMore) {
      setConversationLoadingMore(true);
    } else {
      setConversationLoading(true);
    }

    try {
      const page = await conversationController.list(conversationListInput(workspacePath, cursor));
      if (page === null || !isMountedRef.current) {
        return;
      }
      completedCurrentRequest = true;
      setConversations((current) => (loadingMore ? [...current, ...page.items] : page.items));
      setConversationNextCursor(page.nextCursor);
      setConversationTotal(page.total);
      if (pendingNewConversationPathRef.current !== workspacePath) {
        setActiveConversationId(page.activeConversationId);
      }
      setConversationError(null);
      if (!loadingMore) setConversationCatalogReady(true);
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      completedCurrentRequest = true;
      if (!loadingMore) {
        setConversations([]);
        setConversationTotal(0);
        setConversationNextCursor(null);
      }
      setConversationError(t('shell.error.conversationLoad'));
    } finally {
      if (isMountedRef.current && completedCurrentRequest && activeWorkspacePathRef.current === workspacePath) {
        if (loadingMore) {
          setConversationLoadingMore(false);
        } else {
          setConversationLoading(false);
        }
      }
    }
  }, [conversationController, t]);

  useEffect(() => {
    if (!activeWorkspace || activeWorkspace.status !== 'available') {
      conversationController.setActiveWorkspacePath(null);
      setConversations([]);
      setConversationTotal(0);
      setActiveConversationId(null);
      setConversationNextCursor(null);
      setConversationCatalogReady(false);
      setConversationError(null);
      setConversationLoading(false);
      setConversationLoadingMore(false);
      return;
    }
    void refreshConversations(activeWorkspace.path);
  }, [activeWorkspace, conversationController, refreshConversations]);

  const runConversationMutation = useCallback(
    async <T,>(
      mutationKey: string,
      operation: (workspacePath: string) => Promise<T | null>,
      onSuccess: (result: T, workspacePath: string) => void | Promise<void>,
    ) => {
      const workspacePath = activeWorkspacePathRef.current;
      if (!workspacePath || conversationMutation) {
        return;
      }

      setConversationMutation(mutationKey);
      setConversationError(null);
      try {
        const result = await operation(workspacePath);
        if (result !== null && isMountedRef.current) {
          await onSuccess(result, workspacePath);
        }
      } catch (err) {
        if (isMountedRef.current && activeWorkspacePathRef.current === workspacePath) {
          setConversationError(t('shell.error.conversationMutation'));
        }
      } finally {
        if (isMountedRef.current && activeWorkspacePathRef.current === workspacePath) {
          setConversationMutation(null);
        }
      }
    },
    [conversationController, conversationMutation, t],
  );


  const activateConversationById = useCallback((conversationId: string) => {
    pendingNewConversationPathRef.current = null;
    setPendingNewConversationPath(null);
    void runConversationMutation(
      `__select__:${conversationId}`,
      (workspacePath) => conversationController.select(conversationScopedInput(workspacePath, conversationId)),
      (selected) => {
        setActiveConversationId(selected.id);
        setConversations((current) => current.some((item) => item.id === selected.id)
          ? current.map((item) => item.id === selected.id ? selected : item)
          : [selected, ...current]);
      },
    );
  }, [conversationController, runConversationMutation]);

  const selectConversation = useCallback((conversation: ConversationSummary) => {
    setLocatedHistorySegment(null);
    activateConversationById(conversation.id);
  }, [activateConversationById]);

  const renameConversation = useCallback((conversation: ConversationSummary, title: string) => {
    void runConversationMutation(
      `__rename__:${conversation.id}`,
      (workspacePath) => conversationController.rename(renameConversationInput(workspacePath, conversation.id, title)),
      async (_renamed, workspacePath) => {
        await refreshConversations(workspacePath);
      },
    );
  }, [conversationController, refreshConversations, runConversationMutation]);

  const toggleConversationPinned = useCallback((conversation: ConversationSummary) => {
    void runConversationMutation(
      `__pin__:${conversation.id}`,
      (workspacePath) => conversationController.setPinned(
        setConversationPinnedInput(workspacePath, conversation.id, !conversation.pinned),
      ),
      async (_updated, workspacePath) => {
        await refreshConversations(workspacePath);
      },
    );
  }, [conversationController, refreshConversations, runConversationMutation]);

  const toggleConversationShared = useCallback((conversation: ConversationSummary) => {
    void runConversationMutation(
      `__share__:${conversation.id}`,
      (workspacePath) => conversationController.setShared(
        setConversationSharedInput(workspacePath, conversation.id, conversation.shareState !== 'shared'),
      ),
      async (_updated, workspacePath) => {
        await refreshConversations(workspacePath);
      },
    );
  }, [conversationController, refreshConversations, runConversationMutation]);

  const deleteConversation = useCallback(async (conversation: ConversationSummary) => {
    const confirmed = await services.platform.confirm.confirm(t('shell.confirm.deleteConversation', { title: conversation.title }));
    if (!confirmed) {
      return;
    }
    void runConversationMutation(
      `__delete__:${conversation.id}`,
      (workspacePath) => conversationController.delete(conversationScopedInput(workspacePath, conversation.id)),
      async (result, workspacePath) => {
        setLocatedHistorySegment(null);
        setActiveConversationId(result.activeConversationId);
        await refreshConversations(workspacePath);
      },
    );
  }, [conversationController, refreshConversations, runConversationMutation, services.platform.confirm, t]);

  const loadMoreConversations = useCallback(() => {
    const workspacePath = activeWorkspace?.path;
    if (!workspacePath || !conversationNextCursor || conversationLoadingMore || conversationMutation) {
      return;
    }
    void refreshConversations(workspacePath, conversationNextCursor);
  }, [activeWorkspace?.path, conversationLoadingMore, conversationMutation, conversationNextCursor, refreshConversations]);

  const toggleHistorySearch = useCallback(() => {
    if (!workspaceReady) {
      return;
    }
    if (historySearchOpen) {
      historySearchController.cancelPending();
    }
    setHistorySearchOpen(!historySearchOpen);
  }, [historySearchController, historySearchOpen, workspaceReady]);

  /** Locate a history hit: show the segment and close the search panel (shell switches the view). */
  const showLocatedSegment = useCallback((segment: HistoryMessageSegment) => {
    setLocatedHistorySegment(segment);
    setHistorySearchOpen(false);
  }, []);

  const clearLocatedSegment = useCallback(() => setLocatedHistorySegment(null), []);

  /** Enter pending-new-conversation mode: no conversation is active and no segment is located. */
  const clearSelection = useCallback(() => {
    setLocatedHistorySegment(null);
    setActiveConversationId(null);
  }, []);

  /** Make a conversation active and drop any located segment (cron handoff, history jump). */
  const focusConversation = useCallback((conversationId: string) => {
    setLocatedHistorySegment(null);
    setActiveConversationId(conversationId);
  }, []);

  /** The server created the conversation for a first message: put it on top and make it active. */
  const prependConversation = useCallback((conversation: ConversationSummary) => {
    setConversations((current) => [
      conversation,
      ...current.filter((item) => item.id !== conversation.id),
    ]);
    setConversationTotal((current) => current + 1);
    setActiveConversationId(conversation.id);
  }, []);

  /** Leaving the workbench drops the search panel and its in-flight request. */
  const dismissHistorySearch = useCallback(() => {
    historySearchController.cancelPending();
    setHistorySearchOpen(false);
    setLocatedHistorySegment(null);
  }, [historySearchController]);

  const closeHistorySearch = useCallback(() => setHistorySearchOpen(false), []);

  const dismissError = useCallback(() => setConversationError(null), []);

  /**
   * Workspace switch: both controllers follow the new workspace, and every catalog projection
   * is dropped (the list reloads only when the workspace is available).
   */
  const resetForWorkspace = useCallback((workspacePath: string | null, runtimeAvailable: boolean) => {
    conversationController.setActiveWorkspacePath(workspacePath);
    historySearchController.setActiveWorkspacePath(workspacePath);
    setConversations([]);
    setConversationTotal(0);
    setConversationCatalogReady(false);
    setActiveConversationId(null);
    setConversationNextCursor(null);
    setConversationError(null);
    setConversationLoading(runtimeAvailable);
    setHistorySearchOpen(false);
    setLocatedHistorySegment(null);
  }, [conversationController, historySearchController]);

  return {
    state: {
      conversations,
      conversationTotal,
      activeConversationId,
      conversationNextCursor,
      conversationLoading,
      conversationCatalogReady,
      conversationLoadingMore,
      conversationMutation,
      conversationError,
      historySearchOpen,
      locatedHistorySegment,
    },
    conversationController,
    historyController: historySearchController,
    refresh: refreshConversations,
    loadMore: loadMoreConversations,
    activateById: activateConversationById,
    select: selectConversation,
    rename: renameConversation,
    togglePinned: toggleConversationPinned,
    toggleShared: toggleConversationShared,
    remove: deleteConversation,
    toggleHistorySearch,
    showLocatedSegment,
    clearLocatedSegment,
    clearSelection,
    focusConversation,
    prependConversation,
    dismissHistorySearch,
    closeHistorySearch,
    dismissError,
    resetForWorkspace,
  };
}
