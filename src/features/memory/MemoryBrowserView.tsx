import type { FormEvent, KeyboardEvent, ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Brain,
  ChevronDown,
  FileText,
  GitCompareArrows,
  LoaderCircle,
  Network,
  Quote,
  RefreshCw,
  Search,
  Tags,
} from 'lucide-react';
import type {
  MemoryBrowseItem,
  MemoryConfidence,
  MemoryDetail,
  MemoryRelation,
} from '../../domain/memory';
import {
  MEMORY_QUERY_MAX_LENGTH,
  MEMORY_SCOPE_FILTER_OPTIONS,
  MEMORY_TYPE_FILTER_OPTIONS,
  memoryConfidenceLabel,
  memoryMatchFieldLabel,
  memoryRelationKindLabel,
  memoryScopeLabel,
  memoryTypeLabel,
} from '../../domain/memory';
import type { MemoryBrowserState } from './useMemoryBrowserState';

export function MemoryBrowserView({ state }: { state: MemoryBrowserState }) {
  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void state.submitSearch();
  };
  const page = state.page;
  const selectedInPage = page?.items.some((item) => item.memory.id === state.selectedMemoryId) ?? false;
  const hasDraftOrFilters = Boolean(
    state.draftQuery
      || state.committedQuery
      || state.scopeFilter !== 'all'
      || state.typeFilter !== 'all',
  );

  const handleListKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    memoryId: string,
  ) => {
    const items = page?.items;
    if (!items) return;
    const currentIndex = items.findIndex((item) => item.memory.id === memoryId);
    if (currentIndex < 0) return;
    let nextIndex: number;
    if (event.key === 'ArrowDown') nextIndex = Math.min(currentIndex + 1, items.length - 1);
    else if (event.key === 'ArrowUp') nextIndex = Math.max(currentIndex - 1, 0);
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = items.length - 1;
    else return;
    event.preventDefault();
    const next = items[nextIndex];
    if (!next) return;
    void state.selectMemory(next.memory.id);
    const options = event.currentTarget.parentElement
      ?.querySelectorAll<HTMLButtonElement>('[data-memory-id]');
    [...options ?? []].find((option) => option.dataset.memoryId === next.memory.id)?.focus();
  };

  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-slate-50/70"
      data-testid="memory-browser-view"
      aria-busy={state.loading || state.detailLoading}
    >
      <header className="shrink-0 border-b border-slate-200 bg-white px-5 py-4">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Brain size={19} className="shrink-0 text-teal-600" aria-hidden="true" />
            <h1 className="text-[18px] font-semibold text-slate-900">Memory</h1>
            <StatusChip tone="teal">Mock</StatusChip>
            <StatusChip tone="slate">只读</StatusChip>
            <StatusChip tone="amber">会话内</StatusChip>
          </div>
          <button
            type="button"
            className="inline-flex h-9 shrink-0 items-center gap-2 rounded-[7px] border border-slate-200 bg-white px-3 text-[12px] font-medium text-slate-700 shadow-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => void state.refresh()}
            disabled={state.loading && !state.loadingMore}
            aria-label="刷新 Memory"
          >
            {state.loading && !state.loadingMore
              ? <LoaderCircle size={15} className="animate-spin" />
              : <RefreshCw size={15} />}
            刷新
          </button>
        </div>
      </header>

      <div className="shrink-0 border-b border-slate-200 bg-white px-5 py-3">
        <form
          className="grid min-w-0 grid-cols-1 gap-2 md:grid-cols-[minmax(180px,1fr)_140px_150px_auto_auto]"
          role="search"
          onSubmit={submitSearch}
        >
          <label className="relative min-w-0">
            <span className="sr-only">搜索 Memory</span>
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input
              type="search"
              value={state.draftQuery}
              maxLength={MEMORY_QUERY_MAX_LENGTH}
              onChange={(event) => state.setDraftQuery(event.target.value)}
              placeholder="标识、摘要、正文、别名或来源"
              className="h-9 w-full min-w-0 rounded-[7px] border border-slate-200 bg-slate-50 pl-9 pr-3 text-[12px] text-slate-800 outline-none focus:border-teal-300 focus:bg-white focus:ring-2 focus:ring-teal-100"
            />
          </label>
          <select
            aria-label="Memory 范围"
            value={state.scopeFilter}
            onChange={(event) => {
              const value = MEMORY_SCOPE_FILTER_OPTIONS.find((option) => option.value === event.target.value)?.value;
              if (value) void state.selectScopeFilter(value);
            }}
            className="h-9 min-w-0 rounded-[7px] border border-slate-200 bg-white px-2.5 text-[11px] text-slate-700 outline-none focus:border-teal-300 focus:ring-2 focus:ring-teal-100 disabled:opacity-50"
          >
            {MEMORY_SCOPE_FILTER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
          <select
            aria-label="Memory 类型"
            value={state.typeFilter}
            onChange={(event) => {
              const value = MEMORY_TYPE_FILTER_OPTIONS.find((option) => option.value === event.target.value)?.value;
              if (value) void state.selectTypeFilter(value);
            }}
            className="h-9 min-w-0 rounded-[7px] border border-slate-200 bg-white px-2.5 text-[11px] text-slate-700 outline-none focus:border-teal-300 focus:ring-2 focus:ring-teal-100 disabled:opacity-50"
          >
            {MEMORY_TYPE_FILTER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
          <button
            type="submit"
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-[7px] bg-slate-900 px-4 text-[12px] font-medium text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 disabled:opacity-50"
          >
            <Search size={14} aria-hidden="true" />
            搜索
          </button>
          <button
            type="button"
            className="inline-flex h-9 items-center justify-center rounded-[7px] border border-slate-200 bg-white px-3 text-[11px] font-medium text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 disabled:opacity-40"
            onClick={() => void state.clearAll()}
            disabled={!hasDraftOrFilters}
          >
            清除
          </button>
        </form>
      </div>

      <BrowseFeedback state={state} />

      {!page && state.loading ? (
        <CenteredState
          icon={<LoaderCircle size={26} className="animate-spin text-teal-600" />}
          title="正在读取 Memory"
        />
      ) : !page && state.error ? (
        <CenteredState
          icon={<AlertTriangle size={28} className="text-rose-400" />}
          title="Memory 暂不可用"
          description={state.error}
          actionLabel={state.browseRetryAvailable ? '重试' : '刷新'}
          onAction={() => void (state.browseRetryAvailable ? state.retryBrowse() : state.refresh())}
          role="alert"
        />
      ) : !page ? (
        <CenteredState
          icon={<Brain size={30} className="text-slate-300" />}
          title="当前工作空间不可用"
        />
      ) : page.items.length === 0 ? (
        <CenteredState
          icon={<Search size={30} className="text-slate-300" />}
          title={page.normalizedQuery || page.scopeFilter !== 'all' || page.typeFilter !== 'all'
            ? '没有匹配的 Memory'
            : '当前没有 Memory'}
          actionLabel={page.normalizedQuery || page.scopeFilter !== 'all' || page.typeFilter !== 'all'
            ? '清除条件'
            : undefined}
          onAction={page.normalizedQuery || page.scopeFilter !== 'all' || page.typeFilter !== 'all'
            ? () => void state.clearAll()
            : undefined}
        />
      ) : (
        <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[minmax(280px,0.82fr)_minmax(0,1.38fr)] lg:divide-x lg:divide-slate-200">
          <section className="flex min-h-0 min-w-0 flex-col bg-white" aria-label="Memory 列表">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-100 px-4 py-2.5 text-[10px] text-slate-500">
              <span>已显示 {page.items.length} / {page.total}</span>
              <span className="min-w-0 break-words text-right">
                {page.normalizedQuery ? `搜索：${page.normalizedQuery}` : '全局 + 当前项目'}
              </span>
            </div>
            <div
              className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
              role="listbox"
              aria-label="Memory 条目"
              data-testid="memory-list-scroll-pane"
            >
              {page.items.map((item, index) => (
                <MemoryRow
                  key={item.memory.id}
                  item={item}
                  selected={item.memory.id === state.selectedMemoryId}
                  tabStop={item.memory.id === state.selectedMemoryId || (!selectedInPage && index === 0)}
                  onSelect={() => void state.selectMemory(item.memory.id)}
                  onKeyDown={(event) => handleListKeyDown(event, item.memory.id)}
                />
              ))}
            </div>
            {page.nextCursor ? (
              <div className="shrink-0 border-t border-slate-100 bg-white p-3">
                <button
                  type="button"
                  className="inline-flex h-8 w-full items-center justify-center gap-2 rounded-[7px] border border-slate-200 bg-white text-[11px] font-medium text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 disabled:opacity-50"
                  onClick={() => void state.loadMore()}
                  disabled={state.loading}
                >
                  {state.loading ? <LoaderCircle size={14} className="animate-spin" /> : <ChevronDown size={14} />}
                  加载更多
                </button>
              </div>
            ) : null}
          </section>

          <section
            className="min-h-0 min-w-0 overflow-y-auto overflow-x-hidden bg-slate-50/70"
            aria-label="Memory 详情"
            data-testid="memory-detail-scroll-pane"
          >
            <MemoryDetailPane state={state} />
          </section>
        </div>
      )}
    </div>
  );
}

function MemoryRow({
  item,
  selected,
  tabStop,
  onSelect,
  onKeyDown,
}: {
  item: MemoryBrowseItem;
  selected: boolean;
  tabStop: boolean;
  onSelect: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  const memory = item.memory;
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      tabIndex={tabStop ? 0 : -1}
      className={`flex w-full min-w-0 items-start gap-3 border-b border-slate-100 px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-400 ${selected
        ? 'bg-teal-50/70'
        : 'bg-white hover:bg-slate-50'}`}
      onClick={onSelect}
      onKeyDown={onKeyDown}
      data-memory-id={memory.id}
    >
      <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] ${selected
        ? 'bg-teal-100 text-teal-700'
        : 'bg-slate-100 text-slate-500'}`} aria-hidden="true">
        <Brain size={15} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="break-all font-mono text-[11px] font-semibold leading-5 text-slate-900">{memory.slug}</span>
          <ConfidenceChip confidence={memory.confidence} />
        </span>
        <span className="mt-1 line-clamp-2 break-words text-[10px] leading-4 text-slate-500">{memory.description}</span>
        {item.match ? (
          <span className="mt-2 block min-w-0 rounded-[6px] bg-slate-100 px-2 py-1.5 text-[9px] leading-4 text-slate-600">
            <span className="font-medium text-teal-700">{memoryMatchFieldLabel(item.match.field)}</span>
            <span className="ml-1 break-words">{item.match.excerpt}</span>
          </span>
        ) : null}
        <span className="mt-2 flex min-w-0 flex-wrap gap-x-2 gap-y-1 text-[9px] text-slate-400">
          <span>{memoryScopeLabel(memory.scope)}</span>
          <span>{memoryTypeLabel(memory.type)}</span>
          {memory.relationCounts.supersedes > 0 ? <span>取代 {memory.relationCounts.supersedes}</span> : null}
          {memory.relationCounts.conflictsWith > 0 ? <span>冲突 {memory.relationCounts.conflictsWith}</span> : null}
        </span>
      </span>
    </button>
  );
}

function MemoryDetailPane({ state }: { state: MemoryBrowserState }) {
  const detail = state.detail?.id === state.selectedMemoryId ? state.detail : null;
  if (!state.selectedMemoryId) {
    return <CenteredState icon={<FileText size={28} className="text-slate-300" />} title="未选择 Memory" />;
  }
  if (!detail && state.detailLoading) {
    return <CenteredState icon={<LoaderCircle size={26} className="animate-spin text-teal-600" />} title="正在读取详情" />;
  }
  if (!detail && state.detailError) {
    return (
      <CenteredState
        icon={<AlertTriangle size={28} className="text-rose-400" />}
        title="无法读取详情"
        description={state.detailError}
        actionLabel={state.detailRetryMemoryId ? '重试' : undefined}
        onAction={state.detailRetryMemoryId ? () => void state.retryDetail() : undefined}
        role="alert"
      />
    );
  }
  if (!detail) {
    return <CenteredState icon={<FileText size={28} className="text-slate-300" />} title="详情不可用" />;
  }

  return <MemoryDetailContent detail={detail} state={state} />;
}

function MemoryDetailContent({ detail, state }: { detail: MemoryDetail; state: MemoryBrowserState }) {
  const supersedes = detail.relations.filter((relation) => relation.kind === 'supersedes');
  const conflicts = detail.relations.filter((relation) => relation.kind === 'conflicts-with');
  return (
    <div className="min-w-0 px-5 py-4">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="break-all font-mono text-[16px] font-semibold text-slate-900">{detail.slug}</h2>
            <ConfidenceChip confidence={detail.confidence} />
            {detail.confidenceAutoDowngraded ? <StatusChip tone="amber">自动降级</StatusChip> : null}
          </div>
          <p className="mt-1 break-all font-mono text-[9px] text-slate-400">{detail.id}</p>
          <p className="mt-2 break-words text-[11px] leading-5 text-slate-600">{detail.description}</p>
        </div>
        {state.detailLoading ? (
          <span className="inline-flex shrink-0 items-center gap-1.5 text-[10px] text-slate-500" role="status">
            <LoaderCircle size={13} className="animate-spin" />刷新详情
          </span>
        ) : null}
      </div>

      {state.detailError ? (
        <div className="mt-3 flex min-w-0 flex-wrap items-center gap-3 rounded-[8px] border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800" role="alert">
          <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">详情刷新失败，正在显示上次内容。{state.detailError}</span>
          {state.detailRetryMemoryId ? (
            <button
              type="button"
              className="h-7 shrink-0 rounded-[6px] border border-amber-200 bg-white px-2.5 font-medium hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
              onClick={() => void state.retryDetail()}
            >
              重试
            </button>
          ) : null}
        </div>
      ) : null}

      <dl className="mt-4 grid min-w-0 grid-cols-2 gap-x-5 gap-y-3 border-y border-slate-200 py-4 text-[10px] sm:grid-cols-4">
        <Metadata label="范围" value={memoryScopeLabel(detail.scope)} />
        <Metadata label="类型" value={memoryTypeLabel(detail.type)} />
        <Metadata label="置信度" value={memoryConfidenceLabel(detail.confidence)} />
        <Metadata label="更新时间" value={formatTimestamp(detail.updatedAt)} />
        <Metadata label="创建时间" value={formatTimestamp(detail.createdAt)} />
        <Metadata label="工作空间" value={detail.workspacePath ?? '全局'} mono />
        <Metadata label="取代关系" value={String(detail.relationCounts.supersedes)} />
        <Metadata label="冲突关系" value={String(detail.relationCounts.conflictsWith)} />
      </dl>

      <section className="mt-5 min-w-0" aria-labelledby={`memory-body-${detail.id}`}>
        <div className="flex items-center gap-2">
          <FileText size={14} className="text-slate-400" aria-hidden="true" />
          <h3 id={`memory-body-${detail.id}`} className="text-[11px] font-semibold text-slate-700">正文</h3>
        </div>
        <p className="mt-2 whitespace-pre-wrap break-words text-[11px] leading-6 text-slate-700">{detail.body}</p>
      </section>

      <section className="mt-5 min-w-0 border-t border-slate-200 pt-5" aria-labelledby={`memory-evidence-${detail.id}`}>
        <div className="flex items-center gap-2">
          <Quote size={14} className="text-slate-400" aria-hidden="true" />
          <h3 id={`memory-evidence-${detail.id}`} className="text-[11px] font-semibold text-slate-700">证据与推理</h3>
        </div>
        <dl className="mt-3 min-w-0 space-y-3 text-[10px]">
          <Evidence label="来源片段" value={detail.sourceQuote} />
          <Evidence label="推理" value={detail.reasoning} />
        </dl>
      </section>

      <section className="mt-5 min-w-0 border-t border-slate-200 pt-5" aria-labelledby={`memory-aliases-${detail.id}`}>
        <div className="flex items-center gap-2">
          <Tags size={14} className="text-slate-400" aria-hidden="true" />
          <h3 id={`memory-aliases-${detail.id}`} className="text-[11px] font-semibold text-slate-700">别名</h3>
        </div>
        {detail.aliases.length > 0 ? (
          <div className="mt-2 flex min-w-0 flex-wrap gap-1.5">
            {detail.aliases.map((alias) => (
              <span key={alias} className="max-w-full break-words rounded-full border border-slate-200 bg-white px-2 py-1 text-[9px] text-slate-600">{alias}</span>
            ))}
          </div>
        ) : <p className="mt-2 text-[10px] text-slate-400">无别名</p>}
      </section>

      <section className="mt-5 min-w-0 border-t border-slate-200 pt-5" aria-labelledby={`memory-relations-${detail.id}`}>
        <div className="flex items-center gap-2">
          <Network size={14} className="text-slate-400" aria-hidden="true" />
          <h3 id={`memory-relations-${detail.id}`} className="text-[11px] font-semibold text-slate-700">关系追踪</h3>
        </div>
        <div className="mt-3 grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-2">
          <RelationGroup
            title={memoryRelationKindLabel('supersedes')}
            icon={<ArrowRight size={13} />}
            relations={supersedes}
            onOpen={(relation) => void state.openRelation(relation)}
          />
          <RelationGroup
            title={memoryRelationKindLabel('conflicts-with')}
            icon={<GitCompareArrows size={13} />}
            relations={conflicts}
            onOpen={(relation) => void state.openRelation(relation)}
          />
        </div>
      </section>
    </div>
  );
}

function RelationGroup({
  title,
  icon,
  relations,
  onOpen,
}: {
  title: string;
  icon: ReactNode;
  relations: MemoryRelation[];
  onOpen: (relation: MemoryRelation) => void;
}) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 text-[10px] font-medium text-slate-500">
        <span aria-hidden="true">{icon}</span>
        <span>{title} · {relations.length}</span>
      </div>
      {relations.length === 0 ? (
        <p className="mt-2 text-[10px] text-slate-400">无记录</p>
      ) : (
        <div className="mt-2 min-w-0 divide-y divide-slate-200 border-y border-slate-200">
          {relations.map((relation) => (
            <div key={`${relation.kind}:${relation.targetSlug}`} className="flex min-w-0 items-start gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="break-all font-mono text-[10px] font-medium text-slate-700">{relation.targetSlug}</p>
                {relation.targetDescription ? (
                  <p className="mt-1 break-words text-[9px] leading-4 text-slate-500">{relation.targetDescription}</p>
                ) : null}
              </div>
              {relation.availability === 'available' && relation.targetId ? (
                <button
                  type="button"
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[6px] border border-slate-200 bg-white px-2 text-[9px] font-medium text-slate-600 hover:border-teal-200 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
                  onClick={() => onOpen(relation)}
                  aria-label={`打开关系 ${relation.targetSlug}`}
                >
                  打开 <ArrowRight size={12} aria-hidden="true" />
                </button>
              ) : (
                <span className="shrink-0 rounded-full border border-amber-200 bg-amber-50 px-2 py-1 text-[9px] text-amber-700">不可用</span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function BrowseFeedback({ state }: { state: MemoryBrowserState }) {
  return (
    <>
      {state.error && state.page ? (
        <div className="mx-5 mt-3 flex shrink-0 flex-wrap items-center gap-3 rounded-[8px] border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800" role="alert">
          <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">
            {state.showingRetainedData ? '列表刷新失败，正在显示上次结果。' : '列表请求失败。'}{state.error}
          </span>
          {state.browseRetryAvailable ? (
            <button
              type="button"
              className="h-7 shrink-0 rounded-[6px] border border-amber-200 bg-white px-2.5 font-medium hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
              onClick={() => void state.retryBrowse()}
              disabled={state.loading}
            >
              重试
            </button>
          ) : null}
        </div>
      ) : null}
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {state.loading && state.page
          ? '正在刷新 Memory 列表'
          : state.detailLoading
            ? '正在读取 Memory 详情'
            : ''}
      </p>
    </>
  );
}

function ConfidenceChip({ confidence }: { confidence: MemoryConfidence }) {
  const classes = confidence === 'high'
    ? 'border-teal-200 bg-teal-50 text-teal-700'
    : confidence === 'medium'
      ? 'border-sky-200 bg-sky-50 text-sky-700'
      : 'border-amber-200 bg-amber-50 text-amber-700';
  return (
    <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-medium ${classes}`}>
      置信度 {memoryConfidenceLabel(confidence)}
    </span>
  );
}

function StatusChip({ children, tone }: { children: ReactNode; tone: 'teal' | 'slate' | 'amber' }) {
  const classes = tone === 'teal'
    ? 'border-teal-200 bg-teal-50 text-teal-700'
    : tone === 'amber'
      ? 'border-amber-200 bg-amber-50 text-amber-800'
      : 'border-slate-200 bg-slate-50 text-slate-600';
  return <span className={`rounded-full border px-2 py-0.5 text-[9px] font-medium ${classes}`}>{children}</span>;
}

function Metadata({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-slate-400">{label}</dt>
      <dd className={`mt-1 min-w-0 break-all text-slate-700 ${mono ? 'font-mono' : ''}`}>{value}</dd>
    </div>
  );
}

function Evidence({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="min-w-0">
      <dt className="text-slate-400">{label}</dt>
      <dd className="mt-1 whitespace-pre-wrap break-words leading-5 text-slate-600">{value ?? '未记录'}</dd>
    </div>
  );
}

function CenteredState({
  icon,
  title,
  description,
  actionLabel,
  onAction,
  role = 'status',
}: {
  icon: ReactNode;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  role?: 'status' | 'alert';
}) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center px-6 py-10 text-center" role={role}>
      <div className="min-w-0 max-w-md">
        <div className="flex justify-center" aria-hidden="true">{icon}</div>
        <h2 className="mt-3 break-words text-[14px] font-semibold text-slate-800">{title}</h2>
        {description ? <p className="mt-2 break-words text-[11px] leading-5 text-slate-500">{description}</p> : null}
        {actionLabel && onAction ? (
          <button
            type="button"
            className="mt-4 inline-flex h-8 items-center rounded-[7px] border border-slate-200 bg-white px-3 text-[11px] font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
            onClick={onAction}
          >
            {actionLabel}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function formatTimestamp(value: string): string {
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}
