import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import type { AppServices } from './createAppServices';
import type { HealthStatus } from '../domain/health';
import type { QuickAction } from '../domain/capability';
import {
  PENDING_CONVERSATION_ID,
  chatComposerScopeKey,
} from '../domain/chatComposer';
import { appendDiffReviewReferenceToDraft } from '../domain/composerQuickMentions';
import { conversationScopedInput } from '../domain/conversation';
import { isActiveChatAssistantStatus } from '../domain/chatStreaming';
import { chatContextStateBlocksInteraction } from '../domain/chatContext';
import type { WorkspaceCatalog } from '../domain/workspace';
import { createAppThemeMutation } from '../domain/appSettings';
import { safeErrorMessage } from '../shared/safeErrorMessage';
import { resolveSystemLocale, useI18n } from '../i18n';
import { Sidebar } from '../components/Sidebar';
import {
  AppHeader,
  type AppHeaderActionsProps,
  type AppHeaderInspectorState,
  type AppHeaderStateProps,
  type RightInspectorTab,
} from '../components/AppHeader';
import { CommandPaletteModal } from '../components/CommandPaletteModal';
import type { CommandPaletteActionId } from '../components/commandPalettePresentation';
import {
  RightInspectorPane,
  type BottomDrawerTab,
  type RightInspectorPaneActions,
  type RightInspectorPaneState,
} from '../components/RightInspectorPane';
import {
  SettingsModal,
  type SettingsModalActions,
  type SettingsModalState,
} from '../components/SettingsModal';
import { HistorySearchPanel } from '../features/history-search/HistorySearchPanel';
import { useAppSettingsState } from '../features/app-settings/useAppSettingsState';
import { useSystemToolsState } from '../features/system-tools/useSystemToolsState';
import { useTerminalJobsState } from '../features/terminal-jobs/useTerminalJobsState';
import type { V4SettingsTabId } from '../features/settings/v4SettingsPresentation';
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
import { useFilesScreenState } from './screens/useFilesScreenState';
import { useGitScreenState } from './screens/useGitScreenState';
import { GitConfirmDialog } from './screens/GitConfirmDialog';
import { ShellNotificationBanner } from './screens/ShellNotificationBanner';
import { useShellNotificationState } from './screens/useShellNotificationState';
import { useWorkspaceCatalogState } from './screens/useWorkspaceCatalogState';
import { usePendingConversationState } from './screens/usePendingConversationState';

const DEFAULT_LEFT_WIDTH = 260;
const MIN_LEFT_WIDTH = 200;
const MAX_LEFT_WIDTH = 420;

const DEFAULT_RIGHT_WIDTH = 520;
const MIN_RIGHT_WIDTH = 340;
const MAX_RIGHT_WIDTH = 780;

const DEFAULT_DRAWER_HEIGHT = 210;

export function AppShell({
  services,
  chatRuntimeAvailable = true,
  initialRightDrawerOpen = false,
}: {
  services: AppServices;
  chatRuntimeAvailable?: boolean;
  initialRightDrawerOpen?: boolean;
}) {
  const { t, setLocale } = useI18n();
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
  const [pendingNewConversationPath, setPendingNewConversationPath] = useState<string | null>(null);

  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [leftWidth, setLeftWidth] = useState(DEFAULT_LEFT_WIDTH);
  const [draggingLeft, setDraggingLeft] = useState(false);

  const [rightDrawerOpen, setRightDrawerOpen] = useState(initialRightDrawerOpen);
  const [rightWidth, setRightWidth] = useState(DEFAULT_RIGHT_WIDTH);
  const [draggingRight, setDraggingRight] = useState(false);
  const [rightInspectorTab, setRightInspectorTab] = useState<RightInspectorTab>('diff');

  const [terminalDrawerOpen, setTerminalDrawerOpen] = useState(false);
  const [terminalDrawerHeight, setTerminalDrawerHeight] = useState(DEFAULT_DRAWER_HEIGHT);
  const [terminalDrawerTab, setTerminalDrawerTab] = useState<BottomDrawerTab>('terminal');

  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsModalTab, setSettingsModalTab] = useState<V4SettingsTabId>('cli');

  const catalogRequestEpoch = useRef(0);
  const activeWorkspacePathRef = useRef<string | null>(null);
  const activeConversationIdRef = useRef<string | null>(null);
  const pendingNewConversationPathRef = useRef<string | null>(null);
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

  const appSettingsActive = settingsModalOpen && settingsModalTab === 'app';
  const appSettingsState = useAppSettingsState(
    services.appSettings,
    services.appUpdates,
    appSettingsActive,
  );
  const cancelAppSettingsWork = appSettingsState.cancelVisibleWork;

  const toolsSettingsActive = settingsModalOpen && settingsModalTab === 'tools';
  const systemToolsState = useSystemToolsState(
    services.systemToolSettings,
    services.hooks,
    services.platform.confirm,
    toolsSettingsActive,
  );
  const cancelSystemToolsWork = systemToolsState.cancelVisibleWork;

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
    if (appSettingsActive && appSettingsState.settingsSnapshot) {
      void appSettingsState.setTheme(next);
      return;
    }
    void services.appSettings
      .loadSettings()
      .then((snap) => services.appSettings.mutateSettings(createAppThemeMutation(snap.revision, next)))
      .catch(() => undefined);
  }, [appSettingsActive, appSettingsState, effectiveTheme, services.appSettings]);

  const providerScreen = useProviderSettingsState({
    services,
    t,
    applyComposerConfigurationVersion: setComposerConfigurationVersion,
  });

  const agentScreen = useAgentSettingsState({ services, t });
  const stageScreen = useStageWorkflowState({ services, t, activeWorkspace });
  const executionViewActive = Boolean(settingsModalOpen && false);
  const executionScreen = useExecutionCoordinationState({
    services,
    t,
    active: executionViewActive,
    activeWorkspace,
  });

  useEffect(() => {
    if (!settingsModalOpen) return;
    if (settingsModalTab === 'cli') {
      void providerScreen.refresh();
    }
  }, [providerScreen.refresh, settingsModalOpen, settingsModalTab]);

  const openSettingsAtTab = useCallback((tab: V4SettingsTabId) => {
    if (settingsModalOpen && settingsModalTab !== tab) {
      if (settingsModalTab === 'app') cancelAppSettingsWork();
      if (settingsModalTab === 'tools') cancelSystemToolsWork();
      if (settingsModalTab === 'cli') providerScreen.cancelWork();
    }
    setSettingsModalTab(tab);
    setSettingsModalOpen(true);
  }, [
    cancelAppSettingsWork,
    cancelSystemToolsWork,
    providerScreen,
    settingsModalOpen,
    settingsModalTab,
  ]);

  const closeSettingsModal = useCallback(() => {
    cancelAppSettingsWork();
    cancelSystemToolsWork();
    providerScreen.cancelWork();
    setSettingsModalOpen(false);
  }, [cancelAppSettingsWork, cancelSystemToolsWork, providerScreen]);

  const openProviderSettings = useCallback(() => {
    openSettingsAtTab('cli');
  }, [openSettingsAtTab]);

  const openMemorySettings = useCallback(() => {
    openSettingsAtTab('memory');
  }, [openSettingsAtTab]);

  const openMcpSettings = useCallback(() => {
    openSettingsAtTab('mcp');
  }, [openSettingsAtTab]);

  const openDefaultSettings = useCallback(() => {
    setSettingsModalOpen(true);
  }, []);

  const toggleHeaderSearch = useCallback(() => {
    conversationCatalog.toggleHistorySearch();
  }, [conversationCatalog]);

  const locateHistorySegment = useCallback((
    located: Parameters<typeof conversationCatalog.showLocatedSegment>[0],
  ) => {
    setSettingsModalOpen(false);
    providerScreen.cancelWork();
    conversationCatalog.showLocatedSegment(located);
    conversationCatalog.activateById(located.conversationId);
  }, [conversationCatalog, providerScreen]);

  const activeConversation = useMemo(
    () => conversationCatalog.state.conversations.find(
      (conversation) => conversation.id === conversationCatalog.state.activeConversationId,
    ) ?? null,
    [conversationCatalog.state.activeConversationId, conversationCatalog.state.conversations],
  );

  const activeComposerScopeKey = activeWorkspace && activeConversation
    ? chatComposerScopeKey(activeWorkspace.path, activeConversation.id)
    : null;
  const pendingComposerScopeKey = activeWorkspace && chatRuntimeAvailable && (
    pendingNewConversationPath === activeWorkspace.path
    || (conversationCatalog.state.conversationCatalogReady && conversationCatalog.state.conversationTotal === 0)
  )
    ? chatComposerScopeKey(activeWorkspace.path, PENDING_CONVERSATION_ID)
    : null;
  const pendingConversationEnabled = pendingComposerScopeKey !== null;
  const composerDraftScopeKey = activeComposerScopeKey ?? pendingComposerScopeKey;
  const composerDraft = composerDraftScopeKey ? composerDrafts.get(composerDraftScopeKey) ?? '' : '';

  const sendGitChangeToChat = useCallback((relativePath: string, hunkHeader?: string) => {
    if (!composerDraftScopeKey) return;
    setSettingsModalOpen(false);
    setCommandPaletteOpen(false);
    setComposerDrafts((current) => {
      const prev = current.get(composerDraftScopeKey) ?? '';
      const nextValue = appendDiffReviewReferenceToDraft(prev, relativePath, hunkHeader);
      const next = new Map(current);
      next.set(composerDraftScopeKey, nextValue);
      return next;
    });
    setComposerFocusVersion((version) => version + 1);
  }, [composerDraftScopeKey]);

  const filesViewActive = rightDrawerOpen && rightInspectorTab === 'files';
  const filesScreen = useFilesScreenState({
    services,
    t,
    active: filesViewActive,
    activeWorkspace,
    activeWorkspacePathRef,
    onSendToChat: sendGitChangeToChat,
  });

  const workspaceInteractionDisabled =
    workspaceLoading
    || workspaceMutation !== null
    || pipelineScreen.creating
    || conversationCatalog.state.conversationMutation !== null
    || filesScreen.documentSaving;

  const gitViewActive = rightDrawerOpen && rightInspectorTab === 'diff';
  const openGitChangeInFiles = useCallback((relativePath: string) => {
    if (!filesScreen.revealPath(relativePath)) return;
    setRightInspectorTab('files');
    setRightDrawerOpen(true);
  }, [filesScreen]);

  const gitScreen = useGitScreenState({
    services,
    t,
    active: gitViewActive,
    activeWorkspace,
    activeWorkspacePathRef,
    onShowInFiles: openGitChangeInFiles,
    onSendToChat: sendGitChangeToChat,
  });

  const updateComposerDraft = useCallback((value: string) => {
    if (!composerDraftScopeKey) return;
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
    isActiveChatAssistantStatus(chatRuntime.state.liveAssistantMessage.assistant.status),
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
    return () => {
      current = false;
    };
  }, [services.health, t]);

  useEffect(() => {
    let current = true;
    services.capability.getQuickActions().then((actions) => {
      if (current) setQuickActions(actions);
    }).catch(() => {});
    return () => {
      current = false;
    };
  }, [services.capability]);

  const {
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
    pendingConversationSubmissionsRef,
    selectWorkspace,
    chatRuntime,
    chatContextScreen,
    conversationCatalog,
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

  const handleToggleLeftSidebar = useCallback(() => {
    setLeftCollapsed((prev) => !prev);
  }, []);

  const handleToggleInspector = useCallback(() => {
    setRightDrawerOpen((prev) => !prev);
  }, []);

  const handleOpenInspectorTab = useCallback((tab: RightInspectorTab) => {
    if (rightDrawerOpen && rightInspectorTab === tab) {
      setRightDrawerOpen(false);
      return;
    }
    setRightInspectorTab(tab);
    setRightDrawerOpen(true);
  }, [rightDrawerOpen, rightInspectorTab]);

  const handleForceOpenDiffInspector = useCallback(() => {
    setRightInspectorTab('diff');
    setRightDrawerOpen(true);
  }, []);

  const handleOpenTerminalDrawer = useCallback(() => {
    if (rightDrawerOpen && terminalDrawerOpen && terminalDrawerTab === 'terminal') {
      setTerminalDrawerOpen(false);
      return;
    }
    setRightDrawerOpen(true);
    setTerminalDrawerTab('terminal');
    setTerminalDrawerOpen(true);
  }, [rightDrawerOpen, terminalDrawerOpen, terminalDrawerTab]);

  const handleToggleBottomDrawer = useCallback(() => {
    setTerminalDrawerOpen((prev) => !prev);
  }, []);

  const handleResetLeftWidth = useCallback(() => {
    setLeftWidth(DEFAULT_LEFT_WIDTH);
  }, []);

  const handleResetRightWidth = useCallback(() => {
    setRightWidth(DEFAULT_RIGHT_WIDTH);
  }, []);

  const handleResetDrawerHeight = useCallback(() => {
    setTerminalDrawerHeight(DEFAULT_DRAWER_HEIGHT);
  }, []);

  const handleLeftResizeStart = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startW = leftWidth;
    setDraggingLeft(true);

    const onMove = (moveEvent: globalThis.MouseEvent) => {
      const next = Math.max(MIN_LEFT_WIDTH, Math.min(MAX_LEFT_WIDTH, startW + (moveEvent.clientX - startX)));
      setLeftWidth(next);
    };
    const onUp = () => {
      setDraggingLeft(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [leftWidth]);

  const handleRightResizeStart = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startW = rightWidth;
    setDraggingRight(true);

    const onMove = (moveEvent: globalThis.MouseEvent) => {
      const next = Math.max(MIN_RIGHT_WIDTH, Math.min(MAX_RIGHT_WIDTH, startW + (startX - moveEvent.clientX)));
      setRightWidth(next);
    };
    const onUp = () => {
      setDraggingRight(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [rightWidth]);

  useEffect(() => {
    if (!draggingLeft && !draggingRight) return undefined;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    return () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [draggingLeft, draggingRight]);

  const handleCommandPaletteAction = useCallback((actionId: CommandPaletteActionId) => {
    switch (actionId) {
      case 'newChat':
        setSettingsModalOpen(false);
        if (activeWorkspace && activeWorkspace.status === 'available' && !workspaceInteractionDisabled) {
          startPendingConversation(activeWorkspace);
        }
        return;
      case 'resetCliSession':
        if (activeWorkspace && activeWorkspace.status === 'available' && activeConversation) {
          void conversationCatalog.conversationController
            .resetCliSession(conversationScopedInput(activeWorkspace.path, activeConversation.id))
            .catch(() => {});
        }
        return;
      case 'searchHistory':
        toggleHeaderSearch();
        return;
      case 'openGit':
        setRightInspectorTab('diff');
        setRightDrawerOpen(true);
        return;
      case 'openFiles':
        setRightInspectorTab('files');
        setRightDrawerOpen(true);
        return;
      case 'openTerminal':
        setRightDrawerOpen(true);
        setTerminalDrawerTab('terminal');
        setTerminalDrawerOpen(true);
        return;
      case 'openMemory':
        openMemorySettings();
        return;
      case 'openMcp':
        openMcpSettings();
        return;
      case 'openSettings':
        openDefaultSettings();
        return;
      case 'toggleTheme':
        handleToggleTheme();
        return;
    }
  }, [
    activeConversation,
    activeWorkspace,
    conversationCatalog.conversationController,
    handleToggleTheme,
    openDefaultSettings,
    openMcpSettings,
    openMemorySettings,
    startPendingConversation,
    toggleHeaderSearch,
    workspaceInteractionDisabled,
  ]);

  useEffect(() => {
    const handleGlobalShortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === 'k') {
        event.preventDefault();
        setCommandPaletteOpen((open) => !open);
      } else if (key === 'b') {
        event.preventDefault();
        setLeftCollapsed((prev) => !prev);
      } else if (key === 'j') {
        event.preventDefault();
        setRightDrawerOpen((prev) => !prev);
      } else if (event.key === ',') {
        event.preventDefault();
        setSettingsModalOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', handleGlobalShortcut);
    return () => window.removeEventListener('keydown', handleGlobalShortcut);
  }, []);

  const workspaceItems = useMemo(() => workspaceCatalog?.projects ?? [], [workspaceCatalog?.projects]);
  const conversationHasMore = conversationCatalog.state.conversationNextCursor !== null;
  const conversationStatusMessage = conversationCatalog.state.conversationMutation
    ? t('shell.conversation.updating')
    : (conversationCatalog.state.conversationError || undefined) ?? t('shell.conversation.updating').slice(0, 0);

  const gitBranch = gitScreen.viewState.repository?.currentBranch ?? null;
  const gitChangeCount = gitScreen.viewState.repository?.changes.length ?? 0;
  const rightDockToggleLabel = rightDrawerOpen ? t('dock.hide') : t('dock.expand');
  const resolvedEffectiveTheme = effectiveTheme ?? 'light';
  const activeConversationTitle = activeConversation?.title ?? null;
  const hasNotificationError = Boolean(notification);

  const openCommandPalette = useCallback(() => {
    setCommandPaletteOpen(true);
  }, []);

  const closeCommandPalette = useCallback(() => {
    setCommandPaletteOpen(false);
  }, []);

  const focusWorkbench = useCallback(() => {
    setSettingsModalOpen(false);
    setCommandPaletteOpen(false);
  }, []);

  const closeRightInspector = useCallback(() => {
    setRightDrawerOpen(false);
  }, []);

  const selectCommandPaletteConversation = useCallback((
    conversation: (typeof conversationCatalog.state.conversations)[number],
  ) => {
    setSettingsModalOpen(false);
    conversationCatalog.select(conversation);
  }, [conversationCatalog]);

  const headerInspector: AppHeaderInspectorState = {
    open: rightDrawerOpen,
    activeTab: rightInspectorTab,
    terminalDrawerOpen,
    label: rightDockToggleLabel,
    gitBranch,
    gitChangeCount,
    runningJobCount: terminalJobsState.runningJobCount,
  };

  const headerState: AppHeaderStateProps = {
    statusText,
    hasError: hasNotificationError,
    leftCollapsed,
    activeWorkspace,
    activeTitle: activeConversationTitle,
    effectiveTheme: resolvedEffectiveTheme,
    searchOpen: conversationCatalog.state.historySearchOpen,
    settingsOpen: settingsModalOpen,
    inspector: headerInspector,
  };

  const headerActions: AppHeaderActionsProps = {
    onToggleLeftSidebar: handleToggleLeftSidebar,
    onFocusWorkbench: focusWorkbench,
    onOpenCommandPalette: openCommandPalette,
    onSearch: toggleHeaderSearch,
    onOpenSettings: openDefaultSettings,
    onToggleTheme: handleToggleTheme,
    onToggleInspector: handleToggleInspector,
    onOpenInspectorTab: handleOpenInspectorTab,
    onOpenTerminalDrawer: handleOpenTerminalDrawer,
  };

  const inspectorState: RightInspectorPaneState = {
    width: rightWidth,
    activeTab: rightInspectorTab,
    drawerOpen: terminalDrawerOpen,
    drawerHeight: terminalDrawerHeight,
    drawerTab: terminalDrawerTab,
    activeWorkspace,
    gitChangeCount,
    gitState: gitScreen.viewState,
    filesViewProps: filesScreen.viewProps,
    terminalJobsState,
  };

  const inspectorActions: RightInspectorPaneActions = {
    onSelectTab: setRightInspectorTab,
    onClose: closeRightInspector,
    onToggleDrawer: handleToggleBottomDrawer,
    onSelectDrawerTab: setTerminalDrawerTab,
    onDrawerHeightChange: setTerminalDrawerHeight,
    onResetDrawerHeight: handleResetDrawerHeight,
  };

  const activeAvailableWorkspacePath = activeWorkspace?.status === 'available' ? activeWorkspace.path : null;

  const settingsState: SettingsModalState = {
    open: settingsModalOpen,
    activeTab: settingsModalTab,
    workspacePath: activeAvailableWorkspacePath,
    services,
    providerProps: providerScreen.viewProps,
    appSettingsState,
    systemToolsState,
  };

  const handleRefreshProviders = useCallback(async () => {
    const refreshed = await providerScreen.refresh();
    if (refreshed) {
      setComposerConfigurationVersion((version) => version + 1);
    }
    return refreshed;
  }, [providerScreen]);

  const settingsActions: SettingsModalActions = {
    onClose: closeSettingsModal,
    onSelectTab: openSettingsAtTab,
    onRefreshProviders: handleRefreshProviders,
  };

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

  const handleAddWorkspace = useCallback(() => {
    void addWorkspace();
  }, [addWorkspace]);

  const handleRefreshWorkspaces = useCallback(() => {
    void refreshWorkspaces();
  }, [refreshWorkspaces]);

  const handleSelectWorkspace = useCallback((ws: NonNullable<typeof activeWorkspace>) => {
    void selectWorkspace(ws);
  }, [selectWorkspace]);

  const handleRemoveWorkspace = useCallback((ws: NonNullable<typeof activeWorkspace>) => {
    void removeWorkspace(ws);
  }, [removeWorkspace]);

  const handleRefreshConversations = useCallback(() => {
    if (activeWorkspace) {
      void conversationCatalog.refresh(activeWorkspace.path);
    }
  }, [activeWorkspace, conversationCatalog]);

  const rightPaneCollapsed = !rightDrawerOpen;
  const prevAssistantActiveRef = useRef(assistantResponseActive);
  const prevConversationIdRef = useRef<string | null>(activeConversation?.id ?? null);

  useEffect(() => {
    if (prevAssistantActiveRef.current && !assistantResponseActive) {
      gitScreen.notifyExternalChange(false);
      filesScreen.notifyExternalChange();
    }
    prevAssistantActiveRef.current = assistantResponseActive;
  }, [assistantResponseActive, filesScreen, gitScreen]);

  useEffect(() => {
    const currentId = activeConversation?.id ?? null;
    if (prevConversationIdRef.current !== null && prevConversationIdRef.current !== currentId) {
      gitScreen.notifyExternalChange(true);
      filesScreen.notifyExternalChange();
    }
    prevConversationIdRef.current = currentId;
  }, [activeConversation?.id, filesScreen, gitScreen]);

  const handleWorktreeBindingChanged = useCallback(() => {
    gitScreen.notifyExternalChange(true);
    filesScreen.notifyExternalChange();
  }, [filesScreen, gitScreen]);

  return (
    <main className="flex h-screen flex-col overflow-hidden bg-surface-canvas text-ink-900">
      <AppHeader state={headerState} actions={headerActions} />

      <ShellNotificationBanner message={notification} onDismiss={onDismissNotification} />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          navigation={{
            collapsed: leftCollapsed,
            width: leftWidth,
            onOpenMemory: openMemorySettings,
            onOpenMcp: openMcpSettings,
          }}
          workspaces={{
            items: workspaceItems,
            activeWorkspace,
            loading: workspaceLoading,
            mutation: workspaceMutation,
            interactionDisabled: workspaceInteractionDisabled,
            error: workspaceError,
            onAdd: handleAddWorkspace,
            onRefresh: handleRefreshWorkspaces,
            onSelect: handleSelectWorkspace,
            onRemove: handleRemoveWorkspace,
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
              onRefresh: handleRefreshConversations,
              onLoadMore: conversationCatalog.loadMore,
              onSelect: conversationCatalog.select,
              onRename: conversationCatalog.rename,
              onDelete: conversationCatalog.remove,
              onTogglePinned: conversationCatalog.togglePinned,
              onToggleShared: conversationCatalog.toggleShared,
            },
          }}
        />

        {!leftCollapsed ? (
          <div
            role="separator"
            aria-orientation="vertical"
            onMouseDown={handleLeftResizeStart}
            onDoubleClick={handleResetLeftWidth}
            className={['nona-resizer-v', draggingLeft ? 'is-dragging' : ''].join(' ')}
          />
        ) : null}

        <section className="relative flex min-w-0 flex-1 flex-col bg-surface">
          {conversationCatalog.state.historySearchOpen && activeWorkspace?.status === 'available' ? (
            <HistorySearchPanel
              controller={conversationCatalog.historyController}
              workspacePath={activeWorkspace.path}
              conversations={conversationCatalog.state.conversations}
              onClose={conversationCatalog.closeHistorySearch}
              onLocated={locateHistorySegment}
            />
          ) : null}

          <WorkbenchScreen
            runtime={chatRuntime}
            catalog={conversationCatalog}
            context={chatContextScreen}
            onWorktreeBindingChanged={handleWorktreeBindingChanged}
            shell={{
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
              openDiffInspector: handleForceOpenDiffInspector,
              gitBranch,
              gitChangeCount,
              submitPendingConversation,
              pendingConversationEnabled,
              contextBlocksChat,
              assistantResponseActive,
              isActiveChatAssistantStatus,
              rightCollapsed: rightPaneCollapsed,
            }}
          />
        </section>

        {rightDrawerOpen ? (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              onMouseDown={handleRightResizeStart}
              onDoubleClick={handleResetRightWidth}
              className={['nona-resizer-v', draggingRight ? 'is-dragging' : ''].join(' ')}
            />
            <RightInspectorPane state={inspectorState} actions={inspectorActions} />
          </>
        ) : null}
      </div>

      <SettingsModal state={settingsState} actions={settingsActions} />
      <CommandPaletteModal state={commandPaletteState} actions={commandPaletteActions} />
      <GitConfirmDialog confirm={gitScreen.remoteConfirm} onResolve={gitScreen.resolveRemoteConfirm} />
    </main>
  );
}
