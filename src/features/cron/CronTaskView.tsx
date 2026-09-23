import {
  AlertTriangle,
  CalendarClock,
  ChevronRight,
  CirclePause,
  CirclePlay,
  CircleAlert,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';

import {
  cronTaskDraftValidationError,
  type CronHttpHeader,
  type CronHttpMethod,
  type CronTask,
  type CronTaskAction,
} from '../../domain/cronTask';
import {
  appendCronTaskFormHeader,
  createCronTaskForm,
  cronTaskFormToDraft,
  CRON_TASK_FORM_URL_PLACEHOLDER,
  editCronTaskForm,
  type CronTaskFormModel,
} from '../../domain/cronTaskForm';
import {
  CRON_HTTP_METHOD_OPTIONS,
  CRON_TASK_KIND_OPTIONS,
  cronTaskKindPresentation,
  cronTaskStatusPresentation,
} from './cronTaskPresentation';
import {
  CRON_RUN_STATUS_OPTIONS,
  cronRunCanRetry,
  cronRunStatusPresentation,
} from './cronRunPresentation';
import type { CronRun } from '../../domain/cronRun';
import {
  EMPTY_CRON_TASK_TARGET_OPERATION,
  type CronTaskState,
  type CronTaskTargetAction,
} from '../../shared/cronTaskState';
import { EMPTY_CRON_RUN_OPERATION, type CronRunState } from '../../shared/cronRunState';
import { useI18n, type Translate } from '../../i18n';

interface CronTaskViewProps {
  state: CronTaskState;
  runState?: CronRunState;
}

export function CronTaskView({ state, runState = undefined }: CronTaskViewProps) {
  const { t } = useI18n();
  const [editor, setEditor] = useState<CronTaskFormModel | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const headerRowCounterRef = useRef(0);
  // Both of these scan collections that grow with the workspace (tasks, runs), so they
  // are memoised rather than recomputed on every render of this 1000-line view.
  const selectedTask = useMemo(
    () => state.snapshot?.tasks.find((task) => task.id === state.selectedTaskId) ?? null,
    [state.snapshot, state.selectedTaskId],
  );
  const selectedOperation = selectedTask
    ? state.targetOperations[selectedTask.id] ?? EMPTY_CRON_TASK_TARGET_OPERATION
    : EMPTY_CRON_TASK_TARGET_OPERATION;
  const selectedRuns = useMemo(
    () => (selectedTask && runState?.snapshot
      ? runState.snapshot.runs.filter((run) => run.taskId === selectedTask.id)
      : []),
    [selectedTask, runState?.snapshot],
  );
  const editorPending = editor?.mode === 'create'
    ? state.createPending
    : editor?.taskId
      ? state.targetOperations[editor.taskId]?.pendingAction === 'update'
      : false;

  const nextHeaderRowKey = () => {
    headerRowCounterRef.current += 1;
    return `cron-header-${headerRowCounterRef.current}`;
  };

  useEffect(() => {
    setEditor(null);
    setValidationError(null);
  }, [state.draftResetVersion]);

  useEffect(() => {
    if (editor?.mode === 'edit' && editor.taskId !== state.selectedTaskId) {
      setEditor(null);
      setValidationError(null);
    }
  }, [editor?.mode, editor?.taskId, state.selectedTaskId]);

  const openCreate = () => {
    setEditor(createCronTaskForm());
    setValidationError(null);
    state.clearCreateError();
  };

  const openEdit = () => {
    if (!selectedTask) return;
    setEditor(editCronTaskForm(selectedTask, nextHeaderRowKey));
    setValidationError(null);
    state.clearTaskError(selectedTask.id);
  };

  const closeEditor = () => {
    if (editorPending) return;
    setEditor(null);
    setValidationError(null);
    if (editor?.mode === 'create') state.clearCreateError();
    if (editor?.taskId) state.clearTaskError(editor.taskId);
  };

  const submitEditor = async (event: FormEvent) => {
    event.preventDefault();
    if (!editor || editorPending) return;
    const draft = cronTaskFormToDraft(editor);
    const error = cronTaskDraftValidationError(draft);
    if (error) {
      setValidationError(t('cron.validation.form'));
      return;
    }
    setValidationError(null);
    const accepted = editor.mode === 'create'
      ? await state.createTask(draft, editor.initialEnabled)
      : editor.taskId !== null && await state.updateTask(editor.taskId, draft);
    if (accepted) setEditor(null);
  };

  const onEditorKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === 'Escape' && !editorPending) {
      event.preventDefault();
      closeEditor();
    }
  };

  if (!state.snapshot && !state.loadError) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden p-6" role="status">
        <RefreshCw className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
        {t('cron.loading')}
      </div>
    );
  }

  if (!state.snapshot && state.loadError) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-auto p-6">
        <div className="max-w-md text-center" role="alert">
          <CalendarClock className="mx-auto mb-3 h-8 w-8 text-amber-600" aria-hidden="true" />
          <p className="text-sm font-medium text-ink-warm-800">{t('cron.unavailable')}</p>
          <p className="mt-1 break-words text-xs text-ink-warm-600">{state.loadError}</p>
          <button type="button" className="settings-secondary-button mt-4" onClick={() => void state.refresh()}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            {t('cron.retry')}
          </button>
        </div>
      </div>
    );
  }

  const tasks = state.snapshot?.tasks ?? [];

  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-base-warm"
      data-testid="cron-task-view"
      aria-labelledby="cron-task-heading"
    >
      <header className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-line-warm-200 bg-surface px-5 py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-emerald-700" aria-hidden="true" />
            <h2 id="cron-task-heading" className="text-base font-semibold text-ink-warm-900">{t('cron.title')}</h2>
          </div>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-ink-warm-600">
            {state.snapshot?.capabilities.persistence === 'config'
              ? t('cron.persistence.config')
              : t('cron.persistence.mock')}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            className="settings-secondary-button"
            onClick={() => void state.refresh()}
            disabled={state.loading}
            aria-busy={state.loading}
          >
            <RefreshCw className={`h-4 w-4 ${state.loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            {t('cron.refresh')}
          </button>
          <button type="button" className="settings-primary-button" onClick={openCreate} disabled={state.createPending}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('cron.create')}
          </button>
          {runState ? (
            <label className="flex items-center gap-2 text-xs text-ink-warm-600">
              <span className="sr-only">{t('cron.statusFilter')}</span>
              <select
                className="settings-input h-8 w-28"
                aria-label={t('cron.statusFilter')}
                value={runState.statusFilter ?? 'all'}
                onChange={(event) => runState.setStatusFilter(
                  event.target.value === 'all' ? null : event.target.value as 'succeeded' | 'failed',
                )}
              >
                {CRON_RUN_STATUS_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>{t(option.labelKey)}</option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
      </header>

      {state.loadError ? (
        <div className="mx-5 mt-3 flex shrink-0 items-start justify-between gap-3 border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" role="alert">
          <span className="min-w-0 break-words">
            {state.showingRetainedData ? t('cron.retained') : null} {state.loadError}
          </span>
          <button type="button" className="shrink-0 underline" onClick={() => void state.refresh()}>{t('cron.retry')}</button>
        </div>
      ) : null}

      {state.feedback ? (
        <div className="mx-5 mt-3 flex shrink-0 items-center justify-between gap-3 border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900" role="status" aria-live="polite">
          <span>{state.feedback}</span>
          <button type="button" className="icon-button h-7 w-7" aria-label={t('cron.closeSuccess')} onClick={state.clearFeedback}>
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {runState?.loadError ? (
        <div className="mx-5 mt-3 flex shrink-0 items-start justify-between gap-3 border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" role="alert">
          <span className="min-w-0 break-words">
            {runState.showingRetainedData ? t('cron.retainedRuns') : null} {runState.loadError}
          </span>
          <button type="button" className="shrink-0 underline" onClick={() => void runState.refresh()}>{t('cron.retry')}</button>
        </div>
      ) : null}

      {runState?.feedback ? (
        <div className="mx-5 mt-3 flex shrink-0 items-center justify-between gap-3 border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900" role="status" aria-live="polite">
          <span>{runState.feedback}</span>
          <button type="button" className="icon-button h-7 w-7" aria-label={t('cron.closeRunNotice')} onClick={runState.clearFeedback}>
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {tasks.length === 0 && !editor ? (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-6">
          <div className="max-w-md text-center">
            <CalendarClock className="mx-auto h-9 w-9 text-ink-muted" aria-hidden="true" />
            <p className="mt-3 text-sm font-medium text-ink-warm-800">{t('cron.empty')}</p>
            <p className="mt-1 text-xs leading-5 text-ink-warm-600">{t('cron.emptyDescription')}</p>
            <button type="button" className="settings-primary-button mt-4" onClick={openCreate}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('cron.create')}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 overflow-y-auto overflow-x-hidden lg:grid-cols-[minmax(230px,0.76fr)_minmax(0,2.24fr)] lg:overflow-hidden">
          <nav className="min-h-[220px] min-w-0 border-b border-line-warm-200 bg-surface p-3 lg:min-h-0 lg:overflow-y-auto lg:border-b-0 lg:border-r" aria-label={t('cron.listAria')}>
            <div className="space-y-2">
              {tasks.map((task) => (
                <CronTaskRailItem
                  key={task.id}
                  task={task}
                  selected={task.id === state.selectedTaskId}
                  disabled={editor !== null}
                  onSelect={() => state.selectTask(task.id)}
                />
              ))}
            </div>
          </nav>

          <main className="min-h-0 min-w-0 overflow-x-hidden bg-surface-base-warm lg:overflow-y-auto">
            {editor ? (
              <CronTaskEditorForm
                editor={editor}
                setEditor={setEditor}
                validationError={validationError}
                serviceError={editor.mode === 'create'
                  ? state.createError
                  : editor.taskId
                    ? state.targetOperations[editor.taskId]?.error ?? null
                    : null}
                pending={editorPending}
                nextHeaderRowKey={nextHeaderRowKey}
                onSubmit={submitEditor}
                onCancel={closeEditor}
                onKeyDown={onEditorKeyDown}
              />
            ) : selectedTask ? (
              <CronTaskDetail
                task={selectedTask}
                operation={selectedOperation}
                runState={runState}
                runs={selectedRuns}
                catalogRevision={state.snapshot?.catalogRevision ?? 0}
                onEdit={openEdit}
                onToggle={() => void state.setTaskEnabled(selectedTask.id, !selectedTask.enabled)}
                onDelete={() => void state.deleteTask(selectedTask.id)}
                onRetry={() => void state.retryTaskOperation(selectedTask.id)}
                onDismissError={() => state.clearTaskError(selectedTask.id)}
              />
            ) : (
              <div className="flex min-h-[260px] items-center justify-center p-6 text-sm text-ink-warm-500">
                {t('cron.selectTask')}
              </div>
            )}
          </main>
        </div>
      )}
    </section>
  );
}

function CronTaskRailItem({ task, selected, disabled, onSelect }: {
  task: CronTask;
  selected: boolean;
  disabled: boolean;
  onSelect(): void;
}) {
  const { t } = useI18n();
  const status = cronTaskStatusPresentation(task);
  const kind = cronTaskKindPresentation(task.action.kind);
  return (
    <button
      type="button"
      className={`w-full rounded-lg border px-3 py-2.5 text-left transition disabled:cursor-not-allowed disabled:opacity-60 ${selected
        ? 'border-blue-300 bg-blue-50/70 shadow-2xs font-medium'
        : 'border-line-200 bg-surface hover:border-line-300 hover:bg-surface-base'}`}
      aria-pressed={selected}
      disabled={disabled}
      onClick={onSelect}
    >
      <span className="flex min-w-0 items-start justify-between gap-2">
        <span className="min-w-0">
          <span className="block break-words text-[13px] font-semibold text-ink-900">{task.name}</span>
          <span className="mt-0.5 block text-[11px] text-ink-muted-500">{t(kind.labelKey)} · {t(status.labelKey)}</span>
        </span>
        <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-muted-400" aria-hidden="true" />
      </span>
      <span className="mt-1.5 block break-all font-mono text-[10.5px] text-ink-muted-600 bg-surface-block-100 rounded px-1.5 py-0.5 w-max">{task.cronExpression}</span>
      <span className="mt-1 block text-[11px] text-ink-warm-500">{localizedRemainingRuns(task.remainingRuns, t)}</span>
    </button>
  );
}

function CronTaskDetail({
  task,
  operation,
  runState,
  runs,
  catalogRevision,
  onEdit,
  onToggle,
  onDelete,
  onRetry,
  onDismissError,
}: {
  task: CronTask;
  operation: CronTaskState['targetOperations'][string];
  runState?: CronRunState;
  runs: CronRun[];
  catalogRevision: number;
  onEdit(): void;
  onToggle(): void;
  onDelete(): void;
  onRetry(): void;
  onDismissError(): void;
}) {
  const { t } = useI18n();
  const status = cronTaskStatusPresentation(task);
  const taskRunOperation = runState?.operations[task.id] ?? EMPTY_CRON_RUN_OPERATION;
  const runPending = taskRunOperation.pendingAction === 'run';
  const pending = operation.pendingAction !== null || runPending;
  const enableBlocked = !task.enabled && task.remainingRuns === 0;
  const runBlocked = !runState || !task.enabled || task.remainingRuns === 0;
  return (
    <div className="min-w-0 p-4 sm:p-5">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3 border-b border-line-warm-200 pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="break-words text-base font-semibold text-ink-warm-900">{task.name}</h3>
            <StatusBadge label={t(status.labelKey)} tone={status.tone} />
            <span className="border border-line-warm-200 bg-surface px-2 py-0.5 text-[11px] text-ink-warm-600">
              {t(cronTaskKindPresentation(task.action.kind).labelKey)}
            </span>
          </div>
          {task.description ? <p className="mt-2 max-w-3xl break-words text-xs leading-5 text-ink-warm-600">{task.description}</p> : null}
          <p className="mt-2 break-all font-mono text-[11px] text-ink-warm-500">{t('cron.detail.identityRevision', { id: task.id, revision: task.revision })}</p>
        </div>
        <div className="flex min-w-0 w-full flex-wrap items-center gap-2 xl:w-auto xl:shrink-0">
          <ActionButton
            label={t('cron.simulateRun')}
            icon={Play}
            onClick={() => runState && void runState.runTask(task, catalogRevision)}
            disabled={pending || runBlocked}
            title={!task.enabled
              ? task.remainingRuns === 0 ? t('cron.detail.runExhausted') : t('cron.detail.enableFirst')
              : undefined}
          />
          <ActionButton label={t('cron.edit')} icon={Pencil} onClick={onEdit} disabled={pending} />
          <ActionButton
            label={task.enabled ? t('cron.disable') : t('cron.enable')}
            icon={task.enabled ? CirclePause : CirclePlay}
            onClick={onToggle}
            disabled={pending || enableBlocked}
            title={enableBlocked ? t('cron.detail.enableExhausted') : undefined}
          />
          <ActionButton label={t('cron.delete')} icon={Trash2} onClick={onDelete} disabled={pending} destructive />
        </div>
      </div>

      {pending ? (
        <div className="mt-3 flex items-center gap-2 border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900" role="status" aria-live="polite">
          <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          {runPending
            ? t('cron.history.running')
            : t('cron.detail.actionPending', { action: localizedTargetActionLabel(operation.pendingAction!, t) })}
        </div>
      ) : null}
      {operation.error ? (
        <div className="mt-3 flex items-start justify-between gap-3 border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900" role="alert">
          <span className="min-w-0 break-words">{operation.error}</span>
          <span className="flex shrink-0 gap-2">
            {operation.retryAvailable ? <button type="button" className="underline" onClick={onRetry}>{t('cron.retry')}</button> : null}
            <button type="button" className="underline" onClick={onDismissError}>{t('cron.history.clear')}</button>
          </span>
        </div>
      ) : null}
      {taskRunOperation.error ? (
        <div className="mt-3 flex items-start justify-between gap-3 border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900" role="alert">
          <span className="min-w-0 break-words">{taskRunOperation.error}</span>
          <button type="button" className="shrink-0 underline" onClick={() => runState?.clearOperation(task.id)}>{t('cron.history.clear')}</button>
        </div>
      ) : null}

      <div className="mt-5 grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-2">
        <section className="min-w-0 border-t border-line-warm-200 pt-4" aria-labelledby="cron-schedule-heading">
          <h4 id="cron-schedule-heading" className="text-xs font-semibold uppercase text-ink-warm-500">{t('cron.detail.scheduleSection')}</h4>
          <dl className="mt-3 space-y-3 text-xs">
            <DetailRow label={t('cron.detail.expression')} value={task.cronExpression} mono />
            <DetailRow label={t('cron.detail.remaining')} value={localizedRemainingRuns(task.remainingRuns, t)} />
            <DetailRow label={t('cron.detail.scheduleStatus')} value={localizedScheduleSummary(task, t)} mono />
            <DetailRow label={t('cron.detail.createdAt')} value={task.createdAt} mono />
            <DetailRow label={t('cron.detail.updatedAt')} value={task.updatedAt} mono />
          </dl>
        </section>
        <section className="min-w-0 border-t border-line-warm-200 pt-4" aria-labelledby="cron-action-heading">
          <h4 id="cron-action-heading" className="text-xs font-semibold uppercase text-ink-warm-500">{t('cron.detail.action')}</h4>
          <CronTaskActionDetail action={task.action} />
        </section>
      </div>
      {runState ? (
        <CronRunTimeline
          task={task}
          runs={runs}
          runState={runState}
          catalogRevision={catalogRevision}
        />
      ) : null}
    </div>
  );
}

function CronTaskActionDetail({ action }: { action: CronTaskAction }) {
  const { t } = useI18n();
  switch (action.kind) {
    case 'bash':
      return (
        <div className="mt-3 min-w-0 space-y-3 text-xs">
          <DetailRow label={t('cron.detail.workingDirectory')} value={action.workingDirectory ?? t('cron.detail.unset')} mono />
          <ContentBlock label={t('cron.detail.script')} content={action.script} />
        </div>
      );
    case 'http':
      return (
        <div className="mt-3 min-w-0 space-y-3 text-xs">
          <DetailRow label={t('cron.detail.request')} value={`${action.method} ${action.url}`} mono />
          <ContentBlock
            label={t('cron.detail.headers')}
            content={action.headers.length === 0
              ? t('cron.detail.unset')
              : action.headers.map((header) => `${header.name}: ${header.value}`).join('\n')}
          />
          <ContentBlock label={t('cron.detail.body')} content={action.body ?? t('cron.detail.unset')} />
        </div>
      );
    case 'prompt':
      return (
        <div className="mt-3 min-w-0 space-y-3 text-xs">
          <DetailRow label={t('cron.detail.workingDirectory')} value={action.workingDirectory ?? t('cron.detail.unset')} mono />
          <ContentBlock label={t('cron.detail.prompt')} content={action.prompt} />
        </div>
      );
  }
}

function CronRunTimeline({
  task,
  runs,
  runState,
  catalogRevision,
}: {
  task: CronTask;
  runs: CronRun[];
  runState: CronRunState;
  catalogRevision: number;
}) {
  const { t } = useI18n();
  const persistedRunHistory = runState.snapshot?.capabilities.persistence === 'config';
  return (
    <section className="mt-6 min-w-0 border-t border-line-warm-200 pt-4" aria-labelledby="cron-run-history-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 id="cron-run-history-heading" className="text-xs font-semibold uppercase text-ink-warm-500">{t('cron.history.title')}</h4>
          <p className="mt-1 text-[11px] text-ink-warm-500">
            {persistedRunHistory
              ? t('cron.history.persistedDescription')
              : t('cron.history.mockDescription')}
          </p>
        </div>
        <button
          type="button"
          className="settings-mini-button"
          onClick={() => void runState.refresh()}
          disabled={runState.loading}
          aria-busy={runState.loading}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${runState.loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          {t('cron.history.refresh')}
        </button>
      </div>

      {runState.snapshot?.hasMore ? (
        <div
          className="mt-3 flex items-start gap-3 rounded-[8px] border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800"
          role="status"
          data-testid="cron-run-history-truncated"
        >
          <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">
            <span className="font-semibold">{t('cron.history.truncatedTitle')}</span>{' '}
            {t('cron.history.truncatedMessage')}
          </span>
        </div>
      ) : null}

      {runState.loading && runs.length === 0 ? (
        <div className="mt-3 flex items-center gap-2 border border-line-warm-200 bg-surface px-3 py-3 text-xs text-ink-warm-500" role="status">
          <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          {t('cron.loadingHistory')}
        </div>
      ) : runs.length === 0 ? (
        <div className="mt-3 border border-dashed border-border bg-surface px-3 py-4 text-xs text-ink-warm-500">
          {t('cron.history.taskEmpty')}
        </div>
      ) : (
        <ol className="mt-3 min-w-0 space-y-3">
          {runs.map((run) => (
            <CronRunRecord
              key={run.id}
              run={run}
              task={task}
              runState={runState}
              catalogRevision={catalogRevision}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

function CronRunRecord({
  run,
  task,
  runState,
  catalogRevision,
}: {
  run: CronRun;
  task: CronTask;
  runState: CronRunState;
  catalogRevision: number;
}) {
  const { t } = useI18n();
  const status = cronRunStatusPresentation(run.status);
  const operation = runState.operations[run.id] ?? EMPTY_CRON_RUN_OPERATION;
  const promptHandoffAvailable = run.result?.kind === 'prompt'
    && run.result.handoffAvailable
    && run.handoff === null;
  return (
    <li className="min-w-0 border border-line-warm-200 bg-surface p-3">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <RunStatusBadge status={run.status} label={t(status.labelKey)} />
            <span className="text-[11px] text-ink-warm-500">
              {t('cron.history.attempt', { trigger: localizedRunTrigger(run.trigger, t), attempt: run.attempt })}
            </span>
          </div>
          <p className="mt-1 break-all font-mono text-[11px] text-ink-warm-500">{run.id} · {run.completedAt}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {cronRunCanRetry(run) ? (
            <ActionButton
              label={t('cron.retryRun')}
              icon={RotateCcw}
              onClick={() => void runState.retryRun(run, task, catalogRevision)}
              disabled={operation.pendingAction !== null || task.remainingRuns === 0 || !task.enabled}
              title={!task.enabled ? t('cron.detail.enableFirst') : undefined}
            />
          ) : null}
          {promptHandoffAvailable ? (
            <ActionButton
              label={t('cron.handoff')}
              icon={Send}
              onClick={() => void runState.handoffRun(run)}
              disabled={operation.pendingAction !== null}
            />
          ) : null}
        </div>
      </div>

      {operation.pendingAction ? (
        <div className="mt-2 flex items-center gap-2 border border-sky-200 bg-sky-50 px-2.5 py-2 text-[11px] text-sky-900" role="status" aria-live="polite">
          <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          {operation.pendingAction === 'handoff'
            ? t('cron.history.sendingPrompt')
            : operation.pendingAction === 'retry'
              ? t('cron.history.retrying')
              : t('cron.history.running')}
        </div>
      ) : null}
      {operation.error ? (
        <div className="mt-2 flex items-start justify-between gap-2 border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] text-rose-900" role="alert">
          <span className="min-w-0 break-words">{operation.error}</span>
          <button type="button" className="shrink-0 underline" onClick={() => runState.clearOperation(run.id)}>{t('cron.history.clear')}</button>
        </div>
      ) : null}

      <div className="mt-3 grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2">
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-ink-warm-500">{t('cron.history.result')}</p>
          <p className="mt-1 break-words text-xs text-ink-warm-800">{localizedRunResult(run, t)}</p>
          {run.failure ? (
            <p className="mt-1 flex items-start gap-1 break-words text-[11px] text-rose-700">
              <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {run.failure.message}
            </p>
          ) : null}
          {run.handoff ? (
            <p className="mt-1 break-all text-[11px] text-emerald-700">
              {t('cron.history.sent', {
                conversationId: run.handoff.conversationId,
                messageId: run.handoff.messageId,
              })}
            </p>
          ) : null}
        </div>
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-ink-warm-500">{t('cron.history.logs')}</p>
          <div className="mt-1 max-h-24 min-w-0 overflow-auto border border-line-warm-200 bg-surface-base-warm p-2">
            <ul className="space-y-1 text-[11px] leading-4 text-ink">
              {run.logs.map((log) => <li key={`${run.id}-${log.timestamp}-${log.message}`}>{log.timestamp} · {log.message}</li>)}
            </ul>
          </div>
        </div>
      </div>
    </li>
  );
}

function RunStatusBadge({ status, label }: { status: 'succeeded' | 'failed'; label: string }) {
  const className = status === 'succeeded'
    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
    : 'border-rose-200 bg-rose-50 text-rose-800';
  return <span className={`border px-2 py-0.5 text-[11px] ${className}`}>{label}</span>;
}

function CronTaskEditorForm({
  editor,
  setEditor,
  validationError,
  serviceError,
  pending,
  nextHeaderRowKey,
  onSubmit,
  onCancel,
  onKeyDown,
}: {
  editor: CronTaskFormModel;
  setEditor(editor: CronTaskFormModel): void;
  validationError: string | null;
  serviceError: string | null;
  pending: boolean;
  nextHeaderRowKey(): string;
  onSubmit(event: FormEvent): void;
  onCancel(): void;
  onKeyDown(event: KeyboardEvent<HTMLFormElement>): void;
}) {
  const { t } = useI18n();
  const update = <K extends keyof CronTaskFormModel>(key: K, value: CronTaskFormModel[K]) => setEditor({ ...editor, [key]: value });
  return (
    <form
      className="min-w-0 p-4 sm:p-5"
      onSubmit={onSubmit}
      onKeyDown={onKeyDown}
      aria-busy={pending}
      aria-labelledby="cron-editor-heading"
      aria-describedby={validationError || serviceError ? 'cron-editor-error' : undefined}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line-warm-200 pb-4">
        <div>
          <h3 id="cron-editor-heading" className="text-base font-semibold text-ink-warm-900">
            {t(editor.mode === 'create' ? 'cron.editor.createTitle' : 'cron.editor.editTitle')}
          </h3>
          <p className="mt-1 text-xs text-ink-warm-600">{t('cron.editor.description')}</p>
        </div>
        <button type="button" className="icon-button h-8 w-8" aria-label={t('cron.editor.cancelAria')} onClick={onCancel} disabled={pending}>
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {validationError || serviceError ? (
        <div id="cron-editor-error" className="mt-4 border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900" role="alert">
          {validationError ?? serviceError}
        </div>
      ) : null}

      <fieldset disabled={pending} className="mt-5 min-w-0 space-y-5">
        <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
          <LabeledInput label={t('cron.editor.name')} value={editor.name} onChange={(value) => update('name', value)} required />
          <LabeledInput
            label={t('cron.editor.expression')}
            value={editor.cronExpression}
            onChange={(value) => update('cronExpression', value)}
            required
            mono
            placeholder="0 9 * * MON-FRI"
          />
        </div>
        <LabeledTextarea label={t('cron.editor.descriptionLabel')} value={editor.description} onChange={(value) => update('description', value)} rows={2} />

        <div className="grid min-w-0 grid-cols-1 gap-5 md:grid-cols-2">
          <fieldset className="min-w-0">
            <legend className="text-xs font-medium text-ink">{t('cron.editor.remaining')}</legend>
            <div className="mt-2 flex flex-wrap gap-3">
              <RadioChoice
                name="cron-remaining-mode"
                label={t('cron.editor.finite')}
                checked={editor.remainingRunsMode === 'finite'}
                onChange={() => update('remainingRunsMode', 'finite')}
              />
              <RadioChoice
                name="cron-remaining-mode"
                label={t('cron.editor.unlimited')}
                checked={editor.remainingRunsMode === 'unlimited'}
                onChange={() => update('remainingRunsMode', 'unlimited')}
              />
            </div>
            {editor.remainingRunsMode === 'finite' ? (
              <input
                className="settings-input mt-2 w-36"
                type="number"
                min={1}
                step={1}
                aria-label={t('cron.editor.finiteAria')}
                value={editor.remainingRuns}
                onChange={(event) => update('remainingRuns', event.target.value)}
                required
              />
            ) : null}
          </fieldset>
          {editor.mode === 'create' ? (
            <label className="flex min-w-0 items-start gap-2 text-xs text-ink">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-emerald-700"
                checked={editor.initialEnabled}
                onChange={(event) => update('initialEnabled', event.target.checked)}
              />
              <span><strong className="font-medium">{t('cron.editor.enableAfterCreate')}</strong><br /><span className="text-ink-warm-500">{t('cron.editor.enableHint')}</span></span>
            </label>
          ) : null}
        </div>

        <fieldset className="min-w-0">
          <legend className="text-xs font-medium text-ink">{t('cron.editor.kind')}</legend>
          <div className="mt-2 grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3">
            {CRON_TASK_KIND_OPTIONS.map((option) => (
              <label key={option.id} className={`min-w-0 cursor-pointer border px-3 py-2 ${editor.kind === option.id ? 'border-emerald-400 bg-emerald-50' : 'border-line-warm-200 bg-surface'}`}>
                <span className="flex items-center gap-2 text-xs font-medium text-ink-warm-800">
                  <input
                    type="radio"
                    name="cron-task-kind"
                    value={option.id}
                    checked={editor.kind === option.id}
                    onChange={() => update('kind', option.id)}
                  />
                  {t(option.labelKey)}
                </span>
                <span className="mt-1 block break-words text-[11px] leading-4 text-ink-warm-500">{t(option.descriptionKey)}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {editor.kind === 'bash' ? (
          <div className="space-y-4">
            <LabeledTextarea label={t('cron.editor.bashScript')} value={editor.bashScript} onChange={(value) => update('bashScript', value)} rows={8} required mono />
            <LabeledInput label={t('cron.editor.workingDirectory')} value={editor.bashWorkingDirectory} onChange={(value) => update('bashWorkingDirectory', value)} mono />
          </div>
        ) : null}

        {editor.kind === 'http' ? (
          <div className="min-w-0 space-y-4">
            <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-[150px_minmax(0,1fr)]">
              <label className="min-w-0 text-xs font-medium text-ink">
                {t('cron.editor.httpMethod')}
                <select className="settings-input mt-1 w-full" value={editor.httpMethod} onChange={(event) => update('httpMethod', event.target.value as CronHttpMethod)}>
                  {CRON_HTTP_METHOD_OPTIONS.map((option) => <option key={option.id} value={option.id}>{t(option.labelKey)}</option>)}
                </select>
              </label>
              <LabeledInput label={t('cron.editor.url')} value={editor.httpUrl} onChange={(value) => update('httpUrl', value)} required mono placeholder={CRON_TASK_FORM_URL_PLACEHOLDER} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-ink">{t('cron.editor.headers')}</span>
                <button
                  type="button"
                  className="settings-mini-button"
                  onClick={() => update('httpHeaders', appendCronTaskFormHeader(
                    editor.httpHeaders,
                    nextHeaderRowKey(),
                  ))}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {t('cron.editor.addHeader')}
                </button>
              </div>
              {editor.httpHeaders.length === 0 ? <p className="mt-2 text-xs text-ink-warm-500">{t('cron.editor.noHeaders')}</p> : null}
              <div className="mt-2 space-y-2">
                {editor.httpHeaders.map((header, index) => (
                  <div key={header.rowKey} className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_32px] gap-2">
                    <input
                      className="settings-input min-w-0"
                      aria-label={t('cron.editor.headerName', { index: index + 1 })}
                      value={header.name}
                      onChange={(event) => updateHeaderRow(editor, setEditor, index, { name: event.target.value })}
                    />
                    <input
                      className="settings-input min-w-0"
                      type="password"
                      autoComplete="off"
                      aria-label={t('cron.editor.headerValue', { index: index + 1 })}
                      value={header.value}
                      onChange={(event) => updateHeaderRow(editor, setEditor, index, { value: event.target.value })}
                    />
                    <button
                      type="button"
                      className="icon-button h-8 w-8"
                      aria-label={t('cron.editor.removeHeader', { index: index + 1 })}
                      onClick={() => update('httpHeaders', editor.httpHeaders.filter((_, rowIndex) => rowIndex !== index))}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
            <LabeledTextarea label={t('cron.editor.httpBody')} value={editor.httpBody} onChange={(value) => update('httpBody', value)} rows={6} mono />
          </div>
        ) : null}

        {editor.kind === 'prompt' ? (
          <div className="space-y-4">
            <LabeledTextarea label={t('cron.editor.prompt')} value={editor.prompt} onChange={(value) => update('prompt', value)} rows={8} required />
            <LabeledInput label={t('cron.editor.workingDirectory')} value={editor.promptWorkingDirectory} onChange={(value) => update('promptWorkingDirectory', value)} mono />
          </div>
        ) : null}
      </fieldset>

      <div className="mt-6 flex flex-wrap justify-end gap-2 border-t border-line-warm-200 pt-4">
        <button type="button" className="settings-secondary-button" onClick={onCancel} disabled={pending}>{t('cron.editor.cancel')}</button>
        <button type="submit" className="settings-primary-button" disabled={pending}>
          {pending ? <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          {t(editor.mode === 'create' ? 'cron.createTask' : 'cron.editor.save')}
        </button>
      </div>
    </form>
  );
}

function LabeledInput({ label, value, onChange, required = false, mono = false, placeholder }: {
  label: string;
  value: string;
  onChange(value: string): void;
  required?: boolean;
  mono?: boolean;
  placeholder?: string;
}) {
  return (
    <label className="min-w-0 text-xs font-medium text-ink">
      {label}
      <input
        className={`settings-input mt-1 w-full min-w-0 ${mono ? 'font-mono' : ''}`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
        placeholder={placeholder}
      />
    </label>
  );
}

function LabeledTextarea({ label, value, onChange, rows, required = false, mono = false }: {
  label: string;
  value: string;
  onChange(value: string): void;
  rows: number;
  required?: boolean;
  mono?: boolean;
}) {
  return (
    <label className="block min-w-0 text-xs font-medium text-ink">
      {label}
      <textarea
        className={`settings-input mt-1 w-full min-w-0 resize-y ${mono ? 'font-mono' : ''}`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={rows}
        required={required}
      />
    </label>
  );
}

function RadioChoice({ name, label, checked, onChange }: { name: string; label: string; checked: boolean; onChange(): void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-xs text-ink">
      <input type="radio" name={name} checked={checked} onChange={onChange} />
      {label}
    </label>
  );
}

function ActionButton({ label, icon: Icon, onClick, disabled, destructive = false, title }: {
  label: string;
  icon: typeof Pencil;
  onClick(): void;
  disabled: boolean;
  destructive?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      className={`flex h-8 items-center gap-1.5 border px-2.5 text-xs font-medium transition-colors ${destructive
        ? 'border-rose-200 bg-surface text-rose-700 hover:bg-rose-50'
        : 'border-line-warm-200 bg-surface text-ink hover:bg-surface-base-warm'} disabled:cursor-not-allowed disabled:opacity-50`}
      onClick={onClick}
      disabled={disabled}
      title={title}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </button>
  );
}

function DetailRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="grid min-w-0 grid-cols-[104px_minmax(0,1fr)] gap-3">
      <dt className="text-ink-warm-500">{label}</dt>
      <dd className={`min-w-0 break-all text-ink-warm-800 ${mono ? 'font-mono text-[11px]' : ''}`}>{value}</dd>
    </div>
  );
}

function ContentBlock({ label, content }: { label: string; content: string }) {
  return (
    <div className="min-w-0">
      <p className="text-ink-warm-500">{label}</p>
      <pre className="mt-1 max-h-64 min-w-0 overflow-auto whitespace-pre-wrap break-words border border-line-warm-200 bg-surface p-3 font-mono text-[11px] leading-5 text-ink-warm-800">{content}</pre>
    </div>
  );
}

function StatusBadge({ label, tone }: { label: string; tone: 'neutral' | 'success' | 'warning' }) {
  const toneClass = tone === 'success'
    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
    : tone === 'warning'
      ? 'border-amber-200 bg-amber-50 text-amber-800'
      : 'border-line-warm-200 bg-surface text-ink-warm-600';
  return <span className={`border px-2 py-0.5 text-[11px] ${toneClass}`}>{label}</span>;
}

function updateHeaderRow(
  editor: CronTaskFormModel,
  setEditor: (editor: CronTaskFormModel) => void,
  index: number,
  patch: Partial<CronHttpHeader>,
) {
  setEditor({
    ...editor,
    httpHeaders: editor.httpHeaders.map((header, rowIndex) => rowIndex === index ? { ...header, ...patch } : header),
  });
}

function localizedTargetActionLabel(action: CronTaskTargetAction, t: Translate): string {
  switch (action) {
    case 'update': return t('cron.action.save');
    case 'delete': return t('cron.action.delete');
    case 'enable': return t('cron.action.enable');
    case 'disable': return t('cron.action.disable');
  }
}

function localizedRemainingRuns(remainingRuns: number | null, t: Translate): string {
  if (remainingRuns === null) return t('cron.remaining.unlimited');
  if (remainingRuns === 0) return t('cron.remaining.exhausted');
  return t('cron.remaining.summary', { count: remainingRuns });
}

function localizedScheduleSummary(
  task: Pick<CronTask, 'cronExpression' | 'nextRunAt'>,
  t: Translate,
): string {
  return task.nextRunAt === null
    ? t('cron.schedule.none', { expression: task.cronExpression })
    : t('cron.schedule.next', { expression: task.cronExpression, value: task.nextRunAt });
}

function localizedRunTrigger(trigger: CronRun['trigger'], t: Translate): string {
  return t(trigger === 'manual' ? 'cron.history.trigger.manual' : 'cron.history.trigger.retry');
}

function localizedRunResult(run: CronRun, t: Translate): string {
  if (run.result) return run.result.summary;
  if (run.failure) {
    return t('cron.history.failure', {
      code: run.failure.code,
      retryable: run.failure.retryable ? t('cron.history.retryable') : '',
    });
  }
  return t('pipeline.duration.unrecorded');
}
