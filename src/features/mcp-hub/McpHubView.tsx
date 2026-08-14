import { useMemo } from 'react';
import type { FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  LoaderCircle,
  RefreshCw,
  Search,
  Settings2,
  Tags,
  Zap,
} from 'lucide-react';
import type { McpHubCatalogEntry } from '../../domain/mcpHub';
import {
  MCP_HUB_QUERY_MAX_LENGTH,
  mcpHubAdapterLabel,
  mcpHubCatalogLabel,
  mcpHubInstallationStatusLabel,
  mcpHubPersistenceLabel,
  mcpHubScopeDescription,
} from '../../domain/mcpHub';
import type { McpHubState } from './useMcpHubState';

export function McpHubView({
  state,
  onConfigureServer,
}: {
  state: McpHubState;
  onConfigureServer?: (entryId: string) => void;
}) {
  const { result } = state;
  const categoryLabels = useMemo(
    () => new Map(result?.categories.map((category) => [category.id, category.label]) ?? []),
    [result?.categories],
  );
  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void state.submitSearch();
  };

  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-slate-50/60 px-5 pb-5"
      aria-label="MCP Hub"
      data-testid="m01-mcp-hub"
    >
      <header className="flex shrink-0 flex-wrap items-start justify-between gap-4 pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Zap size={19} className="shrink-0 text-violet-500" aria-hidden="true" />
            <h1 className="text-[18px] font-semibold text-slate-900">MCP Hub</h1>
            {result ? (
              <>
                <span className="rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-medium text-violet-700">
                  {mcpHubAdapterLabel(result.capabilities)}
                </span>
                <span className="rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-medium text-violet-700">
                  {mcpHubCatalogLabel(result.capabilities)}
                </span>
                <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-500">
                  {mcpHubPersistenceLabel(result.capabilities)}
                </span>
              </>
            ) : null}
          </div>
          <p className="mt-1.5 max-w-3xl break-words text-[11px] leading-5 text-slate-500">
            {result
              ? mcpHubScopeDescription(result.capabilities)
              : '浏览并模拟安装 MCP 连接器。安装不会自动创建 Server；已安装条目可转到 Servers 区域配置。'}
          </p>
        </div>
        <button
          type="button"
          className="inline-flex h-9 shrink-0 items-center gap-2 rounded-[7px] border border-slate-200 bg-white px-3 text-[12px] font-medium text-slate-700 shadow-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
          onClick={() => void state.refresh()}
          disabled={state.loading}
          aria-label="刷新 MCP Hub 目录"
        >
          {state.loading ? <LoaderCircle size={15} className="animate-spin" /> : <RefreshCw size={15} />}
          刷新
        </button>
      </header>

      <div className="shrink-0 rounded-[10px] border border-slate-200 bg-white p-3 shadow-sm">
        <form className="flex min-w-0 flex-col gap-2 sm:flex-row" role="search" onSubmit={submitSearch}>
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">搜索 MCP 连接器</span>
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={state.draftQuery}
              maxLength={MCP_HUB_QUERY_MAX_LENGTH}
              onChange={(event) => state.setDraftQuery(event.target.value)}
              placeholder="搜索名称、发布者、摘要或标签"
              className="h-9 w-full min-w-0 rounded-[7px] border border-slate-200 bg-slate-50 pl-9 pr-3 text-[12px] text-slate-800 outline-none transition focus:border-violet-300 focus:bg-white focus:ring-2 focus:ring-violet-100"
            />
          </label>
          <button
            type="submit"
            className="inline-flex h-9 shrink-0 items-center justify-center rounded-[7px] bg-slate-900 px-4 text-[12px] font-medium text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:opacity-50"
            disabled={state.loading}
          >
            搜索
          </button>
          <button
            type="button"
            className="inline-flex h-9 shrink-0 items-center justify-center rounded-[7px] border border-slate-200 bg-white px-3 text-[12px] font-medium text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:cursor-not-allowed disabled:opacity-40"
            onClick={() => void state.clearSearch()}
            disabled={state.loading || (!state.draftQuery && !state.committedQuery)}
          >
            清除
          </button>
        </form>

        <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2" role="group" aria-label="MCP Hub 分类">
          <CategoryButton
            label="全部"
            selected={state.selectedCategoryId === null}
            onSelect={() => void state.selectCategory(null)}
          />
          {result?.categories.map((category) => (
            <CategoryButton
              key={category.id}
              label={category.label}
              description={category.description}
              selected={state.selectedCategoryId === category.id}
              onSelect={() => void state.selectCategory(category.id)}
            />
          ))}
        </div>
      </div>

      <div className="mt-3 flex shrink-0 flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <p role="status" aria-live="polite">
          {state.loading && result
            ? '正在更新目录…'
            : result
              ? `显示 ${result.total} 个连接器`
              : '等待目录数据'}
        </p>
        {result ? <span>revision {result.revision} · 完整目录</span> : null}
      </div>

      {state.error && result ? (
        <div className="mt-3 flex shrink-0 flex-wrap items-center gap-3 rounded-[8px] border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800" role="alert">
          <AlertTriangle size={15} className="shrink-0" />
          <span className="min-w-0 flex-1 break-words">
            {state.showingRetainedData ? '当前请求失败，正在显示上次成功结果。' : '目录请求失败。'} {state.error}
          </span>
          <button
            type="button"
            className="shrink-0 rounded-[6px] border border-amber-200 bg-white px-2.5 py-1 font-medium hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
            onClick={() => void state.refresh()}
          >
            重试目录请求
          </button>
        </div>
      ) : null}

      {state.installError ? (
        <div className="mt-3 flex shrink-0 flex-wrap items-center gap-3 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700" role="alert">
          <AlertTriangle size={15} className="shrink-0" />
          <span className="min-w-0 flex-1 break-words">安装未完成，条目已恢复为可安装状态。{state.installError}</span>
          {state.installRetryEntryId ? (
            <button
              type="button"
              className="shrink-0 rounded-[6px] border border-rose-200 bg-white px-2.5 py-1 font-medium hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:opacity-50"
              onClick={() => void state.retryInstall()}
              disabled={state.installingEntryId !== null}
            >
              重试安装
            </button>
          ) : null}
        </div>
      ) : null}

      {state.successMessage ? (
        <div
          className="mt-3 flex shrink-0 items-center gap-2 rounded-[8px] border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-700"
          role="status"
          aria-live="polite"
        >
          <CheckCircle2 size={15} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{state.successMessage}</span>
        </div>
      ) : null}
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {state.installingEntryId ? 'MCP 连接器正在安装' : ''}
      </p>

      <div className="mt-3 min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden pr-1" data-testid="mcp-hub-scroll-pane">
        {state.loading && !result ? (
          <CenteredState icon={<LoaderCircle size={24} className="animate-spin text-violet-500" />} title="正在读取 MCP Hub 目录" />
        ) : state.error && !result ? (
          <CenteredState
            icon={<AlertTriangle size={28} className="text-rose-400" />}
            title="MCP Hub 目录暂不可用"
            description={state.error}
            actionLabel="重试加载目录"
            onAction={() => void state.refresh()}
          />
        ) : result?.total === 0 ? (
          <CenteredState
            icon={<Search size={28} className="text-slate-300" />}
            title={result.normalizedQuery === '' && result.categoryId === null ? 'MCP Hub 目录为空' : '没有匹配的连接器'}
            description={result.normalizedQuery === '' && result.categoryId === null
              ? '当前 Mock fixture 没有目录条目。'
              : '调整搜索词或分类后再试。'}
            actionLabel={result.normalizedQuery === '' && result.categoryId === null ? undefined : '清除搜索'}
            onAction={result.normalizedQuery === '' && result.categoryId === null
              ? undefined
              : () => void state.clearSearch()}
          />
        ) : result ? (
          <div className="grid min-w-0 grid-cols-1 gap-3 xl:grid-cols-2" aria-label="MCP 连接器目录">
            {result.entries.map((entry) => (
              <McpHubEntryCard
                key={entry.id}
                entry={entry}
                categoryLabels={categoryLabels}
                globalInstallPending={state.installingEntryId !== null}
                onInstall={() => void state.install(entry.id)}
                onConfigureServer={onConfigureServer
                  ? () => onConfigureServer(entry.id)
                  : undefined}
              />
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function CategoryButton({
  label,
  description,
  selected,
  onSelect,
}: {
  label: string;
  description?: string | null;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      title={description ?? label}
      onClick={onSelect}
      className={`max-w-full rounded-full border px-3 py-1 text-[11px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${selected
        ? 'border-violet-300 bg-violet-50 text-violet-700'
        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
    >
      <span className="block truncate">{label}</span>
    </button>
  );
}

function McpHubEntryCard({
  entry,
  categoryLabels,
  globalInstallPending,
  onInstall,
  onConfigureServer,
}: {
  entry: McpHubCatalogEntry;
  categoryLabels: ReadonlyMap<string, string>;
  globalInstallPending: boolean;
  onInstall: () => void;
  onConfigureServer?: () => void;
}) {
  const categoryCopy = entry.categoryIds
    .map((categoryId) => categoryLabels.get(categoryId) ?? categoryId)
    .join(' · ');
  return (
    <article
      className="flex min-w-0 flex-col rounded-[10px] border border-slate-200 bg-white p-4 shadow-sm"
      data-mcp-entry-id={entry.id}
    >
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words text-[14px] font-semibold leading-5 text-slate-900">{entry.name}</h2>
          <p className="mt-0.5 break-words text-[10px] text-slate-500">由 {entry.publisher} 发布</p>
        </div>
        <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${entry.installationStatus === 'installed'
          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
          : entry.installationStatus === 'installing'
            ? 'border-violet-200 bg-violet-50 text-violet-700'
            : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
          {mcpHubInstallationStatusLabel(entry.installationStatus)}
        </span>
      </div>
      <p className="mt-3 min-w-0 flex-1 break-words text-[11px] leading-5 text-slate-600">{entry.summary}</p>
      <div className="mt-3 flex min-w-0 items-start gap-1.5 text-[10px] text-slate-500">
        <Tags size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 break-words">{entry.tags.join(' · ')}</span>
      </div>
      <p className="mt-2 min-w-0 break-words text-[10px] text-slate-400">{categoryCopy}</p>
      <div className="mt-4 flex min-w-0 items-center justify-between gap-3 border-t border-slate-100 pt-3">
        <span className="min-w-0 break-words text-[10px] text-slate-400">
          {entry.installationStatus === 'installed' && entry.installedAt
            ? `安装于 ${entry.installedAt}`
            : entry.id}
        </span>
        {entry.installationStatus === 'available' ? (
          <button
            type="button"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[7px] bg-violet-600 px-3 text-[11px] font-medium text-white hover:bg-violet-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:cursor-not-allowed disabled:opacity-45"
            onClick={onInstall}
            disabled={globalInstallPending}
            aria-label={`安装 ${entry.name}`}
          >
            <Download size={14} />
            安装
          </button>
        ) : entry.installationStatus === 'installing' ? (
          <span className="inline-flex h-8 shrink-0 items-center gap-1.5 text-[11px] font-medium text-violet-700" role="status">
            <LoaderCircle size={14} className="animate-spin" />
            正在安装
          </span>
        ) : onConfigureServer ? (
          <button
            type="button"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[7px] border border-emerald-200 bg-emerald-50 px-3 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            onClick={onConfigureServer}
            aria-label={`配置 ${entry.name} Server`}
          >
            <Settings2 size={14} aria-hidden="true" />
            配置 Server
          </button>
        ) : (
          <span className="inline-flex h-8 shrink-0 items-center gap-1.5 text-[11px] font-medium text-emerald-700">
            <CheckCircle2 size={14} />
            已加入目录
          </span>
        )}
      </div>
    </article>
  );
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
    <div className="flex h-full min-h-64 items-center justify-center px-6 py-10 text-center" role="status">
      <div className="max-w-md min-w-0">
        <div className="flex justify-center" aria-hidden="true">{icon}</div>
        <h2 className="mt-3 break-words text-[14px] font-semibold text-slate-800">{title}</h2>
        {description ? <p className="mt-2 break-words text-[11px] leading-5 text-slate-500">{description}</p> : null}
        {actionLabel && onAction ? (
          <button
            type="button"
            className="mt-4 inline-flex h-8 items-center rounded-[7px] border border-slate-200 bg-white px-3 text-[11px] font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
            onClick={onAction}
          >
            {actionLabel}
          </button>
        ) : null}
      </div>
    </div>
  );
}
