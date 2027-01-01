import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { FileDiff } from 'lucide-react';
import { RateLimitCooldownBanner } from '../../components/RateLimitCooldownBanner';
import { SessionGitModeBar } from '../../components/SessionGitModeBar';
import { WorkspaceWelcome } from '../../components/WorkspaceWelcome';
import { appendQuotedSnippetToDraft } from '../../domain/composerQuickMentions';
import { conversationScopedInput } from '../../domain/conversation';
import { ChatTranscriptPanel } from '../../features/chat/ChatTranscriptPanel';
import { ChatComposer } from '../../features/chat-composer/ChatComposer';
import { ChatRequestInspectorDevPanel } from '../../features/chat-request-inspector/ChatRequestInspectorDevPanel';
import { useI18n } from '../../i18n';
import { useChatContextState } from './useChatContextState';
import { useConversationCatalogState } from './useConversationCatalogState';
import { useChatRuntimeState } from './useChatRuntimeState';

type Props = {
  runtime: ReturnType<typeof useChatRuntimeState>;
  catalog: ReturnType<typeof useConversationCatalogState>;
  context: ReturnType<typeof useChatContextState>;
  onWorktreeBindingChanged?: () => void;
  shell: {
    activeWorkspace: Parameters<typeof useConversationCatalogState>[0]['activeWorkspace'];
    activeConversation: ReturnType<typeof useConversationCatalogState>['state']['conversations'][number] | null;
    quickActions: ComponentProps<typeof WorkspaceWelcome>['quickActions'];
    composerDraft: string;
    updateComposerDraft: (value: string) => void;
    composerFocusVersion: number;
    composerConfigurationVersion: number;
    bumpComposerConfiguration?: () => void;
    setComposerFocusVersion: (updater: (current: number) => number) => void;
    workspaceLoading: boolean;
    workspaceMutation: string | null;
    chatRuntimeAvailable: boolean | undefined;
    compactChatContext: () => void;
    openProviderSettings: () => void;
    openDiffInspector?: () => void;
    gitBranch?: string | null;
    gitChangeCount?: number;
    submitPendingConversation: NonNullable<ComponentProps<typeof ChatComposer>['actions']['onPendingSubmit']>;
    pendingConversationEnabled: boolean;
    contextBlocksChat: boolean;
    assistantResponseActive: boolean;
    isActiveChatAssistantStatus: (
      status: NonNullable<NonNullable<ReturnType<typeof useChatRuntimeState>['state']['liveAssistantMessage']>['assistant']>['status'],
    ) => boolean;
    rightCollapsed: boolean;
  };
};

export function WorkbenchScreen({ runtime, catalog, context, onWorktreeBindingChanged, shell }: Props) {
  const { t } = useI18n();
  const chatRuntime = runtime;
  const conversationCatalog = catalog;
  const chatContextScreen = context;
  const [hasUsableModel, setHasUsableModel] = useState<boolean | null>(null);
  const {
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
    openDiffInspector,
    gitBranch,
    gitChangeCount = 0,
    submitPendingConversation,
    pendingConversationEnabled,
    contextBlocksChat,
    assistantResponseActive,
    isActiveChatAssistantStatus,
    rightCollapsed,
  } = shell;
  const [worktreeConfigRevision, setWorktreeConfigRevision] = useState(0);
  const [gitBindingRefreshVersion, setGitBindingRefreshVersion] = useState(0);
  const [recentUserPrompts, setRecentUserPrompts] = useState<readonly string[]>([]);
  const wasAssistantActiveRef = useRef(assistantResponseActive);

  useEffect(() => {
    if (wasAssistantActiveRef.current && !assistantResponseActive) {
      setGitBindingRefreshVersion((rev) => rev + 1);
    }
    wasAssistantActiveRef.current = assistantResponseActive;
  }, [assistantResponseActive]);

  const queueVisible = Boolean(
    chatRuntimeAvailable &&
      chatRuntime.state.queueSnapshot &&
      (chatRuntime.state.queueSnapshot.items.length > 0 || chatRuntime.state.queueSnapshot.paused),
  );
  const composerWorkspacePath = activeWorkspace?.status === 'available' ? activeWorkspace.path : null;
  const composerConversationId = activeConversation?.id ?? null;

  useEffect(() => {
    setRecentUserPrompts([]);
  }, [composerConversationId, composerWorkspacePath]);

  const composerDisabled =
    workspaceLoading ||
    workspaceMutation !== null ||
    conversationCatalog.state.conversationMutation !== null ||
    contextBlocksChat ||
    (chatRuntime.state.responseActive && !assistantResponseActive);
  const composerCanStop = Boolean(
    chatRuntime.state.liveAssistantMessage?.assistant &&
      isActiveChatAssistantStatus(chatRuntime.state.liveAssistantMessage.assistant.status),
  );
  const composerContextActionDisabled = Boolean(
    chatRuntime.state.responseActive ||
      chatRuntime.state.queueResumePending ||
      chatRuntime.state.queueSnapshot?.items.some((item) => item.status === 'sending'),
  );
  const composerPendingSubmit = pendingConversationEnabled ? submitPendingConversation : undefined;
  const transcriptToolDecision = chatRuntimeAvailable ? chatRuntime.handlers.decideToolCall : undefined;
  const retryAssistantHandler = chatRuntimeAvailable ? chatRuntime.handlers.retryAssistantResponse : undefined;
  const resetCliSessionHandler = composerWorkspacePath && composerConversationId
    ? () => conversationCatalog.conversationController.resetCliSession(
        conversationScopedInput(composerWorkspacePath, composerConversationId),
      )
    : undefined;
  const quoteToComposerHandler = (snippet: string) => {
    updateComposerDraft(appendQuotedSnippetToDraft(composerDraft, snippet));
    setComposerFocusVersion((current) => current + 1);
  };

  return (
    <>
      {import.meta.env.DEV ? (
        <ChatRequestInspectorDevPanel message={chatRuntime.state.liveAssistantMessage} />
      ) : null}

      {activeWorkspace?.status === 'available' && activeConversation ? (
        <div className="shrink-0 border-b border-line-100 bg-surface px-5">
          <div className="mx-auto flex h-[40px] w-full max-w-[760px] items-center justify-between gap-3 text-[12px]">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate font-semibold text-ink-900">
                {activeConversation.title}
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-ink-muted-500">
                <span
                  className={[
                    'h-1.5 w-1.5 rounded-full',
                    assistantResponseActive ? 'animate-pulse bg-sky-500' : 'bg-emerald-500',
                  ].join(' ')}
                />
                <span>
                  {assistantResponseActive ? t('chat.assistant.generating') : t('components.v4.statusReady')}
                </span>
              </span>
              {gitBranch ? (
                <span className="hidden truncate font-mono text-[11px] text-ink-muted-400 sm:inline">
                  {gitBranch}
                </span>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <SessionGitModeBar
                controller={conversationCatalog.conversationController}
                workspacePath={activeWorkspace.path}
                conversationId={activeConversation.id}
                fallbackBranch={gitBranch}
                refreshVersion={gitBindingRefreshVersion}
                onBindingChanged={() => {
                  setWorktreeConfigRevision((rev) => rev + 1);
                  onWorktreeBindingChanged?.();
                }}
              />
              {gitChangeCount > 0 && openDiffInspector ? (
                <button
                  type="button"
                  onClick={openDiffInspector}
                  className="nona-sky-pill-active inline-flex h-[22px] items-center gap-1 rounded-[6px] border px-2 text-[11px] font-semibold transition hover:opacity-90"
                >
                  <FileDiff size={11.5} />
                  <span>{t('components.v4.changedFilesCount', { count: String(gitChangeCount) })}</span>
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {activeWorkspace?.status === 'available' && activeConversation ? (
        <ChatTranscriptPanel
          controller={chatRuntime.transcriptController}
          workspacePath={activeWorkspace.path}
          conversationId={activeConversation.id}
          conversationTitle={activeConversation.title}
          refreshVersion={chatRuntime.state.transcriptRefreshVersion}
          liveMessage={chatRuntime.state.liveAssistantMessage}
          assistantActionMessageId={chatRuntime.state.assistantActionMessageId}
          toolActionCallId={chatRuntime.state.toolActionCallId}
          queueVisible={queueVisible}
          checkpoints={chatRuntimeAvailable ? chatContextScreen.state?.checkpoints ?? [] : []}
          onRetryAssistant={retryAssistantHandler}
          assistantCallbacks={{
            onToolDecision: transcriptToolDecision,
            onOpenModelSettings: openProviderSettings,
            onQuoteToComposer: quoteToComposerHandler,
            onUserPromptsChange: setRecentUserPrompts,
          }}
        />
      ) : (
        <WorkspaceWelcome
          rightCollapsed={rightCollapsed}
          needsModelSetup={hasUsableModel === false}
          quickActions={quickActions}
          onConfigureModels={openProviderSettings}
          onQuickAction={(prompt) => {
            updateComposerDraft(prompt);
            setComposerFocusVersion((current) => current + 1);
          }}
        />
      )}

      {activeWorkspace?.status === 'available' && activeConversation ? (
        <RateLimitCooldownBanner
          message={chatRuntime.state.liveAssistantMessage}
          responseActive={assistantResponseActive}
          onRetry={retryAssistantHandler}
        />
      ) : null}

      <ChatComposer
        controllers={{
          composer: chatRuntime.composerController,
          queue: chatRuntime.queueController,
        }}
        scope={{
          workspacePath: composerWorkspacePath,
          conversationId: composerConversationId,
          draft: composerDraft,
          rightCollapsed,
          configurationVersion: composerConfigurationVersion + worktreeConfigRevision,
          focusVersion: composerFocusVersion,
          recentUserPrompts,
        }}
        runtime={{
          runtimeAvailable: chatRuntimeAvailable,
          disabled: composerDisabled,
          responseActive: assistantResponseActive,
          responseStopping: chatRuntime.state.responseStopping,
          canStopResponse: composerCanStop,
          queueSnapshot: chatRuntime.state.queueSnapshot,
          queueActionItemId: chatRuntime.state.queueActionItemId,
          queueResumePending: chatRuntime.state.queueResumePending,
          contextState: chatContextScreen.state,
          contextActionPending: chatContextScreen.actionPending,
          contextActionDisabled: composerContextActionDisabled,
        }}
        actions={{
          onDraftChange: updateComposerDraft,
          onSent: chatRuntime.handlers.startAssistantResponse,
          onQueued: chatRuntime.handlers.handleQueued,
          onStopResponse: chatRuntime.handlers.stopAssistantResponse,
          onRemoveQueued: chatRuntime.handlers.removeQueuedTurn,
          onResumeQueue: chatRuntime.handlers.resumeQueue,
          onCompactContext: compactChatContext,
          onConfigureModels: openProviderSettings,
          onUsableModelsChange: setHasUsableModel,
          onPendingSubmit: composerPendingSubmit,
          onResetCliSession: resetCliSessionHandler,
        }}
      />
    </>
  );
}
