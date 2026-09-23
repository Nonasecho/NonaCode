import { useCallback, useEffect } from 'react';
import type { MutableRefObject } from 'react';
import type { ChatContextCompactionTrigger, ChatContextScopeState } from '../../domain/chatContext';
import type { ChatTurnQueueSnapshot } from '../../domain/chatTurnQueue';
import type { ConversationSummary } from '../../domain/conversation';
import type { Workspace } from '../../domain/workspace';

/**
 * State for the two pieces of work the shell may only start while the active conversation is
 * idle: the queued-turn drain (the effect below) and context compaction (the callback the
 * budget surface calls).
 *
 * The cluster the plan called X is not a leaf, and this module is where that shows: the
 * compaction callback and the drain effect read the same four idleness sources - the
 * runtime's response flag and queue snapshot, the context projection's state and its pending
 * flag - so they are two halves of one gate, and leaving the drain in the shell would leave
 * "these two agree about what idle means" as an invariant that no module owns. The guards are
 * deliberately *not* collapsed into one predicate, because they disagree in the state that
 * matters: while the context blocks interaction (a compaction pending, running or failed) the
 * drain has to stay out of the way - sending a queued turn against an over-budget context is
 * what the checkpoint exists to prevent - while compaction is exactly what has to be allowed
 * to run. So the callback requires the projection to be loaded and idle, and the effect
 * additionally requires the context not to block chat.
 *
 * Everything the gate reads stays in the shell and is injected: the two scope refs (the same
 * "the shell holds the ref, the hook receives it" shape as the other screen hooks), the
 * context projection, the runtime handle, and `contextBlocksChat`, which stays a shell
 * computation because the workbench reads it too.
 */
export interface ChatIdleWorkStateInput {
  activeWorkspace: Workspace | null;
  activeConversation: ConversationSummary | null;
  /** The shell's projection of the context state onto "chat may not proceed right now". */
  contextBlocksChat: boolean;
  chatContextScreen: {
    state: ChatContextScopeState | null;
    actionPending: boolean;
    runCompaction: (
      workspacePath: string,
      conversationId: string,
      trigger: ChatContextCompactionTrigger,
    ) => Promise<ChatContextScopeState | null>;
  };
  chatRuntime: {
    state: {
      responseActive: boolean;
      queueSnapshot: ChatTurnQueueSnapshot | null;
    };
    handlers: {
      drainQueuedTurns: (workspacePath: string, conversationId: string) => void;
    };
  };
  activeWorkspacePathRef: MutableRefObject<string | null>;
  activeConversationIdRef: MutableRefObject<string | null>;
}

export interface ChatIdleWorkState {
  /** Manual compaction, and the retry of one that is already pending (see the module note). */
  compactChatContext: () => void;
}

export function useChatIdleWorkState({
  activeWorkspace,
  activeConversation,
  contextBlocksChat,
  chatContextScreen,
  chatRuntime,
  activeWorkspacePathRef,
  activeConversationIdRef,
}: ChatIdleWorkStateInput): ChatIdleWorkState {
  const compactChatContext = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    const conversationId = activeConversationIdRef.current;
    if (
      !workspacePath ||
      !conversationId ||
      !chatContextScreen.state ||
      chatContextScreen.actionPending ||
      chatRuntime.state.responseActive ||
      chatRuntime.state.queueSnapshot?.items.some((item) => item.status === 'sending')
    ) {
      return;
    }
    const trigger: ChatContextCompactionTrigger = chatContextScreen.state.automaticCompactionPending
      ? 'automatic'
      : 'manual';
    void chatContextScreen.runCompaction(workspacePath, conversationId, trigger);
  }, [chatContextScreen.actionPending, chatContextScreen.state, chatRuntime.state.queueSnapshot?.items, chatRuntime.state.responseActive, chatContextScreen.runCompaction]);

  useEffect(() => {
    const workspacePath = activeWorkspace?.status === 'available' ? activeWorkspace.path : null;
    const conversationId = workspacePath ? activeConversation?.id ?? null : null;
    if (
      workspacePath &&
      conversationId &&
      !chatRuntime.state.responseActive &&
      !contextBlocksChat &&
      chatRuntime.state.queueSnapshot &&
      !chatRuntime.state.queueSnapshot.paused &&
      chatRuntime.state.queueSnapshot.items[0]?.status === 'queued'
    ) {
      chatRuntime.handlers.drainQueuedTurns(workspacePath, conversationId);
    }
  }, [activeConversation?.id, activeWorkspace?.path, activeWorkspace?.status, contextBlocksChat, chatRuntime.handlers.drainQueuedTurns, chatRuntime.state.queueSnapshot, chatRuntime.state.responseActive]);

  return { compactChatContext };
}
