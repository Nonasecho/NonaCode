import type { ComponentProps } from 'react';
import { WorkspaceWelcome } from '../../components/WorkspaceWelcome';
import { LocatedHistorySegment } from '../../features/history-search/LocatedHistorySegment';
import { ChatTranscriptPanel } from '../../features/chat/ChatTranscriptPanel';
import { ChatComposer } from '../../features/chat-composer/ChatComposer';
import { ChatRequestInspectorDevPanel } from '../../features/chat-request-inspector/ChatRequestInspectorDevPanel';
import { useChatContextState } from './useChatContextState';
import { useConversationCatalogState } from './useConversationCatalogState';
import { useChatRuntimeState } from './useChatRuntimeState';
import { useToolDockState } from '../../features/tool-dock/useToolDockState';

/** The workbench view: request inspector, transcript, and composer (item #1). */
type Props = {
  runtime: ReturnType<typeof useChatRuntimeState>;
  catalog: ReturnType<typeof useConversationCatalogState>;
  context: ReturnType<typeof useChatContextState>;
  shell: {
    activeView: string;
    activeWorkspace: Parameters<typeof useConversationCatalogState>[0]['activeWorkspace'];
    activeConversation: ReturnType<typeof useConversationCatalogState>['state']['conversations'][number] | null;
    quickActions: ComponentProps<typeof WorkspaceWelcome>['quickActions'];
    composerDraft: string;
    updateComposerDraft: (value: string) => void;
    composerFocusVersion: number;
    composerConfigurationVersion: number;
    setComposerFocusVersion: (updater: (current: number) => number) => void;
    workspaceLoading: boolean;
    workspaceMutation: string | null;
    chatRuntimeAvailable: boolean | undefined;
    compactChatContext: () => void;
    openProviderSettings: () => void;
    submitPendingConversation: NonNullable<ComponentProps<typeof ChatComposer>['onPendingSubmit']>;
    pendingConversationEnabled: boolean;
    contextBlocksChat: boolean;
    assistantResponseActive: boolean;
    isActiveChatAssistantStatus: (
      status: NonNullable<NonNullable<ReturnType<typeof useChatRuntimeState>['state']['liveAssistantMessage']>['assistant']>['status'],
    ) => boolean;
    toolDock: ReturnType<typeof useToolDockState>;
  };
};

export function WorkbenchScreen({ runtime, catalog, context, shell }: Props) {
  // Aliased to the names the copied JSX uses, so the fragment below stays verbatim.
  const chatRuntime = runtime;
  const conversationCatalog = catalog;
  const chatContextScreen = context;
  const {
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
    toolDock,
  } = shell;

  return (
            <>
              {import.meta.env.DEV ? (
                <ChatRequestInspectorDevPanel message={activeView === 'workbench' ? chatRuntime.state.liveAssistantMessage : null} />
              ) : null}
              {conversationCatalog.state.locatedHistorySegment ? (
                <LocatedHistorySegment
                  segment={conversationCatalog.state.locatedHistorySegment}
                  queueVisible={Boolean(chatRuntimeAvailable && chatRuntime.state.queueSnapshot && (chatRuntime.state.queueSnapshot.items.length > 0 || chatRuntime.state.queueSnapshot.paused))}
                  onClose={conversationCatalog.clearLocatedSegment}
                />
              ) : activeWorkspace?.status === 'available' && activeConversation ? (
                <ChatTranscriptPanel
                  controller={chatRuntime.transcriptController}
                  workspacePath={activeWorkspace.path}
                  conversationId={activeConversation.id}
                  conversationTitle={activeConversation.title}
                  refreshVersion={chatRuntime.state.transcriptRefreshVersion}
                  liveMessage={chatRuntime.state.liveAssistantMessage}
                  assistantActionMessageId={chatRuntime.state.assistantActionMessageId}
                  toolActionCallId={chatRuntime.state.toolActionCallId}
                  queueVisible={Boolean(chatRuntimeAvailable && chatRuntime.state.queueSnapshot && (chatRuntime.state.queueSnapshot.items.length > 0 || chatRuntime.state.queueSnapshot.paused))}
                  checkpoints={chatRuntimeAvailable ? chatContextScreen.state?.checkpoints ?? [] : []}
                  onRetryAssistant={chatRuntimeAvailable ? chatRuntime.handlers.retryAssistantResponse : undefined}
                  onToolDecision={chatRuntimeAvailable ? chatRuntime.handlers.decideToolCall : undefined}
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
                controller={chatRuntime.composerController}
                queueController={chatRuntime.queueController}
                rightCollapsed={toolDock.snapshot.collapsed}
                workspacePath={activeWorkspace?.status === 'available' ? activeWorkspace.path : null}
                conversationId={activeConversation?.id ?? null}
                draft={composerDraft}
                runtimeAvailable={chatRuntimeAvailable}
                disabled={
                  workspaceLoading ||
                  workspaceMutation !== null ||
                  conversationCatalog.state.conversationMutation !== null ||
                  contextBlocksChat ||
                  (chatRuntime.state.responseActive && !assistantResponseActive)
                }
                responseActive={assistantResponseActive}
                responseStopping={chatRuntime.state.responseStopping}
                canStopResponse={Boolean(
                  chatRuntime.state.liveAssistantMessage?.assistant &&
                  isActiveChatAssistantStatus(chatRuntime.state.liveAssistantMessage.assistant.status)
                )}
                queueSnapshot={chatRuntime.state.queueSnapshot}
                queueActionItemId={chatRuntime.state.queueActionItemId}
                queueResumePending={chatRuntime.state.queueResumePending}
                contextState={chatContextScreen.state}
                contextActionPending={chatContextScreen.actionPending}
                configurationVersion={composerConfigurationVersion}
                contextActionDisabled={Boolean(
                  chatRuntime.state.responseActive ||
                  chatRuntime.state.queueResumePending ||
                  chatRuntime.state.queueSnapshot?.items.some((item) => item.status === 'sending')
                )}
                onDraftChange={updateComposerDraft}
                onSent={chatRuntime.handlers.startAssistantResponse}
                onQueued={chatRuntime.handlers.handleQueued}
                onStopResponse={chatRuntime.handlers.stopAssistantResponse}
                onRemoveQueued={chatRuntime.handlers.removeQueuedTurn}
                onResumeQueue={chatRuntime.handlers.resumeQueue}
                onCompactContext={compactChatContext}
                onConfigureModels={openProviderSettings}
                onPendingSubmit={pendingConversationEnabled ? submitPendingConversation : undefined}
                focusVersion={composerFocusVersion}
              />
            </>
  );
}
