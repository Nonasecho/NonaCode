import {
  AlertTriangle,
  BrainCircuit,
  Check,
  Database,
  Gauge,
  History,
  LoaderCircle,
  Merge,
  Play,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { ReactNode } from 'react';
import {
  MEMORY_ORGANIZER_FREQUENCIES,
  MEMORY_ORGANIZER_HISTORY_FILTERS,
  MEMORY_ORGANIZER_MODES,
  MEMORY_ORGANIZER_TARGET_SCOPES,
  type MemoryOrganizerAction,
  type MemoryOrganizerDecision,
  type MemoryOrganizerRisk,
  type MemoryOrganizerRunStatus,
  type MemoryQuotaLevel,
} from '../../domain/memoryOrganizer';
import {
  MEMORY_ORGANIZER_WEEKDAY_OPTIONS,
  memoryOrganizerActionPresentation,
  memoryOrganizerApplyStatePresentation,
  memoryOrganizerFrequencyLabel,
  memoryOrganizerHistoryFilterLabel,
  memoryOrganizerModeLabel,
  memoryOrganizerRiskPresentation,
  memoryOrganizerRunCanApply,
  memoryOrganizerRunStatusPresentation,
  memoryOrganizerRunTriggerLabel,
  memoryOrganizerTargetScopeLabel,
  memoryQuotaLevelPresentation,
  type MemoryOrganizerTone,
} from '../../domain/memoryOrganizerPresentation';
import type { MemoryOrganizerState } from './useMemoryOrganizerState';

export function MemoryOrganizerView({ state }: { state: MemoryOrganizerState }) {
  const draft = state.settingsDraft;
  const busy = state.pending !== null;
  const settingsChanged = Boolean(state.settings && draft && !settingsDraftMatches(state.settings, draft));
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-slate-50/70"
      data-testid="memory-organizer-view"
      aria-busy={busy || state.settingsLoading || state.quotaLoading || state.historyLoading || state.runLoading}
    >
      <header className="shrink-0 border-b border-slate-200 bg-white px-5 py-4">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <BrainCircuit size={19} className="shrink-0 text-cyan-700" aria-hidden="true" />
              <h1 className="text-[18px] font-semibold text-slate-900">Memory Organizer</h1>
              <StatusChip tone="cyan">Mock</StatusChip>
              <StatusChip tone="amber">会话内</StatusChip>
            </div>
            <p className="mt-1 text-[10px] text-slate-500">
              {state.settings?.nextRunAt ? `下次计划 ${formatTimestamp(state.settings.nextRunAt)}` : '未安排后台运行'}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              className="inline-flex h-9 w-9 items-center justify-center rounded-[7px] border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 disabled:opacity-50"
              onClick={() => void state.refreshAll()}
              disabled={busy || state.settingsLoading || state.quotaLoading || state.historyLoading}
              aria-label="刷新 Organizer"
              title="刷新"
            >
              {state.settingsLoading || state.quotaLoading || state.historyLoading
                ? <LoaderCircle size={15} className="animate-spin" aria-hidden="true" />
                : <RefreshCw size={15} aria-hidden="true" />}
            </button>
            <button
              type="button"
              className="inline-flex h-9 items-center justify-center gap-2 rounded-[7px] bg-cyan-700 px-4 text-[12px] font-medium text-white shadow-sm hover:bg-cyan-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 disabled:cursor-not-allowed disabled:opacity-50"
              onClick={() => void state.runNow()}
              disabled={busy || !state.settings?.model}
            >
              {state.pending === 'run-now'
                ? <LoaderCircle size={15} className="animate-spin" aria-hidden="true" />
                : <Play size={15} aria-hidden="true" />}
              立即运行
            </button>
          </div>
        </div>
      </header>

      <OrganizerFeedback state={state} />

      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 overflow-y-auto overflow-x-hidden xl:grid-cols-[minmax(300px,0.7fr)_minmax(0,1.45fr)] xl:overflow-hidden xl:divide-x xl:divide-slate-200">
        <aside className="min-w-0 bg-white xl:min-h-0 xl:overflow-y-auto" aria-label="Organizer 设置与配额">
          <section className="min-w-0 border-b border-slate-200 px-5 py-4" aria-labelledby="organizer-settings-title">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ShieldCheck size={15} className="text-slate-400" aria-hidden="true" />
                <h2 id="organizer-settings-title" className="text-[12px] font-semibold text-slate-800">运行设置</h2>
              </div>
              {state.settings ? <span className="text-[9px] text-slate-400">rev {state.settings.revision}</span> : null}
            </div>
            {!draft && state.settingsLoading ? (
              <InlineLoading label="正在读取设置" />
            ) : !draft ? (
              <InlineError message={state.settingsError ?? 'Organizer 设置不可用'} onRetry={() => void state.refreshSettings()} />
            ) : (
              <fieldset className="mt-4 min-w-0 space-y-4 disabled:opacity-60" disabled={busy}>
                <label className="flex min-w-0 cursor-pointer items-center justify-between gap-4 border-b border-slate-100 pb-3">
                  <span className="min-w-0">
                    <span className="block text-[11px] font-medium text-slate-700">启用计划整理</span>
                    <span className="mt-0.5 block text-[9px] text-slate-400">仅展示 Mock 计划，不启动 host timer</span>
                  </span>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={draft.enabled}
                    onChange={(event) => state.setSettingsDraft({ ...draft, enabled: event.target.checked })}
                    className="h-4 w-4 shrink-0 accent-cyan-700"
                  />
                </label>

                <label className="block min-w-0 text-[10px] font-medium text-slate-600">
                  Model
                  <select
                    value={draft.model?.id ?? ''}
                    onChange={(event) => {
                      const model = state.models.find((candidate) => candidate.id === event.target.value) ?? null;
                      state.setSettingsDraft({ ...draft, model });
                    }}
                    className="mt-1.5 h-9 w-full min-w-0 rounded-[7px] border border-slate-200 bg-white px-3 text-[11px] text-slate-800 outline-none focus:border-cyan-300 focus:ring-2 focus:ring-cyan-100"
                  >
                    <option value="">未配置</option>
                    {state.models.map((model) => (
                      <option key={model.id} value={model.id}>{model.label} · {model.providerId}</option>
                    ))}
                  </select>
                </label>

                <div className="grid min-w-0 grid-cols-2 gap-3">
                  <label className="min-w-0 text-[10px] font-medium text-slate-600">
                    频率
                    <select
                      value={draft.frequency}
                      onChange={(event) => {
                        const frequency = MEMORY_ORGANIZER_FREQUENCIES.find((value) => value === event.target.value);
                        if (frequency) state.setSettingsDraft({
                          ...draft,
                          frequency,
                          weekday: frequency === 'weekly' ? (draft.weekday ?? 1) : null,
                        });
                      }}
                      className="mt-1.5 h-9 w-full min-w-0 rounded-[7px] border border-slate-200 bg-white px-3 text-[11px] text-slate-800 outline-none focus:border-cyan-300 focus:ring-2 focus:ring-cyan-100"
                    >
                      {MEMORY_ORGANIZER_FREQUENCIES.map((frequency) => (
                        <option key={frequency} value={frequency}>{memoryOrganizerFrequencyLabel(frequency)}</option>
                      ))}
                    </select>
                  </label>
                  <label className="min-w-0 text-[10px] font-medium text-slate-600">
                    时间
                    <input
                      type="time"
                      value={draft.localTime}
                      onChange={(event) => state.setSettingsDraft({ ...draft, localTime: event.target.value })}
                      className="mt-1.5 h-9 w-full min-w-0 rounded-[7px] border border-slate-200 bg-white px-3 text-[11px] text-slate-800 outline-none focus:border-cyan-300 focus:ring-2 focus:ring-cyan-100"
                    />
                  </label>
                </div>

                {draft.frequency === 'weekly' ? (
                  <label className="block min-w-0 text-[10px] font-medium text-slate-600">
                    每周日期
                    <select
                      value={draft.weekday ?? 1}
                      onChange={(event) => state.setSettingsDraft({ ...draft, weekday: Number(event.target.value) })}
                      className="mt-1.5 h-9 w-full min-w-0 rounded-[7px] border border-slate-200 bg-white px-3 text-[11px] text-slate-800 outline-none focus:border-cyan-300 focus:ring-2 focus:ring-cyan-100"
                    >
                      {MEMORY_ORGANIZER_WEEKDAY_OPTIONS.map((weekday) => (
                        <option key={weekday.value} value={weekday.value}>{weekday.label}</option>
                      ))}
                    </select>
                  </label>
                ) : null}

                <label className="block min-w-0 text-[10px] font-medium text-slate-600">
                  目标范围
                  <select
                    value={draft.targetScope}
                    onChange={(event) => {
                      const targetScope = MEMORY_ORGANIZER_TARGET_SCOPES.find((value) => value === event.target.value);
                      if (targetScope) state.setSettingsDraft({ ...draft, targetScope });
                    }}
                    className="mt-1.5 h-9 w-full min-w-0 rounded-[7px] border border-slate-200 bg-white px-3 text-[11px] text-slate-800 outline-none focus:border-cyan-300 focus:ring-2 focus:ring-cyan-100"
                  >
                    {MEMORY_ORGANIZER_TARGET_SCOPES.map((scope) => (
                      <option key={scope} value={scope}>{memoryOrganizerTargetScopeLabel(scope)}</option>
                    ))}
                  </select>
                </label>

                <fieldset className="min-w-0">
                  <legend className="text-[10px] font-medium text-slate-600">模式</legend>
                  <div className="mt-1.5 grid h-9 grid-cols-3 overflow-hidden rounded-[7px] border border-slate-200 bg-slate-50">
                    {MEMORY_ORGANIZER_MODES.map((mode) => (
                      <label key={mode} className={`flex min-w-0 cursor-pointer items-center justify-center border-r border-slate-200 px-1 text-[9px] last:border-r-0 ${draft.mode === mode
                        ? 'bg-cyan-50 font-medium text-cyan-800'
                        : 'text-slate-500 hover:bg-white'}`}>
                        <input
                          type="radio"
                          name="organizer-mode"
                          value={mode}
                          checked={draft.mode === mode}
                          onChange={() => state.setSettingsDraft({ ...draft, mode })}
                          className="sr-only"
                        />
                        {memoryOrganizerModeLabel(mode)}
                      </label>
                    ))}
                  </div>
                </fieldset>

                <button
                  type="button"
                  className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-[7px] border border-cyan-200 bg-cyan-50 text-[11px] font-medium text-cyan-800 hover:bg-cyan-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 disabled:opacity-50"
                  onClick={() => void state.saveSettings()}
                  disabled={!settingsChanged || busy}
                >
                  {state.pending === 'settings-update'
                    ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
                    : <Save size={14} aria-hidden="true" />}
                  保存设置
                </button>
              </fieldset>
            )}
          </section>

          <QuotaSection state={state} />

          <section className="min-w-0 px-5 py-4" aria-labelledby="memory-danger-title">
            <h2 id="memory-danger-title" className="text-[11px] font-semibold text-rose-800">Memory 数据</h2>
            <p className="mt-1 break-words text-[9px] leading-4 text-slate-500">清空 canonical Mock Memory，保留 Organizer 设置与审计历史。</p>
            <button
              type="button"
              className="mt-3 inline-flex h-8 items-center gap-2 rounded-[7px] border border-rose-200 bg-white px-3 text-[10px] font-medium text-rose-700 hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 disabled:opacity-50"
              onClick={() => void state.clearMemory()}
              disabled={busy || !state.quota}
            >
              {state.pending === 'memory-clear'
                ? <LoaderCircle size={13} className="animate-spin" aria-hidden="true" />
                : <Trash2 size={13} aria-hidden="true" />}
              清空全部 Memory
            </button>
          </section>
        </aside>

        <main className="grid min-h-0 min-w-0 grid-cols-1 bg-slate-50/70 lg:grid-cols-[250px_minmax(0,1fr)] lg:divide-x lg:divide-slate-200 xl:overflow-hidden" aria-label="Organizer 运行记录">
          <HistoryPane state={state} />
          <ReportPane state={state} />
        </main>
      </div>
    </div>
  );
}

function QuotaSection({ state }: { state: MemoryOrganizerState }) {
  const quota = state.quota;
  const presentation = memoryQuotaLevelPresentation(quota?.level ?? 'normal');
  return (
    <section className="min-w-0 border-b border-slate-200 px-5 py-4" aria-labelledby="memory-quota-title">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Gauge size={15} className="text-slate-400" aria-hidden="true" />
          <h2 id="memory-quota-title" className="text-[12px] font-semibold text-slate-800">配额</h2>
        </div>
        {quota ? <StatusChip tone={presentation.tone}>{presentation.label}</StatusChip> : null}
      </div>
      {!quota && state.quotaLoading ? (
        <InlineLoading label="正在计算配额" />
      ) : !quota ? (
        <InlineError message={state.quotaError ?? 'Memory 配额不可用'} onRetry={() => void state.refreshQuota()} />
      ) : (
        <>
          {quota.level !== 'normal' ? (
            <div className={`mt-3 flex min-w-0 items-start gap-2 rounded-[7px] border px-3 py-2 text-[9px] leading-4 ${quotaWarningClasses(quota.level)}`} role="status">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">最紧张范围剩余 {Math.min(...quota.rows.map((row) => row.headroom))} 条。</span>
            </div>
          ) : null}
          <div className="mt-3 min-w-0 divide-y divide-slate-100 border-y border-slate-200">
            {quota.rows.map((row) => (
              <div key={`${row.scope}:${row.workspacePath ?? ''}`} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-3 py-3 text-[9px]">
                <div className="min-w-0">
                  <p className="break-all font-medium text-slate-700">{row.scope === 'global' ? 'Global' : row.workspacePath}</p>
                  <p className="mt-1 text-slate-400">未审核 {row.unreviewedCount} · 已归档 {row.archivedCount} · 最早 {row.oldestUnreviewedAgeDays ?? 0} 天</p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="font-mono font-semibold text-slate-700">{row.used} / {row.limit}</p>
                  <p className="mt-1 text-slate-400">剩余 {row.headroom}</p>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function HistoryPane({ state }: { state: MemoryOrganizerState }) {
  const history = state.history;
  return (
    <section className="flex min-h-[260px] min-w-0 flex-col bg-white lg:min-h-0" aria-labelledby="organizer-history-title">
      <div className="shrink-0 border-b border-slate-200 px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History size={14} className="text-slate-400" aria-hidden="true" />
            <h2 id="organizer-history-title" className="text-[11px] font-semibold text-slate-800">运行历史</h2>
          </div>
          <button
            type="button"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-slate-500 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 disabled:opacity-40"
            onClick={() => void state.clearHistory()}
            disabled={state.pending !== null || !history || history.runs.length === 0}
            aria-label="清空 Organizer 历史"
            title="清空历史"
          >
            {state.pending === 'history-clear'
              ? <LoaderCircle size={13} className="animate-spin" aria-hidden="true" />
              : <Trash2 size={13} aria-hidden="true" />}
          </button>
        </div>
        <select
          aria-label="Organizer 历史状态"
          value={state.statusFilter}
          onChange={(event) => {
            const filter = MEMORY_ORGANIZER_HISTORY_FILTERS.find((value) => value === event.target.value);
            if (filter) void state.selectStatusFilter(filter);
          }}
          className="mt-3 h-8 w-full min-w-0 rounded-[7px] border border-slate-200 bg-white px-2.5 text-[10px] text-slate-700 outline-none focus:border-cyan-300 focus:ring-2 focus:ring-cyan-100"
        >
          {MEMORY_ORGANIZER_HISTORY_FILTERS.map((filter) => (
            <option key={filter} value={filter}>{memoryOrganizerHistoryFilterLabel(filter)}</option>
          ))}
        </select>
      </div>
      {!history && state.historyLoading ? (
        <InlineLoading label="正在读取历史" />
      ) : !history ? (
        <InlineError message={state.historyError ?? 'Organizer 历史不可用'} onRetry={() => void state.refreshHistory()} />
      ) : history.runs.length === 0 ? (
        <div className="flex min-h-36 flex-1 items-center justify-center px-4 text-center text-[10px] text-slate-400">没有匹配的运行记录</div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto" role="listbox" aria-label="Organizer 运行记录">
          {history.runs.map((summary) => (
            <button
              key={summary.id}
              type="button"
              role="option"
              aria-selected={state.selectedRunId === summary.id}
              className={`w-full min-w-0 border-b border-slate-100 px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cyan-500 ${state.selectedRunId === summary.id
                ? 'bg-cyan-50/70'
                : 'bg-white hover:bg-slate-50'}`}
              onClick={() => void state.selectRun(summary.id)}
            >
              <span className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 truncate font-mono text-[9px] font-medium text-slate-700">{summary.id}</span>
                <RunStatusChip status={summary.status} />
              </span>
              <span className="mt-1.5 flex min-w-0 flex-wrap gap-x-2 gap-y-1 text-[9px] text-slate-400">
                <span>{memoryOrganizerRunTriggerLabel(summary.trigger)}</span>
                <span>{memoryOrganizerModeLabel(summary.mode)}</span>
                <span>{formatTimestamp(summary.startedAt)}</span>
              </span>
              <span className="mt-1.5 block text-[9px] text-slate-500">输入 {summary.inputCount} · 决策 {summary.totalDecisionCount} · 已应用 {summary.appliedDecisionCount}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function ReportPane({ state }: { state: MemoryOrganizerState }) {
  const run = state.run?.id === state.selectedRunId ? state.run : null;
  if (!state.selectedRunId) return <Centered icon={<History size={28} />} title="选择一条运行记录" />;
  if (!run && state.runLoading) return <Centered icon={<LoaderCircle size={26} className="animate-spin" />} title="正在读取报告" />;
  if (!run) return (
    <Centered
      icon={<AlertTriangle size={28} />}
      title="报告不可用"
      description={state.runError ?? undefined}
      actionLabel="重试"
      onAction={() => state.selectedRunId && void state.selectRun(state.selectedRunId)}
    />
  );
  const selected = new Set(state.selectedDecisionIds);
  return (
    <section className="min-h-0 min-w-0 overflow-y-auto px-5 py-4" aria-labelledby="organizer-report-title">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 id="organizer-report-title" className="break-all font-mono text-[13px] font-semibold text-slate-900">{run.id}</h2>
            <RunStatusChip status={run.status} />
            <StatusChip tone="slate">rev {run.revision}</StatusChip>
          </div>
          <p className="mt-1 text-[9px] text-slate-400">{run.model.label} · {memoryOrganizerTargetScopeLabel(run.targetScope)} · {formatTimestamp(run.startedAt)}</p>
        </div>
        {memoryOrganizerRunCanApply(run) ? (
          <button
            type="button"
            className="inline-flex h-9 shrink-0 items-center gap-2 rounded-[7px] bg-slate-900 px-4 text-[11px] font-medium text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 disabled:opacity-50"
            onClick={() => void state.applySelected()}
            disabled={state.pending !== null || selected.size === 0}
          >
            {state.pending === 'apply'
              ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
              : <Check size={14} aria-hidden="true" />}
            应用已选 ({selected.size})
          </button>
        ) : null}
      </div>

      <dl className="mt-4 grid min-w-0 grid-cols-2 gap-x-5 gap-y-3 border-y border-slate-200 py-4 text-[9px] sm:grid-cols-4 xl:grid-cols-6">
        <Metric label="阶段" value={run.phase} />
        <Metric label="输入" value={String(run.inputCount)} />
        <Metric label="最终" value={String(run.finalCount)} />
        <Metric label="聚类" value={String(run.clusterCount)} />
        <Metric label="压缩比" value={`${Math.round(run.compressionRatio * 100)}%`} />
        <Metric label="Token" value={String(run.tokenUsage.total)} />
        <Metric label="起始余量" value={String(run.quotaHeadroomAtStart)} />
        <Metric label="决策" value={String(run.totalDecisionCount)} />
        <Metric label="已应用" value={String(run.appliedDecisionCount)} />
        <Metric label="拒绝" value={String(run.rejectionCount)} />
        <Metric label="Catalog" value={String(run.catalogRevision)} />
        <Metric label="完成" value={run.completedAt ? formatTimestamp(run.completedAt) : '进行中'} />
      </dl>

      {run.failureMessage ? (
        <div className="mt-4 flex min-w-0 items-start gap-2 rounded-[7px] border border-rose-200 bg-rose-50 px-3 py-2 text-[10px] text-rose-800" role="alert">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{run.failureMessage}</span>
        </div>
      ) : null}

      <section className="mt-5 min-w-0" aria-labelledby="organizer-decisions-title">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Merge size={14} className="text-slate-400" aria-hidden="true" />
            <h3 id="organizer-decisions-title" className="text-[11px] font-semibold text-slate-700">决策</h3>
          </div>
          <span className="text-[9px] text-slate-400">{run.decisions.length} 条</span>
        </div>
        {run.decisions.length === 0 ? (
          <p className="mt-3 text-[10px] text-slate-400">本次运行没有生成决策</p>
        ) : (
          <div className="mt-3 grid min-w-0 grid-cols-1 gap-2 2xl:grid-cols-2">
            {run.decisions.map((decision) => (
              <DecisionRow
                key={decision.id}
                decision={decision}
                selected={selected.has(decision.id)}
                disabled={state.pending !== null}
                onToggle={(checked) => state.toggleDecision(decision.id, checked)}
              />
            ))}
          </div>
        )}
      </section>

      <div className="mt-5 grid min-w-0 grid-cols-1 gap-5 border-t border-slate-200 pt-5 lg:grid-cols-2">
        <ReportList title="复核说明" values={run.reviewNotes} />
        <ReportList
          title="Gate 拒绝"
          values={run.rejectionBuckets.flatMap((bucket) => (
            bucket.details.map((detail) => `${bucket.label}: ${detail}`)
          ))}
        />
      </div>
    </section>
  );
}

function DecisionRow({
  decision,
  selected,
  disabled,
  onToggle,
}: {
  decision: MemoryOrganizerDecision;
  selected: boolean;
  disabled: boolean;
  onToggle: (checked: boolean) => void;
}) {
  const applyPresentation = memoryOrganizerApplyStatePresentation(decision.applyState);
  return (
    <label className={`flex min-w-0 items-start gap-3 rounded-[7px] border px-3 py-3 ${decision.eligible && decision.applyState === 'pending'
      ? 'cursor-pointer border-slate-200 bg-white hover:border-cyan-200'
      : 'border-slate-200 bg-slate-50'}`}>
      <input
        type="checkbox"
        checked={selected}
        onChange={(event) => onToggle(event.target.checked)}
        disabled={disabled || !decision.eligible || decision.applyState !== 'pending'}
        aria-label={`选择决策 ${decision.affectedSlugs.join('、')}`}
        className="mt-0.5 h-4 w-4 shrink-0 accent-cyan-700"
      />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          <DecisionChip action={decision.action} />
          <RiskChip risk={decision.risk} />
          <StatusChip tone={applyPresentation.tone}>
            {applyPresentation.label}
          </StatusChip>
          {decision.requiresAcknowledgement ? <StatusChip tone="amber">需确认</StatusChip> : null}
        </span>
        <span className="mt-2 block break-words text-[10px] leading-4 text-slate-600">{decision.reason}</span>
        <span className="mt-2 block break-all font-mono text-[9px] text-slate-400">{decision.affectedSlugs.join(' → ')}</span>
      </span>
    </label>
  );
}

function OrganizerFeedback({ state }: { state: MemoryOrganizerState }) {
  return (
    <>
      {state.mutationError ? (
        <div className="mx-5 mt-3 flex shrink-0 flex-wrap items-center gap-3 rounded-[7px] border border-rose-200 bg-rose-50 px-3 py-2 text-[10px] text-rose-800" role="alert">
          <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">{state.mutationError}</span>
          {state.retryAvailable ? (
            <button
              type="button"
              className="h-7 shrink-0 rounded-[6px] border border-rose-200 bg-white px-2.5 font-medium hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
              onClick={() => void state.retryMutation()}
              disabled={state.pending !== null}
            >
              重试
            </button>
          ) : null}
          <button
            type="button"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
            onClick={state.clearMutationFeedback}
            aria-label="关闭 Organizer 错误"
            title="关闭"
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {state.successMessage ? (
        <div className="mx-5 mt-3 flex shrink-0 items-center gap-3 rounded-[7px] border border-cyan-200 bg-cyan-50 px-3 py-2 text-[10px] text-cyan-900" role="status">
          <Check size={14} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">{state.successMessage}</span>
          <button
            type="button"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] hover:bg-cyan-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
            onClick={state.clearMutationFeedback}
            aria-label="关闭 Organizer 结果"
            title="关闭"
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      ) : null}
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {state.pending ? `Organizer ${state.pending} 正在执行` : ''}
      </p>
    </>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0"><dt className="text-slate-400">{label}</dt><dd className="mt-1 break-all text-slate-700">{value}</dd></div>;
}

function ReportList({ title, values }: { title: string; values: string[] }) {
  return (
    <section className="min-w-0">
      <h3 className="text-[11px] font-semibold text-slate-700">{title}</h3>
      {values.length === 0 ? <p className="mt-2 text-[9px] text-slate-400">无记录</p> : (
        <ul className="mt-2 min-w-0 space-y-2 text-[9px] leading-4 text-slate-500">
          {values.map((value) => <li key={value} className="break-words border-l-2 border-slate-200 pl-2">{value}</li>)}
        </ul>
      )}
    </section>
  );
}

function InlineLoading({ label }: { label: string }) {
  return <div className="mt-4 flex items-center gap-2 text-[10px] text-slate-500" role="status"><LoaderCircle size={14} className="animate-spin" />{label}</div>;
}

function InlineError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="mt-4 min-w-0 rounded-[7px] border border-rose-200 bg-rose-50 px-3 py-2 text-[9px] text-rose-800" role="alert">
      <p className="break-words">{message}</p>
      <button type="button" className="mt-2 h-7 rounded-[6px] border border-rose-200 bg-white px-2.5 font-medium" onClick={onRetry}>重试</button>
    </div>
  );
}

function Centered({
  icon,
  title,
  description,
  actionLabel,
  onAction,
}: {
  icon: ReactNode;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <section className="flex min-h-[280px] min-w-0 items-center justify-center px-6 py-10 text-center">
      <div className="max-w-md text-slate-400">
        <div className="flex justify-center" aria-hidden="true">{icon}</div>
        <h2 className="mt-3 text-[13px] font-semibold text-slate-700">{title}</h2>
        {description ? <p className="mt-2 break-words text-[10px] leading-5">{description}</p> : null}
        {actionLabel && onAction ? <button type="button" className="mt-4 h-8 rounded-[7px] border border-slate-200 bg-white px-3 text-[10px] text-slate-700" onClick={onAction}>{actionLabel}</button> : null}
      </div>
    </section>
  );
}

function StatusChip({ children, tone }: { children: ReactNode; tone: MemoryOrganizerTone }) {
  const classes = tone === 'cyan'
    ? 'border-cyan-200 bg-cyan-50 text-cyan-800'
    : tone === 'amber'
      ? 'border-amber-200 bg-amber-50 text-amber-800'
      : tone === 'rose'
        ? 'border-rose-200 bg-rose-50 text-rose-800'
        : 'border-slate-200 bg-slate-50 text-slate-600';
  return <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-medium ${classes}`}>{children}</span>;
}

function RunStatusChip({ status }: { status: MemoryOrganizerRunStatus }) {
  const presentation = memoryOrganizerRunStatusPresentation(status);
  return <StatusChip tone={presentation.tone}>{presentation.label}</StatusChip>;
}

function DecisionChip({ action }: { action: MemoryOrganizerAction }) {
  const presentation = memoryOrganizerActionPresentation(action);
  return <StatusChip tone={presentation.tone}>{presentation.label}</StatusChip>;
}

function RiskChip({ risk }: { risk: MemoryOrganizerRisk }) {
  const presentation = memoryOrganizerRiskPresentation(risk);
  return <StatusChip tone={presentation.tone}>{presentation.label}</StatusChip>;
}

function quotaWarningClasses(level: MemoryQuotaLevel): string {
  return level === 'critical' || level === 'exhausted'
    ? 'border-rose-200 bg-rose-50 text-rose-800'
    : 'border-amber-200 bg-amber-50 text-amber-800';
}

function formatTimestamp(value: string): string {
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));
}

function settingsDraftMatches(
  settings: NonNullable<MemoryOrganizerState['settings']>,
  draft: NonNullable<MemoryOrganizerState['settingsDraft']>,
): boolean {
  return settings.enabled === draft.enabled
    && settings.model?.id === draft.model?.id
    && settings.model?.providerId === draft.model?.providerId
    && settings.model?.label === draft.model?.label
    && settings.frequency === draft.frequency
    && settings.localTime === draft.localTime
    && settings.weekday === draft.weekday
    && settings.targetScope === draft.targetScope
    && settings.mode === draft.mode;
}
