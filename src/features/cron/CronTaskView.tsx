import {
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
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';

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
  cronTaskRemainingRunsSummary,
  cronTaskScheduleSummary,
  cronTaskStatusPresentation,
} from '../../domain/cronTaskPresentation';
import {
  CRON_RUN_STATUS_OPTIONS,
  cronRunResultSummary,
  cronRunCanRetry,
  cronRunStatusPresentation,
  cronRunTriggerLabel,
} from '../../domain/cronRunPresentation';
import type { CronRun } from '../../domain/cronRun';
import {
  EMPTY_CRON_TASK_TARGET_OPERATION,
  type CronTaskState,
  type CronTaskTargetAction,
} from '../../shared/cronTaskState';
import { EMPTY_CRON_RUN_OPERATION, type CronRunState } from '../../shared/cronRunState';

interface CronTaskViewProps {
  state: CronTaskState;
  runState?: CronRunState;
}

export function CronTaskView({ state, runState = undefined }: CronTaskViewProps) {
  const [editor, setEditor] = useState<CronTaskFormModel | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const headerRowCounterRef = useRef(0);
  const selectedTask = state.snapshot?.tasks.find((task) => task.id === state.selectedTaskId) ?? null;
  const selectedOperation = selectedTask
    ? state.targetOperations[selectedTask.id] ?? EMPTY_CRON_TASK_TARGET_OPERATION
    : EMPTY_CRON_TASK_TARGET_OPERATION;
  const selectedRuns = selectedTask && runState?.snapshot
    ? runState.snapshot.runs.filter((run) => run.taskId === selectedTask.id)
    : [];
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
      setValidationError('请检查名称、Cron 表达式、剩余次数以及动作配置');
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
        正在加载 Cron 任务
      </div>
    );
  }

  if (!state.snapshot && state.loadError) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-auto p-6">
        <div className="max-w-md text-center" role="alert">
          <CalendarClock className="mx-auto mb-3 h-8 w-8 text-amber-600" aria-hidden="true" />
          <p className="text-sm font-medium text-stone-800">Cron 任务目录不可用</p>
          <p className="mt-1 break-words text-xs text-stone-600">{state.loadError}</p>
          <button type="button" className="settings-secondary-button mt-4" onClick={() => void state.refresh()}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            重试
          </button>
        </div>
      </div>
    );
  }

  const tasks = state.snapshot?.tasks ?? [];

  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-stone-50"
      data-testid="cron-task-view"
      aria-labelledby="cron-task-heading"
    >
      <header className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-stone-200 bg-white px-5 py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-emerald-700" aria-hidden="true" />
            <h2 id="cron-task-heading" className="text-base font-semibold text-stone-900">Cron 任务</h2>
          </div>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-stone-600">
            {state.snapshot?.capabilities.persistence === 'config'
              ? '配置数据库持久化 · UTC 排期；不会执行脚本、网络请求或模型调用。'
              : 'Mock · 仅当前会话 · UTC 模拟排期；不会执行脚本、网络请求或模型调用。'}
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
            刷新
          </button>
          <button type="button" className="settings-primary-button" onClick={openCreate} disabled={state.createPending}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            新建任务
          </button>
          {runState ? (
            <label className="flex items-center gap-2 text-xs text-stone-600">
              <span className="sr-only">运行状态筛选</span>
              <select
                className="settings-input h-8 w-28"
                aria-label="运行状态筛选"
                value={runState.statusFilter ?? 'all'}
                onChange={(event) => runState.setStatusFilter(
                  event.target.value === 'all' ? null : event.target.value as 'succeeded' | 'failed',
                )}
              >
                {CRON_RUN_STATUS_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>{option.label}</option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
      </header>

      {state.loadError ? (
        <div className="mx-5 mt-3 flex shrink-0 items-start justify-between gap-3 border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" role="alert">
          <span className="min-w-0 break-words">
            {state.showingRetainedData ? '当前显示上次成功数据。' : null} {state.loadError}
          </span>
          <button type="button" className="shrink-0 underline" onClick={() => void state.refresh()}>重试</button>
        </div>
      ) : null}

      {state.feedback ? (
        <div className="mx-5 mt-3 flex shrink-0 items-center justify-between gap-3 border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900" role="status" aria-live="polite">
          <span>{state.feedback}</span>
          <button type="button" className="icon-button h-7 w-7" aria-label="关闭成功提示" onClick={state.clearFeedback}>
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {runState?.loadError ? (
        <div className="mx-5 mt-3 flex shrink-0 items-start justify-between gap-3 border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" role="alert">
          <span className="min-w-0 break-words">
            {runState.showingRetainedData ? '当前显示上次成功的运行历史。' : null} {runState.loadError}
          </span>
          <button type="button" className="shrink-0 underline" onClick={() => void runState.refresh()}>重试</button>
        </div>
      ) : null}

      {runState?.feedback ? (
        <div className="mx-5 mt-3 flex shrink-0 items-center justify-between gap-3 border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900" role="status" aria-live="polite">
          <span>{runState.feedback}</span>
          <button type="button" className="icon-button h-7 w-7" aria-label="关闭运行提示" onClick={runState.clearFeedback}>
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {tasks.length === 0 && !editor ? (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-6">
          <div className="max-w-md text-center">
            <CalendarClock className="mx-auto h-9 w-9 text-stone-400" aria-hidden="true" />
            <p className="mt-3 text-sm font-medium text-stone-800">暂无 Cron 任务</p>
            <p className="mt-1 text-xs leading-5 text-stone-600">创建 Bash、HTTP 或 Prompt 配置开始管理模拟排期。</p>
            <button type="button" className="settings-primary-button mt-4" onClick={openCreate}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              新建任务
            </button>
          </div>
        </div>
      ) : (
        <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 overflow-y-auto overflow-x-hidden lg:grid-cols-[minmax(230px,0.76fr)_minmax(0,2.24fr)] lg:overflow-hidden">
          <nav className="min-h-[220px] min-w-0 border-b border-stone-200 bg-white p-3 lg:min-h-0 lg:overflow-y-auto lg:border-b-0 lg:border-r" aria-label="Cron 任务列表">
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

          <main className="min-h-0 min-w-0 overflow-x-hidden bg-stone-50 lg:overflow-y-auto">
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
              <div className="flex min-h-[260px] items-center justify-center p-6 text-sm text-stone-500">
                选择一个 Cron 任务查看详情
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
  const status = cronTaskStatusPresentation(task);
  const kind = cronTaskKindPresentation(task.action.kind);
  return (
    <button
      type="button"
      className={`w-full border px-3 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${selected
        ? 'border-emerald-300 bg-emerald-50'
        : 'border-stone-200 bg-white hover:border-stone-300 hover:bg-stone-50'}`}
      aria-pressed={selected}
      disabled={disabled}
      onClick={onSelect}
    >
      <span className="flex min-w-0 items-start justify-between gap-2">
        <span className="min-w-0">
          <span className="block break-words text-sm font-medium text-stone-900">{task.name}</span>
          <span className="mt-1 block text-xs text-stone-500">{kind.label} · {status.label}</span>
        </span>
        <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-stone-400" aria-hidden="true" />
      </span>
      <span className="mt-2 block break-all font-mono text-[11px] text-stone-600">{task.cronExpression}</span>
      <span className="mt-1 block text-[11px] text-stone-500">{cronTaskRemainingRunsSummary(task.remainingRuns)}</span>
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
  const status = cronTaskStatusPresentation(task);
  const taskRunOperation = runState?.operations[task.id] ?? EMPTY_CRON_RUN_OPERATION;
  const runPending = taskRunOperation.pendingAction === 'run';
  const pending = operation.pendingAction !== null || runPending;
  const enableBlocked = !task.enabled && task.remainingRuns === 0;
  const runBlocked = !runState || !task.enabled || task.remainingRuns === 0;
  return (
    <div className="min-w-0 p-4 sm:p-5">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3 border-b border-stone-200 pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="break-words text-base font-semibold text-stone-900">{task.name}</h3>
            <StatusBadge label={status.label} tone={status.tone} />
            <span className="border border-stone-200 bg-white px-2 py-0.5 text-[11px] text-stone-600">
              {cronTaskKindPresentation(task.action.kind).label}
            </span>
          </div>
          {task.description ? <p className="mt-2 max-w-3xl break-words text-xs leading-5 text-stone-600">{task.description}</p> : null}
          <p className="mt-2 break-all font-mono text-[11px] text-stone-500">{task.id} · revision {task.revision}</p>
        </div>
        <div className="flex min-w-0 w-full flex-wrap items-center gap-2 xl:w-auto xl:shrink-0">
          <ActionButton
            label="模拟运行 Cron 任务"
            icon={Play}
            onClick={() => runState && void runState.runTask(task, catalogRevision)}
            disabled={pending || runBlocked}
            title={!task.enabled
              ? task.remainingRuns === 0 ? '已耗尽任务不能运行' : '请先启用任务'
              : undefined}
          />
          <ActionButton label="编辑 Cron 任务" icon={Pencil} onClick={onEdit} disabled={pending} />
          <ActionButton
            label={task.enabled ? '停用 Cron 任务' : '启用 Cron 任务'}
            icon={task.enabled ? CirclePause : CirclePlay}
            onClick={onToggle}
            disabled={pending || enableBlocked}
            title={enableBlocked ? '已耗尽任务不能启用，请先编辑剩余次数' : undefined}
          />
          <ActionButton label="删除 Cron 任务" icon={Trash2} onClick={onDelete} disabled={pending} destructive />
        </div>
      </div>

      {pending ? (
        <div className="mt-3 flex items-center gap-2 border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900" role="status" aria-live="polite">
          <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          {runPending ? '正在模拟运行' : `${targetActionLabel(operation.pendingAction!)}处理中`}
        </div>
      ) : null}
      {operation.error ? (
        <div className="mt-3 flex items-start justify-between gap-3 border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900" role="alert">
          <span className="min-w-0 break-words">{operation.error}</span>
          <span className="flex shrink-0 gap-2">
            {operation.retryAvailable ? <button type="button" className="underline" onClick={onRetry}>重试</button> : null}
            <button type="button" className="underline" onClick={onDismissError}>关闭</button>
          </span>
        </div>
      ) : null}
      {taskRunOperation.error ? (
        <div className="mt-3 flex items-start justify-between gap-3 border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900" role="alert">
          <span className="min-w-0 break-words">{taskRunOperation.error}</span>
          <button type="button" className="shrink-0 underline" onClick={() => runState?.clearOperation(task.id)}>关闭</button>
        </div>
      ) : null}

      <div className="mt-5 grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-2">
        <section className="min-w-0 border-t border-stone-200 pt-4" aria-labelledby="cron-schedule-heading">
          <h4 id="cron-schedule-heading" className="text-xs font-semibold uppercase text-stone-500">排期与次数</h4>
          <dl className="mt-3 space-y-3 text-xs">
            <DetailRow label="Cron 表达式" value={task.cronExpression} mono />
            <DetailRow label="剩余运行" value={cronTaskRemainingRunsSummary(task.remainingRuns)} />
            <DetailRow label="排期状态" value={cronTaskScheduleSummary(task)} mono />
            <DetailRow label="创建时间" value={task.createdAt} mono />
            <DetailRow label="更新时间" value={task.updatedAt} mono />
          </dl>
        </section>
        <section className="min-w-0 border-t border-stone-200 pt-4" aria-labelledby="cron-action-heading">
          <h4 id="cron-action-heading" className="text-xs font-semibold uppercase text-stone-500">动作配置</h4>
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
  switch (action.kind) {
    case 'bash':
      return (
        <div className="mt-3 min-w-0 space-y-3 text-xs">
          <DetailRow label="工作目录" value={action.workingDirectory ?? '未设置'} mono />
          <ContentBlock label="脚本" content={action.script} />
        </div>
      );
    case 'http':
      return (
        <div className="mt-3 min-w-0 space-y-3 text-xs">
          <DetailRow label="请求" value={`${action.method} ${action.url}`} mono />
          <ContentBlock
            label="Headers"
            content={action.headers.length === 0
              ? '未设置'
              : action.headers.map((header) => `${header.name}: ${header.value}`).join('\n')}
          />
          <ContentBlock label="Body" content={action.body ?? '未设置'} />
        </div>
      );
    case 'prompt':
      return (
        <div className="mt-3 min-w-0 space-y-3 text-xs">
          <DetailRow label="工作目录" value={action.workingDirectory ?? '未设置'} mono />
          <ContentBlock label="Prompt" content={action.prompt} />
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
  const persistedRunHistory = runState.snapshot?.capabilities.persistence === 'config';
  return (
    <section className="mt-6 min-w-0 border-t border-stone-200 pt-4" aria-labelledby="cron-run-history-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 id="cron-run-history-heading" className="text-xs font-semibold uppercase text-stone-500">运行历史</h4>
          <p className="mt-1 text-[11px] text-stone-500">
            {persistedRunHistory
              ? '运行历史持久化于配置数据库；仅记录模拟执行，不会执行脚本、网络请求或模型调用。'
              : '仅记录 Mock 模拟回执，不会执行动作。'}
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
          刷新历史
        </button>
      </div>

      {runState.loading && runs.length === 0 ? (
        <div className="mt-3 flex items-center gap-2 border border-stone-200 bg-white px-3 py-3 text-xs text-stone-500" role="status">
          <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          正在加载运行历史
        </div>
      ) : runs.length === 0 ? (
        <div className="mt-3 border border-dashed border-stone-300 bg-white px-3 py-4 text-xs text-stone-500">
          该任务暂无运行记录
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
  const status = cronRunStatusPresentation(run.status);
  const operation = runState.operations[run.id] ?? EMPTY_CRON_RUN_OPERATION;
  const promptHandoffAvailable = run.result?.kind === 'prompt'
    && run.result.handoffAvailable
    && run.handoff === null;
  return (
    <li className="min-w-0 border border-stone-200 bg-white p-3">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <RunStatusBadge status={run.status} label={status.label} />
            <span className="text-[11px] text-stone-500">{cronRunTriggerLabel(run.trigger)} · attempt {run.attempt}</span>
          </div>
          <p className="mt-1 break-all font-mono text-[11px] text-stone-500">{run.id} · {run.completedAt}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {cronRunCanRetry(run) ? (
            <ActionButton
              label="重试运行"
              icon={RotateCcw}
              onClick={() => void runState.retryRun(run, task, catalogRevision)}
              disabled={operation.pendingAction !== null || task.remainingRuns === 0 || !task.enabled}
              title={!task.enabled ? '请先启用任务后重试' : undefined}
            />
          ) : null}
          {promptHandoffAvailable ? (
            <ActionButton
              label="发送到工作台"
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
          {operation.pendingAction === 'handoff' ? '正在发送 Prompt' : operation.pendingAction === 'retry' ? '正在重试运行' : '正在模拟运行'}
        </div>
      ) : null}
      {operation.error ? (
        <div className="mt-2 flex items-start justify-between gap-2 border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] text-rose-900" role="alert">
          <span className="min-w-0 break-words">{operation.error}</span>
          <button type="button" className="shrink-0 underline" onClick={() => runState.clearOperation(run.id)}>关闭</button>
        </div>
      ) : null}

      <div className="mt-3 grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2">
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-stone-500">结果</p>
          <p className="mt-1 break-words text-xs text-stone-800">{cronRunResultSummary(run)}</p>
          {run.failure ? (
            <p className="mt-1 flex items-start gap-1 break-words text-[11px] text-rose-700">
              <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {run.failure.message}
            </p>
          ) : null}
          {run.handoff ? (
            <p className="mt-1 break-all text-[11px] text-emerald-700">已发送到会话 {run.handoff.conversationId} · 消息 {run.handoff.messageId}</p>
          ) : null}
        </div>
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-stone-500">日志</p>
          <div className="mt-1 max-h-24 min-w-0 overflow-auto border border-stone-200 bg-stone-50 p-2">
            <ul className="space-y-1 text-[11px] leading-4 text-stone-700">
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
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-200 pb-4">
        <div>
          <h3 id="cron-editor-heading" className="text-base font-semibold text-stone-900">{editor.mode === 'create' ? '新建 Cron 任务' : '编辑 Cron 任务'}</h3>
          <p className="mt-1 text-xs text-stone-600">保存配置不会启动计时器或执行动作。</p>
        </div>
        <button type="button" className="icon-button h-8 w-8" aria-label="取消编辑 Cron 任务" onClick={onCancel} disabled={pending}>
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
          <LabeledInput label="任务名称" value={editor.name} onChange={(value) => update('name', value)} required />
          <LabeledInput
            label="Cron 表达式"
            value={editor.cronExpression}
            onChange={(value) => update('cronExpression', value)}
            required
            mono
            placeholder="0 9 * * MON-FRI"
          />
        </div>
        <LabeledTextarea label="描述" value={editor.description} onChange={(value) => update('description', value)} rows={2} />

        <div className="grid min-w-0 grid-cols-1 gap-5 md:grid-cols-2">
          <fieldset className="min-w-0">
            <legend className="text-xs font-medium text-stone-700">剩余运行次数</legend>
            <div className="mt-2 flex flex-wrap gap-3">
              <RadioChoice
                name="cron-remaining-mode"
                label="有限次数"
                checked={editor.remainingRunsMode === 'finite'}
                onChange={() => update('remainingRunsMode', 'finite')}
              />
              <RadioChoice
                name="cron-remaining-mode"
                label="无限次"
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
                aria-label="有限运行次数"
                value={editor.remainingRuns}
                onChange={(event) => update('remainingRuns', event.target.value)}
                required
              />
            ) : null}
          </fieldset>
          {editor.mode === 'create' ? (
            <label className="flex min-w-0 items-start gap-2 text-xs text-stone-700">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-emerald-700"
                checked={editor.initialEnabled}
                onChange={(event) => update('initialEnabled', event.target.checked)}
              />
              <span><strong className="font-medium">创建后启用</strong><br /><span className="text-stone-500">仅投影下次 UTC 时间，不执行任务。</span></span>
            </label>
          ) : null}
        </div>

        <fieldset className="min-w-0">
          <legend className="text-xs font-medium text-stone-700">任务类型</legend>
          <div className="mt-2 grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3">
            {CRON_TASK_KIND_OPTIONS.map((option) => (
              <label key={option.id} className={`min-w-0 cursor-pointer border px-3 py-2 ${editor.kind === option.id ? 'border-emerald-400 bg-emerald-50' : 'border-stone-200 bg-white'}`}>
                <span className="flex items-center gap-2 text-xs font-medium text-stone-800">
                  <input
                    type="radio"
                    name="cron-task-kind"
                    value={option.id}
                    checked={editor.kind === option.id}
                    onChange={() => update('kind', option.id)}
                  />
                  {option.label}
                </span>
                <span className="mt-1 block break-words text-[11px] leading-4 text-stone-500">{option.description}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {editor.kind === 'bash' ? (
          <div className="space-y-4">
            <LabeledTextarea label="Bash 脚本" value={editor.bashScript} onChange={(value) => update('bashScript', value)} rows={8} required mono />
            <LabeledInput label="工作目录" value={editor.bashWorkingDirectory} onChange={(value) => update('bashWorkingDirectory', value)} mono />
          </div>
        ) : null}

        {editor.kind === 'http' ? (
          <div className="min-w-0 space-y-4">
            <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-[150px_minmax(0,1fr)]">
              <label className="min-w-0 text-xs font-medium text-stone-700">
                HTTP Method
                <select className="settings-input mt-1 w-full" value={editor.httpMethod} onChange={(event) => update('httpMethod', event.target.value as CronHttpMethod)}>
                  {CRON_HTTP_METHOD_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                </select>
              </label>
              <LabeledInput label="URL" value={editor.httpUrl} onChange={(value) => update('httpUrl', value)} required mono placeholder={CRON_TASK_FORM_URL_PLACEHOLDER} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-stone-700">Headers</span>
                <button
                  type="button"
                  className="settings-mini-button"
                  onClick={() => update('httpHeaders', appendCronTaskFormHeader(
                    editor.httpHeaders,
                    nextHeaderRowKey(),
                  ))}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  添加 Header
                </button>
              </div>
              {editor.httpHeaders.length === 0 ? <p className="mt-2 text-xs text-stone-500">未设置 Header</p> : null}
              <div className="mt-2 space-y-2">
                {editor.httpHeaders.map((header, index) => (
                  <div key={header.rowKey} className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_32px] gap-2">
                    <input
                      className="settings-input min-w-0"
                      aria-label={`Header ${index + 1} 名称`}
                      value={header.name}
                      onChange={(event) => updateHeaderRow(editor, setEditor, index, { name: event.target.value })}
                    />
                    <input
                      className="settings-input min-w-0"
                      type="password"
                      autoComplete="off"
                      aria-label={`Header ${index + 1} 值`}
                      value={header.value}
                      onChange={(event) => updateHeaderRow(editor, setEditor, index, { value: event.target.value })}
                    />
                    <button
                      type="button"
                      className="icon-button h-8 w-8"
                      aria-label={`移除 Header ${index + 1}`}
                      onClick={() => update('httpHeaders', editor.httpHeaders.filter((_, rowIndex) => rowIndex !== index))}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
            <LabeledTextarea label="HTTP Body" value={editor.httpBody} onChange={(value) => update('httpBody', value)} rows={6} mono />
          </div>
        ) : null}

        {editor.kind === 'prompt' ? (
          <div className="space-y-4">
            <LabeledTextarea label="Prompt" value={editor.prompt} onChange={(value) => update('prompt', value)} rows={8} required />
            <LabeledInput label="工作目录" value={editor.promptWorkingDirectory} onChange={(value) => update('promptWorkingDirectory', value)} mono />
          </div>
        ) : null}
      </fieldset>

      <div className="mt-6 flex flex-wrap justify-end gap-2 border-t border-stone-200 pt-4">
        <button type="button" className="settings-secondary-button" onClick={onCancel} disabled={pending}>取消</button>
        <button type="submit" className="settings-primary-button" disabled={pending}>
          {pending ? <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          {editor.mode === 'create' ? '创建任务' : '保存更改'}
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
    <label className="min-w-0 text-xs font-medium text-stone-700">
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
    <label className="block min-w-0 text-xs font-medium text-stone-700">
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
    <label className="flex cursor-pointer items-center gap-2 text-xs text-stone-700">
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
        ? 'border-rose-200 bg-white text-rose-700 hover:bg-rose-50'
        : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50'} disabled:cursor-not-allowed disabled:opacity-50`}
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
      <dt className="text-stone-500">{label}</dt>
      <dd className={`min-w-0 break-all text-stone-800 ${mono ? 'font-mono text-[11px]' : ''}`}>{value}</dd>
    </div>
  );
}

function ContentBlock({ label, content }: { label: string; content: string }) {
  return (
    <div className="min-w-0">
      <p className="text-stone-500">{label}</p>
      <pre className="mt-1 max-h-64 min-w-0 overflow-auto whitespace-pre-wrap break-words border border-stone-200 bg-white p-3 font-mono text-[11px] leading-5 text-stone-800">{content}</pre>
    </div>
  );
}

function StatusBadge({ label, tone }: { label: string; tone: 'neutral' | 'success' | 'warning' }) {
  const toneClass = tone === 'success'
    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
    : tone === 'warning'
      ? 'border-amber-200 bg-amber-50 text-amber-800'
      : 'border-stone-200 bg-white text-stone-600';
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

function targetActionLabel(action: CronTaskTargetAction): string {
  switch (action) {
    case 'update': return '保存';
    case 'delete': return '删除';
    case 'enable': return '启用';
    case 'disable': return '停用';
  }
}
