import { useCallback } from 'react';
import type { MutableRefObject } from 'react';
import type { Workspace } from '../../domain/workspace';
import {
  PENDING_CONVERSATION_ID,
  chatComposerScopeKey,
  createAndSendChatMessageInput,
  type ChatComposerContext,
  type SendChatMessageResult,
} from '../../domain/chatComposer';
import type { ConversationSummary } from '../../domain/conversation';
import type { ChatComposerController } from '../../features/chat-composer/ChatComposerController';

/**
 * The first-message bootstrap of a conversation: arming it and then submitting it.
 *
 * The cluster the plan calls C is two handlers that are two halves of one protocol, which is why
 * they are one module rather than two. `startPendingConversation` marks a workspace as "the next
 * conversation starts here" and makes sure that workspace is actually active - rolling the marker
 * back if the selection did not take - and `submitPendingConversation` consumes that marker by
 * asking the backend to create the conversation and write its first message atomically, then
 * promoting every chat scope from the synthetic pending id to the real one. Neither half is
 * useful alone: the marker has no reader without the submit, and the submit has no way to be
 * reached for a workspace that is not yet active without the start.
 *
 * The seam is drawn where the shell can no longer hold the flow without leaking it. Every piece
 * of state this module reads is either a ref that other clusters also write (the two workspace
 * path refs and the pending marker) or a handle owned by another screen hook (the conversation
 * catalog, the chat runtime, the chat context screen). None of them can move in here, so the
 * shell keeps ownership and injects them; this module owns only the transitions, exactly as
 * `useWorkspaceCatalogState` does for W.
 *
 * Two behaviours that were implicit in the shell and are now this module's contract:
 *
 * 1. The pending marker is a two-sided commit. `startPendingConversation` only clears it if the
 *    value is still the path it wrote, so a selection that fails after another start has already
 *    re-armed the marker does not cancel the newer intent. The submit path is the other side: it
 *    clears the marker before promoting the scope, because once the real conversation exists the
 *    pending path must not be restored by a late catalog refresh.
 * 2. The submission token is a de-duplication guard, not a lock. A second submit for the same
 *    scope while the first is still in flight returns null instead of creating a second
 *    conversation, and the `finally` only deletes the entry when its own token is still the one
 *    stored, so an older submit cannot free the slot a newer one is holding.
 *
 * The W <-> C edge is `pendingConversationSubmissionsRef`, and it is injected rather than owned -
 * the same object the shell already hands to `useWorkspaceCatalogState`. Applying a catalog has
 * to clear in-flight first-message submissions, because one started against the previous
 * workspace must not resolve into the new one; this module needs the same ref to de-duplicate
 * concurrent sends. Neither side can take it private: here it would have to be handed back out
 * through the return shape, and there it would be unreachable from the applier. The shell owns
 * it; both hooks receive it.
 *
 * No effect lives here. Both callbacks are created at the position in the shell's hook order
 * where the handlers used to be, so nothing about effect registration moves.
 */
export interface PendingConversationStateInput {
  /** S/C/X/P/W also write this ref; the shell owns it. */
  activeWorkspacePathRef: MutableRefObject<string | null>;
  /** Read by the chat runtime's own scope effect, so the shell keeps ownership. */
  activeConversationIdRef: MutableRefObject<string | null>;
  /** The pending marker, shared with the conversation catalog (which reads it when refreshing). */
  pendingNewConversationPathRef: MutableRefObject<string | null>;
  setPendingNewConversationPath: (path: string | null) => void;
  /** Bumping this re-focuses the composer after a new conversation is armed. */
  setComposerFocusVersion: (updater: (current: number) => number) => void;
  /** W <-> C: see the module note - injected, because neither cluster can own it privately. */
  pendingConversationSubmissionsRef: MutableRefObject<Map<string, symbol>>;
  /** W's `selectWorkspace`; its boolean answer is what the rollback above keys on. */
  selectWorkspace: (workspace: Workspace) => Promise<boolean>;
  chatRuntime: {
    composerController: ChatComposerController;
    setScope: (workspacePath: string | null, conversationId: string | null) => void;
  };
  chatContextScreen: {
    setScope: (workspacePath: string | null, conversationId: string | null) => void;
  };
  conversationCatalog: {
    clearSelection: () => void;
    clearLocatedSegment: () => void;
    prependConversation: (conversation: ConversationSummary) => void;
    refresh: (workspacePath: string, cursor?: string | null) => Promise<void>;
  };
}

export interface PendingConversationState {
  /** Arms the workspace for a new conversation and activates it if it is not already active. */
  startPendingConversation: (workspace?: Workspace) => void;
  /**
   * Creates the conversation and writes its first message in one backend call. Returns null when
   * there is no active workspace, when a submit for the same scope is already in flight, or when
   * the response arrived after the active workspace changed.
   */
  submitPendingConversation: (
    content: string,
    context: ChatComposerContext,
  ) => Promise<SendChatMessageResult | null>;
}

export function usePendingConversationState({
  activeWorkspacePathRef,
  activeConversationIdRef,
  pendingNewConversationPathRef,
  setPendingNewConversationPath,
  setComposerFocusVersion,
  pendingConversationSubmissionsRef,
  selectWorkspace,
  chatRuntime,
  chatContextScreen,
  conversationCatalog,
}: PendingConversationStateInput): PendingConversationState {
  const startPendingConversation = useCallback((workspace?: Workspace) => {
    void (async () => {
      const target = workspace;
      if (!target || target.status !== 'available') {
        return;
      }

      pendingNewConversationPathRef.current = target.path;
      setPendingNewConversationPath(target.path);
      conversationCatalog.clearSelection();
      setComposerFocusVersion((current) => current + 1);

      if (target.path !== activeWorkspacePathRef.current) {
        const selected = await selectWorkspace(target);
        if (!selected && pendingNewConversationPathRef.current === target.path) {
          pendingNewConversationPathRef.current = null;
          setPendingNewConversationPath(null);
        }
      }
    })();
  }, [conversationCatalog.clearSelection, selectWorkspace]);

  // The first message is created together with its conversation by the backend. On success every
  // chat scope is promoted at once, so the streaming guard that follows sees the real
  // conversation; on failure the catalog is left untouched.
  const submitPendingConversation = useCallback(async (
    content: string,
    context: ChatComposerContext,
  ): Promise<SendChatMessageResult | null> => {
    const workspacePath = activeWorkspacePathRef.current;
    if (!workspacePath) {
      return null;
    }
    const scopeKey = chatComposerScopeKey(workspacePath, PENDING_CONVERSATION_ID);
    if (pendingConversationSubmissionsRef.current.has(scopeKey)) {
      return null;
    }
    const token = Symbol(scopeKey);
    pendingConversationSubmissionsRef.current.set(scopeKey, token);
    try {
      const result = await chatRuntime.composerController.createAndSendMessage(createAndSendChatMessageInput(
        workspacePath,
        content,
        context,
      ));
      if (!result || activeWorkspacePathRef.current !== workspacePath) return null;
      const { conversation, sendResult } = result;
      const conversationId = conversation.id;
      pendingNewConversationPathRef.current = null;
      setPendingNewConversationPath(null);
      activeConversationIdRef.current = conversationId;
      chatRuntime.setScope(workspacePath, conversationId);
      chatContextScreen.setScope(workspacePath, conversationId);
      conversationCatalog.clearLocatedSegment();
      conversationCatalog.prependConversation(conversation);
      void conversationCatalog.refresh(workspacePath);
      return sendResult;
    } catch {
      return null;
    } finally {
      if (pendingConversationSubmissionsRef.current.get(scopeKey) === token) {
        pendingConversationSubmissionsRef.current.delete(scopeKey);
      }
    }
  }, [chatContextScreen.setScope, chatRuntime.composerController, chatRuntime.setScope, conversationCatalog.clearLocatedSegment, conversationCatalog.prependConversation, conversationCatalog.refresh]);

  return {
    startPendingConversation,
    submitPendingConversation,
  };
}
