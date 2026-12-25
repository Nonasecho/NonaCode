import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { chatComposerScopeInput, chatComposerScopeKey, type SendChatMessageResult } from '../../domain/chatComposer';
import { chatResponseActionInput, isActiveChatAssistantStatus, isRetryableChatAssistantStatus, isTerminalChatAssistantStatus, startChatResponseInput, type ChatStreamingUpdate } from '../../domain/chatStreaming';
import { chatToolDecisionInput, chatToolFollowInput, chatToolScopeInput, type ChatToolCallSnapshot, type ChatToolDecision } from '../../domain/chatTools';
import { cloneChatMessage, type ChatMessage } from '../../domain/chatTranscript';
import { chatTurnQueueActionInput, type ChatTurnQueueEnqueueResult, type ChatTurnQueueSnapshot } from '../../domain/chatTurnQueue';
import { type ConversationSummary } from '../../domain/conversation';
import { type Workspace } from '../../domain/workspace';
import { ChatComposerController } from '../../features/chat-composer/ChatComposerController';
import { ChatTurnQueueController } from '../../features/chat-queue/ChatTurnQueueController';
import { ChatStreamingController } from '../../features/chat-streaming/ChatStreamingController';
import { createLiveMessageCoalescer } from '../../features/chat-streaming/liveMessageCoalescer';
import { formatRuntimeStartError } from '../../features/chat-streaming/providerErrorPresentation';
import { ChatToolApprovalController } from '../../features/chat-tools/ChatToolApprovalController';
import { ChatTranscriptController } from '../../features/chat/ChatTranscriptController';
import type { Translate } from '../../i18n';
import type { AppServices } from '../createAppServices';
import type { ChatContextState } from './useChatContextState';

/**
 * The chat runtime: the streaming response, the live assistant message, the turn queue and
 * the tool-approval loop, plus the five controllers that own them.
 *
 * The cluster the plan called "chat core", and the one it said could not be taken apart
 * further: `drainQueuedTurns` writes the live message, bumps the transcript version and owns
 * the response flags, so the queue could never move alone. What it *can* do is move as a
 * whole - the runtime is one orchestrator, and everything outside it is either an input or a
 * handoff the shell keeps.
 *
 * One dependency points inward: the runtime drives the context projection (`context`), because
 * activation has to decide whether to follow a compaction that is already running. That is why
 * the context hook is called first, and why the shared chat error slot (`setError`) still
 * lives in the shell: the projection reports into it too.
 *
 * The return type is inferred on purpose - restating eight handler signatures by hand would be
 * a second copy of the truth for no benefit.
 */
export interface ChatRuntimeInput {
  services: AppServices;
  t: Translate;
  activeWorkspace: Workspace | null;
  activeConversation: ConversationSummary | null;
  activeWorkspacePathRef: MutableRefObject<string | null>;
  activeConversationIdRef: MutableRefObject<string | null>;
  chatRuntimeAvailable: boolean;
  /** The shell's active-scope predicate: every async continuation is gated on it. */
  isCurrentChatScope: (workspacePath: string, conversationId: string) => boolean;
  /** The context projection the runtime drives on activation. */
  context: ChatContextState;
  /** The shell's single chat error slot, shared with the context projection. */
  setError: (message: string | null) => void;
}

export function useChatRuntimeState({
  services,
  t,
  activeWorkspace,
  activeConversation,
  activeWorkspacePathRef,
  activeConversationIdRef,
  chatRuntimeAvailable,
  isCurrentChatScope,
  context,
  setError,
}: ChatRuntimeInput) {
  const [transcriptRefreshVersion, setTranscriptRefreshVersion] = useState(0);
  const [liveAssistantMessage, setLiveAssistantMessage] = useState<ChatMessage | null>(null);
  const [responseActive, setResponseActive] = useState(false);
  const [responseStopping, setResponseStopping] = useState(false);
  const [assistantActionMessageId, setAssistantActionMessageId] = useState<string | null>(null);
  const [toolActionCallId, setToolActionCallId] = useState<string | null>(null);
  const [queueSnapshot, setQueueSnapshot] = useState<ChatTurnQueueSnapshot | null>(null);
  const [queueActionItemId, setQueueActionItemId] = useState<string | null>(null);
  const [queueResumePending, setQueueResumePending] = useState(false);

  const queueDrainScopesRef = useRef(new Set<string>());
  const localStreamScopesRef = useRef(new Set<string>());

  const chatTranscriptController = useMemo(
    () => new ChatTranscriptController(services.chatTranscript),
    [services.chatTranscript],
  );
  const chatComposerController = useMemo(
    () => new ChatComposerController(services.chatComposer),
    [services.chatComposer],
  );
  const chatStreamingController = useMemo(
    () => new ChatStreamingController(services.chatStreaming),
    [services.chatStreaming],
  );
  const chatToolApprovalController = useMemo(
    () => new ChatToolApprovalController(services.chatToolApproval),
    [services.chatToolApproval],
  );
  const chatTurnQueueController = useMemo(
    () => new ChatTurnQueueController(
      services.chatTurnQueue,
      services.chatComposer,
      services.chatStreaming,
    ),
    [services.chatComposer, services.chatStreaming, services.chatTurnQueue],
  );

  const liveMessageCoalescer = useMemo(
    () => createLiveMessageCoalescer<ChatMessage | null>((message) => setLiveAssistantMessage(message)),
    [],
  );

  useEffect(() => {
    const workspacePath = activeWorkspace?.status === 'available' ? activeWorkspace.path : null;
    const conversationId = workspacePath ? activeConversation?.id ?? null : null;
    const runtimeWorkspacePath = chatRuntimeAvailable ? workspacePath : null;
    const runtimeConversationId = chatRuntimeAvailable ? conversationId : null;
    activeConversationIdRef.current = runtimeConversationId;
    chatStreamingController.setActiveScope(runtimeWorkspacePath, runtimeConversationId);
    chatToolApprovalController.setActiveScope(runtimeWorkspacePath, runtimeConversationId);
    chatTurnQueueController.setActiveScope(runtimeWorkspacePath, runtimeConversationId);
    context.activate({
      workspacePath: runtimeWorkspacePath,
      conversationId: runtimeConversationId,
      runtimeAvailable: chatRuntimeAvailable,
    });
    if (!chatRuntimeAvailable) {
      queueDrainScopesRef.current.clear();
      localStreamScopesRef.current.clear();
    }
    const activeScopeKey =
      runtimeWorkspacePath && runtimeConversationId
        ? chatComposerScopeKey(runtimeWorkspacePath, runtimeConversationId)
        : null;
    const ownedByLocalStream = Boolean(
      activeScopeKey &&
      (queueDrainScopesRef.current.has(activeScopeKey) || localStreamScopesRef.current.has(activeScopeKey)),
    );
    if (!ownedByLocalStream) {
      liveMessageCoalescer.flushNow(null);
      setAssistantActionMessageId(null);
    }
    setResponseActive(ownedByLocalStream);
    setResponseStopping(false);
    setToolActionCallId(null);
    setQueueSnapshot(null);
    setQueueActionItemId(null);
    setQueueResumePending(false);
    context.reset();
    if (!ownedByLocalStream) {
      setError(null);
    }

    if (!chatRuntimeAvailable || !workspacePath || !conversationId) {
      return () => {
        liveMessageCoalescer.cancel();
      };
    }
    const scope = chatComposerScopeInput(workspacePath, conversationId);
    context.syncScope(workspacePath, conversationId);
    void chatTurnQueueController.list(scope).then((snapshot) => {
      if (snapshot && isCurrentChatScope(workspacePath, conversationId)) {
        setQueueSnapshot(snapshot);
      }
    }).catch(() => {
      if (isCurrentChatScope(workspacePath, conversationId)) {
        setError(t('shell.error.chatQueue'));
      }
    });
    if (!ownedByLocalStream) {
      void chatToolApprovalController.getScopeState(chatToolScopeInput(workspacePath, conversationId)).then((state) => {
        if (!state || !isCurrentChatScope(workspacePath, conversationId)) return;
        if (state.message?.assistant && isActiveChatAssistantStatus(state.message.assistant.status)) {
          liveMessageCoalescer.flushNow(cloneChatMessage(state.message));
          setResponseActive(true);
          void chatToolApprovalController.followScope(chatToolFollowInput(
            workspacePath,
            conversationId,
            state.message.id,
          ), (update) => {
            if (isCurrentChatScope(workspacePath, conversationId)) {
              liveMessageCoalescer.schedule(cloneChatMessage(update.message), update.kind);
              setResponseActive(true);
            }
          }).then(async (terminal) => {
            if (terminal && isCurrentChatScope(workspacePath, conversationId)) {
              liveMessageCoalescer.flushNow(cloneChatMessage(terminal.message));
              setTranscriptRefreshVersion((current) => current + 1);
              if (terminal.message.assistant?.status === 'stopped') {
                await context.loadScope(workspacePath, conversationId);
              } else {
                await context.ensureReady(workspacePath, conversationId);
              }
              if (isCurrentChatScope(workspacePath, conversationId)) {
                setResponseActive(false);
              }
            }
          }).catch((cause) => {
            if (isCurrentChatScope(workspacePath, conversationId)) {
              setError(formatRuntimeStartError(cause, t, 'shell.error.chatResponseStart'));
              setResponseActive(false);
            }
          });
        } else {
          void context.ensureReady(workspacePath, conversationId);
        }
      }).catch(() => {
        if (isCurrentChatScope(workspacePath, conversationId)) {
          setError(t('shell.error.chatToolState'));
        }
      });
    }
    return () => {
      if (activeScopeKey) {
        localStreamScopesRef.current.delete(activeScopeKey);
      }
      liveMessageCoalescer.cancel();
    };
  }, [activeConversation?.id, activeWorkspace?.path, activeWorkspace?.status, activeConversationIdRef, chatRuntimeAvailable, chatStreamingController, chatToolApprovalController, chatTurnQueueController, context.activate, context.ensureReady, context.loadScope, context.reset, context.syncScope, isCurrentChatScope, liveMessageCoalescer, setError, t]);

  const applyStreamingUpdate = useCallback((
    workspacePath: string,
    conversationId: string,
    update: ChatStreamingUpdate,
  ) => {
    if (!isCurrentChatScope(workspacePath, conversationId)) {
      return;
    }
    liveMessageCoalescer.schedule(cloneChatMessage(update.message), update.kind);
    setError(null);
    const status = update.message.assistant?.status;
    if (status !== undefined && isTerminalChatAssistantStatus(status)) {
      // 终端事件（completed/stopped/failed）必须立刻释放输入框：外层
      // start/stop/retry 的 Promise 可能已经先行结束，不再有人负责复位
      // responseActive，否则一次失败就会让对话框永久禁用。
      setResponseActive(false);
      setTranscriptRefreshVersion((current) => current + 1);
      // 刷新 context 预算（终端态可能带有最新的 usage 数据）。
      context.loadScope(workspacePath, conversationId).catch(() => undefined);
    } else {
      setResponseActive(true);
    }
  }, [isCurrentChatScope, context.loadScope, liveMessageCoalescer, setError]);

  const drainQueuedTurns = useCallback((workspacePath: string, conversationId: string) => {
    if (!isCurrentChatScope(workspacePath, conversationId)) return;
    const scopeKey = chatComposerScopeKey(workspacePath, conversationId);
    if (queueDrainScopesRef.current.has(scopeKey)) return;
    queueDrainScopesRef.current.add(scopeKey);

    void (async () => {
      try {
        let shouldContinue = true;
        while (shouldContinue) {
          if (isCurrentChatScope(workspacePath, conversationId)) {
            setResponseActive(true);
            setResponseStopping(false);
            setAssistantActionMessageId(null);
            setError(null);
          }
          const contextReady = await context.ensureReady(workspacePath, conversationId);
          if (!contextReady || !isCurrentChatScope(workspacePath, conversationId)) return;
          const result = await chatTurnQueueController.consumeNext(
            chatComposerScopeInput(workspacePath, conversationId),
            (update) => {
              if (!isCurrentChatScope(workspacePath, conversationId)) return;
              setQueueSnapshot(update.queue);
              void context.loadScope(workspacePath, conversationId);
              if (update.streaming) applyStreamingUpdate(workspacePath, conversationId, update.streaming);
            },
            t('chat.queue.sendFailed'),
          );
          if (!result || !isCurrentChatScope(workspacePath, conversationId)) return;
          setQueueSnapshot(result.queue);
          void context.loadScope(workspacePath, conversationId);
          liveMessageCoalescer.flushNow(cloneChatMessage(result.terminal.message));
          setTranscriptRefreshVersion((current) => current + 1);
          const stopped = result.terminal.message.assistant?.status === 'stopped';
          if (stopped) {
            await context.loadScope(workspacePath, conversationId);
          } else {
            const terminalContextReady = await context.ensureReady(workspacePath, conversationId);
            if (!terminalContextReady || !isCurrentChatScope(workspacePath, conversationId)) return;
          }
          setResponseActive(false);

          const latest = await chatTurnQueueController.list(chatComposerScopeInput(workspacePath, conversationId));
          if (!latest || !isCurrentChatScope(workspacePath, conversationId)) return;
          setQueueSnapshot(latest);
          shouldContinue = !stopped && !latest.paused && latest.items[0]?.status === 'queued';
        }
      } catch (cause) {
        if (isCurrentChatScope(workspacePath, conversationId)) {
          setError(t('shell.error.chatQueue'));
          setResponseActive(false);
        }
      } finally {
        queueDrainScopesRef.current.delete(scopeKey);
        if (isCurrentChatScope(workspacePath, conversationId)) {
          setResponseStopping(false);
          setAssistantActionMessageId(null);
          setResponseActive(false);
        }
      }
    })();
  }, [applyStreamingUpdate, chatTurnQueueController, context.ensureReady, isCurrentChatScope, context.loadScope, t]);

  const startAssistantResponse = useCallback((result: SendChatMessageResult) => {
    if (!isCurrentChatScope(result.workspacePath, result.conversationId)) {
      return;
    }
    const scopeKey = chatComposerScopeKey(result.workspacePath, result.conversationId);
    localStreamScopesRef.current.add(scopeKey);
    setTranscriptRefreshVersion((current) => current + 1);
    setResponseActive(true);
    setResponseStopping(false);
    setAssistantActionMessageId(null);
    setError(null);

    void (async () => {
      try {
        const terminal = await chatStreamingController.startResponse(
          startChatResponseInput(
            result.workspacePath,
            result.conversationId,
            result.message.id,
            result.acceptedContext.modelId,
            result.acceptedContext.taskConstraint ?? result.acceptedContext.modeId,
          ),
          (update) => applyStreamingUpdate(result.workspacePath, result.conversationId, update),
        );
        if (!terminal || !isCurrentChatScope(result.workspacePath, result.conversationId)) {
          return;
        }
        setLiveAssistantMessage(cloneChatMessage(terminal.message));
        setTranscriptRefreshVersion((current) => current + 1);
        if (terminal.message.assistant?.status === 'stopped') {
          await context.loadScope(result.workspacePath, result.conversationId);
        } else {
          await context.ensureReady(result.workspacePath, result.conversationId);
        }
      } catch (cause) {
        if (isCurrentChatScope(result.workspacePath, result.conversationId)) {
          setError(formatRuntimeStartError(cause, t, 'shell.error.chatResponseStart'));
        }
      } finally {
        localStreamScopesRef.current.delete(scopeKey);
        if (isCurrentChatScope(result.workspacePath, result.conversationId)) {
          setResponseActive(false);
          setResponseStopping(false);
          setAssistantActionMessageId(null);
        }
      }
    })();
  }, [applyStreamingUpdate, chatStreamingController, context.ensureReady, isCurrentChatScope, context.loadScope, t]);

  const stopAssistantResponse = useCallback(() => {
    const message = liveAssistantMessage;
    const assistant = message?.assistant;
    if (
      !message ||
      !assistant ||
      !isActiveChatAssistantStatus(assistant.status) ||
      responseStopping ||
      !isCurrentChatScope(message.workspacePath, message.conversationId)
    ) {
      return;
    }
    const input = chatResponseActionInput(message.workspacePath, message.conversationId, message.id);
    setResponseStopping(true);
    setAssistantActionMessageId(message.id);
    setError(null);

    void (async () => {
      try {
        const pausedQueue = await chatTurnQueueController.pause(chatComposerScopeInput(
          input.workspacePath,
          input.conversationId,
        ));
        if (pausedQueue && isCurrentChatScope(input.workspacePath, input.conversationId)) {
          setQueueSnapshot(pausedQueue);
        }
        const terminal = await chatStreamingController.stopResponse(input);
        if (!terminal || !isCurrentChatScope(input.workspacePath, input.conversationId)) {
          return;
        }
        setLiveAssistantMessage(cloneChatMessage(terminal.message));
        setTranscriptRefreshVersion((current) => current + 1);
        await context.loadScope(input.workspacePath, input.conversationId);
        if (isCurrentChatScope(input.workspacePath, input.conversationId)) setResponseActive(false);
      } catch {
        if (isCurrentChatScope(input.workspacePath, input.conversationId)) {
          setError(t('shell.error.chatResponseStop'));
        }
      } finally {
        if (isCurrentChatScope(input.workspacePath, input.conversationId)) {
          setResponseStopping(false);
          setAssistantActionMessageId(null);
        }
      }
    })();
  }, [chatStreamingController, chatTurnQueueController, isCurrentChatScope, liveAssistantMessage, context.loadScope, responseStopping, t]);

  const retryAssistantResponse = useCallback((message: ChatMessage) => {
    const assistant = message.assistant;
    if (
      !assistant ||
      !isRetryableChatAssistantStatus(assistant.status) ||
      responseActive ||
      assistantActionMessageId !== null ||
      !isCurrentChatScope(message.workspacePath, message.conversationId)
    ) {
      return;
    }
    const input = chatResponseActionInput(message.workspacePath, message.conversationId, message.id);
    const scopeKey = chatComposerScopeKey(input.workspacePath, input.conversationId);
    localStreamScopesRef.current.add(scopeKey);
    setLiveAssistantMessage(cloneChatMessage(message));
    setResponseActive(true);
    setResponseStopping(false);
    setAssistantActionMessageId(message.id);
    setError(null);

    void (async () => {
      try {
        const terminal = await chatStreamingController.retryResponse(
          input,
          (update) => applyStreamingUpdate(input.workspacePath, input.conversationId, update),
        );
        if (!terminal || !isCurrentChatScope(input.workspacePath, input.conversationId)) {
          return;
        }
        setLiveAssistantMessage(cloneChatMessage(terminal.message));
        setTranscriptRefreshVersion((current) => current + 1);
        if (terminal.message.assistant?.status === 'stopped') {
          await context.loadScope(input.workspacePath, input.conversationId);
        } else {
          await context.ensureReady(input.workspacePath, input.conversationId);
        }
      } catch (cause) {
        if (isCurrentChatScope(input.workspacePath, input.conversationId)) {
          setError(formatRuntimeStartError(cause, t, 'shell.error.chatResponseRetry'));
        }
      } finally {
        localStreamScopesRef.current.delete(scopeKey);
        if (isCurrentChatScope(input.workspacePath, input.conversationId)) {
          setResponseActive(false);
          setResponseStopping(false);
          setAssistantActionMessageId(null);
        }
      }
    })();
  }, [applyStreamingUpdate, assistantActionMessageId, chatStreamingController, context.ensureReady, isCurrentChatScope, context.loadScope, responseActive, t]);

  const decideToolCall = useCallback((
    message: ChatMessage,
    call: ChatToolCallSnapshot,
    decision: ChatToolDecision,
  ) => {
    if (
      toolActionCallId !== null ||
      call.status !== 'awaitingApproval' ||
      !message.assistant ||
      !isCurrentChatScope(message.workspacePath, message.conversationId)
    ) {
      return;
    }
    const input = chatToolDecisionInput(
      message.workspacePath,
      message.conversationId,
      message.id,
      message.assistant.runId,
      message.assistant.attempt,
      call.id,
      decision,
    );
    setToolActionCallId(call.id);
    setError(null);
    void chatToolApprovalController.decideToolCall(input).then((result) => {
      if (result && isCurrentChatScope(input.workspacePath, input.conversationId)) {
        setLiveAssistantMessage(cloneChatMessage(result.message));
      }
    }).catch(() => {
      if (isCurrentChatScope(input.workspacePath, input.conversationId)) {
        setError(t('shell.error.chatToolDecision'));
      }
    }).finally(() => {
      if (isCurrentChatScope(input.workspacePath, input.conversationId)) setToolActionCallId(null);
    });
  }, [chatToolApprovalController, isCurrentChatScope, t, toolActionCallId]);

  const handleQueued = useCallback((result: ChatTurnQueueEnqueueResult) => {
    if (!isCurrentChatScope(result.workspacePath, result.conversationId)) return;
    setQueueSnapshot(result.snapshot);
    setError(null);
    void context.loadScope(result.workspacePath, result.conversationId);
  }, [isCurrentChatScope, context.loadScope]);

  const removeQueuedTurn = useCallback((queueItemId: string) => {
    const workspacePath = activeWorkspacePathRef.current;
    const conversationId = activeConversationIdRef.current;
    if (!workspacePath || !conversationId || queueActionItemId !== null) return;
    setQueueActionItemId(queueItemId);
    setError(null);
    void chatTurnQueueController.remove(chatTurnQueueActionInput(
      workspacePath,
      conversationId,
      queueItemId,
    )).then((snapshot) => {
      if (snapshot && isCurrentChatScope(workspacePath, conversationId)) {
        setQueueSnapshot(snapshot);
        void context.loadScope(workspacePath, conversationId);
      }
    }).catch(() => {
      if (isCurrentChatScope(workspacePath, conversationId)) setError(t('shell.error.chatQueueRemove'));
    }).finally(() => {
      if (isCurrentChatScope(workspacePath, conversationId)) setQueueActionItemId(null);
    });
  }, [chatTurnQueueController, isCurrentChatScope, context.loadScope, queueActionItemId, t]);

  const resumeQueue = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    const conversationId = activeConversationIdRef.current;
    if (!workspacePath || !conversationId || queueResumePending) return;
    setQueueResumePending(true);
    setError(null);
    void (async () => {
      try {
        const snapshot = await chatTurnQueueController.resume(chatComposerScopeInput(workspacePath, conversationId));
        if (!snapshot) return;
        await context.ensureReady(workspacePath, conversationId, true);
        if (isCurrentChatScope(workspacePath, conversationId)) setQueueSnapshot(snapshot);
      } catch {
        if (isCurrentChatScope(workspacePath, conversationId)) setError(t('shell.error.chatQueueResume'));
      } finally {
        if (isCurrentChatScope(workspacePath, conversationId)) setQueueResumePending(false);
      }
    })();
  }, [chatTurnQueueController, context.ensureReady, isCurrentChatScope, queueResumePending, t]);


  /** Re-point every chat controller at a scope (first send, conversation activation). */
  const setScope = useCallback((workspacePath: string | null, conversationId: string | null) => {
    chatTranscriptController.setActiveScope(workspacePath, conversationId);
    chatComposerController.setActiveScope(workspacePath, conversationId);
    chatStreamingController.setActiveScope(workspacePath, conversationId);
    chatToolApprovalController.setActiveScope(workspacePath, conversationId);
    chatTurnQueueController.setActiveScope(workspacePath, conversationId);
  }, [chatComposerController, chatStreamingController, chatToolApprovalController, chatTranscriptController, chatTurnQueueController]);

  /**
   * Workspace switch: the transcript keeps the workspace even when the runtime is gone
   * (its scope is the workspace itself), while every runtime controller and every piece of
   * runtime state is dropped.
   */
  const resetForWorkspace = useCallback((workspacePath: string | null, runtimeAvailable: boolean) => {
    const runtimeWorkspacePath = runtimeAvailable ? workspacePath : null;
    localStreamScopesRef.current.clear();
    chatTranscriptController.setActiveScope(workspacePath, null);
    chatStreamingController.setActiveScope(runtimeWorkspacePath, null);
    chatToolApprovalController.setActiveScope(runtimeWorkspacePath, null);
    chatTurnQueueController.setActiveScope(runtimeWorkspacePath, null);
    setLiveAssistantMessage(null);
    setResponseActive(false);
    setResponseStopping(false);
    setAssistantActionMessageId(null);
    setToolActionCallId(null);
    setQueueSnapshot(null);
    setQueueActionItemId(null);
    setQueueResumePending(false);
  }, [chatStreamingController, chatToolApprovalController, chatTranscriptController, chatTurnQueueController]);

  /** The shell refreshes the transcript after a cron handoff lands in a conversation. */
  const bumpTranscriptVersion = useCallback(() => setTranscriptRefreshVersion((current) => current + 1), []);

  return {
    state: {
      transcriptRefreshVersion,
      liveAssistantMessage,
      responseActive,
      responseStopping,
      assistantActionMessageId,
      toolActionCallId,
      queueSnapshot,
      queueActionItemId,
      queueResumePending,
    },
    handlers: {
      drainQueuedTurns,
      startAssistantResponse,
      stopAssistantResponse,
      retryAssistantResponse,
      decideToolCall,
      handleQueued,
      removeQueuedTurn,
      resumeQueue,
    },
    transcriptController: chatTranscriptController,
    composerController: chatComposerController,
    streamingController: chatStreamingController,
    toolApprovalController: chatToolApprovalController,
    queueController: chatTurnQueueController,
    setScope,
    resetForWorkspace,
    bumpTranscriptVersion,
  };
}
