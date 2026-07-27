import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  Check,
  ChevronDown,
  Cpu,
  FileText,
  Folder,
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
}

type ComposerMenu = 'workingDirectory' | 'model' | 'attachment' | null;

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
}: ChatComposerProps) {
  const [configuration, setConfiguration] = useState<ChatComposerConfiguration | null>(null);
  const [context, setContext] = useState<ChatComposerContext | null>(null);
  const [configurationLoading, setConfigurationLoading] = useState(false);
  const [configurationError, setConfigurationError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [contextError, setContextError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [openMenu, setOpenMenu] = useState<ComposerMenu>(null);
  const contextByScopeRef = useRef(new Map<string, ChatComposerContext>());
  const activeScopeKeyRef = useRef<string | null>(null);
  const configurationVersionRef = useRef(configurationVersion);
  const loadRequestRef = useRef(0);
  const sendRequestRef = useRef(0);
  const currentScopeKey = workspacePath && conversationId
    ? chatComposerScopeKey(workspacePath, conversationId)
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
    } catch (cause) {
      if (request !== loadRequestRef.current || activeScopeKeyRef.current !== targetScopeKey) {
        return;
      }
      setConfigurationError(String(cause));
      setConfigurationLoading(false);
    }
  }, [controller]);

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

    if (!runtimeAvailable || !workspacePath || !conversationId || !currentScopeKey) {
      controller.setActiveScope(null, null);
      setConfigurationLoading(false);
      return () => controller.cancelPending();
    }

    controller.setActiveScope(workspacePath, conversationId);
    void loadConfiguration(workspacePath, conversationId, currentScopeKey);
    return () => controller.cancelPending();
  }, [controller, conversationId, currentScopeKey, loadConfiguration, runtimeAvailable, workspacePath]);

  useEffect(() => {
    if (configurationVersionRef.current === configurationVersion) return;
    configurationVersionRef.current = configurationVersion;
    if (!runtimeAvailable || !workspacePath || !conversationId || !currentScopeKey) return;
    void loadConfiguration(workspacePath, conversationId, currentScopeKey);
  }, [configurationVersion, conversationId, currentScopeKey, loadConfiguration, runtimeAvailable, workspacePath]);

  const selectedWorkingDirectory = useMemo(
    () => configuration?.workingDirectories.find((option) => option.path === context?.workingDirectory) ?? null,
    [configuration, context?.workingDirectory],
  );
  const selectedModel = useMemo(
    () => configuration?.models.find((option) => option.id === context?.modelId) ?? null,
    [configuration, context?.modelId],
  );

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
      setContextError(`最多添加 ${MAX_COMPOSER_ATTACHMENTS} 个附件`);
      return;
    }
    const nextBytes = context.attachments.reduce((total, attachment) => total + attachment.sizeBytes, 0)
      + candidate.sizeBytes;
    if (nextBytes > MAX_COMPOSER_ATTACHMENT_BYTES) {
      setContextError('附件总大小不能超过 25 MiB');
      return;
    }
    updateContext({
      ...context,
      attachments: context.attachments.concat({ ...candidate }),
    });
  }, [context, updateContext]);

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
    ? `消息不能超过 ${MAX_CHAT_MESSAGE_LENGTH} 个字符`
    : null;
  const scopeAvailable = runtimeAvailable && Boolean(workspacePath && conversationId && currentScopeKey);
  const effectiveResponseActive = runtimeAvailable && responseActive;
  const queueMode = effectiveResponseActive && Boolean(queueController);
  const editingDisabled = disabled || (effectiveResponseActive && !queueMode) || !scopeAvailable || configurationLoading || Boolean(configurationError) || !context;
  const canSend = !editingDisabled && !sending && draft.trim().length > 0 && !contentLengthError;

  const submit = useCallback(async () => {
    if (!canSend || !workspacePath || !conversationId || !currentScopeKey || !context) {
      return;
    }
    const request = ++sendRequestRef.current;
    const submittedScopeKey = currentScopeKey;
    setSending(true);
    setSendError(null);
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
    } catch (cause) {
      if (request !== sendRequestRef.current || activeScopeKeyRef.current !== submittedScopeKey) {
        return;
      }
      setSendError(String(cause));
      setSending(false);
    }
  }, [canSend, context, controller, conversationId, currentScopeKey, draft, onDraftChange, onQueued, onSent, queueController, queueMode, workspacePath]);

  const handleKeyDown = useCallback((event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) {
      return;
    }
    event.preventDefault();
    void submit();
  }, [submit]);

  const placeholder = !runtimeAvailable
    ? '当前后端暂不支持发送消息'
    : !scopeAvailable
    ? '请选择可用会话后发送消息'
    : configurationLoading
      ? '正在加载会话上下文'
      : configurationError
        ? '会话上下文加载失败'
        : '输入消息，@ 引用文件，$ 引用 Skills';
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
        className="pointer-events-auto relative h-[178px] w-full max-w-[820px] rounded-[16px] border border-slate-200 bg-white shadow-[0_18px_50px_rgba(15,23,42,0.14)]"
        aria-label="消息编辑器"
      >
        {openMenu === 'workingDirectory' && configuration ? (
          <ComposerMenuPanel label="工作目录选项" className="bottom-[186px] left-3">
            {configuration.workingDirectories.map((option) => (
              <button
                key={option.path}
                role="menuitem"
                className="flex w-full min-w-0 items-center gap-2 rounded-[5px] px-2.5 py-2 text-left text-[11px] text-slate-700 hover:bg-slate-100"
                onClick={() => {
                  if (context) updateContext({ ...context, workingDirectory: option.path });
                  setOpenMenu(null);
                }}
                title={option.path}
              >
                <Folder size={13} className="shrink-0 text-slate-400" />
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {option.path === context?.workingDirectory ? <Check size={13} className="shrink-0 text-emerald-600" /> : null}
              </button>
            ))}
          </ComposerMenuPanel>
        ) : null}

        {openMenu === 'model' && configuration ? (
          <ComposerMenuPanel label="模型选项" className="bottom-[186px] right-3">
            {configuration.models.map((option) => (
              <button
                key={option.id}
                role="menuitem"
                className="flex w-full min-w-0 items-start gap-2 rounded-[5px] px-2.5 py-2 text-left hover:bg-slate-100"
                onClick={() => {
                  if (context) updateContext({ ...context, modelId: option.id });
                  setOpenMenu(null);
                }}
              >
                <Cpu size={13} className="mt-0.5 shrink-0 text-slate-400" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11px] font-medium text-slate-700">{option.label}</span>
                  <span className="block truncate text-[10px] text-slate-400">{option.description}</span>
                </span>
                {option.id === context?.modelId ? <Check size={13} className="mt-0.5 shrink-0 text-emerald-600" /> : null}
              </button>
            ))}
          </ComposerMenuPanel>
        ) : null}

        {openMenu === 'attachment' && configuration ? (
          <ComposerMenuPanel label="附件候选" className="bottom-[186px] left-3 max-h-64 overflow-y-auto">
            {configuration.attachmentCandidates.length === 0 ? (
              <p className="px-2.5 py-3 text-[11px] text-slate-400">当前工作空间没有附件候选</p>
            ) : configuration.attachmentCandidates.map((candidate) => {
              const selected = context?.attachments.some((attachment) => attachment.id === candidate.id) ?? false;
              return (
                <button
                  key={candidate.id}
                  role="menuitem"
                  className="flex w-full min-w-0 items-center gap-2 rounded-[5px] px-2.5 py-2 text-left hover:bg-slate-100"
                  onClick={() => addAttachment(candidate)}
                  aria-label={`添加 ${candidate.name}`}
                  title={candidate.path}
                >
                  <FileText size={13} className="shrink-0 text-slate-400" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[11px] font-medium text-slate-700">{candidate.name}</span>
                    <span className="block truncate text-[10px] text-slate-400">{formatBytes(candidate.sizeBytes)}</span>
                  </span>
                  {selected ? <Check size={13} className="shrink-0 text-emerald-600" /> : null}
                </button>
              );
            })}
          </ComposerMenuPanel>
        ) : null}

        <div className="flex h-11 min-w-0 items-center gap-2 border-b border-slate-100 px-3">
          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto [scrollbar-width:thin]">
          <button
            className="flex h-7 max-w-40 shrink-0 items-center gap-1.5 rounded-[6px] border border-slate-200 bg-slate-50 px-2.5 text-[10px] font-medium text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-300"
            onClick={() => setOpenMenu((current) => current === 'workingDirectory' ? null : 'workingDirectory')}
            disabled={editingDisabled}
            aria-label={`选择工作目录${selectedWorkingDirectory ? `，当前 ${selectedWorkingDirectory.label}` : ''}`}
            aria-haspopup="menu"
            aria-expanded={openMenu === 'workingDirectory'}
            title={selectedWorkingDirectory?.path}
          >
            <Folder size={12} className="shrink-0" />
            <span className="truncate">{selectedWorkingDirectory?.label ?? '工作目录'}</span>
            <ChevronDown size={11} className="shrink-0" />
          </button>

          <button
            className="flex h-7 max-w-40 shrink-0 items-center gap-1.5 rounded-[6px] border border-slate-200 bg-slate-50 px-2.5 text-[10px] font-medium text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-300"
            onClick={() => setOpenMenu((current) => current === 'model' ? null : 'model')}
            disabled={editingDisabled}
            aria-label={`选择模型${selectedModel ? `，当前 ${selectedModel.label}` : ''}`}
            aria-haspopup="menu"
            aria-expanded={openMenu === 'model'}
          >
            <Cpu size={12} className="shrink-0" />
            <span className="truncate">{selectedModel?.label ?? '模型'}</span>
            <ChevronDown size={11} className="shrink-0" />
          </button>

          <div className="flex h-7 shrink-0 items-center rounded-[6px] border border-slate-200 bg-slate-50 p-0.5" role="group" aria-label="运行模式">
            {configuration?.modes.map((mode) => (
              <button
                key={mode.id}
                className={[
                  'h-6 rounded-[4px] px-2 text-[10px] font-medium transition',
                  mode.id === context?.modeId
                    ? 'bg-white text-emerald-700 shadow-sm'
                    : 'text-slate-500 hover:text-slate-700',
                ].join(' ')}
                onClick={() => context && updateContext({ ...context, modeId: mode.id })}
                disabled={editingDisabled}
                aria-pressed={mode.id === context?.modeId}
                title={mode.description}
              >
                {mode.label}
              </button>
            ))}
          </div>

          {context?.attachments.map((attachment) => (
            <span key={attachment.id} className="flex h-7 max-w-44 shrink-0 items-center gap-1 rounded-[6px] border border-sky-200 bg-sky-50 pl-2 pr-1 text-[10px] text-sky-700" title={attachment.path}>
              <Paperclip size={11} className="shrink-0" />
              <span className="truncate">{attachment.name}</span>
              <button
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] hover:bg-sky-100"
                onClick={() => removeAttachment(attachment.id)}
                aria-label={`移除附件 ${attachment.name}`}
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
          className="h-[88px] w-full resize-none border-0 bg-transparent px-4 py-3 text-[13px] leading-5 text-slate-800 outline-none placeholder:text-slate-400 disabled:cursor-not-allowed disabled:bg-slate-50/50"
          placeholder={placeholder}
          value={draft}
          onChange={(event) => {
            onDraftChange(event.target.value);
            setSendError(null);
          }}
          onKeyDown={handleKeyDown}
          disabled={editingDisabled || sending}
          aria-label="消息内容"
        />

        <div className="flex h-11 items-center justify-between gap-3 border-t border-slate-100 px-3">
          <div className="flex min-w-0 items-center gap-2">
            <button
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-slate-500 hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-300"
              onClick={() => setOpenMenu((current) => current === 'attachment' ? null : 'attachment')}
              disabled={editingDisabled || sending}
              aria-label="添加附件"
              aria-haspopup="menu"
              aria-expanded={openMenu === 'attachment'}
            >
              <Paperclip size={15} />
            </button>

            {!runtimeAvailable ? (
              <span className="truncate text-[10px] text-slate-500" role="status">
                消息写入服务尚未开放
              </span>
            ) : configurationLoading ? (
              <span className="flex min-w-0 items-center gap-1.5 text-[10px] text-slate-400">
                <Loader2 size={12} className="shrink-0 animate-spin" />
                <span className="truncate">正在加载上下文</span>
              </span>
            ) : configurationError ? (
              <button
                className="flex min-w-0 items-center gap-1.5 text-[10px] font-medium text-rose-600 hover:text-rose-700"
                onClick={() => workspacePath && conversationId && currentScopeKey && void loadConfiguration(workspacePath, conversationId, currentScopeKey)}
                aria-label="重试加载消息编辑器"
              >
                <RefreshCw size={12} className="shrink-0" />
                <span className="truncate">加载失败，重试</span>
              </button>
            ) : feedback ? (
              <span className="truncate text-[10px] text-rose-600" role="alert" title={feedback}>{feedback}</span>
            ) : contextActionPending || (contextState && chatContextStateIsCompacting(contextState)) ? (
              <span className="flex min-w-0 items-center gap-1.5 text-[10px] text-violet-600">
                <Loader2 size={12} className="shrink-0 animate-spin" />
                <span className="truncate">正在压缩 context，完成后继续</span>
              </span>
            ) : effectiveResponseActive ? (
              <span className="flex min-w-0 items-center gap-1.5 text-[10px] text-emerald-600">
                <Loader2 size={12} className="shrink-0 animate-spin" />
                <span className="truncate">assistant 正在响应，可继续排队</span>
              </span>
            ) : context ? (
              <span className="truncate text-[10px] text-slate-400">
                {context.attachments.length} / {MAX_COMPOSER_ATTACHMENTS} 个附件
              </span>
            ) : (
              <span className="truncate text-[10px] text-slate-400">请选择可用会话</span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {!effectiveResponseActive || queueMode ? (
              <button
                className={[
                  'flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition',
                  canSend ? 'bg-emerald-500 text-white hover:bg-emerald-600' : 'cursor-not-allowed bg-slate-100 text-slate-400',
                ].join(' ')}
                onClick={() => void submit()}
                disabled={!canSend}
                aria-label={queueMode ? '加入发送队列' : '发送消息'}
              >
                {sending ? <Loader2 className="animate-spin" size={15} /> : queueMode ? <ListPlus size={15} /> : <Send size={15} />}
              </button>
            ) : null}
            {effectiveResponseActive ? (
              <button
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-rose-500 text-white transition hover:bg-rose-600 disabled:cursor-not-allowed disabled:bg-rose-200"
                onClick={onStopResponse}
                disabled={!canStopResponse || responseStopping}
                aria-label="停止响应"
                aria-busy={responseStopping}
              >
                {responseStopping ? <Loader2 className="animate-spin" size={15} /> : <Square size={13} fill="currentColor" />}
              </button>
            ) : null}
          </div>
        </div>
      </section>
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
      className={`absolute z-30 w-[min(320px,calc(100%-24px))] rounded-[8px] border border-slate-200 bg-white p-1.5 shadow-[0_14px_36px_rgba(15,23,42,0.16)] ${className}`}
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
  const modeId = configuration.modes.some((option) => option.id === cached.modeId)
    ? cached.modeId
    : configuration.defaultContext.modeId;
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
  return { workingDirectory, modelId, modeId, attachments };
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
