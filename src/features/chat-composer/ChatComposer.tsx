import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ClipboardEvent as ReactClipboardEvent,
  KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  AlertTriangle,
  ArrowUp,
  AtSign,
  Check,
  ChevronDown,
  Cpu,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  ListPlus,
  Loader2,
  Paperclip,
  RefreshCw,
  Sparkles,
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
  encodeBytesToBase64,
  sendChatMessageInput,
  stageClipboardImageInput,
  type ChatComposerAttachment,
  type ChatComposerConfiguration,
  type ChatComposerContext,
  type SendChatMessageResult,
} from '../../domain/chatComposer';
import {
  applyComposerAutocompleteReplacement,
  detectComposerAutocompleteTrigger,
  filterComposerSlashCommands,
  insertAtSignAtCaret,
  isImageAttachmentCandidate,
  mergePromptHistory,
  rankWorkspaceFileMentions,
  type ComposerSlashCommandItem,
} from '../../domain/composerQuickMentions';
import type { ChatComposerController } from './ChatComposerController';
import type { ChatTurnQueueController } from '../chat-queue/ChatTurnQueueController';
import type { ChatTurnQueueEnqueueResult, ChatTurnQueueSnapshot } from '../../domain/chatTurnQueue';
import { ChatTurnQueuePanel } from '../chat-queue/ChatTurnQueuePanel';
import { chatContextStateIsCompacting, type ChatContextScopeState } from '../../domain/chatContext';
import { ChatContextBudget } from '../chat-context/ChatContextBudget';
import { useI18n } from '../../i18n';
import {
  COMPOSER_TASK_MODES,
  resolveComposerTaskModeId,
  taskConstraintForComposerMode,
  type ComposerTaskModeId,
} from './composerTaskModePresentation';

export interface ChatComposerControllersProps {
  composer: ChatComposerController;
  queue?: ChatTurnQueueController;
}

export interface ChatComposerScopeProps {
  workspacePath: string | null;
  conversationId: string | null;
  draft: string;
  rightCollapsed: boolean;
  configurationVersion?: number;
  focusVersion?: number;
  recentUserPrompts?: readonly string[];
}

export interface ChatComposerRuntimeProps {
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
}

export interface ChatComposerActionsProps {
  onDraftChange: (value: string) => void;
  onSent: (result: SendChatMessageResult) => void;
  onQueued?: (result: ChatTurnQueueEnqueueResult) => void;
  onStopResponse?: () => void;
  onRemoveQueued?: (queueItemId: string) => void;
  onResumeQueue?: () => void;
  onCompactContext?: () => void;
  onConfigureModels?: () => void;
  onUsableModelsChange?: (hasUsableModel: boolean) => void;
  onPendingSubmit?: (content: string, context: ChatComposerContext) => Promise<SendChatMessageResult | null>;
  onResetCliSession?: () => Promise<boolean | void> | void;
}

export interface ChatComposerProps {
  controllers: ChatComposerControllersProps;
  scope: ChatComposerScopeProps;
  runtime: ChatComposerRuntimeProps;
  actions: ChatComposerActionsProps;
}

type ComposerMenu = 'model' | 'workingDirectory' | 'attachment' | null;

export function ChatComposer({
  controllers,
  scope,
  runtime,
  actions,
}: ChatComposerProps) {
  const { composer: controller, queue: queueController } = controllers;
  const {
    workspacePath,
    conversationId,
    draft,
    rightCollapsed,
    configurationVersion = 0,
    focusVersion = 0,
    recentUserPrompts = EMPTY_PROMPTS,
  } = scope;
  const {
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
  } = runtime;
  const {
    onDraftChange,
    onSent,
    onQueued,
    onStopResponse,
    onRemoveQueued,
    onResumeQueue,
    onCompactContext,
    onConfigureModels,
    onUsableModelsChange,
    onPendingSubmit,
    onResetCliSession,
  } = actions;

  const { t } = useI18n();
  const [configuration, setConfiguration] = useState<ChatComposerConfiguration | null>(null);
  const [context, setContext] = useState<ChatComposerContext | null>(null);
  const [configurationLoading, setConfigurationLoading] = useState(false);
  const [configurationError, setConfigurationError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [contextError, setContextError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [stagingPasteCount, setStagingPasteCount] = useState(0);
  const [openMenu, setOpenMenu] = useState<ComposerMenu>(null);
  const [noModelDialogOpen, setNoModelDialogOpen] = useState(false);
  const [cliResetNotice, setCliResetNotice] = useState(false);
  const [localSentVersion, setLocalSentVersion] = useState(0);
  const [recallIndex, setRecallIndex] = useState<number | null>(null);
  const localSentByScopeRef = useRef(new Map<string, string[]>());
  const contextByScopeRef = useRef(new Map<string, ChatComposerContext>());
  const defaultModelByScopeRef = useRef(new Map<string, string | null>());
  const defaultWorkingDirectoryByScopeRef = useRef(new Map<string, string | null>());
  const activeScopeKeyRef = useRef<string | null>(null);
  const configurationVersionRef = useRef(configurationVersion);
  const loadRequestRef = useRef(0);
  const sendRequestRef = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const focusVersionRef = useRef(focusVersion);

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
      const previousDefaultModelId = defaultModelByScopeRef.current.get(targetScopeKey);
      const previousDefaultWorkingDirectory = defaultWorkingDirectoryByScopeRef.current.get(targetScopeKey);
      const nextContext = reconcileContext(
        contextByScopeRef.current.get(targetScopeKey),
        loaded,
        previousDefaultModelId,
        previousDefaultWorkingDirectory,
      );
      defaultModelByScopeRef.current.set(targetScopeKey, loaded.defaultContext.modelId);
      defaultWorkingDirectoryByScopeRef.current.set(targetScopeKey, loaded.defaultContext.workingDirectory);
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
    setStagingPasteCount(0);
    setOpenMenu(null);
    setCliResetNotice(false);
    setRecallIndex(null);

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
    if (!cliResetNotice) return undefined;
    const timer = window.setTimeout(() => setCliResetNotice(false), 2400);
    return () => window.clearTimeout(timer);
  }, [cliResetNotice]);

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

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 60), 192)}px`;
  }, [draft]);

  const selectedModel = useMemo(
    () => configuration?.models.find((option) => option.id === context?.modelId) ?? null,
    [configuration, context?.modelId],
  );
  const hasUsableModel = useMemo(
    () => configuration?.models.some((option) => option.credentialReady) ?? false,
    [configuration],
  );

  useEffect(() => {
    if (!configuration || configurationLoading) return;
    onUsableModelsChange?.(hasUsableModel);
  }, [configuration, configurationLoading, hasUsableModel, onUsableModelsChange]);

  const activeTaskModeId = resolveComposerTaskModeId(context?.taskConstraint);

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

  const selectTaskMode = useCallback((modeId: ComposerTaskModeId) => {
    if (!context) return;
    const nextConstraint = taskConstraintForComposerMode(modeId);
    const { taskConstraint: _prev, ...rest } = context;
    updateContext(nextConstraint ? { ...rest, taskConstraint: nextConstraint } : rest);
    setOpenMenu(null);
  }, [context, updateContext]);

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
  const canSend = !editingDisabled && !sending && stagingPasteCount === 0 && draft.trim().length > 0 && !contentLengthError;

  const promptHistory = useMemo(
    () => mergePromptHistory(
      recentUserPrompts,
      currentScopeKey ? localSentByScopeRef.current.get(currentScopeKey) ?? EMPTY_PROMPTS : EMPTY_PROMPTS,
    ),
    [currentScopeKey, localSentVersion, recentUserPrompts],
  );

  const recordSentPrompt = useCallback((targetScopeKey: string, text: string) => {
    const trimmed = text.trim();
    if (!trimmed || trimmed.toLowerCase() === '/clear') return;
    const prev = localSentByScopeRef.current.get(targetScopeKey) ?? [];
    if (prev[prev.length - 1] !== trimmed) {
      localSentByScopeRef.current.set(targetScopeKey, [...prev.slice(-49), trimmed]);
    }
    setRecallIndex(null);
    setLocalSentVersion((v) => v + 1);
  }, []);

  const executeResetCliSession = useCallback(async () => {
    if (!onResetCliSession) return;
    try {
      await onResetCliSession();
      setCliResetNotice(true);
    } catch {
      setSendError(t('chat.composer.feedback.sendError'));
    }
  }, [onResetCliSession, t]);

  const submit = useCallback(async () => {
    if (!canSend || !workspacePath || !currentScopeKey || !context) {
      return;
    }
    if (draft.trim().toLowerCase() === '/clear' && onResetCliSession) {
      onDraftChange('');
      setRecallIndex(null);
      setOpenMenu(null);
      setSendError(null);
      await executeResetCliSession();
      return;
    }
    if (!selectedModel?.credentialReady) {
      openNoModelDialog();
      return;
    }
    const request = ++sendRequestRef.current;
    const submittedScopeKey = currentScopeKey;
    const submittedDraft = draft;
    setSending(true);
    setSendError(null);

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
        recordSentPrompt(promotedScopeKey, submittedDraft);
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
      recordSentPrompt(submittedScopeKey, submittedDraft);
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
  }, [canSend, context, controller, conversationId, currentScopeKey, draft, executeResetCliSession, onDraftChange, onPendingSubmit, onQueued, onResetCliSession, onSent, openNoModelDialog, queueController, queueMode, recordSentPrompt, selectedModel, t, workspacePath]);

  const [caretIndex, setCaretIndex] = useState(0);
  const [dismissedTriggerKey, setDismissedTriggerKey] = useState<string | null>(null);
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(0);

  const rawTrigger = useMemo(
    () => (editingDisabled || sending ? null : detectComposerAutocompleteTrigger(draft, caretIndex)),
    [caretIndex, draft, editingDisabled, sending],
  );
  const activeTrigger =
    rawTrigger && rawTrigger.triggerKey !== dismissedTriggerKey ? rawTrigger : null;

  const fileSuggestions = useMemo(
    () =>
      activeTrigger?.kind === 'file'
        ? rankWorkspaceFileMentions(configuration?.attachmentCandidates ?? [], activeTrigger.query, 8)
        : [],
    [activeTrigger, configuration?.attachmentCandidates],
  );
  const slashSuggestions = useMemo(
    () =>
      activeTrigger?.kind === 'slash'
        ? filterComposerSlashCommands(activeTrigger.query)
        : [],
    [activeTrigger],
  );

  const suggestionCount =
    activeTrigger?.kind === 'file'
      ? fileSuggestions.length
      : activeTrigger?.kind === 'slash'
        ? slashSuggestions.length
        : 0;
  const clampedSuggestionIndex =
    suggestionCount > 0 ? Math.min(activeSuggestionIndex, suggestionCount - 1) : 0;

  useEffect(() => {
    setActiveSuggestionIndex(0);
  }, [activeTrigger?.triggerKey]);

  const applyCaretAndFocus = useCallback((nextCaret: number) => {
    setCaretIndex(nextCaret);
    const el = textareaRef.current;
    if (el) {
      el.focus();
      try {
        el.setSelectionRange(nextCaret, nextCaret);
      } catch {
        // Ignore selection errors on detached inputs in headless tests.
      }
    }
  }, []);

  const applyFileMention = useCallback((candidate: ChatComposerAttachment) => {
    if (!activeTrigger) return;
    const { nextDraft, nextCaret } = applyComposerAutocompleteReplacement(
      draft,
      activeTrigger,
      `@${candidate.name}`,
    );
    onDraftChange(nextDraft);
    setDismissedTriggerKey(null);
    setSendError(null);
    requestAnimationFrame(() => applyCaretAndFocus(nextCaret));
  }, [activeTrigger, applyCaretAndFocus, draft, onDraftChange]);

  const applySlashCommand = useCallback((item: ComposerSlashCommandItem) => {
    if (!activeTrigger) return;
    if (item.actionKind === 'resetCliSession') {
      const { nextDraft } = applyComposerAutocompleteReplacement(draft, activeTrigger, '');
      onDraftChange(nextDraft.trim());
      setDismissedTriggerKey(null);
      setRecallIndex(null);
      setSendError(null);
      requestAnimationFrame(() => applyCaretAndFocus(0));
      void executeResetCliSession();
      return;
    }
    if (item.taskModeHint) {
      selectTaskMode(item.taskModeHint);
    }
    if (!item.templateKey) {
      return;
    }
    const { nextDraft, nextCaret } = applyComposerAutocompleteReplacement(
      draft,
      activeTrigger,
      t(item.templateKey),
    );
    onDraftChange(nextDraft);
    setDismissedTriggerKey(null);
    setSendError(null);
    requestAnimationFrame(() => applyCaretAndFocus(nextCaret));
  }, [activeTrigger, applyCaretAndFocus, draft, executeResetCliSession, onDraftChange, selectTaskMode, t]);

  const handleInsertAtMention = useCallback(() => {
    if (editingDisabled || sending) return;
    setOpenMenu(null);
    const currentCaret = textareaRef.current?.selectionStart ?? draft.length;
    const { nextDraft, nextCaret } = insertAtSignAtCaret(draft, currentCaret);
    onDraftChange(nextDraft);
    setDismissedTriggerKey(null);
    setCaretIndex(nextCaret);
    requestAnimationFrame(() => applyCaretAndFocus(nextCaret));
  }, [applyCaretAndFocus, draft, editingDisabled, onDraftChange, sending]);

  const handleKeyDown = useCallback((event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (activeTrigger) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setDismissedTriggerKey(activeTrigger.triggerKey);
        return;
      }
      if (suggestionCount > 0) {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          setActiveSuggestionIndex((idx) => (idx + 1) % suggestionCount);
          return;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          setActiveSuggestionIndex((idx) => (idx - 1 + suggestionCount) % suggestionCount);
          return;
        }
        if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
          event.preventDefault();
          if (activeTrigger.kind === 'file') {
            applyFileMention(fileSuggestions[clampedSuggestionIndex]);
          } else {
            applySlashCommand(slashSuggestions[clampedSuggestionIndex]);
          }
          return;
        }
      }
    }
    if (!editingDisabled && !sending) {
      if (
        event.key === 'ArrowUp' &&
        promptHistory.length > 0 &&
        (draft.length === 0 || (recallIndex !== null && draft === promptHistory[recallIndex]))
      ) {
        event.preventDefault();
        const nextIdx = recallIndex === null ? promptHistory.length - 1 : Math.max(0, recallIndex - 1);
        const recalled = promptHistory[nextIdx];
        setRecallIndex(nextIdx);
        onDraftChange(recalled);
        requestAnimationFrame(() => applyCaretAndFocus(recalled.length));
        return;
      }
      if (
        event.key === 'ArrowDown' &&
        recallIndex !== null &&
        draft === promptHistory[recallIndex]
      ) {
        event.preventDefault();
        if (recallIndex + 1 < promptHistory.length) {
          const nextIdx = recallIndex + 1;
          const recalled = promptHistory[nextIdx];
          setRecallIndex(nextIdx);
          onDraftChange(recalled);
          requestAnimationFrame(() => applyCaretAndFocus(recalled.length));
        } else {
          setRecallIndex(null);
          onDraftChange('');
          requestAnimationFrame(() => applyCaretAndFocus(0));
        }
        return;
      }
    }
    if (event.key !== 'Enter' || event.shiftKey) {
      return;
    }
    event.preventDefault();
    void submit();
  }, [
    activeTrigger,
    applyCaretAndFocus,
    applyFileMention,
    applySlashCommand,
    clampedSuggestionIndex,
    draft,
    editingDisabled,
    fileSuggestions,
    onDraftChange,
    promptHistory,
    recallIndex,
    sending,
    slashSuggestions,
    submit,
    suggestionCount,
  ]);

  const handlePaste = useCallback(async (event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    if (editingDisabled || sending || !workspacePath || !context || !controller.canStageClipboardImage) {
      return;
    }
    const clipboard = event.clipboardData;
    if (!clipboard) return;
    const imageFiles: File[] = [];
    if (clipboard.items && clipboard.items.length > 0) {
      for (const item of Array.from(clipboard.items)) {
        if (item.kind === 'file' && item.type.toLowerCase().startsWith('image/')) {
          const file = item.getAsFile();
          if (file) imageFiles.push(file);
        }
      }
    } else if (clipboard.files && clipboard.files.length > 0) {
      for (const file of Array.from(clipboard.files)) {
        if (file.type.toLowerCase().startsWith('image/')) {
          imageFiles.push(file);
        }
      }
    }
    if (imageFiles.length === 0) {
      return;
    }
    event.preventDefault();

    if (context.attachments.length + imageFiles.length > MAX_COMPOSER_ATTACHMENTS) {
      setContextError(t('chat.composer.maxAttachments', { count: MAX_COMPOSER_ATTACHMENTS }));
      return;
    }
    const currentBytes = context.attachments.reduce((sum, att) => sum + att.sizeBytes, 0);
    const incomingBytes = imageFiles.reduce((sum, file) => sum + file.size, 0);
    if (currentBytes + incomingBytes > MAX_COMPOSER_ATTACHMENT_BYTES) {
      setContextError(t('chat.composer.maxAttachmentSize'));
      return;
    }

    const pastedScopeKey = currentScopeKey;
    setStagingPasteCount((count) => count + imageFiles.length);
    try {
      const newlyStaged: ChatComposerAttachment[] = [];
      for (const file of imageFiles) {
        const buffer = await readBlobArrayBuffer(file);
        const base64 = encodeBytesToBase64(new Uint8Array(buffer));
        const staged = await controller.stageClipboardImage(
          stageClipboardImageInput(
            workspacePath,
            file.type || 'image/png',
            base64,
            file.name || undefined,
          ),
        );
        if (staged) {
          newlyStaged.push(staged);
        }
      }
      if (!pastedScopeKey || activeScopeKeyRef.current !== pastedScopeKey || newlyStaged.length === 0) {
        return;
      }
      const latestContext = contextByScopeRef.current.get(pastedScopeKey);
      if (!latestContext) return;
      const deduped = newlyStaged.filter(
        (att) => !latestContext.attachments.some((existing) => existing.id === att.id),
      );
      if (latestContext.attachments.length + deduped.length > MAX_COMPOSER_ATTACHMENTS) {
        setContextError(t('chat.composer.maxAttachments', { count: MAX_COMPOSER_ATTACHMENTS }));
        return;
      }
      updateContext({
        ...latestContext,
        attachments: latestContext.attachments.concat(deduped),
      });
    } catch {
      if (pastedScopeKey && activeScopeKeyRef.current === pastedScopeKey) {
        setContextError(t('chat.composer.feedback.pasteImageError'));
      }
    } finally {
      setStagingPasteCount((count) => Math.max(0, count - imageFiles.length));
    }
  }, [context, controller, currentScopeKey, editingDisabled, sending, t, updateContext, workspacePath]);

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
        'pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col items-center gap-2 bg-gradient-to-t from-surface via-surface/95 to-transparent px-5 pb-4 pt-6',
        rightCollapsed ? '' : 'xl:pr-8',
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
        className="pointer-events-auto relative w-full max-w-[800px] rounded-2xl border border-line-200 bg-surface shadow-card transition-all focus-within:border-blue-300 focus-within:shadow-md"
        aria-label={t('chat.composer.editorAria')}
      >
        {openMenu === null && activeTrigger?.kind === 'file' ? (
          <ComposerMenuPanel label={t('chat.composer.mentionMenuAria')} className="bottom-[calc(100%+8px)] left-3 w-80 max-h-64 overflow-y-auto">
            {fileSuggestions.length === 0 ? (
              <p className="px-2.5 py-2.5 text-[11px] text-ink-muted-400">{t('chat.composer.mentionEmpty')}</p>
            ) : fileSuggestions.map((candidate, index) => {
              const highlighted = index === clampedSuggestionIndex;
              const isImage = isImageAttachmentCandidate(candidate);
              return (
                <button
                  key={candidate.id}
                  type="button"
                  role="menuitem"
                  onMouseEnter={() => setActiveSuggestionIndex(index)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => applyFileMention(candidate)}
                  className={[
                    'flex w-full min-w-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition',
                    highlighted ? 'bg-surface-raised text-ink-900' : 'text-ink-800 hover:bg-surface-raised',
                  ].join(' ')}
                >
                  {isImage ? (
                    <ImageIcon size={13} className="shrink-0 text-sky-600" />
                  ) : (
                    <FileText size={13} className="shrink-0 text-ink-muted-400" />
                  )}
                  <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] font-medium">
                    {candidate.name}
                  </span>
                  <span className="shrink-0 text-[10px] text-ink-muted-400">
                    {formatBytes(candidate.sizeBytes)}
                  </span>
                </button>
              );
            })}
          </ComposerMenuPanel>
        ) : null}

        {openMenu === null && activeTrigger?.kind === 'slash' && slashSuggestions.length > 0 ? (
          <ComposerMenuPanel label={t('chat.composer.slashMenuAria')} className="bottom-[calc(100%+8px)] left-3 w-80 max-h-64 overflow-y-auto">
            {slashSuggestions.map((item, index) => {
              const highlighted = index === clampedSuggestionIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  onMouseEnter={() => setActiveSuggestionIndex(index)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => applySlashCommand(item)}
                  className={[
                    'flex w-full min-w-0 items-start gap-2 rounded-lg px-2.5 py-2 text-left transition',
                    highlighted ? 'bg-surface-raised text-ink-900' : 'text-ink-800 hover:bg-surface-raised',
                  ].join(' ')}
                >
                  <Sparkles size={13} className="mt-0.5 shrink-0 text-sky-600" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="font-mono text-[11.5px] font-semibold text-sky-700">{item.command}</span>
                      <span className="truncate text-[11.5px] font-medium text-ink-800">{t(item.labelKey)}</span>
                    </span>
                    <span className="block truncate text-[10.5px] text-ink-muted-400">{t(item.descriptionKey)}</span>
                  </span>
                </button>
              );
            })}
          </ComposerMenuPanel>
        ) : null}

        {openMenu === 'model' && configuration ? (
          <ComposerMenuPanel label={t('chat.composer.modelOptionsAria')} className="bottom-[calc(100%+8px)] left-12">
            {configuration.models.map((option) => (
              <button
                key={option.id}
                role="menuitem"
                className={[
                  'flex w-full min-w-0 items-start gap-2 rounded-lg px-2.5 py-2 text-left',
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
                    'block truncate text-[12px] font-medium',
                    option.credentialReady ? 'text-ink-800' : 'text-ink-muted-400',
                  ].join(' ')}>{option.label}</span>
                  <span className="block truncate text-[10.5px] text-ink-muted-400">
                    {option.credentialReady ? option.description : t('chat.composer.modelCredentialMissing')}
                  </span>
                </span>
                {option.id === context?.modelId ? <Check size={13} className="mt-0.5 shrink-0 text-blue-600" /> : null}
              </button>
            ))}
          </ComposerMenuPanel>
        ) : null}

        {openMenu === 'attachment' && configuration ? (
          <ComposerMenuPanel label={t('chat.composer.attachmentOptionsAria')} className="bottom-[calc(100%+8px)] left-3 max-h-64 overflow-y-auto">
            {configuration.attachmentCandidates.length === 0 ? (
              <p className="px-2.5 py-3 text-[11px] text-ink-muted-400">{t('chat.composer.noAttachments')}</p>
            ) : configuration.attachmentCandidates.map((candidate) => {
              const selected = context?.attachments.some((attachment) => attachment.id === candidate.id) ?? false;
              const isImage = isImageAttachmentCandidate(candidate);
              return (
                <button
                  key={candidate.id}
                  role="menuitem"
                  className="flex w-full min-w-0 items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-surface-raised"
                  onClick={() => addAttachment(candidate)}
                  aria-label={t('chat.composer.addAttachmentAria', { name: candidate.name })}
                  title={candidate.path}
                >
                  {isImage ? (
                    <ImageIcon size={13} className="shrink-0 text-sky-600" />
                  ) : (
                    <FileText size={13} className="shrink-0 text-ink-muted-400" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[11.5px] font-medium text-ink-800">{candidate.name}</span>
                    <span className="block truncate text-[10px] text-ink-muted-400">{formatBytes(candidate.sizeBytes)}</span>
                  </span>
                  {selected ? <Check size={13} className="shrink-0 text-blue-600" /> : null}
                </button>
              );
            })}
          </ComposerMenuPanel>
        ) : null}

        {openMenu === 'workingDirectory' && configuration ? (
          <ComposerMenuPanel label={t('chat.composer.workingDirectoryOptionsAria')} className="bottom-[calc(100%+8px)] left-24">
            {configuration.workingDirectories.map((directory) => (
              <button
                key={directory.path}
                role="menuitem"
                className="flex w-full min-w-0 items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-surface-raised"
                onClick={() => {
                  if (context) updateContext({ ...context, workingDirectory: directory.path });
                  setOpenMenu(null);
                }}
                title={directory.path}
              >
                <FolderOpen size={13} className="shrink-0 text-ink-muted-400" />
                <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium text-ink-800">{directory.label}</span>
                {directory.path === context?.workingDirectory ? <Check size={13} className="shrink-0 text-blue-600" /> : null}
              </button>
            ))}
          </ComposerMenuPanel>
        ) : null}

        <textarea
          ref={textareaRef}
          rows={2}
          className="min-h-[60px] max-h-[192px] w-full resize-none rounded-t-2xl border-0 bg-transparent px-4 pt-3.5 pb-1.5 text-[13.5px] leading-5 text-ink-900 outline-none placeholder:text-ink-muted-400 disabled:cursor-not-allowed disabled:opacity-60"
          placeholder={placeholder}
          value={draft}
          onChange={(event) => {
            onDraftChange(event.target.value);
            setCaretIndex(event.target.selectionStart ?? event.target.value.length);
            setDismissedTriggerKey(null);
            setRecallIndex(null);
            setSendError(null);
          }}
          onClick={(event) => {
            setCaretIndex(event.currentTarget.selectionStart ?? draft.length);
          }}
          onKeyUp={(event) => {
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End') {
              setCaretIndex(event.currentTarget.selectionStart ?? draft.length);
            }
          }}
          onKeyDown={handleKeyDown}
          onPaste={(event) => void handlePaste(event)}
          disabled={editingDisabled || sending}
          aria-label={t('chat.composer.message')}
        />

        {context && context.attachments.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 px-3.5 pb-1.5">
            {context.attachments.map((attachment) => (
              <span
                key={attachment.id}
                className="flex h-6 max-w-48 items-center gap-1 rounded-md border border-blue-200 bg-blue-50 pl-2 pr-1 text-[10.5px] text-blue-700"
                title={attachment.path}
              >
                {isImageAttachmentCandidate(attachment) ? (
                  <ImageIcon size={10} className="shrink-0" />
                ) : (
                  <Paperclip size={10} className="shrink-0" />
                )}
                <span className="truncate">{attachment.name}</span>
                <button
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded hover:bg-blue-100"
                  onClick={() => removeAttachment(attachment.id)}
                  aria-label={t('chat.composer.removeAttachmentAria', { name: attachment.name })}
                  disabled={sending}
                >
                  <X size={10} />
                </button>
              </span>
            ))}
          </div>
        ) : null}

        {cliResetNotice ? (
          <div
            role="status"
            className="mx-3.5 mb-1.5 flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700"
          >
            <Check size={12} className="shrink-0" />
            <span>{t('chat.composer.feedback.cliSessionReset')}</span>
          </div>
        ) : null}

        <div className="flex min-h-11 items-center justify-between gap-2 px-3 pb-2.5 pt-1">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none]">
            <button
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line-200 bg-surface-raised text-ink-muted-500 transition hover:bg-surface-muted hover:text-ink-900 disabled:cursor-not-allowed disabled:text-ink-faint"
              onClick={() => setOpenMenu((current) => current === 'attachment' ? null : 'attachment')}
              disabled={editingDisabled || sending}
              aria-label={t('chat.composer.addAttachment')}
              title={t('chat.composer.addAttachment')}
              aria-haspopup="menu"
              aria-expanded={openMenu === 'attachment'}
            >
              <Paperclip size={13} />
            </button>

            <button
              type="button"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line-200 bg-surface-raised text-ink-muted-500 transition hover:bg-surface-muted hover:text-ink-900 disabled:cursor-not-allowed disabled:text-ink-faint"
              onClick={handleInsertAtMention}
              disabled={editingDisabled || sending}
              aria-label={t('chat.composer.mentionFile')}
              title={t('chat.composer.mentionFile')}
            >
              <AtSign size={13} />
            </button>

            <div
              role="group"
              aria-label={t('chat.composer.taskMode.menuAria')}
              className="inline-flex shrink-0 items-center rounded-lg border border-line-200 bg-surface-raised p-0.5"
            >
              {COMPOSER_TASK_MODES.map((item) => {
                const selected = item.id === activeTaskModeId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={editingDisabled}
                    aria-pressed={selected}
                    title={t(item.descriptionKey)}
                    onClick={() => selectTaskMode(item.id)}
                    className={[
                      'h-6 rounded-[6px] px-2 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-50',
                      selected
                        ? 'bg-surface font-semibold text-ink-900 shadow-xs'
                        : 'text-ink-muted-500 hover:text-ink-900',
                    ].join(' ')}
                  >
                    {t(item.labelKey)}
                  </button>
                );
              })}
            </div>

            <button
              className={[
                'flex h-7 max-w-44 shrink-0 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:text-ink-faint',
                hasUsableModel
                  ? 'border-line-200/80 bg-surface-base text-ink-700 hover:bg-surface-raised'
                  : 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100/70',
              ].join(' ')}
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
              {hasUsableModel ? <Cpu size={11} className="shrink-0 text-ink-muted-500" /> : <AlertTriangle size={11} className="shrink-0 text-amber-600" />}
              <span className="truncate">{hasUsableModel ? selectedModel?.label ?? t('chat.composer.model') : t('chat.composer.noModel.label')}</span>
              <ChevronDown size={10} className="shrink-0 text-ink-muted-400" />
            </button>

            <button
              className="flex h-7 max-w-36 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] text-ink-muted-500 transition hover:bg-surface-raised hover:text-ink-700 disabled:cursor-not-allowed disabled:text-ink-faint"
              onClick={() => setOpenMenu((current) => current === 'workingDirectory' ? null : 'workingDirectory')}
              disabled={editingDisabled || !configuration?.workingDirectories.length}
              aria-label={t('chat.composer.selectWorkingDirectoryAria', {
                name: configuration?.workingDirectories.find((directory) => directory.path === context?.workingDirectory)?.label ?? context?.workingDirectory ?? '',
              })}
              aria-haspopup="menu"
              aria-expanded={openMenu === 'workingDirectory'}
              title={context?.workingDirectory}
            >
              <FolderOpen size={11} className="shrink-0" />
              <span className="truncate">{configuration?.workingDirectories.find((directory) => directory.path === context?.workingDirectory)?.label ?? t('chat.composer.workingDirectory')}</span>
              <ChevronDown size={10} className="shrink-0 opacity-70" />
            </button>

            {!runtimeAvailable ? (
              <span className="truncate pl-1 text-[10.5px] text-ink-muted-500" role="status">
                {t('chat.composer.unavailable')}
              </span>
            ) : configurationLoading ? (
              <span className="flex min-w-0 items-center gap-1 pl-1 text-[10.5px] text-ink-muted-400">
                <Loader2 size={11} className="shrink-0 animate-spin" />
                <span className="truncate">{t('chat.composer.loadingContext')}</span>
              </span>
            ) : configurationError ? (
              <button
                className="flex min-w-0 items-center gap-1 pl-1 text-[10.5px] font-medium text-rose-600 hover:text-rose-700"
                onClick={() => workspacePath && effectiveConversationId && currentScopeKey && void loadConfiguration(workspacePath, effectiveConversationId, currentScopeKey)}
                aria-label={t('chat.composer.retryLoadAria')}
              >
                <RefreshCw size={11} className="shrink-0" />
                <span className="truncate">{t('chat.composer.retryLoad')}</span>
              </button>
            ) : feedback ? (
              <span className="truncate pl-1 text-[10.5px] text-rose-600" role="alert" title={feedback}>{feedback}</span>
            ) : stagingPasteCount > 0 ? (
              <span className="flex min-w-0 items-center gap-1 pl-1 text-[10.5px] text-accent">
                <Loader2 size={11} className="shrink-0 animate-spin" />
                <span className="truncate">{t('chat.composer.pastingImage')}</span>
              </span>
            ) : contextActionPending || (contextState && chatContextStateIsCompacting(contextState)) ? (
              <span className="flex min-w-0 items-center gap-1 pl-1 text-[10.5px] text-violet-600">
                <Loader2 size={11} className="shrink-0 animate-spin" />
                <span className="truncate">{t('chat.composer.compacting')}</span>
              </span>
            ) : effectiveResponseActive ? (
              <span className="flex min-w-0 items-center gap-1 pl-1 text-[10.5px] text-blue-600">
                <Loader2 size={11} className="shrink-0 animate-spin" />
                <span className="truncate">{t('chat.composer.responding')}</span>
              </span>
            ) : !hasUsableModel && configuration ? (
              <button
                className="flex min-w-0 items-center gap-1 pl-1 text-[10.5px] font-medium text-amber-600 hover:text-amber-700"
                onClick={openNoModelDialog}
              >
                <span className="truncate">{t('chat.composer.noModel.hint')}</span>
              </button>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {runtimeAvailable ? (
              <ChatContextBudget
                state={contextState}
                actionPending={contextActionPending}
                actionDisabled={contextActionDisabled}
                onCompact={onCompactContext}
              />
            ) : null}

            {!effectiveResponseActive || queueMode ? (
              <button
                className={[
                  'flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition',
                  canSend
                    ? 'nona-sky-btn shadow-xs'
                    : 'cursor-not-allowed bg-surface-raised text-ink-muted-400',
                ].join(' ')}
                onClick={() => void submit()}
                disabled={!canSend}
                aria-label={queueMode ? t('chat.composer.enqueue') : t('chat.composer.send')}
              >
                {sending ? <Loader2 className="animate-spin" size={15} /> : queueMode ? <ListPlus size={15} /> : <ArrowUp size={16} strokeWidth={2.3} />}
              </button>
            ) : null}
            {effectiveResponseActive ? (
              <button
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-rose-500 text-white shadow-xs transition hover:bg-rose-600 disabled:cursor-not-allowed disabled:bg-rose-200"
                onClick={onStopResponse}
                disabled={!canStopResponse || responseStopping}
                aria-label={t('chat.composer.stop')}
                aria-busy={responseStopping}
              >
                {responseStopping ? <Loader2 className="animate-spin" size={15} /> : <Square size={12} fill="currentColor" />}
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
                className="nona-sky-btn flex h-8 items-center rounded-[8px] px-3.5 text-[12px] font-medium"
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
      className={`absolute z-30 w-[min(320px,calc(100%-24px))] rounded-xl border border-line-200 bg-surface p-1.5 shadow-[0_14px_36px_rgba(15,23,42,0.16)] ${className}`}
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
  previousDefaultModelId?: string | null,
  previousDefaultWorkingDirectory?: string | null,
): ChatComposerContext {
  if (!cached) {
    return cloneChatComposerContext(configuration.defaultContext);
  }
  const defaultCwdChangedWhileFollowingDefault =
    previousDefaultWorkingDirectory !== undefined
    && previousDefaultWorkingDirectory !== configuration.defaultContext.workingDirectory
    && cached.workingDirectory === previousDefaultWorkingDirectory;
  const workingDirectory = !defaultCwdChangedWhileFollowingDefault
    && configuration.workingDirectories.some((option) => option.path === cached.workingDirectory)
    ? cached.workingDirectory
    : configuration.defaultContext.workingDirectory;
  const defaultChangedWhileFollowingDefault =
    previousDefaultModelId !== undefined
    && previousDefaultModelId !== configuration.defaultContext.modelId
    && cached.modelId === previousDefaultModelId;
  const modelId = !defaultChangedWhileFollowingDefault
    && configuration.models.some((option) => option.id === cached.modelId)
    ? cached.modelId
    : configuration.defaultContext.modelId;
  const candidateById = new Map(configuration.attachmentCandidates.map((candidate) => [candidate.id, candidate]));
  const attachments: ChatComposerAttachment[] = [];
  let totalBytes = 0;
  for (const attachment of cached.attachments) {
    const candidate =
      candidateById.get(attachment.id) ??
      (attachment.id.startsWith('clipboard-') ? attachment : undefined);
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

function readBlobArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read clipboard image buffer'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read clipboard image'));
    reader.readAsArrayBuffer(blob);
  });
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

const EMPTY_PROMPTS: readonly string[] = [];

