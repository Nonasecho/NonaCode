import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppServices } from './createAppServices';
import type { AppView } from '../domain/appView';
import type { HealthStatus } from '../domain/health';
import type { QuickAction } from '../domain/capability';
import type { ToolDockSurfaceCatalog, ToolDockSurfaceId } from '../domain/toolDock';
import {
  PENDING_CONVERSATION_ID,
  chatComposerScopeKey,
} from '../domain/chatComposer';
import {
  isActiveChatAssistantStatus,
} from '../domain/chatStreaming';
import {
  chatContextStateBlocksInteraction,
} from '../domain/chatContext';
import type { Workspace, WorkspaceCatalog } from '../domain/workspace';
import { createAppThemeMutation } from '../domain/appSettings';
import type { SettingsSection } from '../domain/settingsNavigation';
import { safeErrorMessage } from '../shared/safeErrorMessage';
import { resolveSystemLocale, useI18n } from '../i18n';
import { Sidebar } from '../components/Sidebar';
import { AppHeader, type AppHeaderDockState } from '../components/AppHeader';
import { CommandPaletteModal } from '../components/CommandPaletteModal';
import type { CommandPaletteActionId } from '../components/commandPalettePresentation';
import { ExtensionsHubHeader } from '../components/ExtensionsHubHeader';
import { RightSidebar } from '../components/RightSidebar';
import type { RightSidebarState } from '../components/rightSidebarState';
import { HistorySearchPanel } from '../features/history-search/HistorySearchPanel';
import { WorkspaceFilesView } from '../features/files/WorkspaceFilesView';
import { WorkspaceGitView } from '../features/git/WorkspaceGitView';
import { useCronTaskState } from '../features/cron/useCronTaskState';
import { useCronRunState } from '../features/cron/useCronRunState';
import { useAppSettingsState } from '../features/app-settings/useAppSettingsState';
import { useSystemToolsState } from '../features/system-tools/useSystemToolsState';
import { useToolDockState } from '../features/tool-dock/useToolDockState';
import { useTerminalJobsState } from '../features/terminal-jobs/useTerminalJobsState';
import { useTunnelState } from '../features/tunnel/useTunnelState';
import { SkillsWorkspaceView } from '../features/skills/SkillsWorkspaceView';
import { useSkillsScreenState } from './screens/useSkillsScreenState';
import { useExecutionCoordinationState } from './screens/useExecutionCoordinationState';
import { useProviderSettingsState } from './screens/useProviderSettingsState';
import { useAgentSettingsState } from './screens/useAgentSettingsState';
import { useStageWorkflowState } from './screens/useStageWorkflowState';
import { usePipelineState } from './screens/usePipelineState';
import { useChatContextState } from './screens/useChatContextState';
import { useConversationCatalogState } from './screens/useConversationCatalogState';
import { useChatRuntimeState } from './screens/useChatRuntimeState';
import { useChatIdleWorkState } from './screens/useChatIdleWorkState';
import { WorkbenchScreen } from './screens/WorkbenchScreen';
import { McpScreen } from './screens/McpScreen';
import { useFilesScreenState } from './screens/useFilesScreenState';
import { useGitScreenState } from './screens/useGitScreenState';
import { MemoryScreen } from './screens/MemoryScreen';
import { GitConfirmDialog } from './screens/GitConfirmDialog';
import { SettingsScreens } from './screens/SettingsScreens';
import { ShellNotificationBanner } from './screens/ShellNotificationBanner';
import { useShellNotificationState } from './screens/useShellNotificationState';
import { useWorkspaceCatalogState } from './screens/useWorkspaceCatalogState';
import { usePendingConversationState } from './screens/usePendingConversationState';
import { useShellRoutingState } from './screens/useShellRoutingState';
import { usePipelineCreationState } from './screens/usePipelineCreationState';

export function AppShell({
  services,
  chatRuntimeAvailable = true,
  initialRightDrawerOpen = false,
}: {
  services: AppServices;
  chatRuntimeAvailable?: boolean;
  /**
   * The right Tool Dock drawer is closed by default so the chat stays the
   * focus; suites that exercise the dock itself start with it open.
   */
  initialRightDrawerOpen?: boolean;
}) {
  const { t, setLocale } = useI18n();
  const [activeView, setActiveView] = useState<AppView>('workbench');
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('providers');
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [workspaceCatalog, setWorkspaceCatalog] = useState<WorkspaceCatalog | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(true);
  const [workspaceMutation, setWorkspaceMutation] = useState<string | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [composerDrafts, setComposerDrafts] = useState(() => new Map<string, string>());
  const [composerFocusVersion, setComposerFocusVersion] = useState(0);
  const [composerConfigurationVersion, setComposerConfigurationVersion] = useState(0);
  const [chatStreamingError, setChatStreamingError] = useState<string | null>(null);
  const [quickActions, setQuickActions] = useState<QuickAction[]>([]);
  const [toolDockCatalog, setToolDockCatalog] = useState<ToolDockSurfaceCatalog | null>(null);
  const toolDock = useToolDockState(toolDockCatalog);
  const [pendingNewConversationPath, setPendingNewConversationPath] = useState<string | null>(null);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(initialRightDrawerOpen);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const catalogRequestEpoch = useRef(0);
  const activeWorkspacePathRef = useRef<string | null>(null);
  const activeConversationIdRef = useRef<string | null>(null);
  const pendingNewConversationPathRef = useRef<string | null>(null);
  const cronHandoffProcessingRef = useRef<string | null>(null);
  const pendingConversationSubmissionsRef = useRef(new Map<string, symbol>());
  const activeWorkspace = useMemo(
    () => workspaceCatalog?.projects.find(
      (workspace) => workspace.path === workspaceCatalog.activePath,
    ) ?? null,
    [workspaceCatalog],
  );
  const conversationCatalog = useConversationCatalogState({
    services,
    t,
    activeWorkspace,
    activeWorkspacePathRef,
    pendingNewConversationPathRef,
    setPendingNewConversationPath,
  });


  const pipelineScreen = usePipelineState({
    services,
    t,
    activeWorkspace,
    activeWorkspacePathRef,
  });
  const terminalJobsState = useTerminalJobsState(
    services.terminal,
    services.backgroundJobs,
    activeWorkspace?.status === 'available' ? activeWorkspace.path : null,
  );
  const tunnelState = useTunnelState(
    services.tunnel,
    activeWorkspace?.status === 'available' ? activeWorkspace.path : null,
  );
  const cronTaskState = useCronTaskState(
    services.cronTasks,
    services.platform.confirm,
    activeView === 'settings' && settingsSection === 'cron',
  );
  const cronRunState = useCronRunState(
    services.cronRuns,
    activeView === 'settings' && settingsSection === 'cron',
    activeWorkspace?.status === 'available' ? activeWorkspace.path : null,
    conversationCatalog.state.activeConversationId,
    (snapshot) => cronTaskState.reconcileSnapshot?.(snapshot),
  );
  const appSettingsState = useAppSettingsState(
    services.appSettings,
    services.appUpdates,
    activeView === 'settings' && settingsSection === 'app',
  );
  const cancelAppSettingsWork = appSettingsState.cancelVisibleWork;
  const systemToolsState = useSystemToolsState(
    services.systemToolSettings,
    services.hooks,
    services.platform.confirm,
    activeView === 'settings' && settingsSection === 'tools',
  );
  const cancelSystemToolsWork = systemToolsState.cancelVisibleWork;
  const cronRunHandoffReceipt = cronRunState.handoffReceipt;
  const clearCronRunHandoffReceipt = cronRunState.clearHandoffReceipt;

  const [quickThemeOverride, setQuickThemeOverride] = useState<'light' | 'dark' | null>(null);
  const snapshotEffectiveTheme = appSettingsState.settingsSnapshot?.effectiveTheme;

  useEffect(() => {
    if (snapshotEffectiveTheme) {
      setQuickThemeOverride(null);
    }
  }, [snapshotEffectiveTheme]);

  const effectiveTheme = quickThemeOverride ?? snapshotEffectiveTheme;

  useEffect(() => {
    const root = document.documentElement;
    const language = appSettingsState.settingsSnapshot?.language;
    if (effectiveTheme) {
      root.dataset.appTheme = effectiveTheme;
      root.style.colorScheme = effectiveTheme;
    } else {
      delete root.dataset.appTheme;
      root.style.colorScheme = '';
    }
    root.lang = language === 'system' ? resolveSystemLocale() : (language ?? 'en');
    // 应用语言设置驱动 i18n 语言；'system' 在展示层解析为具体 Locale（AppLanguage 与 Locale 的关系见 i18n/index.tsx）。
    if (language) setLocale(language === 'system' ? resolveSystemLocale() : language);
  }, [
    effectiveTheme,
    appSettingsState.settingsSnapshot?.language,
    setLocale,
  ]);

  const handleToggleTheme = useCallback(() => {
    const current = effectiveTheme ?? (document.documentElement.dataset.appTheme === 'dark' ? 'dark' : 'light');
    const next: 'light' | 'dark' = current === 'dark' ? 'light' : 'dark';
    setQuickThemeOverride(next);
    if (activeView === 'settings' && settingsSection === 'app' && appSettingsState.settingsSnapshot) {
      void appSettingsState.setTheme(next);
      return;
    }
    void services.appSettings
      .loadSettings()
      .then((snap) => services.appSettings.mutateSettings(createAppThemeMutation(snap.revision, next)))
      .catch(() => undefined);
  }, [activeView, appSettingsState, effectiveTheme, services.appSettings, settingsSection]);

  const providerScreen = useProviderSettingsState({
    services,
    t,
    applyComposerConfigurationVersion: setComposerConfigurationVersion,
  });

  const agentScreen = useAgentSettingsState({ services, t });

  const stageScreen = useStageWorkflowState({ services, t, activeWorkspace });

  const executionViewActive = activeView === 'settings' && settingsSection === 'execution';
  const executionScreen = useExecutionCoordinationState({
    services,
    t,
    active: executionViewActive,
    activeWorkspace,
  });

  const {
    changeSettingsSection,
    openProviderSettings,
    locateHistorySegment,
    navigateToView,
    toggleHeaderSearch,
  } = useShellRoutingState({
    activeView,
    settingsSection,
    setSettingsSection,
    setActiveView,
    cancelAppSettingsWork,
    cancelSystemToolsWork,
    providerScreen,
    agentScreen,
    stageScreen,
    executionScreen,
    conversationCatalog,
  });

  useEffect(() => {
    if (activeView !== 'settings') return;
    if (settingsSection === 'providers') {
      void providerScreen.refresh();
    } else if (settingsSection === 'agents') {
      void agentScreen.refresh();
    }
  }, [activeView, agentScreen.refresh, providerScreen.refresh, settingsSection]);

  const skillsViewActive = activeView === 'skills';
  const skillsScreen = useSkillsScreenState({
    services,
    active: skillsViewActive,
    stageBinding: stageScreen.binding,
  });

  useEffect(() => {
    const stageSurfaceActive = (activeView === 'settings' && settingsSection === 'stages')
      || (activeView === 'skills' && skillsScreen.activeSection === 'library');
    if (!stageSurfaceActive) return;
    stageScreen.activate(activeWorkspace);
  }, [
    activeView,
    activeWorkspace?.path,
    activeWorkspace?.status,
    settingsSection,
    skillsScreen.activeSection,
    skillsScreen.libraryMutationVersion,
    stageScreen.activate,
  ]);

  const filesViewActive = activeView === 'files';
  const filesScreen = useFilesScreenState({
    services,
    t,
    active: filesViewActive,
    activeWorkspace,
    activeWorkspacePathRef,
  });
  const activeConversation = useMemo(
    () => conversationCatalog.state.conversations.find(
      (conversation) => conversation.id === conversationCatalog.state.activeConversationId,
    ) ?? null,
    [conversationCatalog.state.activeConversationId, conversationCatalog.state.conversations],
  );
  const activeComposerScopeKey = activeWorkspace && activeConversation
    ? chatComposerScopeKey(activeWorkspace.path, activeConversation.id)
    : null;
  // 待发模式草稿按 workspace 维度暂存，会话建立后自然切换到会话 scope key。
  const pendingComposerScopeKey = activeWorkspace && chatRuntimeAvailable && (
    pendingNewConversationPath === activeWorkspace.path
    || (conversationCatalog.state.conversationCatalogReady && conversationCatalog.state.conversationTotal === 0)
  )
    ? chatComposerScopeKey(activeWorkspace.path, PENDING_CONVERSATION_ID)
    : null;
  const pendingConversationEnabled = pendingComposerScopeKey !== null;
  const composerDraftScopeKey = activeComposerScopeKey ?? pendingComposerScopeKey;
  const composerDraft = composerDraftScopeKey ? composerDrafts.get(composerDraftScopeKey) ?? '' : '';
  const workspaceReady = activeWorkspace?.status === 'available';
  const workspaceInteractionDisabled = workspaceLoading || workspaceMutation !== null || pipelineScreen.creating || conversationCatalog.state.conversationMutation !== null || filesScreen.documentSaving;
  const pipelineCreationDisabled = workspaceLoading || !workspaceReady || workspaceMutation !== null || conversationCatalog.state.conversationMutation !== null;

  const gitViewActive = activeView === 'git';
  // Declared before the Git hook because the hook's view state carries it: the view now takes a
  // single `state` object (#7), and this cross-screen jump is one of its actions.
  const openGitChangeInFiles = useCallback((relativePath: string) => {
    if (!filesScreen.revealPath(relativePath)) return;
    // The selection is already set, so the Files effect loads the tree with it in
    // place; switching the view is all that is left.
    setActiveView('files');
  }, [filesScreen.revealPath]);

  const gitScreen = useGitScreenState({
    services,
    t,
    active: gitViewActive,
    activeWorkspace,
    activeWorkspacePathRef,
    onShowInFiles: openGitChangeInFiles,
  });

  const updateComposerDraft = useCallback((value: string) => {
    if (!composerDraftScopeKey) {
      return;
    }
    setComposerDrafts((current) => {
      const next = new Map(current);
      if (value) {
        next.set(composerDraftScopeKey, value);
      } else {
        next.delete(composerDraftScopeKey);
      }
      return next;
    });
  }, [composerDraftScopeKey]);

  const isCurrentChatScope = useCallback((workspacePath: string, conversationId: string) => (
    workspacePath === activeWorkspacePathRef.current &&
    conversationId === activeConversationIdRef.current
  ), []);

  /** The context projection writes into the shell's chat error slot. */
  const reportChatContextError = useCallback((message: string | null) => {
    setChatStreamingError(message);
  }, []);

  const chatContextScreen = useChatContextState({
    services,
    t,
    isCurrentChatScope,
    reportError: reportChatContextError,
  });

  const contextBlocksChat = Boolean(activeWorkspace && activeConversation) && (
    chatContextScreen.state === null ||
    chatContextScreen.actionPending ||
    chatContextStateBlocksInteraction(chatContextScreen.state)
  );

  const chatRuntime = useChatRuntimeState({
    services,
    t,
    activeWorkspace,
    activeConversation,
    activeWorkspacePathRef,
    activeConversationIdRef,
    chatRuntimeAvailable,
    isCurrentChatScope,
    context: chatContextScreen,
    setError: setChatStreamingError,
  });

  const assistantResponseActive = Boolean(
    chatRuntime.state.liveAssistantMessage?.assistant &&
    isActiveChatAssistantStatus(chatRuntime.state.liveAssistantMessage.assistant.status)
  );




  useEffect(() => {
    let current = true;
    setHealth(null);
    setError(null);
    services.health
      .check()
      .then((status) => {
        if (!current) return;
        setHealth(status);
        setError(null);
      })
      .catch((cause) => {
        if (current) setError(safeErrorMessage(cause, t('shell.error.healthCheck'), []));
      });
    return () => { current = false; };
  }, [services.health, t]);

  useEffect(() => {
    let current = true;
    services.capability.getQuickActions().then((actions) => {
      if (current) setQuickActions(actions);
    }).catch(() => {});
    services.capability.getToolDockSurfaceCatalog().then((catalog) => {
      if (current) {
        setToolDockCatalog((previous) => (
          previous && catalog.revision < previous.revision ? previous : catalog
        ));
      }
    }).catch(() => {});
    return () => { current = false; };
  }, [services.capability]);

  const {
    applyWorkspaceCatalog,
    addWorkspace,
    refreshWorkspaces,
    selectWorkspace,
    removeWorkspace,
  } = useWorkspaceCatalogState({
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
  });

  useEffect(() => {
    activeWorkspacePathRef.current = activeWorkspace?.path ?? null;
  }, [activeWorkspace?.path]);








  const {
    startPendingConversation,
    submitPendingConversation,
  } = usePendingConversationState({
    activeWorkspacePathRef,
    activeConversationIdRef,
    pendingNewConversationPathRef,
    setPendingNewConversationPath,
    setComposerFocusVersion,
    // The shell owns this ref and injects the same object into W and C; see both modules' notes.
    pendingConversationSubmissionsRef,
    selectWorkspace,
    chatRuntime,
    chatContextScreen,
    conversationCatalog,
  });



  const { createPipelineFromPrompt } = usePipelineCreationState({
    activeWorkspace,
    applyWorkspaceCatalog,
    pipelineCreationDisabled,
    pipelineScreen,
    services,
    t,
    toolDock,
    catalogRequestEpoch,
    activeWorkspacePathRef,
    setWorkspaceError,
  });

  const { compactChatContext } = useChatIdleWorkState({
    activeWorkspace,
    activeConversation,
    contextBlocksChat,
    chatContextScreen,
    chatRuntime,
    activeWorkspacePathRef,
    activeConversationIdRef,
  });

  const statusText = useMemo(() => {
    if (error) {
      return t('shell.health.error');
    }
    if (!health) {
      return t('shell.health.connecting');
    }
    return `Record v${health.chatHistoryUserVersion} · Config v${health.configUserVersion} · Memory v${health.memoryIndexUserVersion}`;
  }, [error, health, t]);

  useEffect(() => {
    const receipt = cronRunHandoffReceipt;
    const workspacePath = activeWorkspacePathRef.current;
    if (!receipt || !workspacePath || receipt.workspacePath !== workspacePath) {
      if (receipt && receipt.workspacePath !== workspacePath) {
        cronHandoffProcessingRef.current = null;
        clearCronRunHandoffReceipt();
      }
      return;
    }
    const receiptKey = `${receipt.run.id}:${receipt.messageId}`;
    if (cronHandoffProcessingRef.current === receiptKey) return;
    cronHandoffProcessingRef.current = receiptKey;
    void (async () => {
      try {
        conversationCatalog.focusConversation(receipt.conversationId);
        navigateToView('workbench');
        await conversationCatalog.refresh(workspacePath);
        if (activeWorkspacePathRef.current === workspacePath) {
          conversationCatalog.focusConversation(receipt.conversationId);
          chatRuntime.bumpTranscriptVersion();
        }
      } finally {
        if (cronHandoffProcessingRef.current === receiptKey) {
          cronHandoffProcessingRef.current = null;
          clearCronRunHandoffReceipt();
        }
      }
    })();
  }, [clearCronRunHandoffReceipt, conversationCatalog.focusConversation, conversationCatalog.refresh, cronRunHandoffReceipt, navigateToView]);

  const { notification, onDismissNotification } = useShellNotificationState({
    providerScreen,
    agentScreen,
    stageScreen,
    executionScreen,
    filesScreen,
    pipelineScreen,
    conversationCatalog,
    workspaceError,
    setWorkspaceError,
    chatStreamingError,
    setChatStreamingError,
    error,
    setError,
  });

  function handleToggleRightDrawer() {
    const next = !rightDrawerOpen;
    if (next && toolDock.snapshot.collapsed) {
      toolDock.dispatch({ type: 'set-collapsed', collapsed: false });
    }
    setRightDrawerOpen(next);
  }

  const handleOpenDockSurface = useCallback((surfaceId: ToolDockSurfaceId) => {
    if (
      activeView === 'workbench'
      && rightDrawerOpen
      && !toolDock.snapshot.collapsed
      && toolDock.snapshot.activeSurfaceId === surfaceId
    ) {
      setRightDrawerOpen(false);
      return;
    }
    if (activeView !== 'workbench') {
      navigateToView('workbench');
    }
    if (toolDock.snapshot.collapsed) {
      toolDock.dispatch({ type: 'set-collapsed', collapsed: false });
    }
    toolDock.dispatch({ type: 'open', surfaceId });
    setRightDrawerOpen(true);
  }, [activeView, navigateToView, rightDrawerOpen, toolDock]);

  const handleRightDockAction = useCallback((action: Parameters<typeof toolDock.dispatch>[0]) => {
    if (action.type === 'set-collapsed' && action.collapsed) {
      setRightDrawerOpen(false);
      return;
    }
    toolDock.dispatch(action);
  }, [toolDock.dispatch]);

  const handleCommandPaletteAction = useCallback((actionId: CommandPaletteActionId) => {
    switch (actionId) {
      case 'newChat':
        navigateToView('workbench');
        if (activeWorkspace && activeWorkspace.status === 'available' && !workspaceInteractionDisabled) {
          startPendingConversation(activeWorkspace);
        }
        return;
      case 'searchHistory':
        toggleHeaderSearch();
        return;
      case 'openGit':
        navigateToView('git');
        return;
      case 'openFiles':
        navigateToView('files');
        return;
      case 'openTerminal':
        handleOpenDockSurface('terminal');
        return;
      case 'openTasks':
        handleOpenDockSurface('pipelines');
        return;
      case 'openSkills':
        navigateToView('skills');
        return;
      case 'openMcp':
        navigateToView('mcp');
        return;
      case 'openMemory':
        navigateToView('memory');
        return;
      case 'openSettings':
        navigateToView('settings');
        return;
      case 'toggleTheme':
        handleToggleTheme();
        return;
    }
  }, [
    activeWorkspace,
    handleOpenDockSurface,
    handleToggleTheme,
    navigateToView,
    startPendingConversation,
    toggleHeaderSearch,
    workspaceInteractionDisabled,
  ]);

  useEffect(() => {
    const handleGlobalShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommandPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', handleGlobalShortcut);
    return () => window.removeEventListener('keydown', handleGlobalShortcut);
  }, []);

  const rightSidebarState = useMemo<RightSidebarState>(() => ({
    dock: {
      catalog: toolDockCatalog,
      snapshot: toolDock.snapshot,
      onAction: handleRightDockAction,
    },
    pipeline: {
      ...pipelineScreen.sidebarState,
      creationDisabled: pipelineCreationDisabled,
      actions: {
        ...pipelineScreen.sidebarState.actions,
        onCreatePipeline: () => void createPipelineFromPrompt(pipelineScreen.quickPrompt),
      },
    },
    activeWorkspace,
    terminalJobsState,
    tunnelState,
  }), [
    activeWorkspace,
    createPipelineFromPrompt,
    handleRightDockAction,
    pipelineCreationDisabled,
    pipelineScreen.quickPrompt,
    pipelineScreen.sidebarState,
    terminalJobsState,
    toolDock.snapshot,
    toolDockCatalog,
    tunnelState,
  ]);

  const workspaceItems = useMemo(() => workspaceCatalog?.projects ?? [], [workspaceCatalog?.projects]);
  const conversationHasMore = conversationCatalog.state.conversationNextCursor !== null;
  const conversationStatusMessage = conversationCatalog.state.conversationMutation
    ? t('shell.conversation.updating')
    : (conversationCatalog.state.conversationError || undefined) ?? t('shell.conversation.updating').slice(0, 0);
  const inExtensionsHub = activeView === 'skills' || activeView === 'mcp' || activeView === 'memory';
  const rightDockToggleLabel = rightDrawerOpen ? t('dock.hide') : t('dock.expand');
  const rightDockActiveSurfaceId = toolDock.snapshot.activeSurfaceId;
  const rightDockPipelineCount = pipelineScreen.sidebarState.pipelines.length;
  const rightDockRunningJobs = terminalJobsState.runningJobCount;
  const headerDockState: AppHeaderDockState | null = activeView === 'workbench'
    ? {
        open: rightDrawerOpen,
        activeSurfaceId: rightDockActiveSurfaceId,
        label: rightDockToggleLabel,
        pipelineCount: rightDockPipelineCount,
        runningJobCount: rightDockRunningJobs,
        onToggle: handleToggleRightDrawer,
        onOpenSurface: handleOpenDockSurface,
      }
    : null;
  const closeCommandPalette = useCallback(() => {
    setCommandPaletteOpen(false);
  }, []);
  const selectCommandPaletteConversation = useCallback((
    conversation: (typeof conversationCatalog.state.conversations)[number],
  ) => {
    if (activeView !== 'workbench') {
      navigateToView('workbench');
    }
    conversationCatalog.select(conversation);
  }, [activeView, conversationCatalog, navigateToView]);
  const commandPaletteConversations = conversationCatalog.state.conversations;
  const commandPaletteState = {
    open: commandPaletteOpen,
    conversations: commandPaletteConversations,
  };
  const commandPaletteActions = {
    onClose: closeCommandPalette,
    onExecuteAction: handleCommandPaletteAction,
    onSelectConversation: selectCommandPaletteConversation,
  };

  return (
    <main className="h-screen overflow-hidden bg-surface-canvas text-ink-900">
      <div className="flex h-full">
        <Sidebar
          navigation={{
            collapsed: leftCollapsed,
            onToggle: () => setLeftCollapsed((value) => !value),
            activeView,
            onNavigate: navigateToView,
            onOpenCommandPalette: () => setCommandPaletteOpen(true),
          }}
          workspaces={{
            items: workspaceItems,
            activeWorkspace,
            loading: workspaceLoading,
            mutation: workspaceMutation,
            interactionDisabled: workspaceInteractionDisabled,
            error: workspaceError,
            onAdd: () => void addWorkspace(),
            onRefresh: () => void refreshWorkspaces(),
            onSelect: (workspace) => void selectWorkspace(workspace),
            onRemove: (workspace) => void removeWorkspace(workspace),
          }}
          conversations={{
            state: {
              conversations: conversationCatalog.state.conversations,
              total: conversationCatalog.state.conversationTotal,
              activeConversationId: conversationCatalog.state.activeConversationId,
              loading: conversationCatalog.state.conversationLoading,
              loadingMore: conversationCatalog.state.conversationLoadingMore,
              mutation: conversationCatalog.state.conversationMutation,
              error: conversationCatalog.state.conversationError,
              hasMore: conversationHasMore,
              statusMessage: conversationStatusMessage,
            },
            actions: {
              onCreate: startPendingConversation,
              onRefresh: () => activeWorkspace && void conversationCatalog.refresh(activeWorkspace.path),
              onLoadMore: conversationCatalog.loadMore,
              onSelect: conversationCatalog.select,
              onRename: conversationCatalog.rename,
              onDelete: conversationCatalog.remove,
              onTogglePinned: conversationCatalog.togglePinned,
              onToggleShared: conversationCatalog.toggleShared,
            },
          }}
        />

        <section className="relative flex min-w-0 flex-1 flex-col bg-surface">
          <AppHeader
            statusText={statusText}
            hasError={Boolean(notification)}
            activeView={activeView}
            activeWorkspace={activeWorkspace}
            activeTitle={activeView === 'workbench' ? activeConversation?.title ?? null : null}
            effectiveTheme={effectiveTheme ?? 'light'}
            searchOpen={conversationCatalog.state.historySearchOpen}
            rightDock={headerDockState}
            onNavigate={navigateToView}
            onSearch={toggleHeaderSearch}
            onToggleTheme={handleToggleTheme}
          />

          <ShellNotificationBanner message={notification} onDismiss={onDismissNotification} />

          {inExtensionsHub ? (
            <ExtensionsHubHeader
              activeView={activeView}
              onSelectView={navigateToView}
              onBackToWorkbench={() => navigateToView('workbench')}
            />
          ) : null}

          {activeView === 'workbench' && conversationCatalog.state.historySearchOpen && activeWorkspace?.status === 'available' ? (
            <HistorySearchPanel
              controller={conversationCatalog.historyController}
              workspacePath={activeWorkspace.path}
              conversations={conversationCatalog.state.conversations}
              onClose={conversationCatalog.closeHistorySearch}
              onLocated={locateHistorySegment}
            />
          ) : null}

          <McpScreen services={services} active={activeView === 'mcp'} />

          <div
            className={activeView === 'skills' ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'hidden'}
            hidden={activeView !== 'skills'}
            aria-hidden={activeView !== 'skills'}
          >
            <SkillsWorkspaceView {...skillsScreen.viewProps} />
          </div>

          <MemoryScreen
            services={services}
            active={activeView === 'memory'}
            workspacePath={activeWorkspace?.status === 'available' ? activeWorkspace.path : null}
          />

          {activeView === 'mcp' || activeView === 'skills' || activeView === 'memory' ? null : activeView === 'workbench' ? (
            <WorkbenchScreen
              runtime={chatRuntime}
              catalog={conversationCatalog}
              context={chatContextScreen}
              shell={{
                activeView,
                activeWorkspace,
                activeConversation,
                quickActions,
                composerDraft,
                updateComposerDraft,
                composerFocusVersion,
                composerConfigurationVersion,
                setComposerFocusVersion,
                workspaceLoading,
                workspaceMutation,
                chatRuntimeAvailable,
                compactChatContext,
                openProviderSettings,
                submitPendingConversation,
                pendingConversationEnabled,
                contextBlocksChat,
                assistantResponseActive,
                isActiveChatAssistantStatus,
                rightCollapsed: !rightDrawerOpen || toolDock.snapshot.collapsed,
              }}
            />
          ) : activeView === 'settings' ? (
            <SettingsScreens
              section={settingsSection}
              onChangeSection={changeSettingsSection}
              onBackToChat={() => navigateToView('workbench')}
              providerProps={providerScreen.viewProps}
              agentProps={agentScreen.viewProps}
              stageProps={stageScreen.viewProps}
              executionProps={executionScreen.viewProps}
              cronTaskState={cronTaskState}
              cronRunState={cronRunState}
              appSettingsState={appSettingsState}
              systemToolsState={systemToolsState}
            />
          ) : activeView === 'files' ? (
            <WorkspaceFilesView {...filesScreen.viewProps} />
          ) : activeView === 'git' ? (
            <WorkspaceGitView state={gitScreen.viewState} />
          ) : null}
        </section>

        {activeView === 'workbench' && rightDrawerOpen ? (
          <RightSidebar state={rightSidebarState} />
        ) : null}
      </div>

      <CommandPaletteModal state={commandPaletteState} actions={commandPaletteActions} />
      <GitConfirmDialog confirm={gitScreen.remoteConfirm} onResolve={gitScreen.resolveRemoteConfirm} />
    </main>
  );
}
