import type { FormEvent, KeyboardEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  History,
  LoaderCircle,
  PackageSearch,
  RefreshCw,
  Search,
  ShieldAlert,
  Store,
  Tags,
} from 'lucide-react';
import type {
  ClawHubConflictPolicy,
  ClawHubEntryProjection,
  ClawHubInstallStatus,
} from '../../domain/clawHub';
import {
  CLAW_HUB_CONFLICT_POLICY_OPTIONS,
  CLAW_HUB_QUERY_MAX_LENGTH,
  CLAW_HUB_SORT_OPTIONS,
  clawHubInstallStatusLabel,
  clawHubMutationActionForStatus,
  compareClawHubVersions,
} from '../../domain/clawHub';
import type { ClawHubState } from './useClawHubState';

export function ClawHubView({ state }: { state: ClawHubState }) {
  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void state.submitSearch();
  };
  const selected = state.detail.data?.entry.id === state.selectedEntryId
    && state.detail.data.libraryCatalogRevision === state.result?.libraryCatalogRevision
    ? state.detail.data.entry
    : state.selectedEntry;
  const operation = selected ? state.targetOperations[selected.id] ?? null : null;
  const operationPending = Object.values(state.targetOperations).some((item) => item.pendingAction);
  const capabilities = state.result?.capabilities ?? null;
  const adapterLabel = capabilities?.adapter === 'tauri' ? '本地后端' : 'Mock';
  const persistenceLabel = capabilities?.persistence === 'config' ? '已持久化' : '会话内';

  const handleCatalogKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    entryId: string,
  ) => {
    const entries = state.result?.entries;
    if (!entries) return;
    const currentIndex = entries.findIndex((entry) => entry.id === entryId);
    if (currentIndex < 0) return;
    let nextIndex: number;
    if (event.key === 'ArrowDown') nextIndex = Math.min(currentIndex + 1, entries.length - 1);
    else if (event.key === 'ArrowUp') nextIndex = Math.max(currentIndex - 1, 0);
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = entries.length - 1;
    else return;
    event.preventDefault();
    const nextEntry = entries[nextIndex];
    if (!nextEntry) return;
    state.selectEntry(nextEntry.id);
    const options = event.currentTarget.parentElement
      ?.querySelectorAll<HTMLButtonElement>('[data-clawhub-entry-id]');
    [...options ?? []].find((option) => option.dataset.clawhubEntryId === nextEntry.id)?.focus();
  };

  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-slate-50/70"
      data-testid="clawhub-view"
      aria-busy={state.loading || operationPending}
    >
      <header className="shrink-0 border-b border-slate-200 bg-white px-5 py-4">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Store size={19} className="shrink-0 text-emerald-600" aria-hidden="true" />
              <h1 className="text-[18px] font-semibold text-slate-900">ClawHub</h1>
              <StatusChip tone="emerald">{adapterLabel}</StatusChip>
              <StatusChip tone="slate">{persistenceLabel}</StatusChip>
              <StatusChip tone="amber">无网络与包执行</StatusChip>
            </div>
          </div>
          <button
            type="button"
            className="inline-flex h-9 shrink-0 items-center gap-2 rounded-[7px] border border-slate-200 bg-white px-3 text-[12px] font-medium text-slate-700 shadow-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => void state.refresh()}
            disabled={state.loading}
            aria-label="刷新 ClawHub 目录"
          >
            {state.loading ? <LoaderCircle size={15} className="animate-spin" /> : <RefreshCw size={15} />}
            刷新
          </button>
        </div>
      </header>

      <div className="shrink-0 border-b border-slate-200 bg-white px-5 py-3">
        <form className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_160px_auto_auto]" role="search" onSubmit={submitSearch}>
          <label className="relative min-w-0">
            <span className="sr-only">搜索 ClawHub</span>
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input
              type="search"
              value={state.draftQuery}
              maxLength={CLAW_HUB_QUERY_MAX_LENGTH}
              onChange={(event) => state.setDraftQuery(event.target.value)}
              placeholder="名称、slug、发布者、摘要或标签"
              className="h-9 w-full min-w-0 rounded-[7px] border border-slate-200 bg-slate-50 pl-9 pr-3 text-[12px] text-slate-800 outline-none focus:border-emerald-300 focus:bg-white focus:ring-2 focus:ring-emerald-100"
            />
          </label>
          <select
            aria-label="ClawHub 排序"
            value={state.sort}
            onChange={(event) => {
              const next = CLAW_HUB_SORT_OPTIONS.find((option) => option.value === event.target.value)?.value;
              if (next) void state.setSort(next);
            }}
            className="h-9 min-w-0 rounded-[7px] border border-slate-200 bg-white px-2.5 text-[11px] text-slate-700 outline-none focus:border-emerald-300 focus:ring-2 focus:ring-emerald-100"
          >
            {CLAW_HUB_SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
          <button
            type="submit"
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-[7px] bg-slate-900 px-4 text-[12px] font-medium text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:opacity-50"
            disabled={state.loading}
          >
            <Search size={14} aria-hidden="true" />
            搜索
          </button>
          <button
            type="button"
            className="inline-flex h-9 items-center justify-center rounded-[7px] border border-slate-200 bg-white px-3 text-[11px] font-medium text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:opacity-40"
            onClick={() => void state.clearSearch()}
            disabled={state.loading || (!state.draftQuery && !state.committedQuery)}
          >
            清除
          </button>
        </form>
      </div>

      <Feedback state={state} />

      {!state.result && state.loading ? (
        <CenteredState icon={<LoaderCircle size={26} className="animate-spin text-emerald-600" />} title="正在读取 ClawHub" />
      ) : !state.result ? (
        <CenteredState
          icon={<AlertTriangle size={28} className="text-rose-400" />}
          title="ClawHub 暂不可用"
          description={state.browseError ?? undefined}
          actionLabel="重试"
          onAction={() => void state.refresh()}
        />
      ) : state.result.entries.length === 0 ? (
        <CenteredState
          icon={<PackageSearch size={30} className="text-slate-300" />}
          title={state.result.normalizedQuery ? '没有匹配条目' : 'ClawHub 目录为空'}
          actionLabel={state.result.normalizedQuery ? '清除搜索' : undefined}
          onAction={state.result.normalizedQuery ? () => void state.clearSearch() : undefined}
        />
      ) : (
        <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[minmax(270px,0.78fr)_minmax(0,1.42fr)] lg:divide-x lg:divide-slate-200">
          <section className="flex min-h-0 min-w-0 flex-col bg-white" aria-label="ClawHub 目录">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-100 px-4 py-2.5 text-[10px] text-slate-500">
              <span>{state.result.total} 项</span>
              <span className="break-words text-right">目录 {state.result.catalogRevision} · Skill {state.result.libraryCatalogRevision}</span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden" role="listbox" aria-label="ClawHub 条目" data-testid="clawhub-list-scroll-pane">
              {state.result.entries.map((entry) => (
                <CatalogRow
                  key={entry.id}
                  entry={entry}
                  selected={entry.id === state.selectedEntryId}
                  pending={Boolean(state.targetOperations[entry.id]?.pendingAction)}
                  onSelect={() => state.selectEntry(entry.id)}
                  onKeyDown={(event) => handleCatalogKeyDown(event, entry.id)}
                />
              ))}
            </div>
          </section>

          <section className="min-h-0 min-w-0 overflow-y-auto overflow-x-hidden bg-slate-50/70" aria-label="ClawHub 详情" data-testid="clawhub-detail-scroll-pane">
            {!selected ? (
              <CenteredState icon={<PackageSearch size={28} className="text-slate-300" />} title="未选择条目" />
            ) : (
              <EntryDetail entry={selected} state={state} operation={operation} />
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function CatalogRow({
  entry,
  selected,
  pending,
  onSelect,
  onKeyDown,
}: {
  entry: ClawHubEntryProjection;
  selected: boolean;
  pending: boolean;
  onSelect: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      className={`flex w-full min-w-0 items-start gap-3 border-b border-slate-100 px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400 ${selected
        ? 'bg-emerald-50/70'
        : 'bg-white hover:bg-slate-50'}`}
      onClick={onSelect}
      onKeyDown={onKeyDown}
      data-clawhub-entry-id={entry.id}
    >
      <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] ${selected
        ? 'bg-emerald-100 text-emerald-700'
        : 'bg-slate-100 text-slate-500'}`} aria-hidden="true">
        {pending ? <LoaderCircle size={15} className="animate-spin" /> : <Store size={15} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="break-words text-[12px] font-semibold leading-5 text-slate-900">{entry.name}</span>
          <InstallStatusChip status={entry.installStatus} />
        </span>
        <span className="mt-0.5 block break-all font-mono text-[9px] text-slate-400">{entry.slug}</span>
        <span className="mt-1 line-clamp-2 break-words text-[10px] leading-4 text-slate-500">{entry.summary}</span>
        <span className="mt-2 flex min-w-0 flex-wrap gap-x-2 gap-y-1 text-[9px] text-slate-400">
          <span className="break-words">{entry.publisher}</span>
          <span>v{entry.latestVersion}</span>
          <span>{formatDownloads(entry.downloads)}</span>
        </span>
      </span>
    </button>
  );
}

function EntryDetail({
  entry,
  state,
  operation,
}: {
  entry: ClawHubEntryProjection;
  state: ClawHubState;
  operation: ClawHubState['targetOperations'][string] | null;
}) {
  const action = clawHubMutationActionForStatus(entry.installStatus);
  const pending = Boolean(operation?.pendingAction);
  const updateAllowed = action !== 'update'
    || (entry.installedVersion !== null
      && entry.versions.includes(state.targetVersion)
      && compareClawHubVersions(state.targetVersion, entry.installedVersion) > 0);
  const actionDisabled = !action || pending || (state.detail.loading && !state.detail.data) || !updateAllowed;

  return (
    <div className="min-w-0 px-5 py-4">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="break-words text-[17px] font-semibold text-slate-900">{entry.name}</h2>
            <InstallStatusChip status={entry.installStatus} />
          </div>
          <p className="mt-1 break-all font-mono text-[10px] text-slate-400">{entry.slug} · {entry.id}</p>
          <p className="mt-2 break-words text-[11px] leading-5 text-slate-600">{entry.summary}</p>
        </div>
        <span className="min-w-0 max-w-full text-right text-[10px] text-slate-400 sm:max-w-[45%]">
          <span className="block break-all">{entry.publisher}</span>
          <span className="mt-1 block break-words">{formatTimestamp(entry.updatedAt)}</span>
        </span>
      </div>

      <dl className="mt-4 grid min-w-0 grid-cols-2 gap-x-5 gap-y-3 border-y border-slate-200 py-4 text-[10px] sm:grid-cols-4">
        <Metadata label="最新版" value={entry.latestVersion} mono />
        <Metadata label="已安装" value={entry.installedVersion ?? '未安装'} mono />
        <Metadata label="下载投影" value={formatDownloads(entry.downloads)} />
        <Metadata label="Skill 修订" value={entry.installedSkillRevision ? String(entry.installedSkillRevision) : '—'} />
      </dl>

      {entry.conflictReason ? (
        <div className={`mt-4 flex min-w-0 items-start gap-2 rounded-[8px] border px-3 py-2 text-[11px] ${entry.installStatus === 'protected-conflict'
          ? 'border-rose-200 bg-rose-50 text-rose-700'
          : 'border-amber-200 bg-amber-50 text-amber-800'}`} role="status">
          <ShieldAlert size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{entry.conflictReason}</span>
        </div>
      ) : null}

      <div className="mt-4 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-[minmax(150px,0.8fr)_minmax(180px,1fr)_auto] sm:items-end">
        <label className="min-w-0 text-[10px] font-medium text-slate-500">
          目标版本
          <select
            aria-label="ClawHub 目标版本"
            value={state.targetVersion}
            onChange={(event) => state.setTargetVersion(event.target.value)}
            disabled={pending}
            className="mt-1 h-9 w-full min-w-0 rounded-[7px] border border-slate-200 bg-white px-2.5 font-mono text-[11px] text-slate-700 outline-none focus:border-emerald-300 focus:ring-2 focus:ring-emerald-100 disabled:opacity-50"
          >
            {entry.versions.map((version) => <option key={version} value={version}>{version}</option>)}
          </select>
        </label>

        <label className={`min-w-0 text-[10px] font-medium text-slate-500 ${entry.installStatus === 'conflict' ? '' : 'invisible'}`} aria-hidden={entry.installStatus !== 'conflict'}>
          冲突策略
          <select
            aria-label="ClawHub 冲突策略"
            value={state.conflictPolicy}
            onChange={(event) => {
              const next = CLAW_HUB_CONFLICT_POLICY_OPTIONS.find((option) => option.value === event.target.value)?.value;
              if (next) state.setConflictPolicy(next);
            }}
            disabled={pending || entry.installStatus !== 'conflict'}
            className="mt-1 h-9 w-full min-w-0 rounded-[7px] border border-slate-200 bg-white px-2.5 text-[11px] text-slate-700 outline-none focus:border-amber-300 focus:ring-2 focus:ring-amber-100 disabled:opacity-50"
          >
            {CLAW_HUB_CONFLICT_POLICY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>

        <button
          type="button"
          className="inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-[7px] bg-emerald-600 px-3 text-[11px] font-medium text-white shadow-sm hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-45"
          onClick={() => void state.mutateSelected()}
          disabled={actionDisabled}
        >
          {pending ? <LoaderCircle size={15} className="animate-spin" /> : action === 'update' ? <History size={15} /> : <Download size={15} />}
          {mutationButtonLabel(entry, state.conflictPolicy, pending, updateAllowed)}
        </button>
      </div>

      {operation?.error ? (
        <div className="mt-3 flex min-w-0 flex-wrap items-center gap-3 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700" role="alert">
          <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">操作未完成。{operation.error}</span>
          {operation.retryAvailable ? (
            <button
              type="button"
              className="h-7 shrink-0 rounded-[6px] border border-rose-200 bg-white px-2.5 font-medium hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
              onClick={() => void state.retryMutation(entry.id)}
            >
              重试
            </button>
          ) : null}
        </div>
      ) : null}

      <section className="mt-5 min-w-0" aria-labelledby={`clawhub-tags-${entry.id}`}>
        <div className="flex items-center gap-2">
          <Tags size={14} className="text-slate-400" aria-hidden="true" />
          <h3 id={`clawhub-tags-${entry.id}`} className="text-[11px] font-semibold text-slate-700">标签</h3>
        </div>
        <div className="mt-2 flex min-w-0 flex-wrap gap-1.5">
          {entry.tags.map((tag) => (
            <span key={tag} className="max-w-full break-words rounded-full border border-slate-200 bg-white px-2 py-1 text-[9px] text-slate-600">{tag}</span>
          ))}
        </div>
      </section>

      <section className="mt-5 min-w-0 border-t border-slate-200 pt-5" aria-labelledby={`clawhub-detail-${entry.id}`}>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <h3 id={`clawhub-detail-${entry.id}`} className="text-[12px] font-semibold text-slate-800">详情与源文本</h3>
          {state.detail.loading ? (
            <span className="inline-flex items-center gap-1.5 text-[10px] text-slate-500" role="status">
              <LoaderCircle size={13} className="animate-spin" />读取中
            </span>
          ) : null}
        </div>

        {state.detail.error ? (
          <div className="mt-3 flex min-w-0 flex-wrap items-center gap-3 rounded-[8px] border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800" role="alert">
            <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 break-words">
              {state.detail.showingRetainedData ? '详情刷新失败，正在显示上次内容。' : '无法读取详情。'}{state.detail.error}
            </span>
            <button
              type="button"
              className="h-7 shrink-0 rounded-[6px] border border-amber-200 bg-white px-2.5 font-medium hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
              onClick={() => void state.retryDetail()}
            >
              重试
            </button>
          </div>
        ) : null}

        {state.detail.data?.entry.id === entry.id ? (
          <>
            <p className="mt-3 break-words text-[11px] leading-5 text-slate-600">{state.detail.data.description}</p>
            <pre className="mt-3 max-h-[360px] min-w-0 overflow-auto whitespace-pre-wrap break-words rounded-[8px] border border-slate-200 bg-slate-950 p-4 font-mono text-[10px] leading-5 text-slate-100" data-testid="clawhub-markdown-source">
              {state.detail.data.markdown}
            </pre>
          </>
        ) : state.detail.loading ? (
          <div className="mt-3 flex min-h-36 items-center justify-center rounded-[8px] border border-slate-200 bg-white text-[11px] text-slate-500">
            <LoaderCircle size={18} className="mr-2 animate-spin text-emerald-600" />正在读取详情
          </div>
        ) : null}
      </section>
    </div>
  );
}

function Feedback({ state }: { state: ClawHubState }) {
  return (
    <>
      {state.browseError && state.result ? (
        <div className="mx-5 mt-3 flex shrink-0 flex-wrap items-center gap-3 rounded-[8px] border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800" role="alert">
          <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">
            {state.showingRetainedData ? '目录刷新失败，正在显示上次结果。' : '目录请求失败。'}{state.browseError}
          </span>
          <button type="button" className="h-7 shrink-0 rounded-[6px] border border-amber-200 bg-white px-2.5 font-medium hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400" onClick={() => void state.refresh()}>重试</button>
        </div>
      ) : null}
      {state.successMessage ? (
        <div className="mx-5 mt-3 flex shrink-0 items-center gap-2 rounded-[8px] border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-700" role="status" aria-live="polite">
          <CheckCircle2 size={15} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{state.successMessage}</span>
        </div>
      ) : null}
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {state.loading && state.result
          ? '正在刷新 ClawHub 目录'
          : Object.values(state.targetOperations).some((operation) => operation.pendingAction)
            ? 'ClawHub 操作进行中'
            : ''}
      </p>
    </>
  );
}

function InstallStatusChip({ status }: { status: ClawHubInstallStatus }) {
  const tone = status === 'installed'
    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
    : status === 'update-available'
      ? 'border-sky-200 bg-sky-50 text-sky-700'
      : status === 'conflict'
        ? 'border-amber-200 bg-amber-50 text-amber-800'
        : status === 'protected-conflict'
          ? 'border-rose-200 bg-rose-50 text-rose-700'
          : 'border-slate-200 bg-slate-50 text-slate-600';
  return <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-medium ${tone}`}>{clawHubInstallStatusLabel(status)}</span>;
}

function mutationButtonLabel(
  entry: ClawHubEntryProjection,
  policy: ClawHubConflictPolicy,
  pending: boolean,
  updateAllowed: boolean,
): string {
  if (pending) return entry.installStatus === 'update-available' ? '更新中' : '处理中';
  if (entry.installStatus === 'protected-conflict') return '受保护';
  if (entry.installStatus === 'installed' && !updateAllowed) return '已是所选版本';
  if (entry.installStatus === 'update-available' || entry.installStatus === 'installed') return '更新';
  if (entry.installStatus === 'conflict') {
    if (policy === 'fail') return '保留现有 Skill';
    if (policy === 'overwrite') return '确认并替换';
    return '记录并替换';
  }
  return '安装';
}

function Metadata({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-slate-400">{label}</dt>
      <dd className={`mt-1 min-w-0 break-all text-slate-700 ${mono ? 'font-mono' : ''}`}>{value}</dd>
    </div>
  );
}

function StatusChip({ children, tone }: { children: React.ReactNode; tone: 'emerald' | 'slate' | 'amber' }) {
  const classes = tone === 'emerald'
    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
    : tone === 'amber'
      ? 'border-amber-200 bg-amber-50 text-amber-800'
      : 'border-slate-200 bg-slate-50 text-slate-600';
  return <span className={`rounded-full border px-2 py-0.5 text-[9px] font-medium ${classes}`}>{children}</span>;
}

function CenteredState({
  icon,
  title,
  description,
  actionLabel,
  onAction,
}: {
  icon: React.ReactNode;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center px-6 py-10 text-center" role="status">
      <div className="min-w-0 max-w-md">
        <div className="flex justify-center" aria-hidden="true">{icon}</div>
        <h2 className="mt-3 break-words text-[14px] font-semibold text-slate-800">{title}</h2>
        {description ? <p className="mt-2 break-words text-[11px] leading-5 text-slate-500">{description}</p> : null}
        {actionLabel && onAction ? (
          <button type="button" className="mt-4 inline-flex h-8 items-center rounded-[7px] border border-slate-200 bg-white px-3 text-[11px] font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400" onClick={onAction}>{actionLabel}</button>
        ) : null}
      </div>
    </div>
  );
}

function formatDownloads(value: number): string {
  return new Intl.NumberFormat('zh-CN').format(value);
}

function formatTimestamp(value: string): string {
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}
