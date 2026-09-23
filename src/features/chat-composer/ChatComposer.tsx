import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Cpu,
  FileText,
  FolderOpen,
  Loader2,
  ListPlus,
  Paperclip,
  RefreshCw,
  Send,
  Square,
  X,
} from 'lucide-react';
import {
  MAX_CHAT_MESSAGE_LENGTH,
  MAX_COMPOSER_ATTACHMENTS,
  MAX_COMPOSER_ATTACHMENT_BYTES,
  PENDING_CONVERSATION_ID,
  chatComposerScopeKey,
  chatComposerScopeInput,
  cloneChatComposerContext,
  sendChatMessageInput,
  type ChatComposerAttachment,
  type ChatComposerConfiguration,
  type ChatComposerContext,
  type SendChatMessageResult,
} from '../../domain/chatComposer';
import type { ChatComposerController } from './ChatComposerController';
import type { ChatTurnQueueController } from '../chat-queue/ChatTurnQueueController';
import type { ChatTurnQueueEnqueueResult, ChatTurnQueueSnapshot } from '../../domain/chatTurnQueue';
import { ChatTurnQueuePanel } from '../chat-queue/ChatTurnQueuePanel';
import { chatContextStateIsCompacting, type ChatContextScopeState } from '../../domain/chatContext';
import { ChatContextBudget } from '../chat-context/ChatContextBudget';
import { useI18n } from '../../i18n';

export interface ChatComposerProps {
  controller: ChatComposerController;
  queueController?: ChatTurnQueueController;
  rightCollapsed: boolean;
  workspacePath: string | null;
  conversationId: string | null;
  draft: string;
  runtimeAvailable?: boolean;
  disabled: boolean;
  responseActive?: boolean;
  responseStopping?: boolean;
  canStopResponse?: boolean;
  queueSnapshot?: ChatTurnQueueSnapshot | null;
  queueActionItemId?: string | null;
  queueResumePending?: boolean;
  contextState?: ChatContextScopeState | null;
  contextActionPending?: boolean;
  contextActionDisabled?: boolean;
  configurationVersion?: number;
  onDraftChange: (value: string) => void;
  onSent: (result: SendChatMessageResult) => void;
  onQueued?: (result: ChatTurnQueueEnqueueResult) => void;
  onStopResponse?: () => void;
  onRemoveQueued?: (queueItemId: string) => void;
  onResumeQueue?: () => void;
  onCompactContext?: () => void;
  onConfigureModels?: () => void;
  /**
   * 待发模式提交（工作空间就绪但尚无会话）：由宿主调用原子创建并发送接口，
   * 返回发送结果；返回 null 表示失败（草稿保留）。
   */
  onPendingSubmit?: (content: string, context: ChatComposerContext) => Promise<SendChatMessageResult | null>;
  /** 变化时聚焦输入框（快捷卡片填充后使用）。 */
  focusVersion?: number;
}

type ComposerMenu = 'model' | 'workingDirectory' | 'attachment' | null;

export function ChatComposer({
  controller,
  queueController,
  rightCollapsed,
  workspacePath,
  conversationId,
  draft,
  runtimeAvailable = true,
  disabled,
  responseActive = false,
  responseStopping = false,
  canStopResponse = false,
  queueSnapshot = null,
  queueActionItemId = null,
  queueResumePending = false,
  contextState = null,
  contextActionPending = false,
  contextActionDisabled = false,
  configurationVersion = 0,
  onDraftChange,
  onSent,
  onQueued,
  onStopResponse,
  onRemoveQueued,
  onResumeQueue,
  onCompactContext,
  onConfigureModels,
  onPendingSubmit,
  focusVersion = 0,
}: ChatComposerProps) {
  const { t } = useI18n();
  const [configuration, setConfiguration] = useState<ChatComposerConfiguration | null>(null);
  const [context, setContext] = useState<ChatComposerContext | null>(null);
  const [configurationLoading, setConfigurationLoading] = useState(false);
  const [configurationError, setConfigurationError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [contextError, setContextError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [openMenu, setOpenMenu] = useState<ComposerMenu>(null);
  const [noModelDialogOpen, setNoModelDialogOpen] = useState(false);
  const contextByScopeRef = useRef(new Map<string, ChatComposerContext>());
  const activeScopeKeyRef = useRef<string | null>(null);
  const configurationVersionRef = useRef(configurationVersion);
  const loadRequestRef = useRef(0);
  const sendRequestRef = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const focusVersionRef = useRef(focusVersion);
  // 待发模式：无会话但宿主提供 onPendingSubmit 时，用合成会话 id 维护编辑器 scope。
  const effectiveConversationId = conversationId
    ?? (workspacePath && onPendingSubmit ? PENDING_CONVERSATION_ID : null);
  const currentScopeKey = workspacePath && effectiveConversationId
    ? chatComposerScopeKey(workspacePath, effectiveConversationId)
    : null;

  const loadConfiguration = useCallback(async (
    targetWorkspacePath: string,
    targetConversationId: string,
    targetScopeKey: string,
  ) => {
    const request = ++loadRequestRef.current;
    setConfigurationLoading(true);
    setConfigurationError(null);
    setOpenMenu(null);
    try {
      const loaded = await controller.loadConfiguration(chatComposerScopeInput(
        targetWorkspacePath,
        targetConversationId,
      ));
      if (
        loaded === null ||
        request !== loadRequestRef.current ||
        activeScopeKeyRef.current !== targetScopeKey
      ) {
        return;
      }
      const nextContext = reconcileContext(contextByScopeRef.current.get(targetScopeKey), loaded);
      contextByScopeRef.current.set(targetScopeKey, cloneChatComposerContext(nextContext));
      setConfiguration(loaded);
      setContext(nextContext);
      setConfigurationLoading(false);
    } catch {
      if (request !== loadRequestRef.current || activeScopeKeyRef.current !== targetScopeKey) {
        return;
      }
      setConfigurationError(t('chat.composer.feedback.configurationError'));
      setConfigurationLoading(false);
    }
  }, [controller, t]);

  useEffect(() => {
    loadRequestRef.current += 1;
    sendRequestRef.current += 1;
    activeScopeKeyRef.current = currentScopeKey;
    setConfiguration(null);
    setContext(null);
    setConfigurationError(null);
    setSendError(null);
    setContextError(null);
    setSending(false);
    setOpenMenu(null);

    if (!runtimeAvailable || !workspacePath || !effectiveConversationId || !currentScopeKey) {
      controller.setActiveScope(null, null);
      setConfigurationLoading(false);
      return () => controller.cancelPending();
    }

    controller.setActiveScope(workspacePath, effectiveConversationId);
    void loadConfiguration(workspacePath, effectiveConversationId, currentScopeKey);
    return () => controller.cancelPending();
  }, [controller, currentScopeKey, effectiveConversationId, loadConfiguration, runtimeAvailable, workspacePath]);

  useEffect(() => {
    if (focusVersionRef.current === focusVersion) return;
    focusVersionRef.current = focusVersion;
    textareaRef.current?.focus();
  }, [focusVersion]);

  useEffect(() => {
    if (configurationVersionRef.current === configurationVersion) return;
    configurationVersionRef.current = configurationVersion;
    if (!runtimeAvailable || !workspacePath || !effectiveConversationId || !currentScopeKey) return;
    void loadConfiguration(workspacePath, effectiveConversationId, currentScopeKey);
  }, [configurationVersion, currentScopeKey, effectiveConversationId, loadConfiguration, runtimeAvailable, workspacePath]);

  const selectedModel = useMemo(
    () => configuration?.models.find((option) => option.id === context?.modelId) ?? null,
    [configuration, context?.modelId],
  );
  const hasUsableModel = useMemo(
    () => configuration?.models.some((option) => option.credentialReady) ?? false,
    [configuration],
  );

  const openNoModelDialog = useCallback(() => {
    setOpenMenu(null);
    setNoModelDialogOpen(true);
  }, []);

  const updateContext = useCallback((nextContext: ChatComposerContext) => {
    if (!currentScopeKey) {
      return;
    }
    const detached = cloneChatComposerContext(nextContext);
    contextByScopeRef.current.set(currentScopeKey, detached);
    setContext(detached);
    setContextError(null);
    setSendError(null);
  }, [currentScopeKey]);

  const addAttachment = useCallback((candidate: ChatComposerAttachment) => {
    if (!context) {
      return;
    }
    if (context.attachments.some((attachment) => attachment.id === candidate.id)) {
      return;
    }
    if (context.attachments.length >= MAX_COMPOSER_ATTACHMENTS) {
      setContextError(t('chat.composer.maxAttachments', { count: MAX_COMPOSER_ATTACHMENTS }));
      return;
    }
    const nextBytes = context.attachments.reduce((total, attachment) => total + attachment.sizeBytes, 0)
      + candidate.sizeBytes;
    if (nextBytes > MAX_COMPOSER_ATTACHMENT_BYTES) {
      setContextError(t('chat.composer.maxAttachmentSize'));
      return;
    }
    updateContext({
      ...context,
      attachments: context.attachments.concat({ ...candidate }),
    });
  }, [context, t, updateContext]);

  const removeAttachment = useCallback((attachmentId: string) => {
    if (!context) {
      return;
    }
    updateContext({
      ...context,
      attachments: context.attachments.filter((attachment) => attachment.id !== attachmentId),
    });
  }, [context, updateContext]);

  const contentLengthError = draft.length > MAX_CHAT_MESSAGE_LENGTH
    ? t('chat.composer.maxMessageLength', { count: MAX_CHAT_MESSAGE_LENGTH })
    : null;
  const scopeAvailable = runtimeAvailable && Boolean(workspacePath && effectiveConversationId && currentScopeKey);
  const effectiveResponseActive = runtimeAvailable && responseActive;
  const queueMode = effectiveResponseActive && Boolean(queueController);
  const editingDisabled = disabled || (effectiveResponseActive && !queueMode) || !scopeAvailable || configurationLoading || Boolean(configurationError) || !context;
  const canSend = !editingDisabled && !sending && draft.trim().length > 0 && !contentLengthError;

  const submit = useCallback(async () => {
    if (!canSend || !workspacePath || !currentScopeKey || !context) {
      return;
    }
    // Sending requires a model whose provider credential is available; guide
    // the user to provider settings instead of failing the request.
    if (!selectedModel?.credentialReady) {
      openNoModelDialog();
      return;
    }
    const request = ++sendRequestRef.current;
    const submittedScopeKey = currentScopeKey;
    setSending(true);
    setSendError(null);

    // 待发模式：宿主执行原子创建与首条消息写入。失败时保留草稿，
    // workspace 已切走时忽略旧请求的结果。
    if (!conversationId) {
      if (!onPendingSubmit) {
        setSending(false);
        return;
      }
      try {
        const result = await onPendingSubmit(draft, context);
        if (result === null) {
          if (request !== sendRequestRef.current || activeScopeKeyRef.current !== submittedScopeKey) return;
          setSendError(t('chat.composer.feedback.sendError'));
          setSending(false);
          return;
        }
        const promotedScopeKey = chatComposerScopeKey(result.workspacePath, result.conversationId);
        if (
          request !== sendRequestRef.current ||
          activeScopeKeyRef.current !== submittedScopeKey &&
          activeScopeKeyRef.current !== promotedScopeKey
        ) {
          return;
        }
        const retainedContext: ChatComposerContext = {
          ...result.acceptedContext,
          attachments: [],
        };
        contextByScopeRef.current.set(promotedScopeKey, cloneChatComposerContext(retainedContext));
        setContext(retainedContext);
        onDraftChange('');
        setSending(false);
        setOpenMenu(null);
        onSent(result);
      } catch {
        if (request !== sendRequestRef.current || activeScopeKeyRef.current !== submittedScopeKey) return;
        setSendError(t('chat.composer.feedback.sendError'));
        setSending(false);
      }
      return;
    }

    try {
      const input = sendChatMessageInput(
        workspacePath,
        conversationId,
        draft,
        context,
      );
      const result = queueMode
        ? await queueController!.enqueue(input)
        : await controller.sendMessage(input);
      if (
        result === null ||
        request !== sendRequestRef.current ||
        activeScopeKeyRef.current !== submittedScopeKey
      ) {
        return;
      }
      const retainedContext: ChatComposerContext = {
        ...result.acceptedContext,
        attachments: [],
      };
      contextByScopeRef.current.set(submittedScopeKey, cloneChatComposerContext(retainedContext));
      setContext(retainedContext);
      onDraftChange('');
      setSending(false);
      setOpenMenu(null);
      if (queueMode) {
        onQueued?.(result as ChatTurnQueueEnqueueResult);
      } else {
        onSent(result as SendChatMessageResult);
      }
    } catch {
      if (request !== sendRequestRef.current || activeScopeKeyRef.current !== submittedScopeKey) {
        return;
      }
      setSendError(t('chat.composer.feedback.sendError'));
      setSending(false);
    }
  }, [canSend, context, controller, conversationId, currentScopeKey, draft, onDraftChange, onPendingSubmit, onQueued, onSent, openNoModelDialog, queueController, queueMode, selectedModel, t, workspacePath]);

  const handleKeyDown = useCallback((event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) {
      return;
    }
    event.preventDefault();
    void submit();
  }, [submit]);

  const placeholder = !runtimeAvailable
    ? t('chat.composer.placeholderRuntimeUnavailable')
    : !scopeAvailable
    ? t('chat.composer.placeholderNoConversation')
    : configurationLoading
      ? t('chat.composer.placeholderLoading')
      : configurationError
        ? t('chat.composer.placeholderConfigurationError')
        : t('chat.composer.placeholderDefaultRich');
  const feedback = contentLengthError ?? contextError ?? sendError;

  return (
    <div
      className={[
        'pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col items-center gap-2 px-6 pb-5',
        rightCollapsed ? '' : 'xl:pr-10',
      ].join(' ')}
    >
      {runtimeAvailable && queueSnapshot && (queueSnapshot.items.length > 0 || queueSnapshot.paused) ? (
        <ChatTurnQueuePanel
          snapshot={queueSnapshot}
          actionItemId={queueActionItemId}
          resumePending={queueResumePending}
          onRemove={onRemoveQueued}
          onResume={onResumeQueue}
        />
      ) : null}

      <section
        className="pointer-events-auto relative h-[184px] w-full max-w-[820px] rounded-xl border border-line-200 bg-surface shadow-card transition-shadow hover:shadow-md"
        aria-label={t('chat.composer.editorAria')}
      >
        {openMenu === 'model' && configuration ? (
          <ComposerMenuPanel label={t('chat.composer.modelOptionsAria')} className="bottom-[198px] right-3">
            {configuration.models.map((option) => (
              <button
                key={option.id}
                role="menuitem"
                className={[
                  'flex w-full min-w-0 items-start gap-2 rounded-[5px] px-2.5 py-2 text-left',
                  option.credentialReady ? 'hover:bg-surface-raised' : 'cursor-not-allowed',
                ].join(' ')}
                onClick={() => {
                  if (context && option.credentialReady) updateContext({ ...context, modelId: option.id });
                  setOpenMenu(null);
                }}
                disabled={!option.credentialReady}
                title={option.credentialReady ? undefined : t('chat.composer.modelCredentialMissing')}
              >
                <Cpu size={13} className="mt-0.5 shrink-0 text-ink-muted-400" />
                <span className="min-w-0 flex-1">
                  <span className={[
                    'block truncate text-[11px] font-medium',
                    option.credentialReady ? 'text-ink-700' : 'text-ink-muted-400',
                  ].join(' ')}>{option.label}</span>
                  <span className="block truncate text-[10px] text-ink-muted-400">
                    {option.credentialReady ? option.description : t('chat.composer.modelCredentialMissing')}
                  </span>
                </span>
                {option.id === context?.modelId ? <Check size={13} className="mt-0.5 shrink-0 text-emerald-600" /> : null}
              </button>
            ))}
          </ComposerMenuPanel>
        ) : null}

        {openMenu === 'attachment' && configuration ? (
          <ComposerMenuPanel label={t('chat.composer.attachmentOptionsAria')} className="bottom-[198px] left-3 max-h-64 overflow-y-auto">
            {configuration.attachmentCandidates.length === 0 ? (
              <p className="px-2.5 py-3 text-[11px] text-ink-muted-400">{t('chat.composer.noAttachments')}</p>
            ) : configuration.attachmentCandidates.map((candidate) => {
              const selected = context?.attachments.some((attachment) => attachment.id === candidate.id) ?? false;
              return (
                <button
                  key={candidate.id}
                  role="menuitem"
                  className="flex w-full min-w-0 items-center gap-2 rounded-[5px] px-2.5 py-2 text-left hover:bg-surface-raised"
                  onClick={() => addAttachment(candidate)}
                  aria-label={t('chat.composer.addAttachmentAria', { name: candidate.name })}
                  title={candidate.path}
                >
                  <FileText size={13} className="shrink-0 text-ink-muted-400" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[11px] font-medium text-ink-700">{candidate.name}</span>
                    <span className="block truncate text-[10px] text-ink-muted-400">{formatBytes(candidate.sizeBytes)}</span>
                  </span>
                  {selected ? <Check size={13} className="shrink-0 text-emerald-600" /> : null}
                </button>
              );
            })}
          </ComposerMenuPanel>
        ) : null}

        {openMenu === 'workingDirectory' && configuration ? (
          <ComposerMenuPanel label={t('chat.composer.workingDirectoryOptionsAria')} className="bottom-[198px] left-3">
            {configuration.workingDirectories.map((directory) => (
              <button
                key={directory.path}
                role="menuitem"
                className="flex w-full min-w-0 items-center gap-2 rounded-[5px] px-2.5 py-2 text-left hover:bg-surface-raised"
                onClick={() => {
                  if (context) updateContext({ ...context, workingDirectory: directory.path });
                  setOpenMenu(null);
                }}
                title={directory.path}
              >
                <FolderOpen size={13} className="shrink-0 text-ink-muted-400" />
                <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-ink-700">{directory.label}</span>
                {directory.path === context?.workingDirectory ? <Check size={13} className="shrink-0 text-emerald-600" /> : null}
              </button>
            ))}
          </ComposerMenuPanel>
        ) : null}

        <div className="flex h-11 min-w-0 items-center gap-2 border-b border-line-100 px-3">
          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto [scrollbar-width:thin]">
          <button
            className="flex h-7 max-w-40 shrink-0 items-center gap-1.5 rounded-[6px] border border-line-200 bg-surface-base px-2.5 text-[10px] font-medium text-ink-muted-600 hover:bg-surface-raised disabled:cursor-not-allowed disabled:text-ink-faint"
            onClick={() => {
              if (!hasUsableModel) {
                openNoModelDialog();
                return;
              }
              setOpenMenu((current) => current === 'model' ? null : 'model');
            }}
            disabled={editingDisabled}
            aria-label={hasUsableModel
              ? selectedModel
                ? t('chat.composer.selectModelAria', { name: selectedModel.label })
                : t('chat.composer.model')
              : t('chat.composer.noModel.label')}
            aria-haspopup="menu"
            aria-expanded={openMenu === 'model'}
          >
            <Cpu size={12} className="shrink-0" />
            <span className="truncate">{hasUsableModel ? selectedModel?.label ?? t('chat.composer.model') : t('chat.composer.noModel.label')}</span>
            <ChevronDown size={11} className="shrink-0" />
          </button>

          <button
            className="flex h-7 max-w-40 shrink-0 items-center gap-1.5 rounded-[6px] border border-line-200 bg-surface-base px-2.5 text-[10px] font-medium text-ink-muted-600 hover:bg-surface-raised disabled:cursor-not-allowed disabled:text-ink-faint"
            onClick={() => setOpenMenu((current) => current === 'workingDirectory' ? null : 'workingDirectory')}
            disabled={editingDisabled || !configuration?.workingDirectories.length}
            aria-label={t('chat.composer.selectWorkingDirectoryAria', { name: configuration?.workingDirectories.find((directory) => directory.path === context?.workingDirectory)?.label ?? context?.workingDirectory ?? '' })}
            aria-haspopup="menu"
            aria-expanded={openMenu === 'workingDirectory'}
            title={context?.workingDirectory}
          >
            <FolderOpen size={12} className="shrink-0" />
            <span className="truncate">{configuration?.workingDirectories.find((directory) => directory.path === context?.workingDirectory)?.label ?? t('chat.composer.workingDirectory')}</span>
            <ChevronDown size={11} className="shrink-0" />
          </button>

          {context?.attachments.map((attachment) => (
            <span key={attachment.id} className="flex h-7 max-w-44 shrink-0 items-center gap-1 rounded-[6px] border border-sky-200 bg-sky-50 pl-2 pr-1 text-[10px] text-sky-700" title={attachment.path}>
              <Paperclip size={11} className="shrink-0" />
              <span className="truncate">{attachment.name}</span>
              <button
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] hover:bg-sky-100"
                onClick={() => removeAttachment(attachment.id)}
                aria-label={t('chat.composer.removeAttachmentAria', { name: attachment.name })}
                disabled={sending}
              >
                <X size={11} />
              </button>
            </span>
          ))}
          </div>

          {runtimeAvailable ? (
            <ChatContextBudget
              state={contextState}
              actionPending={contextActionPending}
              actionDisabled={contextActionDisabled}
              onCompact={onCompactContext}
            />
          ) : null}
        </div>

        <textarea
          ref={textareaRef}
          className="h-[88px] w-full resize-none border-0 bg-transparent px-4 py-3 text-[13px] leading-5 text-ink-800 outline-none placeholder:text-ink-muted-400 disabled:cursor-not-allowed disabled:bg-surface-block-50"
          placeholder={placeholder}
          value={draft}
          onChange={(event) => {
            onDraftChange(event.target.value);
            setSendError(null);
          }}
          onKeyDown={handleKeyDown}
          disabled={editingDisabled || sending}
          aria-label={t('chat.composer.message')}
        />

        <div className="flex h-14 items-center justify-between gap-3 border-t border-line-100 px-3">
          <div className="flex min-w-0 items-center gap-2">
            <button
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-ink-muted-500 hover:bg-surface-raised disabled:cursor-not-allowed disabled:text-ink-faint"
              onClick={() => setOpenMenu((current) => current === 'attachment' ? null : 'attachment')}
              disabled={editingDisabled || sending}
              aria-label={t('chat.composer.addAttachment')}
              aria-haspopup="menu"
              aria-expanded={openMenu === 'attachment'}
            >
              <Paperclip size={15} />
            </button>

            {!runtimeAvailable ? (
              <span className="truncate text-[10px] text-ink-muted-500" role="status">
                {t('chat.composer.unavailable')}
              </span>
            ) : configurationLoading ? (
              <span className="flex min-w-0 items-center gap-1.5 text-[10px] text-ink-muted-400">
                <Loader2 size={12} className="shrink-0 animate-spin" />
                <span className="truncate">{t('chat.composer.loadingContext')}</span>
              </span>
            ) : configurationError ? (
              <button
                className="flex min-w-0 items-center gap-1.5 text-[10px] font-medium text-rose-600 hover:text-rose-700"
                onClick={() => workspacePath && effectiveConversationId && currentScopeKey && void loadConfiguration(workspacePath, effectiveConversationId, currentScopeKey)}
                aria-label={t('chat.composer.retryLoadAria')}
              >
                <RefreshCw size={12} className="shrink-0" />
                <span className="truncate">{t('chat.composer.retryLoad')}</span>
              </button>
            ) : feedback ? (
              <span className="truncate text-[10px] text-rose-600" role="alert" title={feedback}>{feedback}</span>
            ) : contextActionPending || (contextState && chatContextStateIsCompacting(contextState)) ? (
              <span className="flex min-w-0 items-center gap-1.5 text-[10px] text-violet-600">
                <Loader2 size={12} className="shrink-0 animate-spin" />
                <span className="truncate">{t('chat.composer.compacting')}</span>
              </span>
            ) : effectiveResponseActive ? (
              <span className="flex min-w-0 items-center gap-1.5 text-[10px] text-emerald-600">
                <Loader2 size={12} className="shrink-0 animate-spin" />
                <span className="truncate">{t('chat.composer.responding')}</span>
              </span>
            ) : !hasUsableModel ? (
              <button
                className="flex min-w-0 items-center gap-1.5 text-[10px] font-medium text-amber-600 hover:text-amber-700"
                onClick={openNoModelDialog}
              >
                <AlertTriangle size={12} className="shrink-0" />
                <span className="truncate">{t('chat.composer.noModel.hint')}</span>
              </button>
            ) : context ? (
              <span className="truncate text-[10px] text-ink-muted-400">
                {t('chat.composer.attachmentCount', { count: context.attachments.length, max: MAX_COMPOSER_ATTACHMENTS })}
              </span>
            ) : (
              <span className="truncate text-[10px] text-ink-muted-400">{t('chat.composer.selectConversation')}</span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {!effectiveResponseActive || queueMode ? (
              <button
                className={[
                  'flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition',
                  canSend ? 'bg-emerald-500 text-white hover:bg-emerald-600' : 'cursor-not-allowed bg-surface-raised text-ink-muted-400',
                ].join(' ')}
                onClick={() => void submit()}
                disabled={!canSend}
                aria-label={queueMode ? t('chat.composer.enqueue') : t('chat.composer.send')}
              >
                {sending ? <Loader2 className="animate-spin" size={15} /> : queueMode ? <ListPlus size={15} /> : <Send size={15} />}
              </button>
            ) : null}
            {effectiveResponseActive ? (
              <button
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-rose-500 text-white transition hover:bg-rose-600 disabled:cursor-not-allowed disabled:bg-rose-200"
                onClick={onStopResponse}
                disabled={!canStopResponse || responseStopping}
                aria-label={t('chat.composer.stop')}
                aria-busy={responseStopping}
              >
                {responseStopping ? <Loader2 className="animate-spin" size={15} /> : <Square size={13} fill="currentColor" />}
              </button>
            ) : null}
          </div>
        </div>
      </section>

      {noModelDialogOpen ? (
        <div
          className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-overlay p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t('chat.composer.noModel.dialogAria')}
        >
          <div className="w-full max-w-[400px] rounded-[16px] border border-line-200 bg-surface p-5 shadow-2xl">
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-600">
                <AlertTriangle size={18} />
              </span>
              <div className="min-w-0">
                <h2 className="text-[14px] font-semibold text-ink-900">{t('chat.composer.noModel.title')}</h2>
                <p className="mt-1 text-[12px] leading-5 text-ink-muted-500">{t('chat.composer.noModel.description')}</p>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                className="flex h-8 items-center rounded-[8px] border border-line-200 bg-surface px-3.5 text-[12px] font-medium text-ink-muted-600 transition hover:bg-surface-base"
                onClick={() => setNoModelDialogOpen(false)}
              >
                {t('chat.composer.noModel.cancel')}
              </button>
              <button
                className="flex h-8 items-center rounded-[8px] bg-accent px-3.5 text-[12px] font-medium text-white transition hover:bg-accent-hover"
                onClick={() => {
                  setNoModelDialogOpen(false);
                  onConfigureModels?.();
                }}
              >
                {t('chat.composer.noModel.configure')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ComposerMenuPanel({
  label,
  className,
  children,
}: {
  label: string;
  className: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`absolute z-30 w-[min(320px,calc(100%-24px))] rounded-[8px] border border-line-200 bg-surface p-1.5 shadow-[0_14px_36px_rgba(15,23,42,0.16)] ${className}`}
      role="menu"
      aria-label={label}
    >
      {children}
    </div>
  );
}

function reconcileContext(
  cached: ChatComposerContext | undefined,
  configuration: ChatComposerConfiguration,
): ChatComposerContext {
  if (!cached) {
    return cloneChatComposerContext(configuration.defaultContext);
  }
  const workingDirectory = configuration.workingDirectories.some(
    (option) => option.path === cached.workingDirectory,
  ) ? cached.workingDirectory : configuration.defaultContext.workingDirectory;
  const modelId = configuration.models.some((option) => option.id === cached.modelId)
    ? cached.modelId
    : configuration.defaultContext.modelId;
  const candidateById = new Map(configuration.attachmentCandidates.map((candidate) => [candidate.id, candidate]));
  const attachments: ChatComposerAttachment[] = [];
  let totalBytes = 0;
  for (const attachment of cached.attachments) {
    const candidate = candidateById.get(attachment.id);
    if (
      !candidate ||
      attachments.some((selected) => selected.id === candidate.id) ||
      attachments.length >= MAX_COMPOSER_ATTACHMENTS ||
      totalBytes + candidate.sizeBytes > MAX_COMPOSER_ATTACHMENT_BYTES
    ) {
      continue;
    }
    attachments.push({ ...candidate });
    totalBytes += candidate.sizeBytes;
  }
  return {
    workingDirectory,
    modelId,
    ...(cached.taskConstraint === undefined ? {} : { taskConstraint: { ...cached.taskConstraint } }),
    attachments,
  };
}

function formatBytes(sizeBytes: number): string {
  if (sizeBytes < 1024) {
    return `${sizeBytes} B`;
  }
  if (sizeBytes < 1024 * 1024) {
    return `${Math.round(sizeBytes / 1024)} KiB`;
  }
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MiB`;
}
