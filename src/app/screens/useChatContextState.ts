import { useCallback, useMemo, useRef, useState } from 'react';
import { chatComposerScopeInput, chatComposerScopeKey } from '../../domain/chatComposer';
import { chatContextCompactionInput, chatContextStateHasFailed, chatContextStateIsCompacting, chatContextStateIsReady, cloneChatContextScopeState, type ChatContextCompactionTrigger, type ChatContextScopeState } from '../../domain/chatContext';
import { ChatContextController } from '../../features/chat-context/ChatContextController';
import type { Translate } from '../../i18n';
import type { AppServices } from '../createAppServices';

/**
 * State for the chat context scope: the compaction projection, its checkpoints and the
 * controller that owns them.
 *
 * The first slice of the chat cluster, and the last one that could be lifted on its own:
 * unlike the queue, whose callbacks orchestrate streaming (they write the live message, the
 * transcript refresh and the response flags), these five callbacks only ever touch their own
 * projection - so they move, while the flow that calls them stays in the shell.
 *
 * Two outward edges remain, and both are inputs rather than shared state: the shell's
 * active-scope predicate gates every projection write, and `reportError` writes into the
 * shell's single chat error slot (a second slot would change when the banner clears).
 */
export interface ChatContextActivation {
  workspacePath: string | null;
  conversationId: string | null;
  /** When the chat runtime is unavailable the in-flight compactions are stale. */
  runtimeAvailable: boolean;
}

export interface ChatContextStateInput {
  services: AppServices;
  t: Translate;
  /** The shell's active-scope predicate: every projection write is gated on it. */
  isCurrentChatScope: (workspacePath: string, conversationId: string) => boolean;
  /** Context failures surface through the shell's single chat error slot. */
  reportError: (message: string | null) => void;
}

export interface ChatContextState {
  state: ChatContextScopeState | null;
  actionPending: boolean;
  reset: () => void;
  setScope: (workspacePath: string | null, conversationId: string | null) => void;
  activate: (scope: ChatContextActivation) => void;
  syncScope: (workspacePath: string, conversationId: string) => void;
  loadScope: (workspacePath: string, conversationId: string) => Promise<ChatContextScopeState | null>;
  followScope: (workspacePath: string, conversationId: string) => Promise<ChatContextScopeState | null>;
  runCompaction: (
    workspacePath: string,
    conversationId: string,
    trigger: ChatContextCompactionTrigger,
  ) => Promise<ChatContextScopeState | null>;
  ensureReady: (workspacePath: string, conversationId: string, retryFailed?: boolean) => Promise<boolean>;
}

export function useChatContextState({
  services,
  t,
  isCurrentChatScope,
  reportError,
}: ChatContextStateInput): ChatContextState {
  const [chatContextState, setChatContextState] = useState<ChatContextScopeState | null>(null);
  const [chatContextActionPending, setChatContextActionPending] = useState(false);
  const contextCompactionScopesRef = useRef(new Map<string, Promise<ChatContextScopeState | null>>());
  const chatContextController = useMemo(
    () => new ChatContextController(services.chatContext),
    [services.chatContext],
  );
  const loadChatContextScope = useCallback(async (
    workspacePath: string,
    conversationId: string,
  ): Promise<ChatContextScopeState | null> => {
    const state = await chatContextController.getScopeState(chatComposerScopeInput(workspacePath, conversationId));
    if (state && isCurrentChatScope(workspacePath, conversationId)) {
      setChatContextState(cloneChatContextScopeState(state));
    }
    return state;
  }, [chatContextController, isCurrentChatScope]);
  const followChatContextScope = useCallback(async (
    workspacePath: string,
    conversationId: string,
  ): Promise<ChatContextScopeState | null> => {
    const result = await chatContextController.followScope(chatComposerScopeInput(workspacePath, conversationId));
    if (result && isCurrentChatScope(workspacePath, conversationId)) {
      setChatContextState(cloneChatContextScopeState(result.state));
    }
    return result?.state ?? null;
  }, [chatContextController, isCurrentChatScope]);
  const runChatContextCompaction = useCallback((
    workspacePath: string,
    conversationId: string,
    trigger: ChatContextCompactionTrigger,
  ): Promise<ChatContextScopeState | null> => {
    const scopeKey = chatComposerScopeKey(workspacePath, conversationId);
    const existing = contextCompactionScopesRef.current.get(scopeKey);
    if (existing) return existing;
    const flight = (async () => {
      if (isCurrentChatScope(workspacePath, conversationId)) {
        setChatContextActionPending(true);
        reportError(null);
      }
      try {
        const result = await chatContextController.compact(
          chatContextCompactionInput(workspacePath, conversationId, trigger),
          (update) => {
            if (isCurrentChatScope(workspacePath, conversationId)) {
              setChatContextState(cloneChatContextScopeState(update.state));
            }
          },
        );
        if (result && isCurrentChatScope(workspacePath, conversationId)) {
          setChatContextState(cloneChatContextScopeState(result.state));
        }
        return result?.state ?? null;
      } catch (cause) {
        if (isCurrentChatScope(workspacePath, conversationId)) reportError(t('shell.error.chatContext'));
        return null;
      } finally {
        if (isCurrentChatScope(workspacePath, conversationId)) setChatContextActionPending(false);
      }
    })();
    contextCompactionScopesRef.current.set(scopeKey, flight);
    void flight.finally(() => {
      if (contextCompactionScopesRef.current.get(scopeKey) === flight) {
        contextCompactionScopesRef.current.delete(scopeKey);
      }
    });
    return flight;
  }, [chatContextController, isCurrentChatScope, t]);
  const ensureChatContextReady = useCallback(async (
    workspacePath: string,
    conversationId: string,
    retryFailed = false,
  ): Promise<boolean> => {
    try {
      let state = await loadChatContextScope(workspacePath, conversationId);
      if (!state) return false;
      if (chatContextStateIsCompacting(state)) {
        state = await followChatContextScope(workspacePath, conversationId) ??
          await loadChatContextScope(workspacePath, conversationId);
      }
      if (state?.automaticCompactionPending) {
        if (chatContextStateHasFailed(state) && !retryFailed) return false;
        state = await runChatContextCompaction(workspacePath, conversationId, 'automatic');
      }
      return Boolean(state && chatContextStateIsReady(state));
    } catch (cause) {
      if (isCurrentChatScope(workspacePath, conversationId)) reportError(t('shell.error.chatContext'));
      return false;
    }
  }, [followChatContextScope, isCurrentChatScope, loadChatContextScope, runChatContextCompaction, t]);

  const state = chatContextState;
  const actionPending = chatContextActionPending;

  /** Workspace switch and conversation activation: re-point the controller. */
  const setScope = useCallback((workspacePath: string | null, conversationId: string | null) => {
    chatContextController.setActiveScope(workspacePath, conversationId);
  }, [chatContextController]);

  const reset = useCallback(() => {
    setChatContextState(null);
    setChatContextActionPending(false);
  }, []);

  /**
   * Conversation activation: re-point the controller, drop the projection, and forget
   * in-flight compactions when the chat runtime is gone.
   */
  const activate = useCallback((scope: ChatContextActivation) => {
    chatContextController.setActiveScope(scope.workspacePath, scope.conversationId);
    if (!scope.runtimeAvailable) contextCompactionScopesRef.current.clear();
    reset();
  }, [chatContextController, reset]);

  /** Activation sync: read the scope once and follow it when it is already compacting. */
  const syncScope = useCallback((workspacePath: string, conversationId: string) => {
    void loadChatContextScope(workspacePath, conversationId).then((scope) => {
      if (scope?.status === 'compacting' && isCurrentChatScope(workspacePath, conversationId)) {
        void followChatContextScope(workspacePath, conversationId);
      }
    }).catch(() => {
      if (isCurrentChatScope(workspacePath, conversationId)) reportError(t('shell.error.chatContext'));
    });
  }, [followChatContextScope, isCurrentChatScope, loadChatContextScope, reportError, t]);

  return {
    state,
    actionPending,
    reset,
    setScope,
    activate,
    syncScope,
    loadScope: loadChatContextScope,
    followScope: followChatContextScope,
    runCompaction: runChatContextCompaction,
    ensureReady: ensureChatContextReady,
  };
}
