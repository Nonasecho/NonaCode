import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { CircleHelp, Code2, Sparkles, Zap } from 'lucide-react';
import type { AppServices } from './createAppServices';
import type { HealthStatus } from '../domain/health';
import type { PipelineSummary } from '../domain/pipeline';
import type { QuickAction, ToolAction } from '../domain/capability';
import {
  conversationListInput,
  conversationScopedInput,
  createConversationInput,
  renameConversationInput,
  setConversationPinnedInput,
  setConversationSharedInput,
  type ConversationSummary,
} from '../domain/conversation';
import type { HistoryMessageSegment } from '../domain/historySearch';
import {
  chatComposerScopeInput,
  chatComposerScopeKey,
  type SendChatMessageResult,
} from '../domain/chatComposer';
import {
  chatResponseActionInput,
  isActiveChatAssistantStatus,
  isRetryableChatAssistantStatus,
  startChatResponseInput,
  type ChatStreamingUpdate,
} from '../domain/chatStreaming';
import { cloneChatMessage, type ChatMessage } from '../domain/chatTranscript';
import {
  chatToolDecisionInput,
  chatToolFollowInput,
  chatToolScopeInput,
  type ChatToolCallSnapshot,
  type ChatToolDecision,
} from '../domain/chatTools';
import {
  chatTurnQueueActionInput,
  type ChatTurnQueueEnqueueResult,
  type ChatTurnQueueSnapshot,
} from '../domain/chatTurnQueue';
import type { Workspace, WorkspaceCatalog } from '../domain/workspace';
import { Sidebar } from '../components/Sidebar';
import { AppHeader } from '../components/AppHeader';
import { WorkspaceWelcome } from '../components/WorkspaceWelcome';
import { RightSidebar } from '../components/RightSidebar';
import { PipelineController } from '../features/pipeline/PipelineController';
import { ConversationCatalogController } from '../features/conversations/ConversationCatalogController';
import { HistorySearchController } from '../features/history-search/HistorySearchController';
import { HistorySearchPanel } from '../features/history-search/HistorySearchPanel';
import { LocatedHistorySegment } from '../features/history-search/LocatedHistorySegment';
import { ChatTranscriptController } from '../features/chat/ChatTranscriptController';
import { ChatTranscriptPanel } from '../features/chat/ChatTranscriptPanel';
import { ChatComposerController } from '../features/chat-composer/ChatComposerController';
import { ChatComposer } from '../features/chat-composer/ChatComposer';
import { ChatStreamingController } from '../features/chat-streaming/ChatStreamingController';
import { ChatToolApprovalController } from '../features/chat-tools/ChatToolApprovalController';
import { ChatTurnQueueController } from '../features/chat-queue/ChatTurnQueueController';

export type AppView = 'workbench' | 'skills' | 'mcp';

export interface FeatureSlot {
  view: AppView;
  label: string;
  icon: LucideIcon;
  render: () => React.ReactNode;
}

export function AppShell({ services }: { services: AppServices }) {
  const [activeView, setActiveView] = useState<AppView>('workbench');
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [workspaceCatalog, setWorkspaceCatalog] = useState<WorkspaceCatalog | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(true);
  const [workspaceMutation, setWorkspaceMutation] = useState<string | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [pipelines, setPipelines] = useState<PipelineSummary[]>([]);
  const [pipelinesLoading, setPipelinesLoading] = useState(false);
  const [pipelineError, setPipelineError] = useState<string | null>(null);
  const [composerDrafts, setComposerDrafts] = useState(() => new Map<string, string>());
  const [transcriptRefreshVersion, setTranscriptRefreshVersion] = useState(0);
  const [liveAssistantMessage, setLiveAssistantMessage] = useState<ChatMessage | null>(null);
  const [responseActive, setResponseActive] = useState(false);
  const [responseStopping, setResponseStopping] = useState(false);
  const [assistantActionMessageId, setAssistantActionMessageId] = useState<string | null>(null);
  const [toolActionCallId, setToolActionCallId] = useState<string | null>(null);
  const [queueSnapshot, setQueueSnapshot] = useState<ChatTurnQueueSnapshot | null>(null);
  const [queueActionItemId, setQueueActionItemId] = useState<string | null>(null);
  const [queueResumePending, setQueueResumePending] = useState(false);
  const [chatStreamingError, setChatStreamingError] = useState<string | null>(null);
  const [creatingPipeline, setCreatingPipeline] = useState(false);
  const [quickActions, setQuickActions] = useState<QuickAction[]>([]);
  const [toolActions, setToolActions] = useState<ToolAction[]>([]);
  const [pipelineQuickPrompt, setPipelineQuickPrompt] = useState('');
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationTotal, setConversationTotal] = useState(0);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [conversationNextCursor, setConversationNextCursor] = useState<string | null>(null);
  const [conversationLoading, setConversationLoading] = useState(false);
  const [conversationLoadingMore, setConversationLoadingMore] = useState(false);
  const [conversationMutation, setConversationMutation] = useState<string | null>(null);
  const [conversationError, setConversationError] = useState<string | null>(null);
  const [historySearchOpen, setHistorySearchOpen] = useState(false);
  const [locatedHistorySegment, setLocatedHistorySegment] = useState<HistoryMessageSegment | null>(null);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const catalogRequestEpoch = useRef(0);
  const activeWorkspacePathRef = useRef<string | null>(null);
  const activeConversationIdRef = useRef<string | null>(null);
  const workspaceOperationRef = useRef(false);
  const pipelineCreationRef = useRef(false);
  const queueDrainScopesRef = useRef(new Set<string>());
  const pipelineController = useMemo(() => new PipelineController(services.pipeline), [services.pipeline]);
  const conversationController = useMemo(
    () => new ConversationCatalogController(services.conversationCatalog),
    [services.conversationCatalog],
  );
  const historySearchController = useMemo(
    () => new HistorySearchController(services.historySearch),
    [services.historySearch],
  );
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

  const activeWorkspace = useMemo(
    () =>
      workspaceCatalog?.projects.find((workspace) => workspace.path === workspaceCatalog.activePath) ?? null,
    [workspaceCatalog],
  );
  const activeConversation = useMemo(
    () => conversations.find((conversation) => conversation.id === activeConversationId) ?? null,
    [activeConversationId, conversations],
  );
  const activeComposerScopeKey = activeWorkspace && activeConversation
    ? chatComposerScopeKey(activeWorkspace.path, activeConversation.id)
    : null;
  const composerDraft = activeComposerScopeKey ? composerDrafts.get(activeComposerScopeKey) ?? '' : '';
  const workspaceReady = activeWorkspace?.status === 'available';
  const workspaceInteractionDisabled = workspaceLoading || workspaceMutation !== null || creatingPipeline || conversationMutation !== null;
  const pipelineCreationDisabled = workspaceLoading || !workspaceReady || workspaceMutation !== null || conversationMutation !== null;

  const updateComposerDraft = useCallback((value: string) => {
    if (!activeComposerScopeKey) {
      return;
    }
    setComposerDrafts((current) => {
      const next = new Map(current);
      if (value) {
        next.set(activeComposerScopeKey, value);
      } else {
        next.delete(activeComposerScopeKey);
      }
      return next;
    });
  }, [activeComposerScopeKey]);

  useEffect(() => {
    services.health
      .check()
      .then((status) => {
        setHealth(status);
        setError(null);
      })
      .catch((err) => setError(String(err)));
  }, [services.health]);

  useEffect(() => {
    services.capability.getQuickActions().then(setQuickActions).catch(() => {});
    services.capability.getToolActions().then(setToolActions).catch(() => {});
    services.capability.getPipelineQuickPrompt().then((p) => setPipelineQuickPrompt(p.prompt)).catch(() => {});
  }, [services.capability]);

  const applyWorkspaceCatalog = useCallback((catalog: WorkspaceCatalog, epoch: number) => {
    if (epoch !== catalogRequestEpoch.current) {
      return false;
    }

    const nextActive = catalog.projects.find((workspace) => workspace.path === catalog.activePath) ?? null;
    pipelineController.setActiveWorkspacePath(nextActive?.path ?? null);
    conversationController.setActiveWorkspacePath(nextActive?.path ?? null);
    historySearchController.setActiveWorkspacePath(nextActive?.path ?? null);
    chatTranscriptController.setActiveScope(nextActive?.path ?? null, null);
    chatStreamingController.setActiveScope(nextActive?.path ?? null, null);
    chatToolApprovalController.setActiveScope(nextActive?.path ?? null, null);
    chatTurnQueueController.setActiveScope(nextActive?.path ?? null, null);
    activeWorkspacePathRef.current = nextActive?.path ?? null;
    activeConversationIdRef.current = null;
    setPipelines([]);
    setPipelineError(null);
    setPipelinesLoading(nextActive?.status === 'available');
    setConversations([]);
    setConversationTotal(0);
    setActiveConversationId(null);
    setConversationNextCursor(null);
    setConversationError(null);
    setConversationLoading(nextActive?.status === 'available');
    setHistorySearchOpen(false);
    setLocatedHistorySegment(null);
    setLiveAssistantMessage(null);
    setResponseActive(false);
    setResponseStopping(false);
    setAssistantActionMessageId(null);
    setToolActionCallId(null);
    setQueueSnapshot(null);
    setQueueActionItemId(null);
    setQueueResumePending(false);
    setChatStreamingError(null);
    setWorkspaceCatalog(catalog);
    setWorkspaceError(null);
    return true;
  }, [chatStreamingController, chatToolApprovalController, chatTranscriptController, chatTurnQueueController, conversationController, historySearchController, pipelineController]);

  useEffect(() => {
    const epoch = ++catalogRequestEpoch.current;
    services.workspace
      .list()
      .then((catalog) => {
        applyWorkspaceCatalog(catalog, epoch);
      })
      .catch((err) => {
        if (epoch === catalogRequestEpoch.current) {
          setWorkspaceError(String(err));
        }
      })
      .finally(() => {
        if (epoch === catalogRequestEpoch.current) {
          setWorkspaceLoading(false);
        }
      });
  }, [applyWorkspaceCatalog, services.workspace]);

  useEffect(() => {
    activeWorkspacePathRef.current = activeWorkspace?.path ?? null;
  }, [activeWorkspace?.path]);

  useEffect(() => {
    const workspacePath = activeWorkspace?.status === 'available' ? activeWorkspace.path : null;
    const conversationId = workspacePath ? activeConversation?.id ?? null : null;
    activeConversationIdRef.current = conversationId;
    chatStreamingController.setActiveScope(workspacePath, conversationId);
    chatToolApprovalController.setActiveScope(workspacePath, conversationId);
    chatTurnQueueController.setActiveScope(workspacePath, conversationId);
    setLiveAssistantMessage(null);
    setResponseActive(Boolean(
      workspacePath &&
      conversationId &&
      queueDrainScopesRef.current.has(chatComposerScopeKey(workspacePath, conversationId))
    ));
    setResponseStopping(false);
    setAssistantActionMessageId(null);
    setToolActionCallId(null);
    setQueueSnapshot(null);
    setQueueActionItemId(null);
    setQueueResumePending(false);
    setChatStreamingError(null);

    if (!workspacePath || !conversationId) return;
    const scope = chatComposerScopeInput(workspacePath, conversationId);
    void chatTurnQueueController.list(scope).then((snapshot) => {
      if (snapshot && isCurrentChatScopeRef(activeWorkspacePathRef, activeConversationIdRef, workspacePath, conversationId)) {
        setQueueSnapshot(snapshot);
      }
    }).catch((cause) => {
      if (isCurrentChatScopeRef(activeWorkspacePathRef, activeConversationIdRef, workspacePath, conversationId)) {
        setChatStreamingError(String(cause));
      }
    });
    void chatToolApprovalController.getScopeState(chatToolScopeInput(workspacePath, conversationId)).then((state) => {
      if (!state || !isCurrentChatScopeRef(activeWorkspacePathRef, activeConversationIdRef, workspacePath, conversationId)) return;
      if (state.message?.assistant && isActiveChatAssistantStatus(state.message.assistant.status)) {
        setLiveAssistantMessage(cloneChatMessage(state.message));
        setResponseActive(true);
        void chatToolApprovalController.followScope(chatToolFollowInput(
          workspacePath,
          conversationId,
          state.message.id,
        ), (update) => {
          if (isCurrentChatScopeRef(activeWorkspacePathRef, activeConversationIdRef, workspacePath, conversationId)) {
            setLiveAssistantMessage(cloneChatMessage(update.message));
            setResponseActive(Boolean(update.message.assistant && isActiveChatAssistantStatus(update.message.assistant.status)));
          }
        }).then((terminal) => {
          if (terminal && isCurrentChatScopeRef(activeWorkspacePathRef, activeConversationIdRef, workspacePath, conversationId)) {
            setLiveAssistantMessage(cloneChatMessage(terminal.message));
            setResponseActive(false);
            setTranscriptRefreshVersion((current) => current + 1);
          }
        }).catch((cause) => {
          if (isCurrentChatScopeRef(activeWorkspacePathRef, activeConversationIdRef, workspacePath, conversationId)) {
            setChatStreamingError(String(cause));
          }
        });
      }
    }).catch((cause) => {
      if (isCurrentChatScopeRef(activeWorkspacePathRef, activeConversationIdRef, workspacePath, conversationId)) {
        setChatStreamingError(String(cause));
      }
    });
  }, [activeConversation?.id, activeWorkspace?.path, activeWorkspace?.status, chatStreamingController, chatToolApprovalController, chatTurnQueueController]);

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
      if (page === null) {
        return;
      }
      completedCurrentRequest = true;
      setConversations((current) => (loadingMore ? [...current, ...page.items] : page.items));
      setConversationNextCursor(page.nextCursor);
      setConversationTotal(page.total);
      setActiveConversationId(page.activeConversationId);
      setConversationError(null);
    } catch (err) {
      completedCurrentRequest = true;
      if (!loadingMore) {
        setConversations([]);
        setConversationTotal(0);
        setConversationNextCursor(null);
      }
      setConversationError(String(err));
    } finally {
      if (completedCurrentRequest && activeWorkspacePathRef.current === workspacePath) {
        if (loadingMore) {
          setConversationLoadingMore(false);
        } else {
          setConversationLoading(false);
        }
      }
    }
  }, [conversationController]);

  useEffect(() => {
    if (!activeWorkspace || activeWorkspace.status !== 'available') {
      conversationController.setActiveWorkspacePath(null);
      setConversations([]);
      setConversationTotal(0);
      setActiveConversationId(null);
      setConversationNextCursor(null);
      setConversationError(null);
      setConversationLoading(false);
      setConversationLoadingMore(false);
      return;
    }
    void refreshConversations(activeWorkspace.path);
  }, [activeWorkspace, conversationController, refreshConversations]);

  const refreshPipelines = useCallback(async (cwd: string) => {
    let completedCurrentRequest = false;
    setPipelinesLoading(true);
    try {
      const result = await pipelineController.refresh(cwd);
      if (result === null) {
        return;
      }
      completedCurrentRequest = true;
      setPipelines(result);
      setPipelineError(null);
    } catch (err) {
      completedCurrentRequest = true;
      setPipelines([]);
      setPipelineError(String(err));
    } finally {
      if (completedCurrentRequest && activeWorkspacePathRef.current === cwd) {
        setPipelinesLoading(false);
      }
    }
  }, [pipelineController]);

  useEffect(() => {
    if (!activeWorkspace || activeWorkspace.status !== 'available') {
      pipelineController.setActiveWorkspacePath(null);
      setPipelines([]);
      setPipelineError(null);
      setPipelinesLoading(false);
      return;
    }
    void refreshPipelines(activeWorkspace.path);
  }, [activeWorkspace, pipelineController, refreshPipelines]);

  const addWorkspace = useCallback(async () => {
    if (workspaceOperationRef.current || pipelineCreationRef.current || workspaceLoading) {
      return;
    }

    workspaceOperationRef.current = true;
    const epoch = ++catalogRequestEpoch.current;
    setWorkspaceMutation('__add__');
    setWorkspaceError(null);
    try {
      const selectedPath = await services.platform.directory.pickDirectory('添加工作空间');
      if (!selectedPath) {
        return;
      }
      const catalog = await services.workspace.add(selectedPath);
      applyWorkspaceCatalog(catalog, epoch);
    } catch (err) {
      if (epoch === catalogRequestEpoch.current) {
        setWorkspaceError(String(err));
      }
    } finally {
      workspaceOperationRef.current = false;
      if (epoch === catalogRequestEpoch.current) {
        setWorkspaceMutation(null);
      }
    }
  }, [applyWorkspaceCatalog, services.workspace, workspaceLoading]);

  const refreshWorkspaces = useCallback(async () => {
    if (workspaceOperationRef.current || pipelineCreationRef.current || workspaceLoading) {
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
        setWorkspaceError(String(err));
      }
    } finally {
      workspaceOperationRef.current = false;
      if (epoch === catalogRequestEpoch.current) {
        setWorkspaceMutation(null);
      }
    }
  }, [applyWorkspaceCatalog, services.workspace, workspaceLoading]);

  const selectWorkspace = useCallback(
    async (workspace: Workspace) => {
      if (
        workspaceOperationRef.current ||
        pipelineCreationRef.current ||
        workspaceLoading ||
        workspace.status !== 'available' ||
        workspace.path === workspaceCatalog?.activePath
      ) {
        return;
      }

      workspaceOperationRef.current = true;
      const epoch = ++catalogRequestEpoch.current;
      setWorkspaceMutation(workspace.path);
      setWorkspaceError(null);
      try {
        const catalog = await services.workspace.setActive(workspace.path);
        applyWorkspaceCatalog(catalog, epoch);
      } catch (err) {
        if (epoch === catalogRequestEpoch.current) {
          setWorkspaceError(String(err));
        }
      } finally {
        workspaceOperationRef.current = false;
        if (epoch === catalogRequestEpoch.current) {
          setWorkspaceMutation(null);
        }
      }
    },
    [applyWorkspaceCatalog, services.workspace, workspaceCatalog?.activePath, workspaceLoading],
  );

  const removeWorkspace = useCallback(
    async (workspace: Workspace) => {
      if (
        workspaceOperationRef.current ||
        pipelineCreationRef.current ||
        workspaceLoading ||
        workspace.kind === 'default'
      ) {
        return;
      }
      const confirmed = await services.platform.confirm.confirm(
        `从列表移除"${workspace.name}"？\n\n不会删除磁盘目录、历史对话或任务记录。`,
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
          setWorkspaceError(String(err));
        }
      } finally {
        workspaceOperationRef.current = false;
        if (epoch === catalogRequestEpoch.current) {
          setWorkspaceMutation(null);
        }
      }
    },
    [applyWorkspaceCatalog, services.workspace, workspaceLoading],
  );

  const runConversationMutation = useCallback(
    async <T,>(
      mutationKey: string,
      operation: (workspacePath: string) => Promise<T | null>,
      onSuccess: (result: T, workspacePath: string) => void | Promise<void>,
    ) => {
      const workspacePath = activeWorkspace?.path;
      if (!workspacePath || conversationMutation) {
        return;
      }

      setConversationMutation(mutationKey);
      setConversationError(null);
      try {
        const result = await operation(workspacePath);
        if (result !== null) {
          await onSuccess(result, workspacePath);
        }
      } catch (err) {
        if (activeWorkspacePathRef.current === workspacePath) {
          setConversationError(String(err));
        }
      } finally {
        if (activeWorkspacePathRef.current === workspacePath) {
          setConversationMutation(null);
        }
      }
    },
    [activeWorkspace?.path, conversationController, conversationMutation],
  );

  const createConversation = useCallback(() => {
    void runConversationMutation(
      '__create__',
      (workspacePath) => conversationController.create(createConversationInput(workspacePath)),
      async (created, workspacePath) => {
        setLocatedHistorySegment(null);
        setActiveConversationId(created.id);
        await refreshConversations(workspacePath);
      },
    );
  }, [conversationController, refreshConversations, runConversationMutation]);

  const activateConversationById = useCallback((conversationId: string) => {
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
    const confirmed = await services.platform.confirm.confirm(`删除会话“${conversation.title}”？`);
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
  }, [conversationController, refreshConversations, runConversationMutation, services.platform.confirm]);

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

  const locateHistorySegment = useCallback((segment: HistoryMessageSegment) => {
    setLocatedHistorySegment(segment);
    setHistorySearchOpen(false);
    setActiveView('workbench');
    activateConversationById(segment.conversationId);
  }, [activateConversationById]);

  const createPipelineFromPrompt = useCallback(
    async (summary: string) => {
      const taskSummary = summary.trim();
      const workspacePath = activeWorkspace?.path;
      if (!taskSummary || !workspacePath || pipelineCreationRef.current || pipelineCreationDisabled) {
        return;
      }

      pipelineCreationRef.current = true;
      setCreatingPipeline(true);
      setPipelineError(null);
      try {
        await pipelineController.create({ cwd: workspacePath, taskSummary });
        setRightCollapsed(false);
        if (activeWorkspacePathRef.current === workspacePath) {
          await refreshPipelines(workspacePath);
        }
      } catch (err) {
        const failure = String(err);
        const epoch = ++catalogRequestEpoch.current;
        try {
          const catalog = await services.workspace.refresh();
          const applied = applyWorkspaceCatalog(catalog, epoch);
          if (applied && catalog.activePath === workspacePath) {
            setPipelineError(failure);
          }
        } catch (catalogErr) {
          if (epoch === catalogRequestEpoch.current) {
            setWorkspaceError(String(catalogErr));
            if (activeWorkspacePathRef.current === workspacePath) {
              setPipelineError(failure);
            }
          }
        }
      } finally {
        pipelineCreationRef.current = false;
        setCreatingPipeline(false);
      }
    },
    [
      activeWorkspace?.path,
      applyWorkspaceCatalog,
      pipelineCreationDisabled,
      pipelineController,
      refreshPipelines,
      services.workspace,
    ],
  );

  const isCurrentChatScope = useCallback((workspacePath: string, conversationId: string) => (
    workspacePath === activeWorkspacePathRef.current &&
    conversationId === activeConversationIdRef.current
  ), []);

  const applyStreamingUpdate = useCallback((
    workspacePath: string,
    conversationId: string,
    update: ChatStreamingUpdate,
  ) => {
    if (!isCurrentChatScope(workspacePath, conversationId)) {
      return;
    }
    setLiveAssistantMessage(cloneChatMessage(update.message));
    setResponseActive(Boolean(update.message.assistant && isActiveChatAssistantStatus(update.message.assistant.status)));
    setChatStreamingError(null);
  }, [isCurrentChatScope]);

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
            setChatStreamingError(null);
          }
          const result = await chatTurnQueueController.consumeNext(
            chatComposerScopeInput(workspacePath, conversationId),
            (update) => {
              if (!isCurrentChatScope(workspacePath, conversationId)) return;
              setQueueSnapshot(update.queue);
              if (update.streaming) applyStreamingUpdate(workspacePath, conversationId, update.streaming);
            },
          );
          if (!result || !isCurrentChatScope(workspacePath, conversationId)) return;
          setQueueSnapshot(result.queue);
          setLiveAssistantMessage(cloneChatMessage(result.terminal.message));
          setTranscriptRefreshVersion((current) => current + 1);
          setResponseActive(false);

          const latest = await chatTurnQueueController.list(chatComposerScopeInput(workspacePath, conversationId));
          if (!latest || !isCurrentChatScope(workspacePath, conversationId)) return;
          setQueueSnapshot(latest);
          const stopped = result.terminal.message.assistant?.status === 'stopped';
          shouldContinue = !stopped && !latest.paused && latest.items[0]?.status === 'queued';
        }
      } catch (cause) {
        if (isCurrentChatScope(workspacePath, conversationId)) {
          setChatStreamingError(String(cause));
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
  }, [applyStreamingUpdate, chatTurnQueueController, isCurrentChatScope]);

  const startAssistantResponse = useCallback((result: SendChatMessageResult) => {
    if (!isCurrentChatScope(result.workspacePath, result.conversationId)) {
      return;
    }
    setTranscriptRefreshVersion((current) => current + 1);
    setResponseActive(true);
    setResponseStopping(false);
    setAssistantActionMessageId(null);
    setChatStreamingError(null);

    void (async () => {
      try {
        const terminal = await chatStreamingController.startResponse(
          startChatResponseInput(
            result.workspacePath,
            result.conversationId,
            result.message.id,
            result.acceptedContext.modelId,
            result.acceptedContext.modeId,
          ),
          (update) => applyStreamingUpdate(result.workspacePath, result.conversationId, update),
        );
        if (!terminal || !isCurrentChatScope(result.workspacePath, result.conversationId)) {
          return;
        }
        setLiveAssistantMessage(cloneChatMessage(terminal.message));
        setTranscriptRefreshVersion((current) => current + 1);
      } catch (cause) {
        if (isCurrentChatScope(result.workspacePath, result.conversationId)) {
          setChatStreamingError(String(cause));
        }
      } finally {
        if (isCurrentChatScope(result.workspacePath, result.conversationId)) {
          setResponseActive(false);
          setResponseStopping(false);
          setAssistantActionMessageId(null);
        }
      }
    })();
  }, [applyStreamingUpdate, chatStreamingController, isCurrentChatScope]);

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
    setChatStreamingError(null);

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
        setResponseActive(false);
        setTranscriptRefreshVersion((current) => current + 1);
      } catch (cause) {
        if (isCurrentChatScope(input.workspacePath, input.conversationId)) {
          setChatStreamingError(String(cause));
        }
      } finally {
        if (isCurrentChatScope(input.workspacePath, input.conversationId)) {
          setResponseStopping(false);
          setAssistantActionMessageId(null);
        }
      }
    })();
  }, [chatStreamingController, chatTurnQueueController, isCurrentChatScope, liveAssistantMessage, responseStopping]);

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
    setLiveAssistantMessage(cloneChatMessage(message));
    setResponseActive(true);
    setResponseStopping(false);
    setAssistantActionMessageId(message.id);
    setChatStreamingError(null);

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
      } catch (cause) {
        if (isCurrentChatScope(input.workspacePath, input.conversationId)) {
          setChatStreamingError(String(cause));
        }
      } finally {
        if (isCurrentChatScope(input.workspacePath, input.conversationId)) {
          setResponseActive(false);
          setResponseStopping(false);
          setAssistantActionMessageId(null);
        }
      }
    })();
  }, [applyStreamingUpdate, assistantActionMessageId, chatStreamingController, isCurrentChatScope, responseActive]);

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
    setChatStreamingError(null);
    void chatToolApprovalController.decideToolCall(input).then((result) => {
      if (result && isCurrentChatScope(input.workspacePath, input.conversationId)) {
        setLiveAssistantMessage(cloneChatMessage(result.message));
      }
    }).catch((cause) => {
      if (isCurrentChatScope(input.workspacePath, input.conversationId)) {
        setChatStreamingError(String(cause));
      }
    }).finally(() => {
      if (isCurrentChatScope(input.workspacePath, input.conversationId)) setToolActionCallId(null);
    });
  }, [chatToolApprovalController, isCurrentChatScope, toolActionCallId]);

  const handleQueued = useCallback((result: ChatTurnQueueEnqueueResult) => {
    if (!isCurrentChatScope(result.workspacePath, result.conversationId)) return;
    setQueueSnapshot(result.snapshot);
    setChatStreamingError(null);
  }, [isCurrentChatScope]);

  const removeQueuedTurn = useCallback((queueItemId: string) => {
    const workspacePath = activeWorkspacePathRef.current;
    const conversationId = activeConversationIdRef.current;
    if (!workspacePath || !conversationId || queueActionItemId !== null) return;
    setQueueActionItemId(queueItemId);
    setChatStreamingError(null);
    void chatTurnQueueController.remove(chatTurnQueueActionInput(
      workspacePath,
      conversationId,
      queueItemId,
    )).then((snapshot) => {
      if (snapshot && isCurrentChatScope(workspacePath, conversationId)) setQueueSnapshot(snapshot);
    }).catch((cause) => {
      if (isCurrentChatScope(workspacePath, conversationId)) setChatStreamingError(String(cause));
    }).finally(() => {
      if (isCurrentChatScope(workspacePath, conversationId)) setQueueActionItemId(null);
    });
  }, [chatTurnQueueController, isCurrentChatScope, queueActionItemId]);

  const resumeQueue = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    const conversationId = activeConversationIdRef.current;
    if (!workspacePath || !conversationId || queueResumePending) return;
    setQueueResumePending(true);
    setChatStreamingError(null);
    void chatTurnQueueController.resume(chatComposerScopeInput(workspacePath, conversationId)).then((snapshot) => {
      if (snapshot && isCurrentChatScope(workspacePath, conversationId)) setQueueSnapshot(snapshot);
    }).catch((cause) => {
      if (isCurrentChatScope(workspacePath, conversationId)) setChatStreamingError(String(cause));
    }).finally(() => {
      if (isCurrentChatScope(workspacePath, conversationId)) setQueueResumePending(false);
    });
  }, [chatTurnQueueController, isCurrentChatScope, queueResumePending]);

  useEffect(() => {
    const workspacePath = activeWorkspace?.status === 'available' ? activeWorkspace.path : null;
    const conversationId = workspacePath ? activeConversation?.id ?? null : null;
    if (
      workspacePath &&
      conversationId &&
      !responseActive &&
      queueSnapshot &&
      !queueSnapshot.paused &&
      queueSnapshot.items[0]?.status === 'queued'
    ) {
      drainQueuedTurns(workspacePath, conversationId);
    }
  }, [activeConversation?.id, activeWorkspace?.path, activeWorkspace?.status, drainQueuedTurns, queueSnapshot, responseActive]);

  const statusText = useMemo(() => {
    if (error) {
      return '本地服务异常';
    }
    if (!health) {
      return '正在连接本地服务';
    }
    return `Record v${health.chatHistoryUserVersion} · Config v${health.configUserVersion} · Memory v${health.memoryIndexUserVersion}`;
  }, [error, health]);

  const notification = workspaceError ?? pipelineError ?? conversationError ?? chatStreamingError ?? error;
  const onDismissNotification = useCallback(() => {
    if (workspaceError) setWorkspaceError(null);
    if (pipelineError) setPipelineError(null);
    if (conversationError) setConversationError(null);
    if (chatStreamingError) setChatStreamingError(null);
    if (error) setError(null);
  }, [chatStreamingError, conversationError, error, pipelineError, workspaceError]);

  return (
    <main className="h-screen overflow-hidden bg-[#f7f8fb] text-slate-900">
      <div className="flex h-full">
        <Sidebar
          collapsed={leftCollapsed}
          onToggle={() => setLeftCollapsed((value) => !value)}
          activeView={activeView}
          onNavigate={setActiveView}
          health={health}
          workspaces={workspaceCatalog?.projects ?? []}
          activeWorkspace={activeWorkspace}
          loading={workspaceLoading}
          mutation={workspaceMutation}
          interactionDisabled={workspaceInteractionDisabled}
          error={workspaceError}
          onWorkspaceAdd={() => void addWorkspace()}
          onWorkspaceRefresh={() => void refreshWorkspaces()}
          onWorkspaceSelect={(workspace) => void selectWorkspace(workspace)}
          onWorkspaceRemove={(workspace) => void removeWorkspace(workspace)}
          conversations={conversations}
          conversationTotal={conversationTotal}
          activeConversationId={activeConversationId}
          conversationLoading={conversationLoading}
          conversationLoadingMore={conversationLoadingMore}
          conversationMutation={conversationMutation}
          conversationError={conversationError}
          conversationHasMore={conversationNextCursor !== null}
          conversationStatusMessage={conversationMutation ? '正在更新会话' : conversationError ?? ''}
          onConversationCreate={createConversation}
          onConversationRefresh={() => activeWorkspace && void refreshConversations(activeWorkspace.path)}
          onConversationLoadMore={loadMoreConversations}
          onConversationSelect={selectConversation}
          onConversationRename={renameConversation}
          onConversationDelete={(conversation) => void deleteConversation(conversation)}
          onConversationTogglePinned={toggleConversationPinned}
          onConversationToggleShared={toggleConversationShared}
        />

        <section className="relative flex min-w-0 flex-1 flex-col bg-white">
          <AppHeader
            statusText={statusText}
            hasError={Boolean(error)}
            activeWorkspace={activeWorkspace}
            searchOpen={historySearchOpen}
            onSearch={toggleHistorySearch}
          />

          {notification ? (
            <div className="mx-7 mt-1 flex items-center gap-3 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700">
              <span className="flex-1">{notification}</span>
              <button
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] hover:bg-rose-100"
                onClick={onDismissNotification}
                aria-label="关闭通知"
              >
                ✕
              </button>
            </div>
          ) : null}

          {historySearchOpen && activeWorkspace?.status === 'available' ? (
            <HistorySearchPanel
              controller={historySearchController}
              workspacePath={activeWorkspace.path}
              conversations={conversations}
              onClose={() => setHistorySearchOpen(false)}
              onLocated={locateHistorySegment}
            />
          ) : null}

          {activeView === 'workbench' ? (
            <>
              {locatedHistorySegment ? (
                <LocatedHistorySegment
                  segment={locatedHistorySegment}
                  queueVisible={Boolean(queueSnapshot && (queueSnapshot.items.length > 0 || queueSnapshot.paused))}
                  onClose={() => setLocatedHistorySegment(null)}
                />
              ) : activeWorkspace?.status === 'available' && activeConversation ? (
                <ChatTranscriptPanel
                  controller={chatTranscriptController}
                  workspacePath={activeWorkspace.path}
                  conversationId={activeConversation.id}
                  conversationTitle={activeConversation.title}
                  refreshVersion={transcriptRefreshVersion}
                  liveMessage={liveAssistantMessage}
                  assistantActionMessageId={assistantActionMessageId}
                  toolActionCallId={toolActionCallId}
                  queueVisible={Boolean(queueSnapshot && (queueSnapshot.items.length > 0 || queueSnapshot.paused))}
                  onRetryAssistant={retryAssistantResponse}
                  onToolDecision={decideToolCall}
                />
              ) : (
                <WorkspaceWelcome rightCollapsed={rightCollapsed} quickActions={quickActions} onQuickAction={updateComposerDraft} />
              )}
              <ChatComposer
                controller={chatComposerController}
                queueController={chatTurnQueueController}
                rightCollapsed={rightCollapsed}
                workspacePath={activeWorkspace?.status === 'available' ? activeWorkspace.path : null}
                conversationId={activeConversation?.id ?? null}
                draft={composerDraft}
                disabled={workspaceLoading || workspaceMutation !== null || conversationMutation !== null}
                responseActive={responseActive}
                responseStopping={responseStopping}
                canStopResponse={Boolean(
                  liveAssistantMessage?.assistant &&
                  isActiveChatAssistantStatus(liveAssistantMessage.assistant.status)
                )}
                queueSnapshot={queueSnapshot}
                queueActionItemId={queueActionItemId}
                queueResumePending={queueResumePending}
                onDraftChange={updateComposerDraft}
                onSent={startAssistantResponse}
                onQueued={handleQueued}
                onStopResponse={stopAssistantResponse}
                onRemoveQueued={removeQueuedTurn}
                onResumeQueue={resumeQueue}
              />
            </>
          ) : (
            <PlaceholderView view={activeView} />
          )}
        </section>

        {activeView === 'workbench' ? (
          <RightSidebar
            collapsed={rightCollapsed}
            onToggle={() => setRightCollapsed((value) => !value)}
            pipelines={pipelines}
            loading={pipelinesLoading}
            error={pipelineError}
            creatingPipeline={creatingPipeline}
            creationDisabled={pipelineCreationDisabled}
            activeWorkspace={activeWorkspace}
            toolActions={toolActions}
            onRefresh={() => activeWorkspace && void refreshPipelines(activeWorkspace.path)}
            onCreatePipeline={() => void createPipelineFromPrompt(pipelineQuickPrompt)}
          />
        ) : null}
      </div>
    </main>
  );
}

function PlaceholderView({ view }: { view: Exclude<AppView, 'workbench'> }) {
  const config = {
    skills: { icon: Sparkles, label: 'Skills' },
    mcp: { icon: Zap, label: 'MCP' },
  }[view];
  const Icon = config.icon;

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-8 pb-40">
      <div className="flex flex-col items-center">
        <div className="hero-mark">
          <Icon size={34} strokeWidth={2.2} />
        </div>
        <h1 className="mt-7 text-[20px] font-semibold text-slate-900">{config.label}</h1>
        <p className="mt-3 flex items-center gap-2 text-[14px] text-slate-500">
          <CircleHelp size={16} className="text-amber-500" />
          即将上线
        </p>
      </div>
    </div>
  );
}

function isCurrentChatScopeRef(
  workspaceRef: { current: string | null },
  conversationRef: { current: string | null },
  workspacePath: string,
  conversationId: string,
): boolean {
  return workspaceRef.current === workspacePath && conversationRef.current === conversationId;
}
