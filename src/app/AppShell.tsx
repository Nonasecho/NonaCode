import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { AppServices } from './createAppServices';
import type { HealthStatus } from '../domain/health';
import {
  pipelineLifecycleMutationInput,
  pipelineLifecycleScopeInput,
  type PipelineDetail,
  type PipelineLifecycleAction,
  type PipelineLifecycleMutationInput,
  type PipelineLifecycleMutationResult,
  type PipelineLifecycleSnapshot,
  type PipelineSummary,
} from '../domain/pipeline';
import type { QuickAction } from '../domain/capability';
import type { ToolDockSurfaceCatalog } from '../domain/toolDock';
import {
  conversationListInput,
  conversationScopedInput,
  renameConversationInput,
  setConversationPinnedInput,
  setConversationSharedInput,
  type ConversationSummary,
} from '../domain/conversation';
import type { HistoryMessageSegment } from '../domain/historySearch';
import {
  PENDING_CONVERSATION_ID,
  chatComposerScopeInput,
  chatComposerScopeKey,
  createAndSendChatMessageInput,
  type ChatComposerContext,
  type SendChatMessageResult,
} from '../domain/chatComposer';
import {
  chatResponseActionInput,
  isActiveChatAssistantStatus,
  isRetryableChatAssistantStatus,
  isTerminalChatAssistantStatus,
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
import {
  chatContextCompactionInput,
  chatContextStateBlocksInteraction,
  chatContextStateHasFailed,
  chatContextStateIsCompacting,
  chatContextStateIsReady,
  cloneChatContextScopeState,
  type ChatContextCompactionTrigger,
  type ChatContextScopeState,
} from '../domain/chatContext';
import type { Workspace, WorkspaceCatalog } from '../domain/workspace';
import {
  createFileTreeNodeInput,
  deleteFileTreeNodeInput,
  findFileTreeNode,
  resolveWorkspaceFilePath,
  renameFileTreeNodeInput,
  type FileTreeNode,
  type FileTreeNodeKind,
  type FileTreeMutationResult,
  type FileTreeSnapshot,
} from '../domain/fileTree';
import {
  saveWorkspaceDocumentInput,
  workspaceDocumentScopeInput,
  type WorkspaceDocument,
} from '../domain/workspaceDocument';
import {
  gitDiffInput,
  gitHistoryInput,
  gitReviewScopeInput,
  mergeGitHistorySnapshots,
  scmScopeInput,
  setGitChangeViewedInput,
  discardGitChangeInput,
  type GitFileDiff,
  type GitHistorySnapshot,
  type GitReviewState,
  type ScmWorkspaceSnapshot,
} from '../domain/workspaceGit';
import {
  cloneRetriableProviderModelMutation,
  type ModelProtocolSuggestion,
  type ProviderModelImportPending,
  type ProviderModelImportPreview,
  type ProviderModelDiscoveryInput,
  type ProviderModelDiscoveryResult,
  type ProviderModelMutationInput,
  type ProviderModelSettingsSnapshot,
  type RetriableProviderModelMutationInput,
} from '../domain/providerModelSettings';
import {
  cloneRetriableAgentSettingsMutation,
  type AgentSettingsMutationInput,
  type AgentSettingsSnapshot,
  type DelegationReceipt,
  type DelegationRequestInput,
  type RetriableAgentSettingsMutationInput,
} from '../domain/agentSettings';
import type {
  RestoreStageWorkflowDefaultsInput,
  RetriableStageWorkflowOperation,
  StageWorkflowMutationInput,
  StageWorkflowSnapshot,
} from '../domain/stageWorkflow';
import type {
  ExecutionPolicySnapshot,
  RestoreExecutionPolicyDefaultsInput,
  RetriableExecutionPolicyOperation,
  UpdateStageExecutionPolicyInput,
} from '../domain/executionPolicy';
import type { MessageBusSnapshot, SendMessageInput } from '../domain/messageBus';
import type {
  RetriableTodoMutationInput,
  TodoMutationInput,
  TodoSnapshot,
} from '../domain/todo';
import type { SettingsSection } from '../domain/settingsNavigation';
import { safeErrorMessage } from '../shared/safeErrorMessage';
import { localizeGitRemoteMessage } from '../shared/gitMessage';
import { useI18n } from '../i18n';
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
import { ChatRequestInspectorDevPanel } from '../features/chat-request-inspector/ChatRequestInspectorDevPanel';
import { ChatToolApprovalController } from '../features/chat-tools/ChatToolApprovalController';
import { ChatTurnQueueController } from '../features/chat-queue/ChatTurnQueueController';
import { ChatContextController } from '../features/chat-context/ChatContextController';
import { FileTreeController } from '../features/files/FileTreeController';
import { WorkspaceDocumentController } from '../features/files/WorkspaceDocumentController';
import {
  WorkspaceFilesView,
  type FileTreeMutationAction,
} from '../features/files/WorkspaceFilesView';
import { WorkspaceGitController } from '../features/git/WorkspaceGitController';
import {
  WorkspaceGitView,
  type WorkspaceGitTarget,
} from '../features/git/WorkspaceGitView';
import { ProviderModelSettingsController } from '../features/provider-settings/ProviderModelSettingsController';
import { ProviderModelSettingsView } from '../features/provider-settings/ProviderModelSettingsView';
import { AgentSettingsController } from '../features/agent-settings/AgentSettingsController';
import { AgentSettingsView } from '../features/agent-settings/AgentSettingsView';
import { StageWorkflowController } from '../features/stage-workflow/StageWorkflowController';
import { StageWorkflowView } from '../features/stage-workflow/StageWorkflowView';
import { ExecutionCoordinationController } from '../features/execution-coordination/ExecutionCoordinationController';
import { ExecutionCoordinationView } from '../features/execution-coordination/ExecutionCoordinationView';
import { SettingsSectionTabs } from '../features/settings/SettingsSectionTabs';
import { useCronTaskState } from '../features/cron/useCronTaskState';
import { useCronRunState } from '../features/cron/useCronRunState';
import { CronTaskView } from '../features/cron/CronTaskView';
import { useAppSettingsState } from '../features/app-settings/useAppSettingsState';
import { AppSettingsView } from '../features/app-settings/AppSettingsView';
import { useSystemToolsState } from '../features/system-tools/useSystemToolsState';
import { SystemToolsView } from '../features/system-tools/SystemToolsView';
import { useToolDockState } from '../features/tool-dock/useToolDockState';
import { useTerminalJobsState } from '../features/terminal-jobs/useTerminalJobsState';
import { useTunnelState } from '../features/tunnel/useTunnelState';
import { useMcpHubState } from '../features/mcp-hub/useMcpHubState';
import { useMcpServerState } from '../features/mcp-management/useMcpServerState';
import {
  McpWorkspaceView,
  type McpWorkspaceSection,
} from '../features/mcp/McpWorkspaceView';
import { useSkillLibraryState } from '../features/skills/useSkillLibraryState';
import { useClawHubState } from '../features/clawhub/useClawHubState';
import {
  SkillsWorkspaceView,
  type SkillsWorkspaceSection,
} from '../features/skills/SkillsWorkspaceView';
import { useMemoryBrowserState } from '../features/memory/useMemoryBrowserState';
import { useMemoryOrganizerState } from '../features/memory/useMemoryOrganizerState';
import {
  MemoryWorkspaceView,
  type MemoryWorkspaceSection,
} from '../features/memory/MemoryWorkspaceView';

export type AppView = 'workbench' | 'memory' | 'files' | 'git' | 'settings' | 'skills' | 'mcp';

export interface FeatureSlot {
  view: AppView;
  label: string;
  icon: LucideIcon;
  render: () => React.ReactNode;
}

interface WorkspaceDocumentDraft {
  content: string;
  baseRevision: number;
}

const GIT_REMOTE_OP_TIMEOUT_MS = 30_000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, timeoutMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, timeoutMs);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export function AppShell({
  services,
  chatRuntimeAvailable = true,
}: {
  services: AppServices;
  chatRuntimeAvailable?: boolean;
}) {
  const { t, setLocale } = useI18n();
  const [activeView, setActiveView] = useState<AppView>('workbench');
  const [activeMcpSection, setActiveMcpSection] = useState<McpWorkspaceSection>('hub');
  const [activeSkillsSection, setActiveSkillsSection] = useState<SkillsWorkspaceSection>('library');
  const [activeMemorySection, setActiveMemorySection] = useState<MemoryWorkspaceSection>('browse');
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('providers');
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [workspaceCatalog, setWorkspaceCatalog] = useState<WorkspaceCatalog | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(true);
  const [workspaceMutation, setWorkspaceMutation] = useState<string | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [pipelines, setPipelines] = useState<PipelineSummary[]>([]);
  const [pipelinesLoading, setPipelinesLoading] = useState(false);
  const [pipelineError, setPipelineError] = useState<string | null>(null);
  const [selectedPipelineId, setSelectedPipelineId] = useState<string | null>(null);
  const [pipelineDetailOpen, setPipelineDetailOpen] = useState(false);
  const pipelineDetailOpenRef = useRef(false);
  pipelineDetailOpenRef.current = pipelineDetailOpen;
  const [pipelineDetail, setPipelineDetail] = useState<PipelineDetail | null>(null);
  const [pipelineDetailLoading, setPipelineDetailLoading] = useState(false);
  const [pipelineDetailError, setPipelineDetailError] = useState<string | null>(null);
  const [pipelineLifecycle, setPipelineLifecycle] = useState<PipelineLifecycleSnapshot | null>(null);
  const [pipelineLifecycleLoading, setPipelineLifecycleLoading] = useState(false);
  const [pipelineLifecycleError, setPipelineLifecycleError] = useState<string | null>(null);
  const [pipelineLifecycleMutationPending, setPipelineLifecycleMutationPending] = useState<PipelineLifecycleAction | null>(null);
  const [pipelineLifecycleMutationError, setPipelineLifecycleMutationError] = useState<string | null>(null);
  const [pipelineLifecycleRetryInput, setPipelineLifecycleRetryInput] = useState<PipelineLifecycleMutationInput | null>(null);
  const [fileTreeSnapshot, setFileTreeSnapshot] = useState<FileTreeSnapshot | null>(null);
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [fileTreeLoading, setFileTreeLoading] = useState(false);
  const [fileTreeMutation, setFileTreeMutation] = useState<FileTreeMutationAction | null>(null);
  const [fileTreeError, setFileTreeError] = useState<string | null>(null);
  const [workspaceDocument, setWorkspaceDocument] = useState<WorkspaceDocument | null>(null);
  const [workspaceDocumentDrafts, setWorkspaceDocumentDrafts] = useState(
    () => new Map<string, WorkspaceDocumentDraft>(),
  );
  const [workspaceDocumentLoading, setWorkspaceDocumentLoading] = useState(false);
  const [workspaceDocumentSaving, setWorkspaceDocumentSaving] = useState(false);
  const [workspaceDocumentLoadError, setWorkspaceDocumentLoadError] = useState<string | null>(null);
  const [workspaceDocumentSaveError, setWorkspaceDocumentSaveError] = useState<string | null>(null);
  const [gitRepository, setGitRepository] = useState<ScmWorkspaceSnapshot | null>(null);
  const [gitHistory, setGitHistory] = useState<GitHistorySnapshot | null>(null);
  const [gitTarget, setGitTarget] = useState<WorkspaceGitTarget | null>(null);
  const [gitSelectedChangeId, setGitSelectedChangeId] = useState<string | null>(null);
  const [gitDiff, setGitDiff] = useState<GitFileDiff | null>(null);
  const [gitReview, setGitReview] = useState<GitReviewState | null>(null);
  const [gitRepositoryLoading, setGitRepositoryLoading] = useState(false);
  const [gitHistoryLoading, setGitHistoryLoading] = useState(false);
  const [gitDiffLoading, setGitDiffLoading] = useState(false);
  const [gitReviewLoading, setGitReviewLoading] = useState(false);
  const [gitViewedMutationPending, setGitViewedMutationPending] = useState(false);
  const [gitDiscardPending, setGitDiscardPending] = useState(false);
  const [gitRemoteOpPending, setGitRemoteOpPending] = useState<'refresh' | 'pull' | 'push' | null>(null);
  const [gitRemoteNotice, setGitRemoteNotice] = useState<{ message: string; tone: 'success' | 'error' } | null>(null);
  const [gitRemoteConfirm, setGitRemoteConfirm] = useState<{
    message: string;
    resolve: (confirmed: boolean) => void;
  } | null>(null);
  const [gitRepositoryError, setGitRepositoryError] = useState<string | null>(null);
  const [gitHistoryError, setGitHistoryError] = useState<string | null>(null);
  const [gitDiffError, setGitDiffError] = useState<string | null>(null);
  const [gitReviewError, setGitReviewError] = useState<string | null>(null);
  const [providerSettingsSnapshot, setProviderSettingsSnapshot] = useState<ProviderModelSettingsSnapshot | null>(null);
  const [providerSettingsLoading, setProviderSettingsLoading] = useState(false);
  const [providerSettingsError, setProviderSettingsError] = useState<string | null>(null);
  const [providerSettingsMutationPending, setProviderSettingsMutationPending] = useState(false);
  const [providerSettingsMutationError, setProviderSettingsMutationError] = useState<string | null>(null);
  const [providerSettingsMutationRetryInput, setProviderSettingsMutationRetryInput] = useState<RetriableProviderModelMutationInput | null>(null);
  const [providerSettingsImportPreview, setProviderSettingsImportPreview] = useState<ProviderModelImportPreview | null>(null);
  const [providerSettingsImportPending, setProviderSettingsImportPending] = useState<ProviderModelImportPending | null>(null);
  const [providerSettingsImportError, setProviderSettingsImportError] = useState<string | null>(null);
  const [providerSettingsImportNotice, setProviderSettingsImportNotice] = useState<string | null>(null);
  const [agentSettingsSnapshot, setAgentSettingsSnapshot] = useState<AgentSettingsSnapshot | null>(null);
  const [agentSettingsLoading, setAgentSettingsLoading] = useState(false);
  const [agentSettingsError, setAgentSettingsError] = useState<string | null>(null);
  const [agentSettingsMutationPending, setAgentSettingsMutationPending] = useState(false);
  const [agentSettingsMutationError, setAgentSettingsMutationError] = useState<string | null>(null);
  const [agentSettingsMutationRetryInput, setAgentSettingsMutationRetryInput] = useState<RetriableAgentSettingsMutationInput | null>(null);
  const [agentDelegationPending, setAgentDelegationPending] = useState(false);
  const [agentDelegationError, setAgentDelegationError] = useState<string | null>(null);
  const [agentDelegationReceipt, setAgentDelegationReceipt] = useState<DelegationReceipt | null>(null);
  const [stageWorkflowSnapshot, setStageWorkflowSnapshot] = useState<StageWorkflowSnapshot | null>(null);
  const [stageWorkflowLoading, setStageWorkflowLoading] = useState(false);
  const [stageWorkflowError, setStageWorkflowError] = useState<string | null>(null);
  const [stageWorkflowMutationPending, setStageWorkflowMutationPending] = useState(false);
  const [stageWorkflowMutationError, setStageWorkflowMutationError] = useState<string | null>(null);
  const [stageWorkflowRetryOperation, setStageWorkflowRetryOperation] = useState<RetriableStageWorkflowOperation | null>(null);
  const [executionPolicySnapshot, setExecutionPolicySnapshot] = useState<ExecutionPolicySnapshot | null>(null);
  const [executionPolicyLoading, setExecutionPolicyLoading] = useState(false);
  const [executionPolicyError, setExecutionPolicyError] = useState<string | null>(null);
  const [executionPolicyMutationPending, setExecutionPolicyMutationPending] = useState(false);
  const [executionPolicyMutationError, setExecutionPolicyMutationError] = useState<string | null>(null);
  const [executionPolicyRetryOperation, setExecutionPolicyRetryOperation] = useState<RetriableExecutionPolicyOperation | null>(null);
  const [messageBusSnapshot, setMessageBusSnapshot] = useState<MessageBusSnapshot | null>(null);
  const [messageBusLoading, setMessageBusLoading] = useState(false);
  const [messageBusError, setMessageBusError] = useState<string | null>(null);
  const [messageBusSendPending, setMessageBusSendPending] = useState(false);
  const [messageBusSendError, setMessageBusSendError] = useState<string | null>(null);
  const [todoSnapshot, setTodoSnapshot] = useState<TodoSnapshot | null>(null);
  const [todoLoading, setTodoLoading] = useState(false);
  const [todoError, setTodoError] = useState<string | null>(null);
  const [todoMutationPending, setTodoMutationPending] = useState(false);
  const [todoMutationError, setTodoMutationError] = useState<string | null>(null);
  const [todoRetryInput, setTodoRetryInput] = useState<RetriableTodoMutationInput | null>(null);
  const [composerDrafts, setComposerDrafts] = useState(() => new Map<string, string>());
  const [composerFocusVersion, setComposerFocusVersion] = useState(0);
  const [composerConfigurationVersion, setComposerConfigurationVersion] = useState(0);
  const [transcriptRefreshVersion, setTranscriptRefreshVersion] = useState(0);
  const [liveAssistantMessage, setLiveAssistantMessage] = useState<ChatMessage | null>(null);
  const [responseActive, setResponseActive] = useState(false);
  const [responseStopping, setResponseStopping] = useState(false);
  const [assistantActionMessageId, setAssistantActionMessageId] = useState<string | null>(null);
  const [toolActionCallId, setToolActionCallId] = useState<string | null>(null);
  const [queueSnapshot, setQueueSnapshot] = useState<ChatTurnQueueSnapshot | null>(null);
  const [queueActionItemId, setQueueActionItemId] = useState<string | null>(null);
  const [queueResumePending, setQueueResumePending] = useState(false);
  const [chatContextState, setChatContextState] = useState<ChatContextScopeState | null>(null);
  const [chatContextActionPending, setChatContextActionPending] = useState(false);
  const [chatStreamingError, setChatStreamingError] = useState<string | null>(null);
  const [creatingPipeline, setCreatingPipeline] = useState(false);
  const [quickActions, setQuickActions] = useState<QuickAction[]>([]);
  const [toolDockCatalog, setToolDockCatalog] = useState<ToolDockSurfaceCatalog | null>(null);
  const toolDock = useToolDockState(toolDockCatalog);
  const [pipelineQuickPrompt, setPipelineQuickPrompt] = useState('');
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationTotal, setConversationTotal] = useState(0);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [pendingNewConversationPath, setPendingNewConversationPath] = useState<string | null>(null);
  const [conversationNextCursor, setConversationNextCursor] = useState<string | null>(null);
  const [conversationLoading, setConversationLoading] = useState(false);
  const [conversationCatalogReady, setConversationCatalogReady] = useState(false);
  const [conversationLoadingMore, setConversationLoadingMore] = useState(false);
  const [conversationMutation, setConversationMutation] = useState<string | null>(null);
  const [conversationError, setConversationError] = useState<string | null>(null);
  const [historySearchOpen, setHistorySearchOpen] = useState(false);
  const [locatedHistorySegment, setLocatedHistorySegment] = useState<HistoryMessageSegment | null>(null);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const catalogRequestEpoch = useRef(0);
  const activeWorkspacePathRef = useRef<string | null>(null);
  const activeConversationIdRef = useRef<string | null>(null);
  const pendingNewConversationPathRef = useRef<string | null>(null);
  const cronHandoffProcessingRef = useRef<string | null>(null);
  const selectedPipelineIdRef = useRef<string | null>(null);
  const selectedFilePathRef = useRef<string | null>(null);
  const workspaceOperationRef = useRef(false);
  const pipelineCreationRef = useRef(false);
  const pipelineLifecycleMutationTokenRef = useRef<symbol | null>(null);
  const fileTreeMutationTokenRef = useRef<symbol | null>(null);
  const workspaceDocumentSaveTokenRef = useRef<symbol | null>(null);
  const gitInspectedBranchRef = useRef<string | null>(null);
  const gitTargetRef = useRef<WorkspaceGitTarget | null>(null);
  const gitSelectedChangeIdRef = useRef<string | null>(null);
  const gitTargetChangeIdsRef = useRef(new Set<string>());
  const gitRepositoryRequestRef = useRef(0);
  const gitHistoryRequestRef = useRef(0);
  const gitDiffRequestRef = useRef(0);
  const gitReviewRequestRef = useRef(0);
  const gitReviewRef = useRef<GitReviewState | null>(null);
  useEffect(() => {
    if (gitReview) gitReviewRef.current = gitReview;
  }, [gitReview]);
  const providerSettingsReadTokenRef = useRef<symbol | null>(null);
  const providerSettingsMutationTokenRef = useRef<symbol | null>(null);
  const providerSettingsImportTokenRef = useRef<symbol | null>(null);
  const agentSettingsReadTokenRef = useRef<symbol | null>(null);
  const agentSettingsMutationTokenRef = useRef<symbol | null>(null);
  const agentDelegationTokenRef = useRef<symbol | null>(null);
  const stageWorkflowWorkspacePathRef = useRef<string | null>(null);
  const stageWorkflowReadTokenRef = useRef<symbol | null>(null);
  const stageWorkflowMutationTokenRef = useRef<symbol | null>(null);
  const executionCoordinationWorkspacePathRef = useRef<string | null>(null);
  const executionPolicyReadTokenRef = useRef<symbol | null>(null);
  const executionPolicyMutationTokenRef = useRef<symbol | null>(null);
  const messageBusReadTokenRef = useRef<symbol | null>(null);
  const messageBusSendTokenRef = useRef<symbol | null>(null);
  const todoReadTokenRef = useRef<symbol | null>(null);
  const todoMutationTokenRef = useRef<symbol | null>(null);
  const queueDrainScopesRef = useRef(new Set<string>());
  const contextCompactionScopesRef = useRef(new Map<string, Promise<ChatContextScopeState | null>>());
  const pendingConversationSubmissionsRef = useRef(new Map<string, symbol>());
  const pipelineController = useMemo(() => new PipelineController(services.pipeline), [services.pipeline]);
  const pipelineCapabilities = useMemo(() => pipelineController.getCapabilities(), [pipelineController]);
  const fileTreeController = useMemo(() => new FileTreeController(services.fileTree), [services.fileTree]);
  const fileTreeCapabilities = useMemo(() => fileTreeController.getCapabilities(), [fileTreeController]);
  const workspaceDocumentController = useMemo(
    () => new WorkspaceDocumentController(services.workspaceDocument),
    [services.workspaceDocument],
  );
  const workspaceGitController = useMemo(
    () => new WorkspaceGitController(services.scm, services.gitReview),
    [services.gitReview, services.scm],
  );
  const workspaceGitCapabilities = useMemo(
    () => workspaceGitController.getCapabilities(),
    [workspaceGitController],
  );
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
  const chatContextController = useMemo(
    () => new ChatContextController(services.chatContext),
    [services.chatContext],
  );
  const providerModelSettingsController = useMemo(
    () => new ProviderModelSettingsController(services.providerModelSettings),
    [services.providerModelSettings],
  );
  const agentSettingsController = useMemo(
    () => new AgentSettingsController(services.agentCatalog, services.delegation),
    [services.agentCatalog, services.delegation],
  );
  const stageWorkflowController = useMemo(
    () => new StageWorkflowController(services.stageWorkflow),
    [services.stageWorkflow],
  );
  const executionCoordinationController = useMemo(
    () => new ExecutionCoordinationController(
      services.executionPolicy,
      services.messageBus,
      services.todo,
    ),
    [services.executionPolicy, services.messageBus, services.todo],
  );
  const activeWorkspace = useMemo(
    () => workspaceCatalog?.projects.find(
      (workspace) => workspace.path === workspaceCatalog.activePath,
    ) ?? null,
    [workspaceCatalog],
  );
  const terminalJobsState = useTerminalJobsState(
    services.terminal,
    services.backgroundJobs,
    activeWorkspace?.status === 'available' ? activeWorkspace.path : null,
  );
  const tunnelState = useTunnelState(
    services.tunnel,
    activeWorkspace?.status === 'available' ? activeWorkspace.path : null,
  );
  const mcpHubState = useMcpHubState(
    services.mcpHub,
    activeView === 'mcp' && activeMcpSection === 'hub',
  );
  const mcpServerState = useMcpServerState(
    services.mcpServer,
    services.platform.confirm,
    activeView === 'mcp' && activeMcpSection === 'servers',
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
    activeConversationId,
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
  const clawHubState = useClawHubState(
    services.clawHub,
    services.platform.confirm,
    activeView === 'skills' && activeSkillsSection === 'clawhub',
  );
  const skillLibraryState = useSkillLibraryState(
    services.skillLibrary,
    services.platform.directory,
    activeView === 'skills' && activeSkillsSection === 'library',
    clawHubState.libraryMutationVersion,
    services.platform.confirm,
  );
  const memoryBrowserState = useMemoryBrowserState(
    services.memoryBrowser,
    services.memoryMutation,
    activeWorkspace?.status === 'available' ? activeWorkspace.path : null,
    activeView === 'memory' && activeMemorySection === 'browse',
    services.platform.confirm,
  );
  const memoryOrganizerState = useMemoryOrganizerState(
    services.memoryOrganizer,
    activeWorkspace?.status === 'available' ? activeWorkspace.path : null,
    activeView === 'memory' && activeMemorySection === 'organizer',
    services.platform.confirm,
    () => { void memoryBrowserState.refresh(); },
  );

  useEffect(() => {
    const root = document.documentElement;
    const theme = appSettingsState.settingsSnapshot?.effectiveTheme;
    const language = appSettingsState.settingsSnapshot?.language;
    if (theme) {
      root.dataset.appTheme = theme;
      root.style.colorScheme = theme;
    } else {
      delete root.dataset.appTheme;
      root.style.colorScheme = '';
    }
    root.lang = language ?? 'en';
    // 应用语言设置驱动 i18n 语言（AppLanguage 与 Locale 同为 'zh-CN' | 'en-US'）。
    if (language) setLocale(language);
  }, [
    appSettingsState.settingsSnapshot?.effectiveTheme,
    appSettingsState.settingsSnapshot?.language,
    setLocale,
  ]);

  const applyProviderSettingsSnapshot = useCallback((snapshot: ProviderModelSettingsSnapshot) => {
    setProviderSettingsSnapshot(snapshot);
    setProviderSettingsError(null);
    setComposerConfigurationVersion(snapshot.revision);
  }, []);

  const refreshProviderSettings = useCallback(async (): Promise<boolean> => {
    const token = Symbol('provider-settings-read');
    providerSettingsReadTokenRef.current = token;
    setProviderSettingsLoading(true);
    setProviderSettingsError(null);
    try {
      const snapshot = await providerModelSettingsController.refresh();
      if (snapshot === null || providerSettingsReadTokenRef.current !== token) return false;
      applyProviderSettingsSnapshot(snapshot);
      return true;
    } catch (cause) {
      if (providerSettingsReadTokenRef.current === token) {
        setProviderSettingsError(safeErrorMessage(cause, t('shell.error.providerSettingsLoad'), []));
      }
      return false;
    } finally {
      if (providerSettingsReadTokenRef.current === token) {
        providerSettingsReadTokenRef.current = null;
        setProviderSettingsLoading(false);
      }
    }
  }, [applyProviderSettingsSnapshot, providerModelSettingsController, t]);

  const mutateProviderSettings = useCallback(async (
    input: ProviderModelMutationInput,
  ): Promise<boolean> => {
    if (providerSettingsMutationTokenRef.current || providerSettingsImportTokenRef.current) return false;
    const token = Symbol(input.action);
    providerSettingsMutationTokenRef.current = token;
    setProviderSettingsMutationPending(true);
    setProviderSettingsMutationError(null);
    setProviderSettingsMutationRetryInput(null);
    setProviderSettingsImportError(null);
    try {
      const snapshot = await providerModelSettingsController.mutate(input);
      if (snapshot === null || providerSettingsMutationTokenRef.current !== token) return false;
      applyProviderSettingsSnapshot(snapshot);
      if (snapshot.revision !== input.expectedRevision) {
        setProviderSettingsImportPreview(null);
      }
      return true;
    } catch (cause) {
      if (providerSettingsMutationTokenRef.current === token) {
        setProviderSettingsMutationError(safeErrorMessage(cause, t('shell.error.providerSettingsSave'), []));
        setProviderSettingsMutationRetryInput(cloneRetriableProviderModelMutation(input));
      }
      return false;
    } finally {
      if (providerSettingsMutationTokenRef.current === token) {
        providerSettingsMutationTokenRef.current = null;
        setProviderSettingsMutationPending(false);
      }
    }
  }, [applyProviderSettingsSnapshot, providerModelSettingsController, t]);

  const retryProviderSettingsMutation = useCallback(() => {
    if (providerSettingsMutationRetryInput) {
      void mutateProviderSettings(providerSettingsMutationRetryInput);
    }
  }, [mutateProviderSettings, providerSettingsMutationRetryInput]);

  const previewProviderSettingsImport = useCallback(async (sourceText: string): Promise<boolean> => {
    if (
      !providerSettingsSnapshot
      || providerSettingsMutationTokenRef.current
      || providerSettingsImportTokenRef.current
    ) return false;
    const token = Symbol('provider-settings-import-preview');
    const expectedRevision = providerSettingsSnapshot.revision;
    providerSettingsImportTokenRef.current = token;
    setProviderSettingsImportPending('preview');
    setProviderSettingsImportError(null);
    setProviderSettingsImportNotice(null);
    setProviderSettingsImportPreview(null);
    try {
      const preview = await providerModelSettingsController.previewImport({ sourceText }, expectedRevision);
      if (preview === null || providerSettingsImportTokenRef.current !== token) return false;
      setProviderSettingsImportPreview(preview);
      return true;
    } catch (cause) {
      if (providerSettingsImportTokenRef.current === token) {
        setProviderSettingsImportError(safeErrorMessage(cause, t('shell.error.providerImportPreview'), []));
      }
      return false;
    } finally {
      if (providerSettingsImportTokenRef.current === token) {
        providerSettingsImportTokenRef.current = null;
        setProviderSettingsImportPending(null);
      }
    }
  }, [providerModelSettingsController, providerSettingsSnapshot, t]);

  const applyProviderSettingsImport = useCallback(async (previewId: string): Promise<boolean> => {
    if (
      !providerSettingsSnapshot
      || providerSettingsMutationTokenRef.current
      || providerSettingsImportTokenRef.current
    ) return false;
    const token = Symbol('provider-settings-import-apply');
    providerSettingsImportTokenRef.current = token;
    setProviderSettingsImportPending('apply');
    setProviderSettingsImportError(null);
    setProviderSettingsImportNotice(null);
    try {
      const result = await providerModelSettingsController.applyImport({
        previewId,
        expectedRevision: providerSettingsSnapshot.revision,
      });
      if (result === null || providerSettingsImportTokenRef.current !== token) return false;
      applyProviderSettingsSnapshot(result.snapshot);
      setProviderSettingsImportPreview(null);
      setProviderSettingsImportNotice(result.clearedRoles.length > 0
        ? t('settings.providers.import.clearedRolesApplied', { roles: result.clearedRoles.join(', ') })
        : null);
      setProviderSettingsMutationError(null);
      setProviderSettingsMutationRetryInput(null);
      return true;
    } catch (cause) {
      if (providerSettingsImportTokenRef.current === token) {
        setProviderSettingsImportError(safeErrorMessage(cause, t('shell.error.providerImportApply'), []));
      }
      return false;
    } finally {
      if (providerSettingsImportTokenRef.current === token) {
        providerSettingsImportTokenRef.current = null;
        setProviderSettingsImportPending(null);
      }
    }
  }, [applyProviderSettingsSnapshot, providerModelSettingsController, providerSettingsSnapshot, t]);

  const clearProviderSettingsImport = useCallback(() => {
    setProviderSettingsImportPreview(null);
    setProviderSettingsImportError(null);
    setProviderSettingsImportNotice(null);
  }, []);

  const discoverProviderModels = useCallback(async (
    input: ProviderModelDiscoveryInput,
  ): Promise<ProviderModelDiscoveryResult> => {
    const result = await providerModelSettingsController.discoverModels(input);
    return result ?? { models: [] };
  }, [providerModelSettingsController]);

  const suggestModelProtocol = useCallback(async (
    providerId: string,
    modelId: string,
  ): Promise<ModelProtocolSuggestion | null> => (
    providerModelSettingsController.suggestModelProtocol(providerId, modelId)
  ), [providerModelSettingsController]);

  const cancelProviderSettingsWork = useCallback(() => {
    providerModelSettingsController.cancelAll();
    providerSettingsReadTokenRef.current = null;
    providerSettingsMutationTokenRef.current = null;
    providerSettingsImportTokenRef.current = null;
    setProviderSettingsLoading(false);
    setProviderSettingsError(null);
    setProviderSettingsMutationPending(false);
    setProviderSettingsMutationError(null);
    setProviderSettingsMutationRetryInput(null);
    setProviderSettingsImportPreview(null);
    setProviderSettingsImportPending(null);
    setProviderSettingsImportError(null);
    setProviderSettingsImportNotice(null);
  }, [providerModelSettingsController]);

  const applyAgentSettingsSnapshot = useCallback((snapshot: AgentSettingsSnapshot) => {
    setAgentSettingsSnapshot(snapshot);
    setAgentSettingsError(null);
    setAgentSettingsMutationError(null);
    setAgentSettingsMutationRetryInput(null);
  }, []);

  const refreshAgentSettings = useCallback(async (): Promise<boolean> => {
    const token = Symbol('agent-settings-read');
    agentSettingsReadTokenRef.current = token;
    setAgentSettingsLoading(true);
    setAgentSettingsError(null);
    setAgentDelegationError(null);
    setAgentDelegationReceipt(null);
    try {
      const snapshot = await agentSettingsController.refresh();
      if (snapshot === null || agentSettingsReadTokenRef.current !== token) return false;
      applyAgentSettingsSnapshot(snapshot);
      return true;
    } catch (cause) {
      if (agentSettingsReadTokenRef.current === token) {
        setAgentSettingsError(safeErrorMessage(cause, t('shell.error.agentSettingsLoad'), []));
      }
      return false;
    } finally {
      if (agentSettingsReadTokenRef.current === token) {
        agentSettingsReadTokenRef.current = null;
        setAgentSettingsLoading(false);
      }
    }
  }, [agentSettingsController, applyAgentSettingsSnapshot, t]);

  const mutateAgentSettings = useCallback(async (
    input: AgentSettingsMutationInput,
  ): Promise<boolean> => {
    if (agentSettingsMutationTokenRef.current || agentDelegationTokenRef.current) return false;
    const token = Symbol(input.action);
    agentSettingsMutationTokenRef.current = token;
    setAgentSettingsMutationPending(true);
    setAgentSettingsMutationError(null);
    setAgentSettingsMutationRetryInput(null);
    setAgentDelegationError(null);
    setAgentDelegationReceipt(null);
    try {
      const snapshot = await agentSettingsController.mutate(input);
      if (snapshot === null || agentSettingsMutationTokenRef.current !== token) return false;
      applyAgentSettingsSnapshot(snapshot);
      return true;
    } catch (cause) {
      if (agentSettingsMutationTokenRef.current === token) {
        setAgentSettingsMutationError(safeErrorMessage(cause, t('shell.error.agentSettingsSave'), []));
        setAgentSettingsMutationRetryInput(cloneRetriableAgentSettingsMutation(input));
      }
      return false;
    } finally {
      if (agentSettingsMutationTokenRef.current === token) {
        agentSettingsMutationTokenRef.current = null;
        setAgentSettingsMutationPending(false);
      }
    }
  }, [agentSettingsController, applyAgentSettingsSnapshot, t]);

  const retryAgentSettingsMutation = useCallback(() => {
    if (agentSettingsMutationRetryInput) {
      void mutateAgentSettings(agentSettingsMutationRetryInput);
    }
  }, [agentSettingsMutationRetryInput, mutateAgentSettings]);

  const testAgentDelegation = useCallback(async (
    input: DelegationRequestInput,
  ): Promise<boolean> => {
    if (agentSettingsMutationTokenRef.current || agentDelegationTokenRef.current) return false;
    const token = Symbol('agent-delegation-test');
    agentDelegationTokenRef.current = token;
    setAgentDelegationPending(true);
    setAgentDelegationError(null);
    setAgentDelegationReceipt(null);
    try {
      const receipt = await agentSettingsController.testDelegation(input);
      if (receipt === null || agentDelegationTokenRef.current !== token) return false;
      setAgentDelegationReceipt(receipt);
      return true;
    } catch (cause) {
      if (agentDelegationTokenRef.current === token) {
        setAgentDelegationError(safeErrorMessage(cause, t('shell.error.agentDelegationTest'), []));
      }
      return false;
    } finally {
      if (agentDelegationTokenRef.current === token) {
        agentDelegationTokenRef.current = null;
        setAgentDelegationPending(false);
      }
    }
  }, [agentSettingsController, t]);

  const clearAgentDelegation = useCallback(() => {
    setAgentDelegationError(null);
    setAgentDelegationReceipt(null);
  }, []);

  const cancelAgentSettingsWork = useCallback(() => {
    agentSettingsController.cancelAll();
    agentSettingsReadTokenRef.current = null;
    agentSettingsMutationTokenRef.current = null;
    agentDelegationTokenRef.current = null;
    setAgentSettingsLoading(false);
    setAgentSettingsError(null);
    setAgentSettingsMutationPending(false);
    setAgentSettingsMutationError(null);
    setAgentSettingsMutationRetryInput(null);
    setAgentDelegationPending(false);
    setAgentDelegationError(null);
    setAgentDelegationReceipt(null);
  }, [agentSettingsController]);

  const applyStageWorkflowSnapshot = useCallback((snapshot: StageWorkflowSnapshot) => {
    setStageWorkflowSnapshot(snapshot);
    setStageWorkflowError(null);
    setStageWorkflowMutationError(null);
    setStageWorkflowRetryOperation(null);
  }, []);

  const refreshStageWorkflow = useCallback(async (): Promise<boolean> => {
    const workspacePath = stageWorkflowWorkspacePathRef.current;
    if (!workspacePath) return false;
    const token = Symbol('stage-workflow-read');
    stageWorkflowReadTokenRef.current = token;
    setStageWorkflowLoading(true);
    setStageWorkflowError(null);
    try {
      const snapshot = await stageWorkflowController.refresh();
      if (
        snapshot === null
        || stageWorkflowReadTokenRef.current !== token
        || stageWorkflowWorkspacePathRef.current !== workspacePath
      ) return false;
      applyStageWorkflowSnapshot(snapshot);
      return true;
    } catch (cause) {
      if (
        stageWorkflowReadTokenRef.current === token
        && stageWorkflowWorkspacePathRef.current === workspacePath
      ) {
        setStageWorkflowError(t('shell.error.stageWorkflowLoad'));
      }
      return false;
    } finally {
      if (stageWorkflowReadTokenRef.current === token) {
        stageWorkflowReadTokenRef.current = null;
        setStageWorkflowLoading(false);
      }
    }
  }, [applyStageWorkflowSnapshot, stageWorkflowController, t]);

  const mutateStageWorkflow = useCallback(async (
    input: StageWorkflowMutationInput,
  ): Promise<boolean> => {
    if (
      stageWorkflowMutationTokenRef.current
      || input.workspacePath !== stageWorkflowWorkspacePathRef.current
    ) return false;
    const token = Symbol(input.action);
    stageWorkflowMutationTokenRef.current = token;
    setStageWorkflowMutationPending(true);
    setStageWorkflowMutationError(null);
    setStageWorkflowRetryOperation(null);
    try {
      const snapshot = await stageWorkflowController.mutate(input);
      if (
        snapshot === null
        || stageWorkflowMutationTokenRef.current !== token
        || stageWorkflowWorkspacePathRef.current !== input.workspacePath
      ) return false;
      applyStageWorkflowSnapshot(snapshot);
      return true;
    } catch (cause) {
      if (
        stageWorkflowMutationTokenRef.current === token
        && stageWorkflowWorkspacePathRef.current === input.workspacePath
      ) {
        setStageWorkflowMutationError(t('shell.error.stageWorkflowSave'));
        setStageWorkflowRetryOperation(stageWorkflowController.retriableMutation(input));
      }
      return false;
    } finally {
      if (stageWorkflowMutationTokenRef.current === token) {
        stageWorkflowMutationTokenRef.current = null;
        setStageWorkflowMutationPending(false);
      }
    }
  }, [applyStageWorkflowSnapshot, stageWorkflowController, t]);

  const restoreStageWorkflowDefaults = useCallback(async (
    input: RestoreStageWorkflowDefaultsInput,
  ): Promise<boolean> => {
    if (
      stageWorkflowMutationTokenRef.current
      || input.workspacePath !== stageWorkflowWorkspacePathRef.current
    ) return false;
    const token = Symbol('stage-workflow-restore-defaults');
    stageWorkflowMutationTokenRef.current = token;
    setStageWorkflowMutationPending(true);
    setStageWorkflowMutationError(null);
    setStageWorkflowRetryOperation(null);
    try {
      const snapshot = await stageWorkflowController.restoreDefaults(input);
      if (
        snapshot === null
        || stageWorkflowMutationTokenRef.current !== token
        || stageWorkflowWorkspacePathRef.current !== input.workspacePath
      ) return false;
      applyStageWorkflowSnapshot(snapshot);
      return true;
    } catch (cause) {
      if (
        stageWorkflowMutationTokenRef.current === token
        && stageWorkflowWorkspacePathRef.current === input.workspacePath
      ) {
        setStageWorkflowMutationError(t('shell.error.stageWorkflowSave'));
        setStageWorkflowRetryOperation(stageWorkflowController.retriableRestore(input));
      }
      return false;
    } finally {
      if (stageWorkflowMutationTokenRef.current === token) {
        stageWorkflowMutationTokenRef.current = null;
        setStageWorkflowMutationPending(false);
      }
    }
  }, [applyStageWorkflowSnapshot, stageWorkflowController, t]);

  const retryStageWorkflowMutation = useCallback(() => {
    if (stageWorkflowRetryOperation?.operation === 'mutation') {
      void mutateStageWorkflow(stageWorkflowRetryOperation.input);
    } else if (stageWorkflowRetryOperation?.operation === 'restore-defaults') {
      void restoreStageWorkflowDefaults(stageWorkflowRetryOperation.input);
    }
  }, [mutateStageWorkflow, restoreStageWorkflowDefaults, stageWorkflowRetryOperation]);

  const cancelStageWorkflowWork = useCallback((clearSnapshot = false) => {
    stageWorkflowController.cancelAll();
    stageWorkflowReadTokenRef.current = null;
    stageWorkflowMutationTokenRef.current = null;
    setStageWorkflowLoading(false);
    setStageWorkflowError(null);
    setStageWorkflowMutationPending(false);
    setStageWorkflowMutationError(null);
    setStageWorkflowRetryOperation(null);
    if (clearSnapshot) setStageWorkflowSnapshot(null);
  }, [stageWorkflowController]);

  const applyExecutionPolicySnapshot = useCallback((snapshot: ExecutionPolicySnapshot) => {
    setExecutionPolicySnapshot(snapshot);
    setExecutionPolicyError(null);
    setExecutionPolicyMutationError(null);
    setExecutionPolicyRetryOperation(null);
  }, []);

  const refreshExecutionPolicy = useCallback(async (): Promise<boolean> => {
    const workspacePath = executionCoordinationWorkspacePathRef.current;
    if (!workspacePath) return false;
    const token = Symbol('execution-policy-read');
    executionPolicyReadTokenRef.current = token;
    setExecutionPolicyLoading(true);
    setExecutionPolicyError(null);
    try {
      const snapshot = await executionCoordinationController.refreshPolicy();
      if (
        snapshot === null
        || executionPolicyReadTokenRef.current !== token
        || executionCoordinationWorkspacePathRef.current !== workspacePath
      ) return false;
      applyExecutionPolicySnapshot(snapshot);
      return true;
    } catch (cause) {
      if (
        executionPolicyReadTokenRef.current === token
        && executionCoordinationWorkspacePathRef.current === workspacePath
      ) {
        setExecutionPolicyError(t('components.coordination.error.policyLoad'));
      }
      return false;
    } finally {
      if (executionPolicyReadTokenRef.current === token) {
        executionPolicyReadTokenRef.current = null;
        setExecutionPolicyLoading(false);
      }
    }
  }, [applyExecutionPolicySnapshot, executionCoordinationController, t]);

  const updateExecutionPolicy = useCallback(async (
    input: UpdateStageExecutionPolicyInput,
  ): Promise<boolean> => {
    if (
      executionPolicyMutationTokenRef.current
      || input.workspacePath !== executionCoordinationWorkspacePathRef.current
    ) return false;
    const token = Symbol('execution-policy-update');
    executionPolicyMutationTokenRef.current = token;
    setExecutionPolicyMutationPending(true);
    setExecutionPolicyMutationError(null);
    setExecutionPolicyRetryOperation(null);
    try {
      const snapshot = await executionCoordinationController.updatePolicy(input);
      if (
        snapshot === null
        || executionPolicyMutationTokenRef.current !== token
        || executionCoordinationWorkspacePathRef.current !== input.workspacePath
      ) return false;
      applyExecutionPolicySnapshot(snapshot);
      return true;
    } catch (cause) {
      if (
        executionPolicyMutationTokenRef.current === token
        && executionCoordinationWorkspacePathRef.current === input.workspacePath
      ) {
        setExecutionPolicyMutationError(t('components.coordination.error.policyMutation'));
      }
      return false;
    } finally {
      if (executionPolicyMutationTokenRef.current === token) {
        executionPolicyMutationTokenRef.current = null;
        setExecutionPolicyMutationPending(false);
      }
    }
  }, [applyExecutionPolicySnapshot, executionCoordinationController, t]);

  const restoreExecutionPolicyDefaults = useCallback(async (
    input: RestoreExecutionPolicyDefaultsInput,
  ): Promise<boolean> => {
    if (
      executionPolicyMutationTokenRef.current
      || input.workspacePath !== executionCoordinationWorkspacePathRef.current
    ) return false;
    const token = Symbol('execution-policy-restore-defaults');
    executionPolicyMutationTokenRef.current = token;
    setExecutionPolicyMutationPending(true);
    setExecutionPolicyMutationError(null);
    setExecutionPolicyRetryOperation(null);
    try {
      const snapshot = await executionCoordinationController.restorePolicyDefaults(input);
      if (
        snapshot === null
        || executionPolicyMutationTokenRef.current !== token
        || executionCoordinationWorkspacePathRef.current !== input.workspacePath
      ) return false;
      applyExecutionPolicySnapshot(snapshot);
      return true;
    } catch (cause) {
      if (
        executionPolicyMutationTokenRef.current === token
        && executionCoordinationWorkspacePathRef.current === input.workspacePath
      ) {
        setExecutionPolicyMutationError(t('components.coordination.error.policyMutation'));
        setExecutionPolicyRetryOperation(
          executionCoordinationController.retriablePolicyRestore(input),
        );
      }
      return false;
    } finally {
      if (executionPolicyMutationTokenRef.current === token) {
        executionPolicyMutationTokenRef.current = null;
        setExecutionPolicyMutationPending(false);
      }
    }
  }, [applyExecutionPolicySnapshot, executionCoordinationController, t]);

  const retryExecutionPolicy = useCallback(() => {
    if (executionPolicyRetryOperation?.action === 'restore-defaults') {
      void restoreExecutionPolicyDefaults(executionPolicyRetryOperation.input);
    }
  }, [executionPolicyRetryOperation, restoreExecutionPolicyDefaults]);

  const applyMessageBusSnapshot = useCallback((snapshot: MessageBusSnapshot) => {
    setMessageBusSnapshot(snapshot);
    setMessageBusError(null);
    setMessageBusSendError(null);
  }, []);

  const refreshMessageBus = useCallback(async (): Promise<boolean> => {
    const workspacePath = executionCoordinationWorkspacePathRef.current;
    if (!workspacePath) return false;
    const token = Symbol('message-bus-read');
    messageBusReadTokenRef.current = token;
    setMessageBusLoading(true);
    setMessageBusError(null);
    try {
      const snapshot = await executionCoordinationController.refreshMessages();
      if (
        snapshot === null
        || messageBusReadTokenRef.current !== token
        || executionCoordinationWorkspacePathRef.current !== workspacePath
      ) return false;
      applyMessageBusSnapshot(snapshot);
      return true;
    } catch (cause) {
      if (
        messageBusReadTokenRef.current === token
        && executionCoordinationWorkspacePathRef.current === workspacePath
      ) {
        setMessageBusError(t('components.coordination.error.messagesLoad'));
      }
      return false;
    } finally {
      if (messageBusReadTokenRef.current === token) {
        messageBusReadTokenRef.current = null;
        setMessageBusLoading(false);
      }
    }
  }, [applyMessageBusSnapshot, executionCoordinationController, t]);

  const sendMessageBusMessage = useCallback(async (input: SendMessageInput): Promise<boolean> => {
    if (
      messageBusSendTokenRef.current
      || input.workspacePath !== executionCoordinationWorkspacePathRef.current
    ) return false;
    const token = Symbol('message-bus-send');
    messageBusSendTokenRef.current = token;
    setMessageBusSendPending(true);
    setMessageBusSendError(null);
    try {
      const snapshot = await executionCoordinationController.sendMessage(input);
      if (
        snapshot === null
        || messageBusSendTokenRef.current !== token
        || executionCoordinationWorkspacePathRef.current !== input.workspacePath
      ) return false;
      applyMessageBusSnapshot(snapshot);
      return true;
    } catch (cause) {
      if (
        messageBusSendTokenRef.current === token
        && executionCoordinationWorkspacePathRef.current === input.workspacePath
      ) {
        setMessageBusSendError(t('components.coordination.error.messagesSend'));
      }
      return false;
    } finally {
      if (messageBusSendTokenRef.current === token) {
        messageBusSendTokenRef.current = null;
        setMessageBusSendPending(false);
      }
    }
  }, [applyMessageBusSnapshot, executionCoordinationController, t]);

  const applyTodoSnapshot = useCallback((snapshot: TodoSnapshot) => {
    setTodoSnapshot(snapshot);
    setTodoError(null);
    setTodoMutationError(null);
    setTodoRetryInput(null);
  }, []);

  const refreshTodos = useCallback(async (): Promise<boolean> => {
    const workspacePath = executionCoordinationWorkspacePathRef.current;
    if (!workspacePath) return false;
    const token = Symbol('todo-read');
    todoReadTokenRef.current = token;
    setTodoLoading(true);
    setTodoError(null);
    try {
      const snapshot = await executionCoordinationController.refreshTodos();
      if (
        snapshot === null
        || todoReadTokenRef.current !== token
        || executionCoordinationWorkspacePathRef.current !== workspacePath
      ) return false;
      applyTodoSnapshot(snapshot);
      return true;
    } catch (cause) {
      if (
        todoReadTokenRef.current === token
        && executionCoordinationWorkspacePathRef.current === workspacePath
      ) {
        setTodoError(t('components.coordination.error.todosLoad'));
      }
      return false;
    } finally {
      if (todoReadTokenRef.current === token) {
        todoReadTokenRef.current = null;
        setTodoLoading(false);
      }
    }
  }, [applyTodoSnapshot, executionCoordinationController, t]);

  const mutateTodo = useCallback(async (input: TodoMutationInput): Promise<boolean> => {
    if (
      todoMutationTokenRef.current
      || input.workspacePath !== executionCoordinationWorkspacePathRef.current
    ) return false;
    const token = Symbol(input.action);
    todoMutationTokenRef.current = token;
    setTodoMutationPending(true);
    setTodoMutationError(null);
    setTodoRetryInput(null);
    try {
      const snapshot = await executionCoordinationController.mutateTodo(input);
      if (
        snapshot === null
        || todoMutationTokenRef.current !== token
        || executionCoordinationWorkspacePathRef.current !== input.workspacePath
      ) return false;
      applyTodoSnapshot(snapshot);
      return true;
    } catch (cause) {
      if (
        todoMutationTokenRef.current === token
        && executionCoordinationWorkspacePathRef.current === input.workspacePath
      ) {
        setTodoMutationError(t('components.coordination.error.todosMutation'));
        setTodoRetryInput(executionCoordinationController.retriableTodoMutation(input));
      }
      return false;
    } finally {
      if (todoMutationTokenRef.current === token) {
        todoMutationTokenRef.current = null;
        setTodoMutationPending(false);
      }
    }
  }, [applyTodoSnapshot, executionCoordinationController, t]);

  const retryTodoMutation = useCallback(() => {
    if (todoRetryInput) void mutateTodo(todoRetryInput);
  }, [mutateTodo, todoRetryInput]);

  const refreshExecutionCoordination = useCallback(() => {
    void refreshExecutionPolicy();
    void refreshMessageBus();
    void refreshTodos();
  }, [refreshExecutionPolicy, refreshMessageBus, refreshTodos]);

  const cancelExecutionCoordinationWork = useCallback((clearSnapshots = false) => {
    executionCoordinationController.cancelAll();
    executionPolicyReadTokenRef.current = null;
    executionPolicyMutationTokenRef.current = null;
    messageBusReadTokenRef.current = null;
    messageBusSendTokenRef.current = null;
    todoReadTokenRef.current = null;
    todoMutationTokenRef.current = null;
    setExecutionPolicyLoading(false);
    setExecutionPolicyError(null);
    setExecutionPolicyMutationPending(false);
    setExecutionPolicyMutationError(null);
    setExecutionPolicyRetryOperation(null);
    setMessageBusLoading(false);
    setMessageBusError(null);
    setMessageBusSendPending(false);
    setMessageBusSendError(null);
    setTodoLoading(false);
    setTodoError(null);
    setTodoMutationPending(false);
    setTodoMutationError(null);
    setTodoRetryInput(null);
    if (clearSnapshots) {
      setExecutionPolicySnapshot(null);
      setMessageBusSnapshot(null);
      setTodoSnapshot(null);
    }
  }, [executionCoordinationController]);

  const changeSettingsSection = useCallback((section: SettingsSection) => {
    if (section === settingsSection) return;
    if (settingsSection === 'providers') {
      cancelProviderSettingsWork();
    } else if (settingsSection === 'agents') {
      cancelAgentSettingsWork();
    } else if (settingsSection === 'stages') {
      cancelStageWorkflowWork();
    } else if (settingsSection === 'execution') {
      cancelExecutionCoordinationWork();
    } else if (settingsSection === 'app') {
      cancelAppSettingsWork();
    } else if (settingsSection === 'tools') {
      cancelSystemToolsWork();
    }
    setSettingsSection(section);
  }, [
    cancelAppSettingsWork,
    cancelAgentSettingsWork,
    cancelExecutionCoordinationWork,
    cancelProviderSettingsWork,
    cancelStageWorkflowWork,
    cancelSystemToolsWork,
    settingsSection,
  ]);

  useEffect(() => {
    if (activeView !== 'settings') return;
    if (settingsSection === 'providers') {
      void refreshProviderSettings();
    } else if (settingsSection === 'agents') {
      void refreshAgentSettings();
    }
  }, [activeView, refreshAgentSettings, refreshProviderSettings, settingsSection]);

  // Chat composer 的“未配置模型”引导入口：跳转到设置的模型供应商分区。
  const openProviderSettings = useCallback(() => {
    changeSettingsSection('providers');
    setActiveView('settings');
  }, [changeSettingsSection]);

  useEffect(() => {
    const stageSurfaceActive = (activeView === 'settings' && settingsSection === 'stages')
      || (activeView === 'skills' && activeSkillsSection === 'library');
    if (!stageSurfaceActive) return;
    if (activeWorkspace?.status === 'available') {
      stageWorkflowWorkspacePathRef.current = activeWorkspace.path;
      stageWorkflowController.setActiveWorkspace(activeWorkspace.path);
      void refreshStageWorkflow();
    } else {
      stageWorkflowWorkspacePathRef.current = null;
      stageWorkflowController.setActiveWorkspace(null);
      cancelStageWorkflowWork(true);
    }
  }, [
    activeView,
    activeSkillsSection,
    activeWorkspace?.path,
    activeWorkspace?.status,
    cancelStageWorkflowWork,
    refreshStageWorkflow,
    settingsSection,
    skillLibraryState.libraryMutationVersion,
    stageWorkflowController,
  ]);

  useEffect(() => {
    if (activeView !== 'settings' || settingsSection !== 'execution') return;
    if (activeWorkspace?.status === 'available') {
      executionCoordinationWorkspacePathRef.current = activeWorkspace.path;
      executionCoordinationController.setActiveWorkspace(activeWorkspace.path);
      refreshExecutionCoordination();
    } else {
      executionCoordinationWorkspacePathRef.current = null;
      executionCoordinationController.setActiveWorkspace(null);
      cancelExecutionCoordinationWork(true);
    }
  }, [
    activeView,
    activeWorkspace?.path,
    activeWorkspace?.status,
    cancelExecutionCoordinationWork,
    executionCoordinationController,
    refreshExecutionCoordination,
    settingsSection,
  ]);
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
    ? workspaceDocumentDrafts.get(selectedDocumentDraftKey) ?? null
    : null;
  const visibleWorkspaceDocumentDraft = workspaceDocument?.editable
    ? selectedDocumentDraft?.content ?? workspaceDocument.content
    : null;
  const activeConversation = useMemo(
    () => conversations.find((conversation) => conversation.id === activeConversationId) ?? null,
    [activeConversationId, conversations],
  );
  const activeComposerScopeKey = activeWorkspace && activeConversation
    ? chatComposerScopeKey(activeWorkspace.path, activeConversation.id)
    : null;
  // 待发模式草稿按 workspace 维度暂存，会话建立后自然切换到会话 scope key。
  const pendingComposerScopeKey = activeWorkspace && chatRuntimeAvailable && (
    pendingNewConversationPath === activeWorkspace.path
    || (conversationCatalogReady && conversationTotal === 0)
  )
    ? chatComposerScopeKey(activeWorkspace.path, PENDING_CONVERSATION_ID)
    : null;
  const pendingConversationEnabled = pendingComposerScopeKey !== null;
  const composerDraftScopeKey = activeComposerScopeKey ?? pendingComposerScopeKey;
  const composerDraft = composerDraftScopeKey ? composerDrafts.get(composerDraftScopeKey) ?? '' : '';
  const workspaceReady = activeWorkspace?.status === 'available';
  const workspaceInteractionDisabled = workspaceLoading || workspaceMutation !== null || creatingPipeline || conversationMutation !== null || workspaceDocumentSaving;
  const pipelineCreationDisabled = workspaceLoading || !workspaceReady || workspaceMutation !== null || conversationMutation !== null;
  const assistantResponseActive = Boolean(
    liveAssistantMessage?.assistant && isActiveChatAssistantStatus(liveAssistantMessage.assistant.status)
  );
  const contextBlocksChat = Boolean(activeWorkspace && activeConversation) && (
    chatContextState === null ||
    chatContextActionPending ||
    chatContextStateBlocksInteraction(chatContextState)
  );

  const clearPipelineLifecycleProjection = useCallback(() => {
    pipelineLifecycleMutationTokenRef.current = null;
    setPipelineLifecycle(null);
    setPipelineLifecycleLoading(false);
    setPipelineLifecycleError(null);
    setPipelineLifecycleMutationPending(null);
    setPipelineLifecycleMutationError(null);
    setPipelineLifecycleRetryInput(null);
  }, []);

  const clearGitProjection = useCallback((workspacePath: string | null) => {
    workspaceGitController.setActiveWorkspacePath(workspacePath);
    workspaceGitController.setInspectionBranch(null);
    workspaceGitController.setReviewTarget(null);
    workspaceGitController.setSelectedChangeId(null);
    gitInspectedBranchRef.current = null;
    gitTargetRef.current = null;
    gitSelectedChangeIdRef.current = null;
    gitTargetChangeIdsRef.current = new Set();
    gitRepositoryRequestRef.current += 1;
    gitHistoryRequestRef.current += 1;
    gitDiffRequestRef.current += 1;
    gitReviewRequestRef.current += 1;
    setGitRepository(null);
    setGitHistory(null);
    setGitTarget(null);
    setGitSelectedChangeId(null);
    setGitDiff(null);
    setGitReview(null);
    gitReviewRef.current = null;
    setGitRepositoryLoading(false);
    setGitHistoryLoading(false);
    setGitDiffLoading(false);
    setGitReviewLoading(false);
    setGitViewedMutationPending(false);
    setGitRepositoryError(null);
    setGitHistoryError(null);
    setGitDiffError(null);
    setGitReviewError(null);
  }, [workspaceGitController]);

  const loadGitDiff = useCallback(async (
    workspacePath: string,
    branchName: string,
    target: WorkspaceGitTarget,
    changeId: string,
  ) => {
    const request = ++gitDiffRequestRef.current;
    setGitDiff(null);
    setGitDiffLoading(true);
    setGitDiffError(null);
    try {
      const result = await workspaceGitController.loadDiff(gitDiffInput(
        workspacePath,
        branchName,
        target.kind,
        target.id,
        changeId,
      ));
      if (result === null || request !== gitDiffRequestRef.current) return;
      setGitDiff(result);
      setGitDiffError(null);
    } catch (cause) {
      if (request === gitDiffRequestRef.current) {
        setGitDiff(null);
        setGitDiffError(t('shell.error.gitDiffLoad'));
      }
    } finally {
      if (request === gitDiffRequestRef.current) setGitDiffLoading(false);
    }
  }, [t, workspaceGitController]);

  const applyGitCommitChanges = useCallback((
    workspacePath: string,
    branchName: string,
    target: WorkspaceGitTarget,
    review: GitReviewState,
  ) => {
    // History stays light (no per-commit tree diffs); the review for a commit
    // target carries its full file list. Enrich the matching history commit so
    // the row and file list reflect real counts, keep the selection guard set
    // in sync, and auto-select the first change when the first selection had
    // to pass an empty list.
    if (target.kind !== 'commit') return;
    const changeIds = review.changes.map((change) => change.id);
    if (gitTargetRef.current?.kind === 'commit' && gitTargetRef.current.id === target.id) {
      gitTargetChangeIdsRef.current = new Set(changeIds);
      const selected = gitSelectedChangeIdRef.current;
      if (selected === null && changeIds.length > 0) {
        const changeId = changeIds[0];
        workspaceGitController.setSelectedChangeId(changeId);
        gitSelectedChangeIdRef.current = changeId;
        setGitSelectedChangeId(changeId);
        void loadGitDiff(workspacePath, branchName, target, changeId);
      } else if (selected !== null && !gitTargetChangeIdsRef.current.has(selected)) {
        workspaceGitController.setSelectedChangeId(null);
        gitSelectedChangeIdRef.current = null;
        setGitSelectedChangeId(null);
      }
    }
    setGitHistory((current) => {
      if (!current) return current;
      let updated = false;
      const commits = current.commits.map((commit) => {
        if (commit.hash !== target.id) return commit;
        updated = true;
        const additions = review.changes.reduce((total, change) => total + change.additions, 0);
        const deletions = review.changes.reduce((total, change) => total + change.deletions, 0);
        return { ...commit, additions, deletions, changes: review.changes };
      });
      return updated ? { ...current, commits } : current;
    });
  }, [loadGitDiff, workspaceGitController]);

  const loadGitReview = useCallback(async (
    workspacePath: string,
    branchName: string,
    target: WorkspaceGitTarget,
  ) => {
    const request = ++gitReviewRequestRef.current;
    setGitReview(null);
    setGitReviewLoading(true);
    setGitReviewError(null);
    try {
      const result = await workspaceGitController.loadReview(gitReviewScopeInput(
        workspacePath,
        branchName,
        target.kind,
        target.id,
      ));
      if (result === null || request !== gitReviewRequestRef.current) return;
      const latestReview = gitReviewRef.current;
      const sameTarget = latestReview !== null
        && latestReview.targetKind === result.targetKind
        && latestReview.targetId === result.targetId;
      if (sameTarget && result.revision < latestReview.revision) return;
      gitReviewRef.current = result;
      setGitReview(result);
      setGitReviewError(null);
      applyGitCommitChanges(workspacePath, branchName, target, result);
    } catch (cause) {
      if (request === gitReviewRequestRef.current) {
        setGitReview(null);
        setGitReviewError(t('shell.error.gitReviewLoad'));
      }
    } finally {
      if (request === gitReviewRequestRef.current) setGitReviewLoading(false);
    }
  }, [applyGitCommitChanges, t, workspaceGitController]);

  const activateGitTarget = useCallback(async (
    workspacePath: string,
    branchName: string,
    target: WorkspaceGitTarget,
    changes: readonly { id: string }[],
    preferredChangeId: string | null = null,
  ) => {
    if (!workspaceGitController.isActiveBranch(workspacePath, branchName)) return;
    const targetChangeIds = new Set(changes.map((change) => change.id));
    const selectedChangeId = preferredChangeId && targetChangeIds.has(preferredChangeId)
      ? preferredChangeId
      : changes[0]?.id ?? null;
    const nextTarget = { ...target };
    workspaceGitController.setReviewTarget(nextTarget);
    workspaceGitController.setSelectedChangeId(selectedChangeId);
    gitTargetRef.current = nextTarget;
    gitSelectedChangeIdRef.current = selectedChangeId;
    gitTargetChangeIdsRef.current = targetChangeIds;
    setGitTarget(nextTarget);
    setGitSelectedChangeId(selectedChangeId);
    setGitViewedMutationPending(false);

    if (selectedChangeId === null) {
      gitDiffRequestRef.current += 1;
      setGitDiff(null);
      setGitDiffLoading(false);
      setGitDiffError(null);
      await loadGitReview(workspacePath, branchName, nextTarget);
      return;
    }

    await Promise.all([
      loadGitReview(workspacePath, branchName, nextTarget),
      loadGitDiff(workspacePath, branchName, nextTarget, selectedChangeId),
    ]);
  }, [loadGitDiff, loadGitReview, workspaceGitController]);

  const loadGitHistory = useCallback(async (workspacePath: string, branchName: string) => {
    const request = ++gitHistoryRequestRef.current;
    setGitHistoryLoading(true);
    setGitHistoryError(null);
    try {
      const result = await workspaceGitController.loadHistory(gitHistoryInput(workspacePath, branchName));
      if (result === null || request !== gitHistoryRequestRef.current) return;
      // Preserve commit file lists the review projection already enriched:
      // backend history is light (`changes: []`) and a reload must not blank
      // the file list of the commit the user is inspecting.
      setGitHistory((current) => mergeGitHistorySnapshots(current, result));
      setGitHistoryError(null);
    } catch (cause) {
      if (request === gitHistoryRequestRef.current) {
        setGitHistory(null);
        setGitHistoryError(t('shell.error.gitHistoryLoad'));
      }
    } finally {
      if (request === gitHistoryRequestRef.current) setGitHistoryLoading(false);
    }
  }, [t, workspaceGitController]);

  const loadGitRepository = useCallback(async (
    workspacePath: string,
    branchName: string | null,
  ) => {
    const request = ++gitRepositoryRequestRef.current;
    workspaceGitController.setActiveWorkspacePath(workspacePath);
    workspaceGitController.setInspectionBranch(branchName);
    workspaceGitController.setReviewTarget(null);
    workspaceGitController.setSelectedChangeId(null);
    gitInspectedBranchRef.current = branchName;
    gitTargetRef.current = null;
    gitSelectedChangeIdRef.current = null;
    gitTargetChangeIdsRef.current = new Set();
    gitHistoryRequestRef.current += 1;
    gitDiffRequestRef.current += 1;
    gitReviewRequestRef.current += 1;
    setGitRepository(null);
    setGitHistory(null);
    setGitTarget(null);
    setGitSelectedChangeId(null);
    setGitDiff(null);
    setGitReview(null);
    gitReviewRef.current = null;
    setGitRepositoryLoading(true);
    setGitHistoryLoading(false);
    setGitDiffLoading(false);
    setGitReviewLoading(false);
    setGitViewedMutationPending(false);
    setGitRepositoryError(null);
    setGitHistoryError(null);
    setGitDiffError(null);
    setGitReviewError(null);

    try {
      const result = await workspaceGitController.loadRepository(scmScopeInput(workspacePath, branchName));
      if (result === null || request !== gitRepositoryRequestRef.current) return false;
      setGitRepository(result);
      setGitRepositoryError(null);

      if (result.repositoryState === 'no-repository' || result.inspectedBranch === null) {
        gitInspectedBranchRef.current = null;
        workspaceGitController.setInspectionBranch(null);
        return;
      }

      const inspectedBranch = result.inspectedBranch;
      gitInspectedBranchRef.current = inspectedBranch;
      workspaceGitController.setInspectionBranch(inspectedBranch);
      const target: WorkspaceGitTarget = {
        kind: 'working-tree',
        id: String(result.generation),
      };
      void loadGitHistory(workspacePath, inspectedBranch);
      void activateGitTarget(workspacePath, inspectedBranch, target, result.changes);
    } catch (cause) {
      if (request === gitRepositoryRequestRef.current) {
        setGitRepository(null);
        setGitRepositoryError(t('shell.error.gitRepositoryLoad'));
      }
    } finally {
      if (request === gitRepositoryRequestRef.current) setGitRepositoryLoading(false);
    }
  }, [activateGitTarget, loadGitHistory, t, workspaceGitController]);

  const refreshGitRepository = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    if (!workspacePath) return;
    void loadGitRepository(workspacePath, gitInspectedBranchRef.current);
  }, [loadGitRepository]);

  // Silent refresh used by pull / push / refresh: refetch the repository
  // snapshot and history WITHOUT clearing existing state or flashing a loading
  // state, so the UI keeps its content and only the branch/list data updates.
  const silentlyRefreshGit = useCallback(async (workspacePath: string, branchName: string | null): Promise<boolean> => {
    const request = ++gitRepositoryRequestRef.current;
    try {
      const result = await workspaceGitController.loadRepository(scmScopeInput(workspacePath, branchName));
      if (result === null || request !== gitRepositoryRequestRef.current) return false;
      setGitRepository(result);
      setGitRepositoryError(null);
      if (result.repositoryState === 'no-repository' || result.inspectedBranch === null) return false;
      const inspected = result.inspectedBranch;
      gitInspectedBranchRef.current = inspected;
      workspaceGitController.setInspectionBranch(inspected);
      const histRequest = ++gitHistoryRequestRef.current;
      try {
        const history = await workspaceGitController.loadHistory(gitHistoryInput(workspacePath, inspected));
        if (history !== null && histRequest === gitHistoryRequestRef.current) {
          setGitHistory((current) => mergeGitHistorySnapshots(current, history));
          setGitHistoryError(null);
        }
      } catch (error) {
        if (histRequest === gitHistoryRequestRef.current) setGitHistoryError(t('shell.error.gitHistoryLoad'));
      }
      // Re-resolve the review target against the fresh snapshot. A
      // working-tree target is re-activated with the fresh generation and the
      // preserved selection: pull/refresh may have changed file contents and
      // the generation, so the review and diff must reload. A commit target
      // is immutable; keep it as-is.
      const target = gitTargetRef.current;
      if (!target || target.kind === 'working-tree') {
        await activateGitTarget(
          workspacePath,
          inspected,
          { kind: 'working-tree', id: String(result.generation) },
          result.changes,
          target?.kind === 'working-tree' ? gitSelectedChangeIdRef.current : null,
        );
      }
      return true;
    } catch (error) {
      if (request === gitRepositoryRequestRef.current) setGitRepositoryError(t('shell.error.gitRepositoryLoad'));
      return false;
    }
  }, [activateGitTarget, t, workspaceGitController]);

  const retryGitReview = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    const target = gitTargetRef.current;
    if (workspacePath && branchName && target) {
      void loadGitReview(workspacePath, branchName, { ...target });
    }
  }, [loadGitReview]);

  const retryGitHistory = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    if (workspacePath && branchName) void loadGitHistory(workspacePath, branchName);
  }, [loadGitHistory]);

  const selectGitBranch = useCallback((branchName: string) => {
    const workspacePath = activeWorkspacePathRef.current;
    if (!workspacePath || !branchName) return;
    void loadGitRepository(workspacePath, branchName);
  }, [loadGitRepository]);

  const selectGitWorkingTree = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    if (!workspacePath || !branchName || !gitRepository) return;
    void activateGitTarget(
      workspacePath,
      branchName,
      { kind: 'working-tree', id: String(gitRepository.generation) },
      gitRepository.changes,
      gitTargetRef.current?.kind === 'working-tree' ? gitSelectedChangeIdRef.current : null,
    );
  }, [activateGitTarget, gitRepository]);

  const selectGitCommit = useCallback((commitHash: string) => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    const commit = gitHistory?.commits.find((candidate) => candidate.hash === commitHash);
    if (!workspacePath || !branchName || !commit) return;
    void activateGitTarget(
      workspacePath,
      branchName,
      { kind: 'commit', id: commit.hash },
      commit.changes,
      gitTargetRef.current?.kind === 'commit' && gitTargetRef.current.id === commit.hash
        ? gitSelectedChangeIdRef.current
        : null,
    );
  }, [activateGitTarget, gitHistory]);

  const selectGitChange = useCallback((changeId: string) => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    const target = gitTargetRef.current;
    if (
      !workspacePath
      || !branchName
      || !target
      || !gitTargetChangeIdsRef.current.has(changeId)
    ) return;
    workspaceGitController.setSelectedChangeId(changeId);
    gitSelectedChangeIdRef.current = changeId;
    setGitSelectedChangeId(changeId);
    setGitViewedMutationPending(false);
    void Promise.all([
      loadGitDiff(workspacePath, branchName, target, changeId),
      loadGitReview(workspacePath, branchName, target),
    ]);
  }, [loadGitDiff, loadGitReview, workspaceGitController]);

  const retryGitDiff = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    const target = gitTargetRef.current;
    const changeId = gitSelectedChangeIdRef.current;
    if (workspacePath && branchName && target && changeId) {
      void loadGitDiff(workspacePath, branchName, target, changeId);
    }
  }, [loadGitDiff]);

  const toggleGitViewed = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    const target = gitTargetRef.current;
    const changeId = gitSelectedChangeIdRef.current;
    if (
      !workspacePath
      || !branchName
      || !target
      || !changeId
      || !gitReview
      || gitViewedMutationPending
    ) return;
    const viewed = gitReview.viewedChangeIds.includes(changeId);
    const request = ++gitReviewRequestRef.current;
    setGitViewedMutationPending(true);
    // A pending review load (e.g. the one `selectGitChange` fired) is now
    // superseded; its guarded finally can no longer clear `gitReviewLoading`,
    // so the toggle — the newest review operation — clears it here. Otherwise
    // the flag stays stuck and the viewed button stays disabled after the
    // mutation settles.
    setGitReviewLoading(false);
    setGitReviewError(null);
    void workspaceGitController.setViewed(setGitChangeViewedInput(
      workspacePath,
      branchName,
      target.kind,
      target.id,
      changeId,
      !viewed,
    )).then((result) => {
      if (result && request === gitReviewRequestRef.current) {
        gitReviewRef.current = result;
        setGitReview(result);
      }
    }).catch((cause) => {
      if (request === gitReviewRequestRef.current) setGitReviewError(t('shell.error.gitReviewUpdate'));
    }).finally(() => {
      if (request === gitReviewRequestRef.current) setGitViewedMutationPending(false);
    });
  }, [gitReview, gitViewedMutationPending, t, workspaceGitController]);

  const autoMarkGitChangeViewed = useCallback((changeId: string) => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    const target = gitTargetRef.current;
    if (!workspacePath || !branchName || !target) return;
    if (gitReviewRef.current?.viewedChangeIds.includes(changeId)) return;
    void workspaceGitController.setViewed(setGitChangeViewedInput(
      workspacePath,
      branchName,
      target.kind,
      target.id,
      changeId,
      true,
    )).then((result) => {
      const latestReview = gitReviewRef.current;
      const sameTarget = latestReview !== null
        && result !== null
        && latestReview.targetKind === result.targetKind
        && latestReview.targetId === result.targetId;
      if (
        result
        && workspacePath === activeWorkspacePathRef.current
        && branchName === gitInspectedBranchRef.current
        && target.kind === gitTargetRef.current?.kind
        && target.id === gitTargetRef.current?.id
        && (!latestReview || !sameTarget || result.revision >= latestReview.revision)
      ) {
        gitReviewRef.current = result;
        setGitReview(result);
        setGitReviewError(null);
      }
    }).catch((cause) => {
      if (workspacePath === activeWorkspacePathRef.current && branchName === gitInspectedBranchRef.current) {
        setGitReviewError(t('shell.error.gitReviewUpdate'));
      }
    });
  }, [t, workspaceGitController]);

  const discardGitChange = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    const target = gitTargetRef.current;
    const changeId = gitSelectedChangeIdRef.current;
    if (!workspacePath || !branchName || !target || !changeId || target.kind !== 'working-tree') return;
    setGitDiscardPending(true);
    setGitReviewError(null);
    void workspaceGitController.discardChange(
      discardGitChangeInput(workspacePath, branchName, target.id, changeId),
    ).then(() => {
      // Silent refresh keeps the pane stable and re-activates the working
      // tree against the fresh snapshot (the discarded entry is gone).
      if (target === gitTargetRef.current) void silentlyRefreshGit(workspacePath, branchName);
    }).catch((cause) => {
      if (target === gitTargetRef.current) setGitReviewError(t('shell.error.gitDiscard'));
    }).finally(() => {
      if (target === gitTargetRef.current) setGitDiscardPending(false);
    });
  }, [silentlyRefreshGit, t, workspaceGitController]);

  const requestGitRemoteConfirm = useCallback((message: string): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      setGitRemoteConfirm({ message, resolve });
    });
  }, []);

  // --- Remote operations (pull / push / refresh) ---

  const runGitRemote = useCallback((
    key: 'pull' | 'push',
    confirmMessage: string | null,
  ) => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    if (!workspacePath || !branchName) return;
    void (async () => {
      if (confirmMessage) {
        const ok = await requestGitRemoteConfirm(confirmMessage);
        if (!ok) return;
      }
      setGitRemoteOpPending(key);
      setGitRemoteNotice(null);
      try {
        const result = await withTimeout((async () => {
          if (key === 'pull') {
            return workspaceGitController.pullRemote(workspacePath, branchName);
          }
          return workspaceGitController.pushRemote(workspacePath, branchName);
        })(), GIT_REMOTE_OP_TIMEOUT_MS, t('git.notice.timeout'));
        if (workspacePath === activeWorkspacePathRef.current && branchName === gitInspectedBranchRef.current) {
          // Silent refresh: update data without flickering a loading state.
          await silentlyRefreshGit(workspacePath, branchName);
          if (result.success) {
            const text = key === 'pull'
              ? (localizeGitRemoteMessage(result.message, 'pull', t) || t('git.notice.pullDone'))
              : (localizeGitRemoteMessage(result.message, 'push', t) || t('git.notice.pushDone'));
            setGitRemoteNotice({ message: text, tone: 'success' });
          } else {
            setGitRemoteNotice({ message: t('shell.error.gitRemote'), tone: 'error' });
          }
        }
      } catch (cause) {
        if (workspacePath === activeWorkspacePathRef.current && branchName === gitInspectedBranchRef.current) {
          const message = cause instanceof Error && cause.message === t('git.notice.timeout')
            ? cause.message
            : t('shell.error.gitRemote');
          setGitRemoteNotice({ message, tone: 'error' });
        }
      } finally {
        if (workspacePath === activeWorkspacePathRef.current && branchName === gitInspectedBranchRef.current) {
          setGitRemoteOpPending(null);
        }
      }
    })();
  }, [requestGitRemoteConfirm, silentlyRefreshGit, t, workspaceGitController]);

  const refreshGitStatus = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    if (!workspacePath || !branchName) return;
    setGitRemoteOpPending('refresh');
    void withTimeout(silentlyRefreshGit(workspacePath, branchName), GIT_REMOTE_OP_TIMEOUT_MS, t('git.notice.refreshTimeout'))
      .then((ok) => {
        if (ok && workspacePath === activeWorkspacePathRef.current && branchName === gitInspectedBranchRef.current) {
          setGitRemoteNotice({ message: t('git.notice.refreshed'), tone: 'success' });
        }
      })
      .catch((cause) => {
        if (workspacePath === activeWorkspacePathRef.current && branchName === gitInspectedBranchRef.current) {
          const message = cause instanceof Error && cause.message === t('git.notice.refreshTimeout')
            ? cause.message
            : t('shell.error.gitRefresh');
          setGitRemoteNotice({ message, tone: 'error' });
        }
      })
      .finally(() => {
        if (workspacePath === activeWorkspacePathRef.current && branchName === gitInspectedBranchRef.current) {
          setGitRemoteOpPending(null);
        }
      });
  }, [silentlyRefreshGit, t]);

  const openGitChangeInFiles = useCallback((relativePath: string) => {
    if (!activeWorkspace || activeWorkspace.status !== 'available') return;
    const separator = fileTreeSnapshot?.separator ?? '\\';
    const fullPath = resolveWorkspaceFilePath(activeWorkspace.path, relativePath, separator);
    // Set the selection before the Files view loads so `loadFileTree` preserves
    // it once the tree arrives; if the tree is already loaded, select directly.
    selectedFilePathRef.current = fullPath;
    setSelectedFilePath(fullPath);
    setActiveView('files');
  }, [activeWorkspace, fileTreeSnapshot?.separator]);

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
        setChatStreamingError(null);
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
        if (isCurrentChatScope(workspacePath, conversationId)) setChatStreamingError(t('shell.error.chatContext'));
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
      if (isCurrentChatScope(workspacePath, conversationId)) setChatStreamingError(t('shell.error.chatContext'));
      return false;
    }
  }, [followChatContextScope, isCurrentChatScope, loadChatContextScope, runChatContextCompaction, t]);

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
    services.capability.getPipelineQuickPrompt().then((prompt) => {
      if (current) setPipelineQuickPrompt(prompt.prompt);
    }).catch(() => {});
    return () => { current = false; };
  }, [services.capability]);

  const applyWorkspaceCatalog = useCallback((catalog: WorkspaceCatalog, epoch: number) => {
    if (epoch !== catalogRequestEpoch.current) {
      return false;
    }

    const nextActive = catalog.projects.find((workspace) => workspace.path === catalog.activePath) ?? null;
    const nextStageWorkspacePath = nextActive?.status === 'available' ? nextActive.path : null;
    if (nextStageWorkspacePath !== stageWorkflowWorkspacePathRef.current) {
      cancelStageWorkflowWork(true);
      stageWorkflowWorkspacePathRef.current = nextStageWorkspacePath;
      stageWorkflowController.setActiveWorkspace(nextStageWorkspacePath);
    }
    if (nextStageWorkspacePath !== executionCoordinationWorkspacePathRef.current) {
      cancelExecutionCoordinationWork(true);
      executionCoordinationWorkspacePathRef.current = nextStageWorkspacePath;
      executionCoordinationController.setActiveWorkspace(nextStageWorkspacePath);
    }
    pipelineController.setActiveWorkspacePath(nextActive?.path ?? null);
    conversationController.setActiveWorkspacePath(nextActive?.path ?? null);
    historySearchController.setActiveWorkspacePath(nextActive?.path ?? null);
    chatTranscriptController.setActiveScope(nextActive?.path ?? null, null);
    const chatRuntimeWorkspacePath = chatRuntimeAvailable ? nextActive?.path ?? null : null;
    chatStreamingController.setActiveScope(chatRuntimeWorkspacePath, null);
    chatToolApprovalController.setActiveScope(chatRuntimeWorkspacePath, null);
    chatTurnQueueController.setActiveScope(chatRuntimeWorkspacePath, null);
    chatContextController.setActiveScope(chatRuntimeWorkspacePath, null);
    fileTreeController.setActiveWorkspacePath(nextActive?.status === 'available' ? nextActive.path : null);
    workspaceDocumentController.setActiveSelection(
      nextActive?.status === 'available' ? nextActive.path : null,
      null,
    );
    clearGitProjection(nextActive?.status === 'available' ? nextActive.path : null);
    activeWorkspacePathRef.current = nextActive?.path ?? null;
    activeConversationIdRef.current = null;
    if (pendingNewConversationPathRef.current !== nextActive?.path) {
      pendingNewConversationPathRef.current = null;
      setPendingNewConversationPath(null);
    }
    pendingConversationSubmissionsRef.current.clear();
    setPipelines([]);
    setPipelineError(null);
    setPipelinesLoading(nextActive?.status === 'available');
    selectedPipelineIdRef.current = null;
    setSelectedPipelineId(null);
    setPipelineDetailOpen(false);
    setPipelineDetail(null);
    setPipelineDetailLoading(false);
    setPipelineDetailError(null);
    clearPipelineLifecycleProjection();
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
    setConversations([]);
    setConversationTotal(0);
    setConversationCatalogReady(false);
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
    setChatContextState(null);
    setChatContextActionPending(false);
    setChatStreamingError(null);
    setWorkspaceCatalog(catalog);
    setWorkspaceError(null);
    return true;
  }, [cancelExecutionCoordinationWork, cancelStageWorkflowWork, chatContextController, chatRuntimeAvailable, chatStreamingController, chatToolApprovalController, chatTranscriptController, chatTurnQueueController, clearGitProjection, clearPipelineLifecycleProjection, conversationController, executionCoordinationController, fileTreeController, historySearchController, pipelineController, stageWorkflowController, workspaceDocumentController]);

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

  useEffect(() => {
    activeWorkspacePathRef.current = activeWorkspace?.path ?? null;
  }, [activeWorkspace?.path]);

  useEffect(() => {
    const workspacePath = activeWorkspace?.status === 'available' ? activeWorkspace.path : null;
    const conversationId = workspacePath ? activeConversation?.id ?? null : null;
    const runtimeWorkspacePath = chatRuntimeAvailable ? workspacePath : null;
    const runtimeConversationId = chatRuntimeAvailable ? conversationId : null;
    activeConversationIdRef.current = runtimeConversationId;
    chatStreamingController.setActiveScope(runtimeWorkspacePath, runtimeConversationId);
    chatToolApprovalController.setActiveScope(runtimeWorkspacePath, runtimeConversationId);
    chatTurnQueueController.setActiveScope(runtimeWorkspacePath, runtimeConversationId);
    chatContextController.setActiveScope(runtimeWorkspacePath, runtimeConversationId);
    if (!chatRuntimeAvailable) {
      queueDrainScopesRef.current.clear();
      contextCompactionScopesRef.current.clear();
    }
    setLiveAssistantMessage(null);
    setResponseActive(Boolean(
      runtimeWorkspacePath &&
      runtimeConversationId &&
      queueDrainScopesRef.current.has(chatComposerScopeKey(runtimeWorkspacePath, runtimeConversationId))
    ));
    setResponseStopping(false);
    setAssistantActionMessageId(null);
    setToolActionCallId(null);
    setQueueSnapshot(null);
    setQueueActionItemId(null);
    setQueueResumePending(false);
    setChatContextState(null);
    setChatContextActionPending(false);
    setChatStreamingError(null);

    if (!chatRuntimeAvailable || !workspacePath || !conversationId) return;
    const scope = chatComposerScopeInput(workspacePath, conversationId);
    void loadChatContextScope(workspacePath, conversationId).then((state) => {
      if (state?.status === 'compacting' && isCurrentChatScopeRef(activeWorkspacePathRef, activeConversationIdRef, workspacePath, conversationId)) {
        void followChatContextScope(workspacePath, conversationId);
      }
    }).catch((cause) => {
      if (isCurrentChatScopeRef(activeWorkspacePathRef, activeConversationIdRef, workspacePath, conversationId)) {
        setChatStreamingError(t('shell.error.chatContext'));
      }
    });
    void chatTurnQueueController.list(scope).then((snapshot) => {
      if (snapshot && isCurrentChatScopeRef(activeWorkspacePathRef, activeConversationIdRef, workspacePath, conversationId)) {
        setQueueSnapshot(snapshot);
      }
    }).catch((cause) => {
      if (isCurrentChatScopeRef(activeWorkspacePathRef, activeConversationIdRef, workspacePath, conversationId)) {
        setChatStreamingError(t('shell.error.chatQueue'));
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
            setResponseActive(true);
          }
        }).then(async (terminal) => {
          if (terminal && isCurrentChatScopeRef(activeWorkspacePathRef, activeConversationIdRef, workspacePath, conversationId)) {
            setLiveAssistantMessage(cloneChatMessage(terminal.message));
            setTranscriptRefreshVersion((current) => current + 1);
            if (terminal.message.assistant?.status === 'stopped') {
              await loadChatContextScope(workspacePath, conversationId);
            } else {
              await ensureChatContextReady(workspacePath, conversationId);
            }
            if (isCurrentChatScopeRef(activeWorkspacePathRef, activeConversationIdRef, workspacePath, conversationId)) {
              setResponseActive(false);
            }
          }
        }).catch((cause) => {
          if (isCurrentChatScopeRef(activeWorkspacePathRef, activeConversationIdRef, workspacePath, conversationId)) {
            setChatStreamingError(t('shell.error.chatResponseStart'));
            setResponseActive(false);
          }
        });
      } else {
        void ensureChatContextReady(workspacePath, conversationId);
      }
    }).catch((cause) => {
      if (isCurrentChatScopeRef(activeWorkspacePathRef, activeConversationIdRef, workspacePath, conversationId)) {
        setChatStreamingError(t('shell.error.chatToolState'));
      }
    });
  }, [activeConversation?.id, activeWorkspace?.path, activeWorkspace?.status, chatContextController, chatRuntimeAvailable, chatStreamingController, chatToolApprovalController, chatTurnQueueController, ensureChatContextReady, followChatContextScope, loadChatContextScope, t]);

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
      if (pendingNewConversationPathRef.current !== workspacePath) {
        setActiveConversationId(page.activeConversationId);
      }
      setConversationError(null);
      if (!loadingMore) setConversationCatalogReady(true);
    } catch (err) {
      completedCurrentRequest = true;
      if (!loadingMore) {
        setConversations([]);
        setConversationTotal(0);
        setConversationNextCursor(null);
      }
      setConversationError(t('shell.error.conversationLoad'));
    } finally {
      if (completedCurrentRequest && activeWorkspacePathRef.current === workspacePath) {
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

  const clearPipelineSelection = useCallback(() => {
    pipelineController.clearDetailSelection();
    selectedPipelineIdRef.current = null;
    setSelectedPipelineId(null);
    setPipelineDetailOpen(false);
    setPipelineDetail(null);
    setPipelineDetailLoading(false);
    setPipelineDetailError(null);
    clearPipelineLifecycleProjection();
  }, [clearPipelineLifecycleProjection, pipelineController]);

  const loadPipelineLifecycle = useCallback(async (workspacePath: string, pipelineId: string) => {
    if (pipelineCapabilities.lifecycleMutations !== 'simulated') return;

    let completedCurrentRequest = false;
    setPipelineLifecycleLoading(true);
    setPipelineLifecycleError(null);
    try {
      const lifecycle = await pipelineController.loadLifecycle(
        pipelineLifecycleScopeInput(workspacePath, pipelineId),
      );
      if (lifecycle === null) return;
      completedCurrentRequest = true;
      setPipelineLifecycle(lifecycle);
      setPipelineLifecycleError(null);
    } catch (err) {
      completedCurrentRequest = true;
      setPipelineLifecycle(null);
      setPipelineLifecycleError(t('shell.error.pipelineLifecycleLoad'));
    } finally {
      if (
        completedCurrentRequest
        && activeWorkspacePathRef.current === workspacePath
        && selectedPipelineIdRef.current === pipelineId
      ) {
        setPipelineLifecycleLoading(false);
      }
    }
  }, [pipelineCapabilities.lifecycleMutations, pipelineController, t]);

  const loadPipelineDetail = useCallback(async (pipelineId: string) => {
    const replacingSelection = selectedPipelineIdRef.current !== pipelineId;
    selectedPipelineIdRef.current = pipelineId;
    setSelectedPipelineId(pipelineId);
    setPipelineDetailOpen(true);
    setPipelineDetailLoading(true);
    setPipelineDetailError(null);
    if (replacingSelection) {
      setPipelineDetail(null);
      clearPipelineLifecycleProjection();
    }

    let completedCurrentRequest = false;
    try {
      const detail = await pipelineController.loadDetail(pipelineId);
      if (detail === null) return;
      completedCurrentRequest = true;
      setPipelineDetail(detail);
      setPipelineDetailError(null);
    } catch (err) {
      completedCurrentRequest = true;
      setPipelineDetail(null);
      setPipelineDetailError(t('shell.error.pipelineDetailLoad'));
    } finally {
      if (completedCurrentRequest && selectedPipelineIdRef.current === pipelineId) {
        setPipelineDetailLoading(false);
      }
    }
  }, [clearPipelineLifecycleProjection, pipelineController, t]);

  const selectPipeline = useCallback((pipelineId: string) => {
    // 单击已选中的任务且详情已展开时，再次单击折叠详情。
    if (selectedPipelineIdRef.current === pipelineId && pipelineDetailOpenRef.current) {
      setPipelineDetailOpen(false);
      return;
    }
    if (
      selectedPipelineIdRef.current === pipelineId &&
      pipelineDetail?.pipeline.pipelineId === pipelineId &&
      !pipelineDetailError
    ) {
      setPipelineDetailOpen(true);
      if (
        pipelineCapabilities.lifecycleMutations === 'simulated'
        && pipelineLifecycle?.pipelineId !== pipelineId
        && !pipelineLifecycleLoading
        && !pipelineLifecycleError
        && activeWorkspacePathRef.current
      ) {
        void loadPipelineLifecycle(activeWorkspacePathRef.current, pipelineId);
      }
      return;
    }
    void loadPipelineDetail(pipelineId);
    const workspacePath = activeWorkspacePathRef.current;
    if (workspacePath && pipelineCapabilities.lifecycleMutations === 'simulated') {
      void loadPipelineLifecycle(workspacePath, pipelineId);
    }
  }, [loadPipelineDetail, loadPipelineLifecycle, pipelineCapabilities.lifecycleMutations, pipelineDetail, pipelineDetailError, pipelineLifecycle?.pipelineId, pipelineLifecycleError, pipelineLifecycleLoading]);

  const retryPipelineDetail = useCallback(() => {
    const pipelineId = selectedPipelineIdRef.current;
    if (pipelineId) void loadPipelineDetail(pipelineId);
  }, [loadPipelineDetail]);

  const retryPipelineLifecycle = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    const pipelineId = selectedPipelineIdRef.current;
    if (workspacePath && pipelineId) void loadPipelineLifecycle(workspacePath, pipelineId);
  }, [loadPipelineLifecycle]);

  const applyPipelineLifecycleMutationResult = useCallback((result: PipelineLifecycleMutationResult) => {
    setPipelines((current) => current.map((pipeline) => (
      pipeline.pipelineId === result.summary.pipelineId ? result.summary : pipeline
    )));
    setPipelineDetail(result.detail);
    setPipelineDetailError(null);
    setPipelineLifecycle(result.lifecycle);
    setPipelineLifecycleError(null);
    setPipelineLifecycleMutationError(null);
    setPipelineLifecycleRetryInput(null);
  }, []);

  const runPipelineLifecycleMutation = useCallback(async (input: PipelineLifecycleMutationInput) => {
    if (pipelineLifecycleMutationTokenRef.current) return;

    const token = Symbol(input.action);
    pipelineLifecycleMutationTokenRef.current = token;
    setPipelineLifecycleMutationPending(input.action);
    setPipelineLifecycleMutationError(null);
    setPipelineLifecycleRetryInput(null);
    try {
      if (input.action === 'apply-result') {
        const confirmed = await services.platform.confirm.confirm(
          t('shell.confirm.pipelineApply'),
        );
        if (pipelineLifecycleMutationTokenRef.current !== token || !confirmed) return;
      }

      const result = await pipelineController.mutateLifecycle(input);
      if (result === null || pipelineLifecycleMutationTokenRef.current !== token) return;
      applyPipelineLifecycleMutationResult(result);
    } catch (err) {
      if (
        pipelineLifecycleMutationTokenRef.current === token
        && activeWorkspacePathRef.current === input.workspacePath
        && selectedPipelineIdRef.current === input.pipelineId
      ) {
        setPipelineLifecycleMutationError(t('shell.error.pipelineLifecycleMutation'));
        setPipelineLifecycleRetryInput({ ...input });
      }
    } finally {
      if (pipelineLifecycleMutationTokenRef.current === token) {
        pipelineLifecycleMutationTokenRef.current = null;
        setPipelineLifecycleMutationPending(null);
      }
    }
  }, [applyPipelineLifecycleMutationResult, pipelineController, services.platform.confirm, t]);

  const mutatePipelineLifecycle = useCallback((
    action: PipelineLifecycleAction,
    rejectionReason: string | null = null,
  ) => {
    const workspacePath = activeWorkspacePathRef.current;
    const pipelineId = selectedPipelineIdRef.current;
    if (
      !workspacePath
      || !pipelineId
      || pipelineCapabilities.lifecycleMutations !== 'simulated'
      || pipelineLifecycle?.workspacePath !== workspacePath
      || pipelineLifecycle.pipelineId !== pipelineId
      || !pipelineLifecycle.availableActions.includes(action)
    ) {
      return;
    }
    void runPipelineLifecycleMutation(pipelineLifecycleMutationInput(
      workspacePath,
      pipelineId,
      pipelineLifecycle.revision,
      action,
      rejectionReason,
    ));
  }, [pipelineCapabilities.lifecycleMutations, pipelineLifecycle, runPipelineLifecycleMutation]);

  const retryPipelineLifecycleMutation = useCallback(() => {
    if (pipelineLifecycleRetryInput) void runPipelineLifecycleMutation(pipelineLifecycleRetryInput);
  }, [pipelineLifecycleRetryInput, runPipelineLifecycleMutation]);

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
      const selectedId = selectedPipelineIdRef.current;
      if (selectedId && !result.some((pipeline) => pipeline.pipelineId === selectedId)) {
        clearPipelineSelection();
      }
    } catch (err) {
      completedCurrentRequest = true;
      setPipelines([]);
      setPipelineError(t('shell.error.pipelineLoad'));
      clearPipelineSelection();
    } finally {
      if (completedCurrentRequest && activeWorkspacePathRef.current === cwd) {
        setPipelinesLoading(false);
      }
    }
  }, [clearPipelineSelection, pipelineController, t]);

  useEffect(() => {
    if (!activeWorkspace || activeWorkspace.status !== 'available') {
      pipelineController.setActiveWorkspacePath(null);
      setPipelines([]);
      setPipelineError(null);
      setPipelinesLoading(false);
      clearPipelineSelection();
      return;
    }
    void refreshPipelines(activeWorkspace.path);
  }, [activeWorkspace, clearPipelineSelection, pipelineController, refreshPipelines]);

  const applyFileTreeMutationResult = useCallback((result: FileTreeMutationResult) => {
    selectedFilePathRef.current = result.selectedPath;
    setFileTreeSnapshot(result.snapshot);
    setSelectedFilePath(result.selectedPath);
    setFileTreeError(null);
    setWorkspaceDocumentDrafts((current) => pruneWorkspaceDocumentDrafts(current, result.snapshot));
  }, []);

  const loadFileTree = useCallback(async (workspacePath: string, refresh = false) => {
    let completedCurrentRequest = false;
    setFileTreeLoading(true);
    setFileTreeError(null);
    try {
      const snapshot = refresh
        ? await fileTreeController.refresh({ workspacePath })
        : await fileTreeController.load({ workspacePath });
      if (snapshot === null) return;
      completedCurrentRequest = true;
      const currentSelection = selectedFilePathRef.current;
      const nextSelection = currentSelection && findFileTreeNode(snapshot.root, currentSelection)
        ? currentSelection
        : snapshot.root.path;
      selectedFilePathRef.current = nextSelection;
      setFileTreeSnapshot(snapshot);
      setSelectedFilePath(nextSelection);
      setFileTreeError(null);
      setWorkspaceDocumentDrafts((current) => pruneWorkspaceDocumentDrafts(current, snapshot));
    } catch (cause) {
      completedCurrentRequest = true;
      if (fileTreeController.getActiveWorkspacePath() === workspacePath) {
        setFileTreeError(t('shell.error.fileTreeLoad'));
      }
    } finally {
      if (completedCurrentRequest && fileTreeController.getActiveWorkspacePath() === workspacePath) {
        setFileTreeLoading(false);
      }
    }
  }, [fileTreeController, t]);

  useEffect(() => {
    if (activeView !== 'files') return;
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
  }, [activeView, activeWorkspace, fileTreeController, loadFileTree]);

  useEffect(() => {
    if (activeView !== 'git') return;
    if (!activeWorkspace || activeWorkspace.status !== 'available') {
      clearGitProjection(null);
      return;
    }
    void loadGitRepository(activeWorkspace.path, gitInspectedBranchRef.current);
    // Depend on the workspace identity (path/status), not the catalog object:
    // unrelated catalog refreshes must not reset the whole Git projection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeView, activeWorkspace?.path, activeWorkspace?.status, clearGitProjection, loadGitRepository]);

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
      if (document === null) return;
      completedCurrentRequest = true;
      setWorkspaceDocument(document);
      const draftKey = workspaceDocumentDraftKey(document.workspacePath, document.nodeId);
      setWorkspaceDocumentDrafts((current) => {
        const draft = current.get(draftKey);
        if (!draft) return current;
        const next = new Map(current);
        if (draft.content === document.content) {
          next.delete(draftKey);
        } else if (draft.baseRevision !== document.revision) {
          next.set(draftKey, { ...draft, baseRevision: document.revision });
        }
        return next;
      });
    } catch (cause) {
      completedCurrentRequest = true;
      if (workspaceDocumentController.isActiveSelection(workspacePath, nodeId, path)) {
        setWorkspaceDocumentLoadError(t('shell.error.documentLoad'));
      }
    } finally {
      if (
        completedCurrentRequest
        && workspaceDocumentController.isActiveSelection(workspacePath, nodeId, path)
      ) {
        setWorkspaceDocumentLoading(false);
      }
    }
  }, [t, workspaceDocumentController]);

  useEffect(() => {
    if (activeView !== 'files') return;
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
    activeView,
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
    setWorkspaceDocumentDrafts((current) => {
      const next = new Map(current);
      if (content === workspaceDocument.content) {
        next.delete(selectedDocumentDraftKey);
      } else {
        next.set(selectedDocumentDraftKey, {
          content,
          baseRevision: current.get(selectedDocumentDraftKey)?.baseRevision ?? workspaceDocument.revision,
        });
      }
      return next;
    });
  }, [selectedDocumentDraftKey, workspaceDocument]);

  const revertWorkspaceDocument = useCallback(() => {
    if (!selectedDocumentDraftKey) return;
    setWorkspaceDocumentDrafts((current) => {
      if (!current.has(selectedDocumentDraftKey)) return current;
      const next = new Map(current);
      next.delete(selectedDocumentDraftKey);
      return next;
    });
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
      setWorkspaceDocumentDrafts((current) => {
        if (!current.has(selectedDocumentDraftKey)) return current;
        const next = new Map(current);
        next.delete(selectedDocumentDraftKey);
        return next;
      });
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

  const addWorkspace = useCallback(async () => {
    if (workspaceOperationRef.current || pipelineCreationRef.current || workspaceLoading) {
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
        pipelineCreationRef.current ||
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
      if (
        workspaceOperationRef.current ||
        pipelineCreationRef.current ||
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
        if (result !== null) {
          await onSuccess(result, workspacePath);
        }
      } catch (err) {
        if (activeWorkspacePathRef.current === workspacePath) {
          setConversationError(t('shell.error.conversationMutation'));
        }
      } finally {
        if (activeWorkspacePathRef.current === workspacePath) {
          setConversationMutation(null);
        }
      }
    },
    [conversationController, conversationMutation, t],
  );

  const startPendingConversation = useCallback((workspace?: Workspace) => {
    void (async () => {
      const target = workspace;
      if (!target || target.status !== 'available') {
        return;
      }

      pendingNewConversationPathRef.current = target.path;
      setPendingNewConversationPath(target.path);
      setLocatedHistorySegment(null);
      setActiveConversationId(null);
      setComposerFocusVersion((current) => current + 1);

      if (target.path !== activeWorkspacePathRef.current) {
        const selected = await selectWorkspace(target);
        if (!selected && pendingNewConversationPathRef.current === target.path) {
          pendingNewConversationPathRef.current = null;
          setPendingNewConversationPath(null);
        }
      }
    })();
  }, [selectWorkspace]);

  // 首条消息由服务端原子创建会话并写入。成功后同步提升全部聊天 scope，
  // 让随后的响应流守卫立即看到真实会话；失败时目录保持不变。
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
      const result = await chatComposerController.createAndSendMessage(createAndSendChatMessageInput(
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
      chatTranscriptController.setActiveScope(workspacePath, conversationId);
      chatComposerController.setActiveScope(workspacePath, conversationId);
      chatStreamingController.setActiveScope(workspacePath, conversationId);
      chatToolApprovalController.setActiveScope(workspacePath, conversationId);
      chatTurnQueueController.setActiveScope(workspacePath, conversationId);
      chatContextController.setActiveScope(workspacePath, conversationId);
      setLocatedHistorySegment(null);
      setConversations((current) => [
        conversation,
        ...current.filter((item) => item.id !== conversationId),
      ]);
      setConversationTotal((current) => current + 1);
      setActiveConversationId(conversationId);
      void refreshConversations(workspacePath);
      return sendResult;
    } catch {
      return null;
    } finally {
      if (pendingConversationSubmissionsRef.current.get(scopeKey) === token) {
        pendingConversationSubmissionsRef.current.delete(scopeKey);
      }
    }
  }, [chatComposerController, chatContextController, chatStreamingController, chatToolApprovalController, chatTranscriptController, chatTurnQueueController, refreshConversations]);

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

  const locateHistorySegment = useCallback((segment: HistoryMessageSegment) => {
    cancelProviderSettingsWork();
    setLocatedHistorySegment(segment);
    setHistorySearchOpen(false);
    setActiveView('workbench');
    activateConversationById(segment.conversationId);
  }, [activateConversationById, cancelProviderSettingsWork]);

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
        toolDock.dispatch({ type: 'set-collapsed', collapsed: false });
        if (activeWorkspacePathRef.current === workspacePath) {
          await refreshPipelines(workspacePath);
        }
      } catch (err) {
        const failure = t('shell.error.pipelineCreate');
        const epoch = ++catalogRequestEpoch.current;
        try {
          const catalog = await services.workspace.refresh();
          const applied = applyWorkspaceCatalog(catalog, epoch);
          if (applied && catalog.activePath === workspacePath) {
            setPipelineError(failure);
          }
        } catch (catalogErr) {
          if (epoch === catalogRequestEpoch.current) {
            setWorkspaceError(t('shell.error.workspaceRefresh'));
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
      t,
      toolDock.dispatch,
    ],
  );

  const applyStreamingUpdate = useCallback((
    workspacePath: string,
    conversationId: string,
    update: ChatStreamingUpdate,
  ) => {
    if (!isCurrentChatScope(workspacePath, conversationId)) {
      return;
    }
    setLiveAssistantMessage(cloneChatMessage(update.message));
    setChatStreamingError(null);
    const status = update.message.assistant?.status;
    if (status !== undefined && isTerminalChatAssistantStatus(status)) {
      // 终端事件（completed/stopped/failed）必须立刻释放输入框：外层
      // start/stop/retry 的 Promise 可能已经先行结束，不再有人负责复位
      // responseActive，否则一次失败就会让对话框永久禁用。
      setResponseActive(false);
      setTranscriptRefreshVersion((current) => current + 1);
      // 刷新 context 预算（终端态可能带有最新的 usage 数据）。
      loadChatContextScope(workspacePath, conversationId).catch(() => undefined);
    } else {
      setResponseActive(true);
    }
  }, [isCurrentChatScope, loadChatContextScope]);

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
          const contextReady = await ensureChatContextReady(workspacePath, conversationId);
          if (!contextReady || !isCurrentChatScope(workspacePath, conversationId)) return;
          const result = await chatTurnQueueController.consumeNext(
            chatComposerScopeInput(workspacePath, conversationId),
            (update) => {
              if (!isCurrentChatScope(workspacePath, conversationId)) return;
              setQueueSnapshot(update.queue);
              void loadChatContextScope(workspacePath, conversationId);
              if (update.streaming) applyStreamingUpdate(workspacePath, conversationId, update.streaming);
            },
            t('chat.queue.sendFailed'),
          );
          if (!result || !isCurrentChatScope(workspacePath, conversationId)) return;
          setQueueSnapshot(result.queue);
          void loadChatContextScope(workspacePath, conversationId);
          setLiveAssistantMessage(cloneChatMessage(result.terminal.message));
          setTranscriptRefreshVersion((current) => current + 1);
          const stopped = result.terminal.message.assistant?.status === 'stopped';
          if (stopped) {
            await loadChatContextScope(workspacePath, conversationId);
          } else {
            const terminalContextReady = await ensureChatContextReady(workspacePath, conversationId);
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
          setChatStreamingError(t('shell.error.chatQueue'));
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
  }, [applyStreamingUpdate, chatTurnQueueController, ensureChatContextReady, isCurrentChatScope, loadChatContextScope, t]);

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
            result.acceptedContext.taskConstraint,
          ),
          (update) => applyStreamingUpdate(result.workspacePath, result.conversationId, update),
        );
        if (!terminal || !isCurrentChatScope(result.workspacePath, result.conversationId)) {
          return;
        }
        setLiveAssistantMessage(cloneChatMessage(terminal.message));
        setTranscriptRefreshVersion((current) => current + 1);
        if (terminal.message.assistant?.status === 'stopped') {
          await loadChatContextScope(result.workspacePath, result.conversationId);
        } else {
          await ensureChatContextReady(result.workspacePath, result.conversationId);
        }
      } catch (cause) {
        if (isCurrentChatScope(result.workspacePath, result.conversationId)) {
          setChatStreamingError(t('shell.error.chatResponseStart'));
        }
      } finally {
        if (isCurrentChatScope(result.workspacePath, result.conversationId)) {
          setResponseActive(false);
          setResponseStopping(false);
          setAssistantActionMessageId(null);
        }
      }
    })();
  }, [applyStreamingUpdate, chatStreamingController, ensureChatContextReady, isCurrentChatScope, loadChatContextScope, t]);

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
        setTranscriptRefreshVersion((current) => current + 1);
        await loadChatContextScope(input.workspacePath, input.conversationId);
        if (isCurrentChatScope(input.workspacePath, input.conversationId)) setResponseActive(false);
      } catch (cause) {
        if (isCurrentChatScope(input.workspacePath, input.conversationId)) {
          setChatStreamingError(t('shell.error.chatResponseStop'));
        }
      } finally {
        if (isCurrentChatScope(input.workspacePath, input.conversationId)) {
          setResponseStopping(false);
          setAssistantActionMessageId(null);
        }
      }
    })();
  }, [chatStreamingController, chatTurnQueueController, isCurrentChatScope, liveAssistantMessage, loadChatContextScope, responseStopping, t]);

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
        if (terminal.message.assistant?.status === 'stopped') {
          await loadChatContextScope(input.workspacePath, input.conversationId);
        } else {
          await ensureChatContextReady(input.workspacePath, input.conversationId);
        }
      } catch (cause) {
        if (isCurrentChatScope(input.workspacePath, input.conversationId)) {
          setChatStreamingError(t('shell.error.chatResponseRetry'));
        }
      } finally {
        if (isCurrentChatScope(input.workspacePath, input.conversationId)) {
          setResponseActive(false);
          setResponseStopping(false);
          setAssistantActionMessageId(null);
        }
      }
    })();
  }, [applyStreamingUpdate, assistantActionMessageId, chatStreamingController, ensureChatContextReady, isCurrentChatScope, loadChatContextScope, responseActive, t]);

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
        setChatStreamingError(t('shell.error.chatToolDecision'));
      }
    }).finally(() => {
      if (isCurrentChatScope(input.workspacePath, input.conversationId)) setToolActionCallId(null);
    });
  }, [chatToolApprovalController, isCurrentChatScope, t, toolActionCallId]);

  const handleQueued = useCallback((result: ChatTurnQueueEnqueueResult) => {
    if (!isCurrentChatScope(result.workspacePath, result.conversationId)) return;
    setQueueSnapshot(result.snapshot);
    setChatStreamingError(null);
    void loadChatContextScope(result.workspacePath, result.conversationId);
  }, [isCurrentChatScope, loadChatContextScope]);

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
      if (snapshot && isCurrentChatScope(workspacePath, conversationId)) {
        setQueueSnapshot(snapshot);
        void loadChatContextScope(workspacePath, conversationId);
      }
    }).catch((cause) => {
      if (isCurrentChatScope(workspacePath, conversationId)) setChatStreamingError(t('shell.error.chatQueueRemove'));
    }).finally(() => {
      if (isCurrentChatScope(workspacePath, conversationId)) setQueueActionItemId(null);
    });
  }, [chatTurnQueueController, isCurrentChatScope, loadChatContextScope, queueActionItemId, t]);

  const resumeQueue = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    const conversationId = activeConversationIdRef.current;
    if (!workspacePath || !conversationId || queueResumePending) return;
    setQueueResumePending(true);
    setChatStreamingError(null);
    void (async () => {
      try {
        const snapshot = await chatTurnQueueController.resume(chatComposerScopeInput(workspacePath, conversationId));
        if (!snapshot) return;
        await ensureChatContextReady(workspacePath, conversationId, true);
        if (isCurrentChatScope(workspacePath, conversationId)) setQueueSnapshot(snapshot);
      } catch (cause) {
        if (isCurrentChatScope(workspacePath, conversationId)) setChatStreamingError(t('shell.error.chatQueueResume'));
      } finally {
        if (isCurrentChatScope(workspacePath, conversationId)) setQueueResumePending(false);
      }
    })();
  }, [chatTurnQueueController, ensureChatContextReady, isCurrentChatScope, queueResumePending, t]);

  const compactChatContext = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    const conversationId = activeConversationIdRef.current;
    if (
      !workspacePath ||
      !conversationId ||
      !chatContextState ||
      chatContextActionPending ||
      responseActive ||
      queueSnapshot?.items.some((item) => item.status === 'sending')
    ) {
      return;
    }
    const trigger: ChatContextCompactionTrigger = chatContextState.automaticCompactionPending
      ? 'automatic'
      : 'manual';
    void runChatContextCompaction(workspacePath, conversationId, trigger);
  }, [chatContextActionPending, chatContextState, queueSnapshot?.items, responseActive, runChatContextCompaction]);

  useEffect(() => {
    const workspacePath = activeWorkspace?.status === 'available' ? activeWorkspace.path : null;
    const conversationId = workspacePath ? activeConversation?.id ?? null : null;
    if (
      workspacePath &&
      conversationId &&
      !responseActive &&
      !contextBlocksChat &&
      queueSnapshot &&
      !queueSnapshot.paused &&
      queueSnapshot.items[0]?.status === 'queued'
    ) {
      drainQueuedTurns(workspacePath, conversationId);
    }
  }, [activeConversation?.id, activeWorkspace?.path, activeWorkspace?.status, contextBlocksChat, drainQueuedTurns, queueSnapshot, responseActive]);

  const statusText = useMemo(() => {
    if (error) {
      return t('shell.health.error');
    }
    if (!health) {
      return t('shell.health.connecting');
    }
    return `Record v${health.chatHistoryUserVersion} · Config v${health.configUserVersion} · Memory v${health.memoryIndexUserVersion}`;
  }, [error, health, t]);

  const navigateToView = useCallback((view: AppView) => {
    if (activeView === 'settings' && view !== 'settings') {
      cancelProviderSettingsWork();
      cancelAgentSettingsWork();
      cancelStageWorkflowWork();
      cancelExecutionCoordinationWork();
      cancelAppSettingsWork();
      cancelSystemToolsWork();
    }
    setActiveView(view);
    if (view !== 'workbench') {
      historySearchController.cancelPending();
      setHistorySearchOpen(false);
      setLocatedHistorySegment(null);
    }
  }, [activeView, cancelAgentSettingsWork, cancelAppSettingsWork, cancelExecutionCoordinationWork, cancelProviderSettingsWork, cancelStageWorkflowWork, cancelSystemToolsWork, historySearchController]);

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
        setLocatedHistorySegment(null);
        navigateToView('workbench');
        setActiveConversationId(receipt.conversationId);
        await refreshConversations(workspacePath);
        if (activeWorkspacePathRef.current === workspacePath) {
          setActiveConversationId(receipt.conversationId);
          setTranscriptRefreshVersion((version) => version + 1);
        }
      } finally {
        if (cronHandoffProcessingRef.current === receiptKey) {
          cronHandoffProcessingRef.current = null;
          clearCronRunHandoffReceipt();
        }
      }
    })();
  }, [clearCronRunHandoffReceipt, cronRunHandoffReceipt, navigateToView, refreshConversations]);

  const toggleHeaderSearch = useCallback(() => {
    if (activeView !== 'workbench') navigateToView('workbench');
    toggleHistorySearch();
  }, [activeView, navigateToView, toggleHistorySearch]);

  const notification = providerSettingsError
    ?? providerSettingsMutationError
    ?? providerSettingsImportError
    ?? agentSettingsError
    ?? agentSettingsMutationError
    ?? agentDelegationError
    ?? stageWorkflowError
    ?? stageWorkflowMutationError
    ?? executionPolicyError
    ?? executionPolicyMutationError
    ?? messageBusError
    ?? messageBusSendError
    ?? todoError
    ?? todoMutationError
    ?? workspaceError
    ?? fileTreeError
    ?? pipelineError
    ?? conversationError
    ?? chatStreamingError
    ?? error;
  const onDismissNotification = useCallback(() => {
    if (providerSettingsError) setProviderSettingsError(null);
    if (providerSettingsMutationError) setProviderSettingsMutationError(null);
    if (providerSettingsImportError) setProviderSettingsImportError(null);
    if (agentSettingsError) setAgentSettingsError(null);
    if (agentSettingsMutationError) setAgentSettingsMutationError(null);
    if (agentDelegationError) setAgentDelegationError(null);
    if (stageWorkflowError) setStageWorkflowError(null);
    if (stageWorkflowMutationError) setStageWorkflowMutationError(null);
    if (executionPolicyError) setExecutionPolicyError(null);
    if (executionPolicyMutationError) setExecutionPolicyMutationError(null);
    if (messageBusError) setMessageBusError(null);
    if (messageBusSendError) setMessageBusSendError(null);
    if (todoError) setTodoError(null);
    if (todoMutationError) setTodoMutationError(null);
    if (workspaceError) setWorkspaceError(null);
    if (fileTreeError) setFileTreeError(null);
    if (pipelineError) setPipelineError(null);
    if (conversationError) setConversationError(null);
    if (chatStreamingError) setChatStreamingError(null);
    if (error) setError(null);
  }, [agentDelegationError, agentSettingsError, agentSettingsMutationError, chatStreamingError, conversationError, error, executionPolicyError, executionPolicyMutationError, fileTreeError, messageBusError, messageBusSendError, pipelineError, providerSettingsError, providerSettingsImportError, providerSettingsMutationError, stageWorkflowError, stageWorkflowMutationError, todoError, todoMutationError, workspaceError]);

  return (
    <main className="h-screen overflow-hidden bg-[#f7f8fb] text-slate-900">
      <div className="flex h-full">
        <Sidebar
          collapsed={leftCollapsed}
          onToggle={() => setLeftCollapsed((value) => !value)}
          activeView={activeView}
          onNavigate={navigateToView}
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
          conversationStatusMessage={conversationMutation ? t('shell.conversation.updating') : conversationError ?? ''}
          onConversationCreate={startPendingConversation}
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
            hasError={Boolean(notification)}
            activeWorkspace={activeWorkspace}
            searchOpen={historySearchOpen}
            settingsOpen={activeView === 'settings'}
            onSearch={toggleHeaderSearch}
            onSettings={() => navigateToView('settings')}
          />

          {notification ? (
            <div className="mx-7 mt-1 flex items-center gap-3 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700">
              <span className="flex-1">{notification}</span>
              <button
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] hover:bg-rose-100"
                onClick={onDismissNotification}
                aria-label={t('shell.notice.closeAria')}
              >
                ✕
              </button>
            </div>
          ) : null}

          {activeView === 'workbench' && historySearchOpen && activeWorkspace?.status === 'available' ? (
            <HistorySearchPanel
              controller={historySearchController}
              workspacePath={activeWorkspace.path}
              conversations={conversations}
              onClose={() => setHistorySearchOpen(false)}
              onLocated={locateHistorySegment}
            />
          ) : null}

          <div
            className={activeView === 'mcp' ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'hidden'}
            hidden={activeView !== 'mcp'}
            aria-hidden={activeView !== 'mcp'}
          >
            <McpWorkspaceView
              activeSection={activeMcpSection}
              onSectionChange={setActiveMcpSection}
              hubState={mcpHubState}
              serverState={mcpServerState}
            />
          </div>

          <div
            className={activeView === 'skills' ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'hidden'}
            hidden={activeView !== 'skills'}
            aria-hidden={activeView !== 'skills'}
          >
            <SkillsWorkspaceView
              activeSection={activeSkillsSection}
              onSectionChange={setActiveSkillsSection}
              libraryState={skillLibraryState}
              clawHubState={clawHubState}
              stageBinding={{
                snapshot: stageWorkflowSnapshot,
                loading: stageWorkflowLoading,
                mutationPending: stageWorkflowMutationPending,
                error: stageWorkflowError ?? stageWorkflowMutationError,
                onRefresh: () => void refreshStageWorkflow(),
                onMutate: mutateStageWorkflow,
              }}
            />
          </div>

          <div
            className={activeView === 'memory' ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'hidden'}
            hidden={activeView !== 'memory'}
            aria-hidden={activeView !== 'memory'}
          >
            <MemoryWorkspaceView
              active={activeView === 'memory'}
              activeSection={activeMemorySection}
              onSectionChange={setActiveMemorySection}
              browserState={memoryBrowserState}
              organizerState={memoryOrganizerState}
            />
          </div>

          {activeView === 'mcp' || activeView === 'skills' || activeView === 'memory' ? null : activeView === 'workbench' ? (
            <>
              {import.meta.env.DEV ? (
                <ChatRequestInspectorDevPanel message={activeView === 'workbench' ? liveAssistantMessage : null} />
              ) : null}
              {locatedHistorySegment ? (
                <LocatedHistorySegment
                  segment={locatedHistorySegment}
                  queueVisible={Boolean(chatRuntimeAvailable && queueSnapshot && (queueSnapshot.items.length > 0 || queueSnapshot.paused))}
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
                  queueVisible={Boolean(chatRuntimeAvailable && queueSnapshot && (queueSnapshot.items.length > 0 || queueSnapshot.paused))}
                  checkpoints={chatRuntimeAvailable ? chatContextState?.checkpoints ?? [] : []}
                  onRetryAssistant={chatRuntimeAvailable ? retryAssistantResponse : undefined}
                  onToolDecision={chatRuntimeAvailable ? decideToolCall : undefined}
                />
              ) : (
                <WorkspaceWelcome
                  rightCollapsed={toolDock.snapshot.collapsed}
                  quickActions={quickActions}
                  onQuickAction={(prompt) => {
                    updateComposerDraft(prompt);
                    setComposerFocusVersion((current) => current + 1);
                  }}
                />
              )}
              <ChatComposer
                controller={chatComposerController}
                queueController={chatTurnQueueController}
                rightCollapsed={toolDock.snapshot.collapsed}
                workspacePath={activeWorkspace?.status === 'available' ? activeWorkspace.path : null}
                conversationId={activeConversation?.id ?? null}
                draft={composerDraft}
                runtimeAvailable={chatRuntimeAvailable}
                disabled={
                  workspaceLoading ||
                  workspaceMutation !== null ||
                  conversationMutation !== null ||
                  contextBlocksChat ||
                  (responseActive && !assistantResponseActive)
                }
                responseActive={assistantResponseActive}
                responseStopping={responseStopping}
                canStopResponse={Boolean(
                  liveAssistantMessage?.assistant &&
                  isActiveChatAssistantStatus(liveAssistantMessage.assistant.status)
                )}
                queueSnapshot={queueSnapshot}
                queueActionItemId={queueActionItemId}
                queueResumePending={queueResumePending}
                contextState={chatContextState}
                contextActionPending={chatContextActionPending}
                configurationVersion={composerConfigurationVersion}
                contextActionDisabled={Boolean(
                  responseActive ||
                  queueResumePending ||
                  queueSnapshot?.items.some((item) => item.status === 'sending')
                )}
                onDraftChange={updateComposerDraft}
                onSent={startAssistantResponse}
                onQueued={handleQueued}
                onStopResponse={stopAssistantResponse}
                onRemoveQueued={removeQueuedTurn}
                onResumeQueue={resumeQueue}
                onCompactContext={compactChatContext}
                onConfigureModels={openProviderSettings}
                onPendingSubmit={pendingConversationEnabled ? submitPendingConversation : undefined}
                focusVersion={composerFocusVersion}
              />
            </>
          ) : activeView === 'settings' ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <SettingsSectionTabs activeSection={settingsSection} onChange={changeSettingsSection} />
              {settingsSection === 'providers' ? (
                <div
                  id="settings-panel-providers"
                  role="tabpanel"
                  aria-labelledby="settings-tab-providers"
                  className="flex min-h-0 flex-1 flex-col overflow-hidden"
                >
                  <ProviderModelSettingsView
                    snapshot={providerSettingsSnapshot}
                    loading={providerSettingsLoading}
                    error={providerSettingsError}
                    mutationPending={providerSettingsMutationPending}
                    mutationError={providerSettingsMutationError}
                    mutationRetryAvailable={providerSettingsMutationRetryInput !== null}
                    importPreview={providerSettingsImportPreview}
                    importPending={providerSettingsImportPending}
                    importError={providerSettingsImportError}
                    importNotice={providerSettingsImportNotice}
                    onRefresh={() => void refreshProviderSettings()}
                    onMutate={mutateProviderSettings}
                    onRetryMutation={retryProviderSettingsMutation}
                    onPreviewImport={previewProviderSettingsImport}
                    onApplyImport={applyProviderSettingsImport}
                    onClearImport={clearProviderSettingsImport}
                    onDiscoverModels={discoverProviderModels}
                    onSuggestModelProtocol={suggestModelProtocol}
                  />
                </div>
              ) : settingsSection === 'agents' ? (
                <div
                  id="settings-panel-agents"
                  role="tabpanel"
                  aria-labelledby="settings-tab-agents"
                  className="flex min-h-0 flex-1 flex-col overflow-hidden"
                >
                  <AgentSettingsView
                    snapshot={agentSettingsSnapshot}
                    loading={agentSettingsLoading}
                    error={agentSettingsError}
                    mutationPending={agentSettingsMutationPending}
                    mutationError={agentSettingsMutationError}
                    mutationRetryAvailable={agentSettingsMutationRetryInput !== null}
                    delegationPending={agentDelegationPending}
                    delegationError={agentDelegationError}
                    delegationReceipt={agentDelegationReceipt}
                    onRefresh={() => void refreshAgentSettings()}
                    onMutate={mutateAgentSettings}
                    onRetryMutation={retryAgentSettingsMutation}
                    onTestDelegation={testAgentDelegation}
                    onClearDelegation={clearAgentDelegation}
                  />
                </div>
              ) : settingsSection === 'stages' ? (
                <div
                  id="settings-panel-stages"
                  role="tabpanel"
                  aria-labelledby="settings-tab-stages"
                  className="flex min-h-0 flex-1 flex-col overflow-hidden"
                >
                  <StageWorkflowView
                    workspacePath={activeWorkspace?.path ?? t('shell.workspace.none')}
                    snapshot={stageWorkflowSnapshot}
                    loading={stageWorkflowLoading}
                    error={stageWorkflowError}
                    mutationPending={stageWorkflowMutationPending}
                    mutationError={stageWorkflowMutationError}
                    mutationRetryAvailable={stageWorkflowRetryOperation !== null}
                    onRefresh={() => void refreshStageWorkflow()}
                    onMutate={mutateStageWorkflow}
                    onRestoreDefaults={restoreStageWorkflowDefaults}
                    onRetryMutation={retryStageWorkflowMutation}
                  />
                </div>
              ) : settingsSection === 'execution' ? (
                <div
                  id="settings-panel-execution"
                  role="tabpanel"
                  aria-labelledby="settings-tab-execution"
                  className="flex min-h-0 flex-1 flex-col overflow-hidden"
                >
                  <ExecutionCoordinationView
                    workspacePath={activeWorkspace?.path ?? t('shell.workspace.none')}
                    policySnapshot={executionPolicySnapshot}
                    policyLoading={executionPolicyLoading}
                    policyError={executionPolicyError}
                    policyMutationPending={executionPolicyMutationPending}
                    policyMutationError={executionPolicyMutationError}
                    policyRetryAvailable={executionPolicyRetryOperation !== null}
                    messageSnapshot={messageBusSnapshot}
                    messageLoading={messageBusLoading}
                    messageError={messageBusError}
                    messageSendPending={messageBusSendPending}
                    messageSendError={messageBusSendError}
                    todoSnapshot={todoSnapshot}
                    todoLoading={todoLoading}
                    todoError={todoError}
                    todoMutationPending={todoMutationPending}
                    todoMutationError={todoMutationError}
                    todoRetryAvailable={todoRetryInput !== null}
                    onRefreshAll={refreshExecutionCoordination}
                    onRefreshPolicy={() => void refreshExecutionPolicy()}
                    onUpdatePolicy={updateExecutionPolicy}
                    onRestorePolicyDefaults={restoreExecutionPolicyDefaults}
                    onRetryPolicy={retryExecutionPolicy}
                    onRefreshMessages={() => void refreshMessageBus()}
                    onSendMessage={sendMessageBusMessage}
                    onRefreshTodos={() => void refreshTodos()}
                    onMutateTodo={mutateTodo}
                    onRetryTodo={retryTodoMutation}
                  />
                </div>
              ) : null}
              <div
                id="settings-panel-cron"
                role="tabpanel"
                aria-labelledby="settings-tab-cron"
                className={`${settingsSection === 'cron' ? 'flex' : 'hidden'} min-h-0 min-w-0 flex-1 flex-col overflow-hidden`}
                hidden={settingsSection !== 'cron'}
              >
                <CronTaskView state={cronTaskState} runState={cronRunState} />
              </div>
              <div
                id="settings-panel-app"
                role="tabpanel"
                aria-labelledby="settings-tab-app"
                className={[
                  settingsSection === 'app' ? 'flex' : 'hidden',
                  'min-h-0 min-w-0 flex-1 flex-col overflow-hidden',
                ].join(' ')}
                hidden={settingsSection !== 'app'}
              >
                <AppSettingsView state={appSettingsState} />
              </div>
              <div
                id="settings-panel-tools"
                role="tabpanel"
                aria-labelledby="settings-tab-tools"
                className={[
                  settingsSection === 'tools' ? 'flex' : 'hidden',
                  'min-h-0 min-w-0 flex-1 flex-col overflow-hidden',
                ].join(' ')}
                hidden={settingsSection !== 'tools'}
              >
                <SystemToolsView state={systemToolsState} />
              </div>
            </div>
          ) : activeView === 'files' ? (
            <WorkspaceFilesView
              workspace={activeWorkspace}
              snapshot={fileTreeSnapshot}
              capabilities={fileTreeCapabilities}
              selectedPath={selectedFilePath}
              loading={fileTreeLoading}
              mutation={fileTreeMutation}
              error={fileTreeError}
              document={workspaceDocument}
              documentDraft={visibleWorkspaceDocumentDraft}
              documentLoading={workspaceDocumentLoading}
              documentSaving={workspaceDocumentSaving}
              documentLoadError={workspaceDocumentLoadError}
              documentSaveError={workspaceDocumentSaveError}
              onRefresh={() => activeWorkspace && void loadFileTree(activeWorkspace.path, true)}
              onRetry={() => activeWorkspace && void loadFileTree(activeWorkspace.path)}
              onSelect={selectFilePath}
              onCreate={createFileTreeNode}
              onRename={renameFileTreeNode}
              onDelete={deleteFileTreeNode}
              onDocumentRetry={retryWorkspaceDocument}
              onDocumentDraftChange={updateWorkspaceDocumentDraft}
              onDocumentSave={() => void saveWorkspaceDocument()}
              onDocumentRevert={revertWorkspaceDocument}
            />
          ) : activeView === 'git' ? (
            <WorkspaceGitView
              workspace={activeWorkspace}
              capabilities={workspaceGitCapabilities}
              repository={gitRepository}
              history={gitHistory}
              target={gitTarget}
              selectedChangeId={gitSelectedChangeId}
              diff={gitDiff}
              review={gitReview}
              repositoryLoading={gitRepositoryLoading}
              historyLoading={gitHistoryLoading}
              diffLoading={gitDiffLoading}
              reviewLoading={gitReviewLoading}
              viewedMutationPending={gitViewedMutationPending}
              repositoryError={gitRepositoryError}
              historyError={gitHistoryError}
              diffError={gitDiffError}
              reviewError={gitReviewError}
              onRefresh={refreshGitStatus}
              onPullRemote={() => runGitRemote('pull', t('git.confirm.pullMessage'))}
              onPushRemote={() => runGitRemote('push', t('git.confirm.pushMessage'))}
              remoteOpPending={gitRemoteOpPending}
              remoteNotice={gitRemoteNotice}
              onDismissRemoteNotice={() => setGitRemoteNotice(null)}
              onRetryRepository={refreshGitRepository}
              onRetryHistory={retryGitHistory}
              onRetryDiff={retryGitDiff}
              onRetryReview={retryGitReview}
              onSelectBranch={selectGitBranch}
              onSelectWorkingTree={selectGitWorkingTree}
              onSelectCommit={selectGitCommit}
              onSelectChange={selectGitChange}
              onToggleViewed={toggleGitViewed}
              onAutoMarkViewed={autoMarkGitChangeViewed}
              onDiscardChange={discardGitChange}
              discardPending={gitDiscardPending}
              onShowInFiles={openGitChangeInFiles}
            />
          ) : (
            null
          )}
        </section>

        {activeView === 'workbench' ? (
          <RightSidebar
            dockCatalog={toolDockCatalog}
            dockSnapshot={toolDock.snapshot}
            onDockAction={toolDock.dispatch}
            pipelines={pipelines}
            capabilities={pipelineCapabilities}
            loading={pipelinesLoading}
            error={pipelineError}
            selectedPipelineId={selectedPipelineId}
            detailOpen={pipelineDetailOpen}
            pipelineDetail={pipelineDetail}
            detailLoading={pipelineDetailLoading}
            detailError={pipelineDetailError}
            pipelineLifecycle={pipelineLifecycle}
            lifecycleLoading={pipelineLifecycleLoading}
            lifecycleError={pipelineLifecycleError}
            lifecycleMutationPending={pipelineLifecycleMutationPending}
            lifecycleMutationError={pipelineLifecycleMutationError}
            creatingPipeline={creatingPipeline}
            creationDisabled={pipelineCreationDisabled}
            activeWorkspace={activeWorkspace}
            terminalJobsState={terminalJobsState}
            tunnelState={tunnelState}
            onRefresh={() => activeWorkspace && void refreshPipelines(activeWorkspace.path)}
            onCreatePipeline={() => void createPipelineFromPrompt(pipelineQuickPrompt)}
            onSelectPipeline={selectPipeline}
            onCloseDetail={() => setPipelineDetailOpen(false)}
            onRetryDetail={retryPipelineDetail}
            onRetryLifecycle={retryPipelineLifecycle}
            onLifecycleAction={mutatePipelineLifecycle}
            onRetryLifecycleMutation={retryPipelineLifecycleMutation}
          />
        ) : null}
      </div>

      {gitRemoteConfirm ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t('git.confirm.dialogAria')}
        >
          <div className="w-full max-w-md overflow-hidden rounded-[8px] border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
              <h2 className="text-[15px] font-semibold text-slate-900">{t('git.confirm.title')}</h2>
              <button
                type="button"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                onClick={() => {
                  gitRemoteConfirm.resolve(false);
                  setGitRemoteConfirm(null);
                }}
                aria-label={t('git.confirm.cancelAria')}
                title={t('git.confirm.cancel')}
              >
                ×
              </button>
            </div>
            <div className="px-5 py-4 text-[12px] leading-5 text-slate-600">
              {gitRemoteConfirm.message}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4">
              <button
                type="button"
                className="settings-secondary-button"
                onClick={() => {
                  gitRemoteConfirm.resolve(false);
                  setGitRemoteConfirm(null);
                }}
              >
                {t('git.confirm.cancel')}
              </button>
              <button
                type="button"
                className="settings-primary-button"
                onClick={() => {
                  gitRemoteConfirm.resolve(true);
                  setGitRemoteConfirm(null);
                }}
              >
                {t('git.confirm.ok')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}

function workspaceDocumentDraftKey(workspacePath: string, nodeId: string): string {
  return workspacePath + '\u0000' + nodeId;
}

function pruneWorkspaceDocumentDrafts(
  drafts: Map<string, WorkspaceDocumentDraft>,
  snapshot: FileTreeSnapshot,
): Map<string, WorkspaceDocumentDraft> {
  const nodeIds = new Set<string>();
  collectFileTreeNodeIds(snapshot.root, nodeIds);
  const prefix = snapshot.workspacePath + '\u0000';
  let next: Map<string, WorkspaceDocumentDraft> | null = null;
  for (const key of drafts.keys()) {
    if (!key.startsWith(prefix)) continue;
    const nodeId = key.slice(prefix.length);
    if (!nodeIds.has(nodeId)) {
      next ??= new Map(drafts);
      next.delete(key);
    }
  }
  return next ?? drafts;
}

function collectFileTreeNodeIds(node: FileTreeNode, nodeIds: Set<string>): void {
  nodeIds.add(node.id);
  node.children.forEach((child) => collectFileTreeNodeIds(child, nodeIds));
}

function isCurrentChatScopeRef(
  workspaceRef: { current: string | null },
  conversationRef: { current: string | null },
  workspacePath: string,
  conversationId: string,
): boolean {
  return workspaceRef.current === workspacePath && conversationRef.current === conversationId;
}
