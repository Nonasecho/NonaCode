import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  AlertTriangle,
  CircleOff,
  GitBranch,
  ListTodo,
  LoaderCircle,
  MessagesSquare,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ExecutionApplyPolicy,
  ExecutionIsolationMode,
  ExecutionPolicySnapshot,
  RestoreExecutionPolicyDefaultsInput,
  UpdateStageExecutionPolicyInput,
} from '../../domain/executionPolicy';
import type { ExecutionCoordinationTab } from './executionCoordinationPresentation';
import {
  EXECUTION_COORDINATION_TAB_OPTIONS,
  EXECUTION_COORDINATION_TAB_ORDER,
} from './executionCoordinationPresentation';
import {
  EXECUTION_APPLY_POLICY_OPTIONS,
  EXECUTION_ISOLATION_MODE_OPTIONS,
  MAX_ALLOWED_OUTPUT_PATH_LENGTH,
  MAX_ALLOWED_OUTPUT_PATHS,
  restoreExecutionPolicyDefaultsInput,
  updateStageExecutionPolicyInput,
  updateStageExecutionPolicyInputValidationError,
} from '../../domain/executionPolicy';
import type { MessageBusSnapshot, SendMessageInput } from '../../domain/messageBus';
import {
  MAX_MESSAGE_BUS_BODY_LENGTH,
  sendMessageInput,
  sendMessageInputValidationError,
} from '../../domain/messageBus';
import type { TodoMutationInput, TodoSnapshot, TodoStatus } from '../../domain/todo';
import {
  TODO_STATUS_OPTIONS,
  MAX_TODO_DESCRIPTION_LENGTH,
  MAX_TODO_TITLE_LENGTH,
  availableTodoStatusTransitions,
  createTodoMutationInput,
  removeTodoMutationInput,
  setTodoStatusMutationInput,
  todoMutationInputValidationError,
  todoStatusTone,
  updateTodoMutationInput,
} from '../../domain/todo';
import { formatI18nDateTime, useI18n, type Translate } from '../../i18n';

const MAX_ALLOWED_OUTPUT_PATH_TEXT_LENGTH = (
  MAX_ALLOWED_OUTPUT_PATHS * MAX_ALLOWED_OUTPUT_PATH_LENGTH
) + (MAX_ALLOWED_OUTPUT_PATHS - 1);

export interface ExecutionCoordinationViewState {
  workspacePath: string;
  policySnapshot: ExecutionPolicySnapshot | null;
  policyLoading: boolean;
  policyError: string | null;
  policyMutationPending: boolean;
  policyMutationError: string | null;
  policyRetryAvailable: boolean;
  messageSnapshot: MessageBusSnapshot | null;
  messageLoading: boolean;
  messageError: string | null;
  messageSendPending: boolean;
  messageSendError: string | null;
  todoSnapshot: TodoSnapshot | null;
  todoLoading: boolean;
  todoError: string | null;
  todoMutationPending: boolean;
  todoMutationError: string | null;
  todoRetryAvailable: boolean;
}

export interface ExecutionCoordinationViewActions {
  onRefreshAll: () => void;
  onRefreshPolicy: () => void;
  onUpdatePolicy: (input: UpdateStageExecutionPolicyInput) => Promise<boolean>;
  onRestorePolicyDefaults: (input: RestoreExecutionPolicyDefaultsInput) => Promise<boolean>;
  onRetryPolicy: () => void;
  onRefreshMessages: () => void;
  onSendMessage: (input: SendMessageInput) => Promise<boolean>;
  onRefreshTodos: () => void;
  onMutateTodo: (input: TodoMutationInput) => Promise<boolean>;
  onRetryTodo: () => void;
}

export interface ExecutionCoordinationViewProps {
  state: ExecutionCoordinationViewState;
  actions: ExecutionCoordinationViewActions;
}

export function ExecutionCoordinationView({ state, actions }: ExecutionCoordinationViewProps) {
  const {
    workspacePath,
    policySnapshot,
    policyLoading,
    policyError,
    policyMutationPending,
    policyMutationError,
    policyRetryAvailable,
    messageSnapshot,
    messageLoading,
    messageError,
    messageSendPending,
    messageSendError,
    todoSnapshot,
    todoLoading,
    todoError,
    todoMutationPending,
    todoMutationError,
    todoRetryAvailable,
  } = state;
  const {
    onRefreshAll,
    onRefreshPolicy,
    onUpdatePolicy,
    onRestorePolicyDefaults,
    onRetryPolicy,
    onRefreshMessages,
    onSendMessage,
    onRefreshTodos,
    onMutateTodo,
    onRetryTodo,
  } = actions;
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<ExecutionCoordinationTab>('policy');
  const busy = policyLoading
    || policyMutationPending
    || messageLoading
    || messageSendPending
    || todoLoading
    || todoMutationPending;

  useEffect(() => setActiveTab('policy'), [workspacePath]);

  return (
    <section
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-block-50"
      aria-label={t('components.coordination.aria')}
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-line-200 bg-surface px-5 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[15px] font-bold text-ink-900">{t('components.coordination.title')}</h1>
            <StatusChip tone="warning">{t('components.coordination.mock')}</StatusChip>
            <StatusChip>{t('components.coordination.sessionOnly')}</StatusChip>
            <StatusChip tone="muted">{t('components.coordination.disabled')}</StatusChip>
          </div>
          <p className="mt-0.5 break-all font-mono text-[11px] text-ink-muted-400">{t('components.coordination.workspace', { path: workspacePath })}</p>
          <p className="mt-0.5 text-[11px] text-ink-muted-500">{t('components.coordination.description')}</p>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label={t('components.coordination.refresh')}
          aria-busy={busy}
          title={t('components.coordination.refresh')}
          onClick={onRefreshAll}
          disabled={busy}
        >
          <RefreshCw size={17} className={busy ? 'animate-spin' : ''} />
        </button>
      </div>

      <ExecutionLocalTabs activeTab={activeTab} onChange={setActiveTab} />

      <div className="min-h-0 min-w-0 flex-1 overflow-hidden" hidden={activeTab !== 'policy'}>
        <PolicyPanel
          workspacePath={workspacePath}
          snapshot={policySnapshot}
          loading={policyLoading}
          error={policyError}
          mutationPending={policyMutationPending}
          mutationError={policyMutationError}
          retryAvailable={policyRetryAvailable}
          onRefresh={onRefreshPolicy}
          onUpdate={onUpdatePolicy}
          onRestore={onRestorePolicyDefaults}
          onRetry={onRetryPolicy}
        />
      </div>
      <div className="min-h-0 min-w-0 flex-1 overflow-hidden" hidden={activeTab !== 'messages'}>
        <MessagesPanel
          workspacePath={workspacePath}
          snapshot={messageSnapshot}
          loading={messageLoading}
          error={messageError}
          sendPending={messageSendPending}
          sendError={messageSendError}
          onRefresh={onRefreshMessages}
          onSend={onSendMessage}
        />
      </div>
      <div className="min-h-0 min-w-0 flex-1 overflow-hidden" hidden={activeTab !== 'todos'}>
        <TodoPanel
          workspacePath={workspacePath}
          snapshot={todoSnapshot}
          loading={todoLoading}
          error={todoError}
          mutationPending={todoMutationPending}
          mutationError={todoMutationError}
          retryAvailable={todoRetryAvailable}
          onRefresh={onRefreshTodos}
          onMutate={onMutateTodo}
          onRetry={onRetryTodo}
        />
      </div>
    </section>
  );
}

function ExecutionLocalTabs({
  activeTab,
  onChange,
}: {
  activeTab: ExecutionCoordinationTab;
  onChange: (tab: ExecutionCoordinationTab) => void;
}) {
  const { t } = useI18n();
  const tabListRef = useRef<HTMLDivElement>(null);

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, tab: ExecutionCoordinationTab) {
    let next: ExecutionCoordinationTab | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const index = EXECUTION_COORDINATION_TAB_ORDER.indexOf(tab);
      const offset = event.key === 'ArrowRight' ? 1 : -1;
      next = EXECUTION_COORDINATION_TAB_ORDER[
        (index + offset + EXECUTION_COORDINATION_TAB_ORDER.length)
        % EXECUTION_COORDINATION_TAB_ORDER.length
      ];
    } else if (event.key === 'Home') next = 'policy';
    else if (event.key === 'End') next = 'todos';
    if (!next) return;
    event.preventDefault();
    onChange(next);
    tabListRef.current
      ?.querySelector<HTMLButtonElement>(`#execution-tab-${next}`)
      ?.focus();
  }

  return (
    <div className="flex h-11 shrink-0 items-center border-b border-line-200 bg-surface px-6">
      <div ref={tabListRef} className="flex items-center gap-1" role="tablist" aria-label={t('components.coordination.views')}>
        {EXECUTION_COORDINATION_TAB_OPTIONS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`execution-tab-${tab.id}`}
            aria-selected={activeTab === tab.id}
            aria-controls={`execution-panel-${tab.id}`}
            tabIndex={activeTab === tab.id ? 0 : -1}
            className={[
              'inline-flex h-8 items-center gap-1.5 rounded-[6px] px-3 text-[11px] font-semibold outline-none transition focus-visible:ring-2 focus-visible:ring-sky-300',
              activeTab === tab.id ? 'bg-accent text-white' : 'text-ink-muted-500 hover:bg-surface-raised hover:text-ink-800',
            ].join(' ')}
            onClick={() => onChange(tab.id)}
            onKeyDown={(event) => handleKeyDown(event, tab.id)}
          >
            {tab.id === 'policy' ? <ShieldCheck size={14} /> : null}
            {tab.id === 'messages' ? <MessagesSquare size={14} /> : null}
            {tab.id === 'todos' ? <ListTodo size={14} /> : null}
            {coordinationTabLabel(tab.id, t)}
          </button>
        ))}
      </div>
    </div>
  );
}

function PolicyPanel({
  workspacePath,
  snapshot,
  loading,
  error,
  mutationPending,
  mutationError,
  retryAvailable,
  onRefresh,
  onUpdate,
  onRestore,
  onRetry,
}: {
  workspacePath: string;
  snapshot: ExecutionPolicySnapshot | null;
  loading: boolean;
  error: string | null;
  mutationPending: boolean;
  mutationError: string | null;
  retryAvailable: boolean;
  onRefresh: () => void;
  onUpdate: (input: UpdateStageExecutionPolicyInput) => Promise<boolean>;
  onRestore: (input: RestoreExecutionPolicyDefaultsInput) => Promise<boolean>;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  const [selectedStageId, setSelectedStageId] = useState<string | null>(null);
  const [mode, setMode] = useState<ExecutionIsolationMode>('readonly');
  const [applyPolicy, setApplyPolicy] = useState<ExecutionApplyPolicy>('none');
  const [pathText, setPathText] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const selectedStage = useMemo(() => (
    snapshot?.stages.find((stage) => stage.stageId === selectedStageId)
      ?? snapshot?.stages[0]
      ?? null
  ), [selectedStageId, snapshot]);

  useEffect(() => {
    setSelectedStageId(null);
    setFormError(null);
    setConfirmRestore(false);
  }, [workspacePath]);
  useEffect(() => {
    if (!selectedStage) {
      setSelectedStageId(null);
      return;
    }
    setSelectedStageId(selectedStage.stageId);
    setMode(selectedStage.mode);
    setApplyPolicy(selectedStage.applyPolicy);
    setPathText(selectedStage.allowedOutputPaths.join('\n'));
    setFormError(null);
  }, [selectedStage]);

  const busy = loading || mutationPending;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot || !selectedStage) return;
    const input = updateStageExecutionPolicyInput(
      snapshot,
      selectedStage.stageId,
      mode,
      applyPolicy,
      pathText,
    );
    const validationError = updateStageExecutionPolicyInputValidationError(input);
    setFormError(validationError ? localizedPolicyValidationError(validationError, t) : null);
    if (!validationError) await onUpdate(input);
  }

  async function handleRestore() {
    if (!snapshot) return;
    if (!confirmRestore) {
      setConfirmRestore(true);
      return;
    }
    if (await onRestore(restoreExecutionPolicyDefaultsInput(snapshot))) setConfirmRestore(false);
  }

  function selectMode(nextMode: ExecutionIsolationMode) {
    setMode(nextMode);
    setFormError(null);
    if (nextMode === 'readonly') {
      setApplyPolicy('none');
      setPathText('');
    }
  }

  function selectApplyPolicy(nextPolicy: ExecutionApplyPolicy) {
    setApplyPolicy(nextPolicy);
    setFormError(null);
    if (nextPolicy === 'none') setPathText('');
  }

  return (
    <div
      id="execution-panel-policy"
      role="tabpanel"
      aria-labelledby="execution-tab-policy"
      className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && confirmRestore && !busy) {
          setConfirmRestore(false);
          event.preventDefault();
        }
      }}
    >
      <PanelToolbar
        title={t('components.coordination.policy.title')}
        detail={snapshot ? t('components.coordination.policy.revision', {
          policyRevision: snapshot.revision,
          stageRevision: snapshot.stageWorkflowRevision,
        }) : null}
      >
        <button
          type="button"
          className={[
            'settings-secondary-button',
            confirmRestore ? 'border-rose-300 bg-rose-50 text-rose-700' : '',
          ].join(' ')}
          onClick={handleRestore}
          disabled={busy || !snapshot}
        >
          <RotateCcw size={14} />{t(confirmRestore
            ? 'components.coordination.policy.confirmRestore'
            : 'components.coordination.policy.restore')}
        </button>
        {confirmRestore ? (
          <button type="button" className="icon-button" aria-label={t('components.coordination.policy.cancelRestore')} title={t('components.coordination.common.cancel')} onClick={() => setConfirmRestore(false)} disabled={busy}><X size={15} /></button>
        ) : null}
        <RefreshButton label={t('components.coordination.policy.refresh')} loading={loading} disabled={busy} onClick={onRefresh} />
      </PanelToolbar>
      {error ? <ErrorBanner message={error} actionLabel={t('components.coordination.common.retry')} onAction={onRefresh} disabled={loading} /> : null}
      {mutationError ? <ErrorBanner message={mutationError} actionLabel={retryAvailable ? t('components.coordination.policy.retryRestore') : null} onAction={retryAvailable ? onRetry : undefined} disabled={busy} /> : null}
      {loading && !snapshot ? <LoadingState label={t('components.coordination.policy.loading')} /> : null}
      {!loading && !snapshot && !error ? <UnavailableState label={t('components.coordination.policy.unavailable')} onRefresh={onRefresh} /> : null}
      {snapshot ? (
        <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden px-5 pb-5 pt-4">
          <aside className="w-[220px] shrink-0 overflow-y-auto rounded-l-[8px] border border-r-0 border-line-200 bg-surface xl:w-[260px]" aria-label={t('components.coordination.policy.listAria')}>
            {snapshot.stages.length === 0 ? (
              <EmptyInline icon={<CircleOff size={22} />} label={t('components.coordination.policy.empty')} />
            ) : snapshot.stages.map((stage) => (
              <button
                key={stage.stageId}
                type="button"
                className={[
                  'block w-full min-w-0 border-b border-line-100 px-4 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-300',
                  stage.stageId === selectedStage?.stageId ? 'bg-sky-50' : 'hover:bg-surface-base',
                ].join(' ')}
                aria-pressed={stage.stageId === selectedStage?.stageId}
                onClick={() => setSelectedStageId(stage.stageId)}
                disabled={busy}
              >
                <span className="block break-all text-[12px] font-semibold text-ink-800">{stage.stageLabel}</span>
                <span className="mt-1 block break-all font-mono text-[9px] text-ink-muted-400">{stage.stageId}</span>
                <span className="mt-2 flex flex-wrap gap-1">
                  <StatusChip tone={stage.mode === 'worktree' ? 'warning' : 'muted'}>{executionIsolationModeLabel(stage.mode, t)}</StatusChip>
                  <StatusChip>{executionApplyPolicyLabel(stage.applyPolicy, t)}</StatusChip>
                  {!stage.stageEnabled ? <StatusChip tone="muted">{t('components.coordination.policy.stageDisabled')}</StatusChip> : null}
                </span>
              </button>
            ))}
          </aside>
          <div className="min-w-0 flex-1 overflow-y-auto rounded-r-[8px] border border-line-200 bg-surface">
            {selectedStage ? (
              <form className="mx-auto max-w-[760px] space-y-5 p-6" aria-label={t('components.coordination.policy.formAria')} onSubmit={handleSubmit}>
                <div className="flex min-w-0 items-start gap-3 border-b border-line-100 pb-5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-sky-50 text-sky-700"><GitBranch size={17} /></span>
                  <div className="min-w-0"><h2 className="break-all text-[14px] font-semibold text-ink-900">{selectedStage.stageLabel}</h2><p className="mt-1 break-all font-mono text-[10px] text-ink-muted-400">{selectedStage.stageId}</p></div>
                </div>
                <Field label={t('components.coordination.policy.isolation')} labelId="execution-policy-mode-label">
                  <div
                    className="grid grid-cols-2 gap-2"
                    role="group"
                    aria-labelledby="execution-policy-mode-label"
                    aria-invalid={formError !== null}
                    aria-describedby={formError ? 'execution-policy-form-error' : undefined}
                  >
                    {EXECUTION_ISOLATION_MODE_OPTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={mode === option.value}
                        className={segmentClass(mode === option.value)}
                        onClick={() => selectMode(option.value)}
                        disabled={busy}
                      >
                        {executionIsolationModeLabel(option.value, t)}
                      </button>
                    ))}
                  </div>
                </Field>
                <Field label={t('components.coordination.policy.apply')} htmlFor="execution-policy-apply-policy">
                  <select
                    id="execution-policy-apply-policy"
                    className="settings-input"
                    value={applyPolicy}
                    onChange={(event) => selectApplyPolicy(event.target.value as ExecutionApplyPolicy)}
                    disabled={busy || mode === 'readonly'}
                    aria-invalid={formError !== null}
                    aria-describedby={formError ? 'execution-policy-form-error' : undefined}
                  >
                    {EXECUTION_APPLY_POLICY_OPTIONS.map((option) => <option key={option.value} value={option.value}>{executionApplyPolicyLabel(option.value, t)}</option>)}
                  </select>
                </Field>
                <Field label={t('components.coordination.policy.paths')} htmlFor="execution-policy-output-paths">
                  <textarea
                    id="execution-policy-output-paths"
                    className="settings-input min-h-[132px] resize-y font-mono"
                    value={pathText}
                    maxLength={MAX_ALLOWED_OUTPUT_PATH_TEXT_LENGTH}
                    onChange={(event) => { setPathText(event.target.value); setFormError(null); }}
                    disabled={busy || mode === 'readonly' || applyPolicy === 'none'}
                    aria-invalid={formError !== null}
                    aria-describedby={formError ? 'execution-policy-form-error' : undefined}
                  />
                </Field>
                <div className="rounded-[7px] border border-amber-200 bg-amber-50 px-4 py-3 text-[11px] leading-5 text-amber-800" role="status">
                  {t('components.coordination.policy.autoNote')}
                </div>
                {formError ? <p id="execution-policy-form-error" className="text-[11px] text-rose-600" role="alert">{formError}</p> : null}
                <div className="flex justify-end border-t border-line-100 pt-5">
                  <button type="submit" className="settings-primary-button" disabled={busy}><Save size={14} />{t('components.coordination.policy.save')}</button>
                </div>
              </form>
            ) : <EmptyInline icon={<ShieldCheck size={28} />} label={t('components.coordination.policy.selectStage')} />}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function MessagesPanel({
  workspacePath,
  snapshot,
  loading,
  error,
  sendPending,
  sendError,
  onRefresh,
  onSend,
}: {
  workspacePath: string;
  snapshot: MessageBusSnapshot | null;
  loading: boolean;
  error: string | null;
  sendPending: boolean;
  sendError: string | null;
  onRefresh: () => void;
  onSend: (input: SendMessageInput) => Promise<boolean>;
}) {
  const { t, locale } = useI18n();
  const [sourceAgentId, setSourceAgentId] = useState('');
  const [targetAgentId, setTargetAgentId] = useState('');
  const [body, setBody] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  useEffect(() => {
    setSourceAgentId('');
    setTargetAgentId('');
    setBody('');
    setFormError(null);
  }, [workspacePath]);
  useEffect(() => {
    const ids = snapshot?.participants.map((participant) => participant.id) ?? [];
    setSourceAgentId((current) => ids.includes(current) ? current : ids[0] ?? '');
    setTargetAgentId((current) => {
      const source = ids.includes(sourceAgentId) ? sourceAgentId : ids[0] ?? '';
      return ids.includes(current) && current !== source
        ? current
        : ids.find((id) => id !== source) ?? '';
    });
  }, [snapshot, sourceAgentId]);

  const busy = loading || sendPending;
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot) return;
    const input = sendMessageInput(snapshot, sourceAgentId, targetAgentId, body);
    const validationError = sendMessageInputValidationError(input);
    setFormError(validationError ? localizedMessageValidationError(validationError, t) : null);
    if (!validationError && await onSend(input)) setBody('');
  }
  function changeSource(next: string) {
    setSourceAgentId(next);
    if (targetAgentId === next) {
      setTargetAgentId(snapshot?.participants.find((participant) => participant.id !== next)?.id ?? '');
    }
    setFormError(null);
  }

  return (
    <div id="execution-panel-messages" role="tabpanel" aria-labelledby="execution-tab-messages" className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
      <PanelToolbar title={t('components.coordination.messages.title')} detail={snapshot ? t('components.coordination.messages.revision', {
        busRevision: snapshot.revision,
        agentRevision: snapshot.agentCatalogRevision,
      }) : null}>
        <RefreshButton label={t('components.coordination.messages.refresh')} loading={loading} disabled={busy} onClick={onRefresh} />
      </PanelToolbar>
      {error ? <ErrorBanner message={error} actionLabel={t('components.coordination.common.retry')} onAction={onRefresh} disabled={loading} /> : null}
      {sendError ? <ErrorBanner message={sendError} actionLabel={null} disabled={busy} /> : null}
      {snapshot?.hasMore ? (
        <div
          className="mx-5 mt-3 flex shrink-0 items-start gap-3 rounded-[8px] border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800"
          role="status"
          data-testid="execution-messages-truncated"
        >
          <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">
            <span className="font-semibold">{t('components.coordination.messages.truncatedTitle')}</span>{' '}
            {t('components.coordination.messages.truncatedMessage')}
          </span>
        </div>
      ) : null}
      {loading && !snapshot ? <LoadingState label={t('components.coordination.messages.loading')} /> : null}
      {!loading && !snapshot && !error ? <UnavailableState label={t('components.coordination.messages.unavailable')} onRefresh={onRefresh} /> : null}
      {snapshot ? (
        <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-h-0 min-w-0 overflow-y-auto border-r border-line-200 bg-surface" aria-label={t('components.coordination.messages.history')}>
            {snapshot.messages.length === 0 ? <EmptyInline icon={<MessagesSquare size={28} />} label={t('components.coordination.messages.empty')} /> : snapshot.messages.map((message) => (
              <article key={message.id} className="min-w-0 border-b border-line-100 px-6 py-4">
                <div className="flex min-w-0 flex-wrap items-center gap-2 text-[11px]">
                  <strong className="break-all text-ink-800">{message.source.displayName}</strong>
                  <span className="text-ink-faint">→</span>
                  <strong className="break-all text-ink-800">{message.target.displayName}</strong>
                  <StatusChip>{t('components.coordination.messages.outcome')}</StatusChip>
                </div>
                <p className="mt-2 whitespace-pre-wrap break-words text-[12px] leading-5 text-ink-700">{message.body}</p>
                <div className="mt-3 flex min-w-0 flex-wrap gap-x-3 gap-y-1 font-mono text-[9px] text-ink-muted-400">
                  <span className="break-all">{message.id}</span><span className="break-all">{formatI18nDateTime(message.sentAt, locale)}</span>
                </div>
                <p className="mt-2 break-words text-[10px] text-ink-muted-400">{message.source.role} · {message.target.role}</p>
              </article>
            ))}
          </div>
          <form className="min-h-0 min-w-0 overflow-y-auto bg-surface-base p-5" aria-label={t('components.coordination.messages.formAria')} onSubmit={handleSubmit}>
            <div className="flex items-center gap-2"><Send size={16} className="text-sky-600" /><h2 className="text-[13px] font-semibold text-ink-800">{t('components.coordination.messages.send')}</h2></div>
            <div className="mt-5 space-y-4">
              <Field label={t('components.coordination.messages.source')} htmlFor="execution-message-source">
                <select
                  id="execution-message-source"
                  className="settings-input"
                  value={sourceAgentId}
                  onChange={(event) => changeSource(event.target.value)}
                  disabled={busy || snapshot.participants.length < 2}
                  aria-invalid={formError !== null}
                  aria-describedby={formError ? 'execution-message-form-error' : undefined}
                >
                  {snapshot.participants.map((participant) => <option key={participant.id} value={participant.id}>{participant.displayName}</option>)}
                </select>
              </Field>
              <Field label={t('components.coordination.messages.target')} htmlFor="execution-message-target">
                <select
                  id="execution-message-target"
                  className="settings-input"
                  value={targetAgentId}
                  onChange={(event) => { setTargetAgentId(event.target.value); setFormError(null); }}
                  disabled={busy || snapshot.participants.length < 2}
                  aria-invalid={formError !== null}
                  aria-describedby={formError ? 'execution-message-form-error' : undefined}
                >
                  {snapshot.participants.filter((participant) => participant.id !== sourceAgentId).map((participant) => <option key={participant.id} value={participant.id}>{participant.displayName}</option>)}
                </select>
              </Field>
              <Field label={t('components.coordination.messages.body')} htmlFor="execution-message-body">
                <textarea
                  id="execution-message-body"
                  className="settings-input min-h-[180px] resize-y"
                  value={body}
                  maxLength={MAX_MESSAGE_BUS_BODY_LENGTH}
                  onChange={(event) => { setBody(event.target.value); setFormError(null); }}
                  disabled={busy || snapshot.participants.length < 2}
                  aria-invalid={formError !== null}
                  aria-describedby={`execution-message-body-count${formError ? ' execution-message-form-error' : ''}`}
                />
              </Field>
              <div id="execution-message-body-count" className="text-right text-[10px] text-ink-muted-400" aria-live="polite" aria-atomic="true">{body.length} / {MAX_MESSAGE_BUS_BODY_LENGTH}</div>
              {snapshot.participants.length < 2 ? <p className="text-[11px] leading-5 text-amber-700" role="status">{t('components.coordination.messages.participantsRequired')}</p> : null}
              {formError ? <p id="execution-message-form-error" className="text-[11px] text-rose-600" role="alert">{formError}</p> : null}
              <button type="submit" className="settings-primary-button w-full" disabled={busy || snapshot.participants.length < 2}><Send size={14} />{t(sendPending ? 'components.coordination.messages.sending' : 'components.coordination.messages.send')}</button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}

function TodoPanel({
  workspacePath,
  snapshot,
  loading,
  error,
  mutationPending,
  mutationError,
  retryAvailable,
  onRefresh,
  onMutate,
  onRetry,
}: {
  workspacePath: string;
  snapshot: TodoSnapshot | null;
  loading: boolean;
  error: string | null;
  mutationPending: boolean;
  mutationError: string | null;
  retryAvailable: boolean;
  onRefresh: () => void;
  onMutate: (input: TodoMutationInput) => Promise<boolean>;
  onRetry: () => void;
}) {
  const { t, locale } = useI18n();
  const [filter, setFilter] = useState<'all' | TodoStatus>('all');
  const [editingTodoId, setEditingTodoId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  useEffect(() => {
    setFilter('all');
    setEditingTodoId(null);
    setTitle('');
    setDescription('');
    setFormError(null);
    setConfirmRemoveId(null);
  }, [workspacePath]);
  useEffect(() => {
    if (!editingTodoId || snapshot?.items.some((item) => item.id === editingTodoId)) return;
    setEditingTodoId(null);
    setTitle('');
    setDescription('');
  }, [editingTodoId, snapshot]);
  const visibleItems = useMemo(() => (
    snapshot?.items.filter((item) => filter === 'all' || item.status === filter) ?? []
  ), [filter, snapshot]);
  const busy = loading || mutationPending;

  function beginCreate() {
    setEditingTodoId(null);
    setTitle('');
    setDescription('');
    setFormError(null);
  }
  function beginEdit(todoId: string) {
    const item = snapshot?.items.find((candidate) => candidate.id === todoId);
    if (!item) return;
    setEditingTodoId(todoId);
    setTitle(item.title);
    setDescription(item.description);
    setFormError(null);
    setConfirmRemoveId(null);
  }
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot) return;
    const input = editingTodoId
      ? updateTodoMutationInput(snapshot, editingTodoId, title, description)
      : createTodoMutationInput(snapshot, title, description);
    const validationError = todoMutationInputValidationError(input);
    setFormError(validationError ? localizedTodoValidationError(validationError, t) : null);
    if (!validationError && await onMutate(input)) beginCreate();
  }
  async function changeStatus(todoId: string, status: TodoStatus) {
    if (!snapshot) return;
    await onMutate(setTodoStatusMutationInput(snapshot, todoId, status));
  }
  async function removeTodo(todoId: string) {
    if (!snapshot) return;
    if (confirmRemoveId !== todoId) {
      setConfirmRemoveId(todoId);
      return;
    }
    if (await onMutate(removeTodoMutationInput(snapshot, todoId))) setConfirmRemoveId(null);
  }

  return (
    <div
      id="execution-panel-todos"
      role="tabpanel"
      aria-labelledby="execution-tab-todos"
      className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || busy) return;
        if (confirmRemoveId) setConfirmRemoveId(null);
        else if (editingTodoId) beginCreate();
        else return;
        event.preventDefault();
      }}
    >
      <PanelToolbar title={t('components.coordination.todos.title')} detail={snapshot ? t('components.coordination.todos.revision', { revision: snapshot.revision, count: snapshot.items.length }) : null}>
        <button type="button" className="settings-secondary-button" onClick={beginCreate} disabled={busy || !snapshot}><Plus size={14} />{t('components.coordination.todos.new')}</button>
        <RefreshButton label={t('components.coordination.todos.refresh')} loading={loading} disabled={busy} onClick={onRefresh} />
      </PanelToolbar>
      {error ? <ErrorBanner message={error} actionLabel={t('components.coordination.common.retry')} onAction={onRefresh} disabled={loading} /> : null}
      {mutationError ? <ErrorBanner message={mutationError} actionLabel={retryAvailable ? t('components.coordination.todos.retryChange') : null} onAction={retryAvailable ? onRetry : undefined} disabled={busy} /> : null}
      {loading && !snapshot ? <LoadingState label={t('components.coordination.todos.loading')} /> : null}
      {!loading && !snapshot && !error ? <UnavailableState label={t('components.coordination.todos.unavailable')} onRefresh={onRefresh} /> : null}
      {snapshot ? (
        <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="flex min-h-0 min-w-0 flex-col overflow-hidden border-r border-line-200 bg-surface">
            <div className="flex shrink-0 flex-wrap gap-1 border-b border-line-100 px-5 py-3" aria-label={t('components.coordination.todos.filterAria')}>
              {(['all', ...TODO_STATUS_OPTIONS.map((option) => option.value)] as const).map((status) => (
                <button key={status} type="button" className={filterClass(filter === status)} aria-pressed={filter === status} onClick={() => setFilter(status)} disabled={busy}>{status === 'all' ? t('components.coordination.todos.all') : todoStatusLabel(status, t)}</button>
              ))}
            </div>
            <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
              {visibleItems.length === 0 ? <EmptyInline icon={<ListTodo size={28} />} label={t(snapshot.items.length === 0 ? 'components.coordination.todos.empty' : 'components.coordination.todos.filteredEmpty')} /> : visibleItems.map((item) => (
                <article key={item.id} className="min-w-0 border-b border-line-100 px-5 py-4">
                  <div className="flex min-w-0 items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-2"><h3 className="break-words text-[12px] font-semibold text-ink-800">{item.title}</h3><StatusChip tone={todoStatusTone(item.status)}>{todoStatusLabel(item.status, t)}</StatusChip></div>
                      {item.description ? <p className="mt-2 whitespace-pre-wrap break-words text-[11px] leading-5 text-ink-muted-600">{item.description}</p> : null}
                      <div className="mt-3 flex min-w-0 flex-wrap gap-x-3 gap-y-1 font-mono text-[9px] text-ink-muted-400"><span className="break-all">{item.id}</span><span className="break-all">{t('components.coordination.todos.createdAt', { date: formatI18nDateTime(item.createdAt, locale) })}</span><span className="break-all">{t('components.coordination.todos.updatedAt', { date: formatI18nDateTime(item.updatedAt, locale) })}</span></div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button type="button" className="icon-button h-8 w-8" aria-label={t('components.coordination.todos.editAria', { title: item.title })} title={t('components.coordination.todos.edit')} onClick={() => beginEdit(item.id)} disabled={busy}><Pencil size={14} /></button>
                      <button type="button" className={['icon-button h-8 w-8', confirmRemoveId === item.id ? 'bg-rose-50 text-rose-600' : ''].join(' ')} aria-label={t(confirmRemoveId === item.id ? 'components.coordination.todos.confirmDeleteAria' : 'components.coordination.todos.deleteAria', { title: item.title })} title={t(confirmRemoveId === item.id ? 'components.coordination.todos.confirmDelete' : 'components.coordination.todos.delete')} onClick={() => removeTodo(item.id)} disabled={busy}><Trash2 size={14} /></button>
                      {confirmRemoveId === item.id ? <button type="button" className="icon-button h-8 w-8" aria-label={t('components.coordination.todos.cancelDeleteAria', { title: item.title })} title={t('components.coordination.common.cancel')} onClick={() => setConfirmRemoveId(null)} disabled={busy}><X size={14} /></button> : null}
                    </div>
                  </div>
                  <div className="mt-3 max-w-[220px]">
                    <label className="text-[10px] font-semibold text-ink-muted-500">{t('components.coordination.todos.status')}
                      <select className="settings-input mt-1 py-1.5" value={item.status} onChange={(event) => changeStatus(item.id, event.target.value as TodoStatus)} disabled={busy} aria-label={t('components.coordination.todos.statusAria', { title: item.title })}>
                        <option value={item.status}>{todoStatusLabel(item.status, t)}</option>
                        {availableTodoStatusTransitions(item.status).map((status) => <option key={status} value={status}>{todoStatusLabel(status, t)}</option>)}
                      </select>
                    </label>
                  </div>
                </article>
              ))}
            </div>
          </div>
          <form className="min-h-0 min-w-0 overflow-y-auto bg-surface-base p-5" aria-label={t(editingTodoId ? 'components.coordination.todos.editFormAria' : 'components.coordination.todos.createFormAria')} onSubmit={handleSubmit}>
            <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-2"><ListTodo size={16} className="text-sky-600" /><h2 className="text-[13px] font-semibold text-ink-800">{t(editingTodoId ? 'components.coordination.todos.edit' : 'components.coordination.todos.new')}</h2></div>{editingTodoId ? <button type="button" className="icon-button h-8 w-8" aria-label={t('components.coordination.todos.cancelEdit')} title={t('components.coordination.common.cancel')} onClick={beginCreate} disabled={busy}><X size={14} /></button> : null}</div>
            <div className="mt-5 space-y-4">
              <Field label={t('components.coordination.todos.fieldTitle')} htmlFor="execution-todo-title">
                <input
                  id="execution-todo-title"
                  className="settings-input"
                  value={title}
                  maxLength={MAX_TODO_TITLE_LENGTH}
                  onChange={(event) => { setTitle(event.target.value); setFormError(null); }}
                  disabled={busy}
                  aria-invalid={formError !== null}
                  aria-describedby={`execution-todo-title-count${formError ? ' execution-todo-form-error' : ''}`}
                />
              </Field>
              <Field label={t('components.coordination.todos.description')} htmlFor="execution-todo-description">
                <textarea
                  id="execution-todo-description"
                  className="settings-input min-h-[180px] resize-y"
                  value={description}
                  maxLength={MAX_TODO_DESCRIPTION_LENGTH}
                  onChange={(event) => { setDescription(event.target.value); setFormError(null); }}
                  disabled={busy}
                  aria-invalid={formError !== null}
                  aria-describedby={`execution-todo-description-count${formError ? ' execution-todo-form-error' : ''}`}
                />
              </Field>
              <div className="text-right text-[10px] text-ink-muted-400" aria-live="polite" aria-atomic="true">
                <span id="execution-todo-title-count">{title.length} / {MAX_TODO_TITLE_LENGTH}</span>
                {' · '}
                <span id="execution-todo-description-count">{description.length} / {MAX_TODO_DESCRIPTION_LENGTH}</span>
              </div>
              {formError ? <p id="execution-todo-form-error" className="text-[11px] text-rose-600" role="alert">{formError}</p> : null}
              <button type="submit" className="settings-primary-button w-full" disabled={busy}><Save size={14} />{t(editingTodoId ? 'components.coordination.todos.save' : 'components.coordination.todos.create')}</button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}

function PanelToolbar({ title, detail, children }: { title: string; detail: string | null; children: ReactNode }) {
  return <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line-200 bg-surface px-6 py-3"><div className="min-w-0"><h2 className="text-[13px] font-semibold text-ink-800">{title}</h2>{detail ? <p className="mt-0.5 break-all font-mono text-[9px] text-ink-muted-400">{detail}</p> : null}</div><div className="flex flex-wrap items-center gap-2">{children}</div></div>;
}

function RefreshButton({ label, loading, disabled, onClick }: { label: string; loading: boolean; disabled: boolean; onClick: () => void }) {
  return <button type="button" className="icon-button" aria-label={label} aria-busy={loading} title={label} onClick={onClick} disabled={disabled}><RefreshCw size={16} className={loading ? 'animate-spin' : ''} /></button>;
}

function Field({
  label,
  htmlFor,
  labelId,
  children,
}: {
  label: string;
  htmlFor?: string;
  labelId?: string;
  children: ReactNode;
}) {
  return (
    <div className="block text-[11px] font-semibold text-ink-muted-600">
      {htmlFor ? (
        <label id={labelId} className="mb-1.5 block" htmlFor={htmlFor}>{label}</label>
      ) : (
        <span id={labelId} className="mb-1.5 block">{label}</span>
      )}
      {children}
    </div>
  );
}

function StatusChip({ children, tone = 'default' }: { children: ReactNode; tone?: 'default' | 'muted' | 'success' | 'warning' }) {
  const color = tone === 'success' ? 'bg-emerald-50 text-emerald-700' : tone === 'warning' ? 'bg-amber-50 text-amber-700' : tone === 'muted' ? 'bg-surface-raised text-ink-muted-500' : 'bg-sky-50 text-sky-700';
  return <span className={['rounded-[5px] px-2 py-0.5 text-[10px] font-medium', color].join(' ')}>{children}</span>;
}

function ErrorBanner({ message, actionLabel, onAction, disabled }: { message: string; actionLabel: string | null; onAction?: () => void; disabled: boolean }) {
  return <div className="mx-6 mt-3 flex shrink-0 items-start justify-between gap-3 rounded-[7px] border border-rose-200 bg-rose-50 px-4 py-3 text-[12px] text-rose-700" role="alert"><span className="min-w-0 break-words">{message}</span>{actionLabel && onAction ? <button type="button" className="shrink-0 font-semibold underline" onClick={onAction} disabled={disabled}>{actionLabel}</button> : null}</div>;
}

function LoadingState({ label }: { label: string }) {
  return <div className="flex min-h-0 flex-1 items-center justify-center text-[12px] text-ink-muted-500" role="status" aria-live="polite"><LoaderCircle size={18} className="mr-2 animate-spin" />{label}</div>;
}

function UnavailableState({ label, onRefresh }: { label: string; onRefresh: () => void }) {
  const { t } = useI18n();
  return <div className="flex min-h-0 flex-1 items-center justify-center px-8" role="status"><div className="text-center"><AlertTriangle size={28} className="mx-auto text-ink-faint" /><p className="mt-3 text-[13px] font-semibold text-ink-700">{label}</p><button type="button" className="settings-primary-button mx-auto mt-4" onClick={onRefresh}>{t('components.coordination.common.reload')}</button></div></div>;
}

function EmptyInline({ icon, label }: { icon: ReactNode; label: string }) {
  return <div className="flex min-h-[180px] items-center justify-center px-6 py-10 text-center text-[11px] text-ink-muted-500"><div><span className="mx-auto block w-fit text-ink-faint">{icon}</span><p className="mt-3 break-words">{label}</p></div></div>;
}

function segmentClass(active: boolean): string {
  return ['h-9 rounded-[7px] border px-3 text-[11px] font-semibold outline-none transition focus-visible:ring-2 focus-visible:ring-sky-300', active ? 'border-accent bg-accent text-white' : 'border-line-200 bg-surface text-ink-muted-600 hover:bg-surface-base'].join(' ');
}

function filterClass(active: boolean): string {
  return ['h-7 rounded-[6px] px-2.5 text-[10px] font-semibold outline-none transition focus-visible:ring-2 focus-visible:ring-sky-300', active ? 'bg-accent text-white' : 'bg-surface-raised text-ink-muted-500 hover:text-ink-800'].join(' ');
}

function coordinationTabLabel(tab: ExecutionCoordinationTab, t: Translate): string {
  return t(`components.coordination.tabs.${tab}`);
}

function executionIsolationModeLabel(mode: ExecutionIsolationMode, t: Translate): string {
  return t(`components.coordination.policy.isolation.${mode}`);
}

function executionApplyPolicyLabel(policy: ExecutionApplyPolicy, t: Translate): string {
  return t(`components.coordination.policy.apply.${policy}`);
}

function todoStatusLabel(status: TodoStatus, t: Translate): string {
  return t(`components.coordination.todos.status.${status}`);
}

function localizedPolicyValidationError(message: string, t: Translate): string {
  if (message.includes('requires at least one allowed output path')) {
    return t('components.coordination.policy.validation.pathsRequired');
  }
  return t('components.coordination.policy.validation.invalid');
}

function localizedMessageValidationError(message: string, t: Translate): string {
  if (message.includes('source and target Agents must be distinct')) {
    return t('components.coordination.messages.validation.agentsDistinct');
  }
  if (message.includes('body must be non-empty')) {
    return t('components.coordination.messages.validation.bodyRequired');
  }
  return t('components.coordination.messages.validation.invalid');
}

function localizedTodoValidationError(message: string, t: Translate): string {
  if (message.includes('title must be non-empty')) {
    return t('components.coordination.todos.validation.titleRequired');
  }
  return t('components.coordination.todos.validation.invalid');
}
