import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Brain,
  Check,
  ChevronDown,
  FileText,
  GitCompareArrows,
  LoaderCircle,
  Network,
  Pencil,
  Plus,
  Quote,
  RefreshCw,
  Save,
  Search,
  Tags,
  Trash2,
  X,
} from 'lucide-react';
import type {
  MemoryBrowseItem,
  MemoryConfidence,
  MemoryCreateDraft,
  MemoryDetail,
  MemoryEditableDraft,
  MemoryRelation,
  MemoryScope,
  MemoryType,
} from '../../domain/memory';
import {
  MEMORY_ALIAS_MAX_LENGTH,
  MEMORY_BODY_MAX_LENGTH,
  MEMORY_CONFIDENCE_LEVELS,
  MEMORY_DESCRIPTION_MAX_LENGTH,
  MEMORY_MAX_ALIASES,
  MEMORY_QUERY_MAX_LENGTH,
  MEMORY_REASONING_MAX_LENGTH,
  MEMORY_SCOPES,
  MEMORY_SLUG_MAX_LENGTH,
  MEMORY_SCOPE_FILTER_OPTIONS,
  MEMORY_SOURCE_QUOTE_MAX_LENGTH,
  MEMORY_TYPE_FILTER_OPTIONS,
  MEMORY_WRITABLE_TYPE_OPTIONS,
  cloneMemoryEditableDraft,
} from '../../domain/memory';
import { formatI18nDateTime, useI18n, type Translate } from '../../i18n';
import type { MemoryBrowserState } from './useMemoryBrowserState';

type MemoryEditorState =
  | {
    mode: 'create';
    draft: MemoryCreateDraft;
  }
  | {
    mode: 'edit';
    memoryId: string;
    slug: string;
    scope: MemoryScope;
    type: MemoryType;
    existingConflicts: MemoryRelation[];
    draft: MemoryEditableDraft;
  };

const MEMORY_EDITOR_EDIT_MODE = 'edit' as const;

interface MemoryEditorValidationErrors {
  slug?: string;
  description?: string;
  body?: string;
}

export function MemoryBrowserView({ state }: { state: MemoryBrowserState }) {
  const { t } = useI18n();
  const [editor, setEditor] = useState<MemoryEditorState | null>(null);
  const editorOpenerRef = useRef<HTMLButtonElement | null>(null);
  const editorWasOpenRef = useRef(false);
  const draftResetVersionRef = useRef(state.draftResetVersion);

  useEffect(() => {
    if (draftResetVersionRef.current === state.draftResetVersion) return;
    draftResetVersionRef.current = state.draftResetVersion;
    setEditor(null);
  }, [state.draftResetVersion]);

  useEffect(() => {
    if (editor) {
      editorWasOpenRef.current = true;
      return;
    }
    if (!editorWasOpenRef.current) return;
    editorWasOpenRef.current = false;
    if (editorOpenerRef.current?.isConnected) editorOpenerRef.current.focus();
  }, [editor]);

  const openCreate = (opener: HTMLButtonElement) => {
    editorOpenerRef.current = opener;
    state.clearMutationFeedback();
    setEditor({ mode: 'create', draft: createEmptyMemoryDraft() });
  };

  const openEdit = (detail: MemoryDetail, opener: HTMLButtonElement) => {
    editorOpenerRef.current = opener;
    state.clearMutationFeedback();
    const existingConflicts = detail.relations.filter((relation) => relation.kind === 'conflicts-with');
    const draft = cloneMemoryEditableDraft(detail);
    setEditor({
      mode: MEMORY_EDITOR_EDIT_MODE,
      memoryId: detail.id,
      slug: detail.slug,
      scope: detail.scope,
      type: detail.type,
      existingConflicts,
      draft,
    });
  };

  const closeEditor = () => {
    if (state.mutationPending !== null) return;
    state.clearMutationFeedback();
    setEditor(null);
  };

  const submitEditor = async (): Promise<void> => {
    if (!editor) return;
    const accepted = editor.mode === 'create'
      ? await state.createMemory(editor.draft)
      : await state.updateMemory(editor.memoryId, editor.draft);
    if (accepted) setEditor(null);
  };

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
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-block-50"
      data-testid="memory-browser-view"
      aria-busy={state.loading || state.detailLoading || state.mutationPending !== null}
    >
      <header className="shrink-0 border-b border-line-200 bg-surface px-5 py-4">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Brain size={19} className="shrink-0 text-teal-600" aria-hidden="true" />
            <h1 className="text-[18px] font-semibold text-ink-900">{t('memory.browser.title')}</h1>
            <StatusChip tone="teal">{t('memory.common.mock')}</StatusChip>
            <StatusChip tone="amber">{t('memory.common.sessionOnly')}</StatusChip>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center gap-2 rounded-[7px] bg-teal-600 px-3 text-[12px] font-medium text-white shadow-sm hover:bg-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 disabled:cursor-not-allowed disabled:opacity-50"
              onClick={(event) => openCreate(event.currentTarget)}
              disabled={!page || state.mutationPending !== null}
            >
              <Plus size={15} aria-hidden="true" />
              {t('memory.browser.create')}
            </button>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center gap-2 rounded-[7px] border border-line-200 bg-surface px-3 text-[12px] font-medium text-ink-700 shadow-sm hover:bg-surface-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 disabled:cursor-not-allowed disabled:opacity-50"
              onClick={() => void state.refresh()}
              disabled={state.loading && !state.loadingMore}
              aria-label={t('memory.browser.refreshAria')}
            >
              {state.loading && !state.loadingMore
                ? <LoaderCircle size={15} className="animate-spin" />
                : <RefreshCw size={15} />}
              {t('memory.common.refresh')}
            </button>
          </div>
        </div>
      </header>

      <div className="shrink-0 border-b border-line-200 bg-surface px-5 py-3">
        <form
          className="grid min-w-0 grid-cols-1 gap-2 md:grid-cols-[minmax(180px,1fr)_140px_150px_auto_auto]"
          role="search"
          onSubmit={submitSearch}
        >
          <label className="relative min-w-0">
            <span className="sr-only">{t('memory.browser.searchAria')}</span>
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted-400" aria-hidden="true" />
            <input
              type="search"
              value={state.draftQuery}
              maxLength={MEMORY_QUERY_MAX_LENGTH}
              onChange={(event) => state.setDraftQuery(event.target.value)}
              placeholder={t('memory.browser.searchPlaceholder')}
              className="h-9 w-full min-w-0 rounded-[7px] border border-line-200 bg-surface-base pl-9 pr-3 text-[12px] text-ink-800 outline-none focus:border-teal-300 focus:bg-surface focus:ring-2 focus:ring-teal-100"
            />
          </label>
          <select
            aria-label={t('memory.browser.scopeAria')}
            value={state.scopeFilter}
            onChange={(event) => {
              const value = MEMORY_SCOPE_FILTER_OPTIONS.find((option) => option.value === event.target.value)?.value;
              if (value) void state.selectScopeFilter(value);
            }}
            className="h-9 min-w-0 rounded-[7px] border border-line-200 bg-surface px-2.5 text-[11px] text-ink-700 outline-none focus:border-teal-300 focus:ring-2 focus:ring-teal-100 disabled:opacity-50"
          >
            {MEMORY_SCOPE_FILTER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{t(`memory.scope.${option.value}`)}</option>
            ))}
          </select>
          <select
            aria-label={t('memory.browser.typeAria')}
            value={state.typeFilter}
            onChange={(event) => {
              const value = MEMORY_TYPE_FILTER_OPTIONS.find((option) => option.value === event.target.value)?.value;
              if (value) void state.selectTypeFilter(value);
            }}
            className="h-9 min-w-0 rounded-[7px] border border-line-200 bg-surface px-2.5 text-[11px] text-ink-700 outline-none focus:border-teal-300 focus:ring-2 focus:ring-teal-100 disabled:opacity-50"
          >
            {MEMORY_TYPE_FILTER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{t(`memory.type.${option.value}`)}</option>
            ))}
          </select>
          <button
            type="submit"
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-[7px] bg-accent px-4 text-[12px] font-medium text-white hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 disabled:opacity-50"
          >
            <Search size={14} aria-hidden="true" />
            {t('memory.common.search')}
          </button>
          <button
            type="button"
            className="inline-flex h-9 items-center justify-center rounded-[7px] border border-line-200 bg-surface px-3 text-[11px] font-medium text-ink-muted-600 hover:bg-surface-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 disabled:opacity-40"
            onClick={() => void state.clearAll()}
            disabled={!hasDraftOrFilters}
          >
            {t('memory.common.clear')}
          </button>
        </form>
      </div>

      <BrowseFeedback state={state} />
      <MutationFeedback
        state={state}
        suppressError={editor !== null && state.mutationErrorAction === (
          editor.mode === 'create' ? 'create' : 'update'
        )}
      />

      {!page && state.loading ? (
        <CenteredState
          icon={<LoaderCircle size={26} className="animate-spin text-teal-600" />}
          title={t('memory.browser.loading')}
        />
      ) : !page && state.error ? (
        <CenteredState
          icon={<AlertTriangle size={28} className="text-rose-400" />}
          title={t('memory.browser.unavailable')}
          description={state.error}
          actionLabel={state.browseRetryAvailable ? t('memory.common.retry') : t('memory.common.refresh')}
          onAction={() => void (state.browseRetryAvailable ? state.retryBrowse() : state.refresh())}
          role="alert"
        />
      ) : !page ? (
        <CenteredState
          icon={<Brain size={30} className="text-ink-faint" />}
          title={t('memory.browser.workspaceUnavailable')}
        />
      ) : page.items.length === 0 ? (
        <CenteredState
          icon={<Search size={30} className="text-ink-faint" />}
          title={page.normalizedQuery || page.scopeFilter !== 'all' || page.typeFilter !== 'all'
            ? t('memory.browser.noMatches')
            : t('memory.browser.empty')}
          actionLabel={page.normalizedQuery || page.scopeFilter !== 'all' || page.typeFilter !== 'all'
            ? t('memory.browser.clearConditions')
            : undefined}
          onAction={page.normalizedQuery || page.scopeFilter !== 'all' || page.typeFilter !== 'all'
            ? () => void state.clearAll()
            : undefined}
        />
      ) : (
        <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[minmax(280px,0.82fr)_minmax(0,1.38fr)] lg:divide-x lg:divide-divide-line">
          <section className="flex min-h-0 min-w-0 flex-col bg-surface" aria-label={t('memory.browser.listAria')}>
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line-100 px-4 py-2.5 text-[10px] text-ink-muted-500">
              <span>{t('memory.browser.shown', { shown: page.items.length, total: page.total })}</span>
              <span className="min-w-0 break-words text-right">
                {page.normalizedQuery
                  ? t('memory.browser.searchSummary', { query: page.normalizedQuery })
                  : t('memory.browser.allContext')}
              </span>
            </div>
            <div
              className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
              role="listbox"
              aria-label={t('memory.browser.itemsAria')}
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
              <div className="shrink-0 border-t border-line-100 bg-surface p-3">
                <button
                  type="button"
                  className="inline-flex h-8 w-full items-center justify-center gap-2 rounded-[7px] border border-line-200 bg-surface text-[11px] font-medium text-ink-muted-600 hover:bg-surface-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 disabled:opacity-50"
                  onClick={() => void state.loadMore()}
                  disabled={state.loading}
                >
                  {state.loading ? <LoaderCircle size={14} className="animate-spin" /> : <ChevronDown size={14} />}
                  {t('memory.browser.loadMore')}
                </button>
              </div>
            ) : null}
          </section>

          <section
            className="min-h-0 min-w-0 overflow-y-auto overflow-x-hidden bg-surface-block-50"
            aria-label={t('memory.detail.aria')}
            data-testid="memory-detail-scroll-pane"
          >
            <MemoryDetailPane state={state} onEdit={openEdit} />
          </section>
        </div>
      )}

      {editor ? (
        <MemoryEditorDialog
          editor={editor}
          state={state}
          onChange={setEditor}
          onClose={closeEditor}
          onSubmit={submitEditor}
        />
      ) : null}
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
  const { t } = useI18n();
  const memory = item.memory;
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      tabIndex={tabStop ? 0 : -1}
      className={`flex w-full min-w-0 items-start gap-3 border-b border-line-100 px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-400 ${selected
        ? 'bg-teal-50/70'
        : 'bg-surface hover:bg-surface-base'}`}
      onClick={onSelect}
      onKeyDown={onKeyDown}
      data-memory-id={memory.id}
    >
      <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] ${selected
        ? 'bg-teal-100 text-teal-700'
        : 'bg-surface-raised text-ink-muted-500'}`} aria-hidden="true">
        <Brain size={15} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="break-all font-mono text-[11px] font-semibold leading-5 text-ink-900">{memory.slug}</span>
          <ConfidenceChip confidence={memory.confidence} />
          <ReviewChip status={memory.reviewStatus} />
        </span>
        <span className="mt-1 line-clamp-2 break-words text-[10px] leading-4 text-ink-muted-500">{memory.description}</span>
        {item.match ? (
          <span className="mt-2 block min-w-0 rounded-[6px] bg-surface-raised px-2 py-1.5 text-[9px] leading-4 text-ink-muted-600">
            <span className="font-medium text-teal-700">{t(`memory.match.${item.match.field}`)}</span>
            <span className="ml-1 break-words">{item.match.excerpt}</span>
          </span>
        ) : null}
        <span className="mt-2 flex min-w-0 flex-wrap gap-x-2 gap-y-1 text-[9px] text-ink-muted-400">
          <span>{t(`memory.scope.${memory.scope}`)}</span>
          <span>{t(`memory.type.${memory.type}`)}</span>
          {memory.relationCounts.supersedes > 0
            ? <span>{t('memory.relation.supersedesCount', { count: memory.relationCounts.supersedes })}</span>
            : null}
          {memory.relationCounts.conflictsWith > 0
            ? <span>{t('memory.relation.conflictsCount', { count: memory.relationCounts.conflictsWith })}</span>
            : null}
        </span>
      </span>
    </button>
  );
}

function MemoryDetailPane({
  state,
  onEdit,
}: {
  state: MemoryBrowserState;
  onEdit: (detail: MemoryDetail, opener: HTMLButtonElement) => void;
}) {
  const { t } = useI18n();
  const detail = state.detail?.id === state.selectedMemoryId ? state.detail : null;
  if (!state.selectedMemoryId) {
    return <CenteredState icon={<FileText size={28} className="text-ink-faint" />} title={t('memory.detail.notSelected')} />;
  }
  if (!detail && state.detailLoading) {
    return <CenteredState icon={<LoaderCircle size={26} className="animate-spin text-teal-600" />} title={t('memory.detail.loading')} />;
  }
  if (!detail && state.detailError) {
    return (
      <CenteredState
        icon={<AlertTriangle size={28} className="text-rose-400" />}
        title={t('memory.detail.loadFailed')}
        description={state.detailError}
        actionLabel={state.detailRetryMemoryId ? t('memory.common.retry') : undefined}
        onAction={state.detailRetryMemoryId ? () => void state.retryDetail() : undefined}
        role="alert"
      />
    );
  }
  if (!detail) {
    return <CenteredState icon={<FileText size={28} className="text-ink-faint" />} title={t('memory.detail.unavailable')} />;
  }

  return <MemoryDetailContent detail={detail} state={state} onEdit={onEdit} />;
}

function MemoryDetailContent({
  detail,
  state,
  onEdit,
}: {
  detail: MemoryDetail;
  state: MemoryBrowserState;
  onEdit: (detail: MemoryDetail, opener: HTMLButtonElement) => void;
}) {
  const { locale, t } = useI18n();
  const supersedes = detail.relations.filter((relation) => relation.kind === 'supersedes');
  const conflicts = detail.relations.filter((relation) => relation.kind === 'conflicts-with');
  const mutationBusy = state.mutationPending !== null;
  const targetPending = state.mutationTargetId === detail.id;
  return (
    <div className="min-w-0 px-5 py-4">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="break-all font-mono text-[16px] font-semibold text-ink-900">{detail.slug}</h2>
            <ConfidenceChip confidence={detail.confidence} />
            <ReviewChip status={detail.reviewStatus} />
            {detail.confidenceAutoDowngraded
              ? <StatusChip tone="amber">{t('memory.detail.autoDowngraded')}</StatusChip>
              : null}
          </div>
          <p className="mt-1 break-all font-mono text-[9px] text-ink-muted-400">{detail.id}</p>
          <p className="mt-2 break-words text-[11px] leading-5 text-ink-muted-600">{detail.description}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          {state.detailLoading ? (
            <span className="inline-flex h-8 shrink-0 items-center gap-1.5 text-[10px] text-ink-muted-500" role="status">
              <LoaderCircle size={13} className="animate-spin" />{t('memory.detail.refreshing')}
            </span>
          ) : null}
          {detail.reviewStatus === 'unreviewed' ? (
            <button
              type="button"
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[7px] border border-teal-200 bg-teal-50 px-3 text-[10px] font-medium text-teal-700 hover:bg-teal-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 disabled:opacity-50"
              onClick={() => void state.acceptMemory(detail.id)}
              disabled={mutationBusy}
            >
              {targetPending && state.mutationPending === 'accept'
                ? <LoaderCircle size={13} className="animate-spin" aria-hidden="true" />
                : <Check size={13} aria-hidden="true" />}
              {t('memory.detail.accept')}
            </button>
          ) : null}
          <button
            type="button"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[7px] border border-line-200 bg-surface px-3 text-[10px] font-medium text-ink-700 hover:bg-surface-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 disabled:opacity-50"
            onClick={(event) => onEdit(detail, event.currentTarget)}
            disabled={mutationBusy}
          >
            <Pencil size={13} aria-hidden="true" />
            {t('memory.detail.edit')}
          </button>
          <button
            type="button"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[7px] border border-rose-200 bg-surface px-3 text-[10px] font-medium text-rose-700 hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:opacity-50"
            onClick={() => void state.deleteMemory(detail.id)}
            disabled={mutationBusy}
          >
            {targetPending && state.mutationPending === 'delete'
              ? <LoaderCircle size={13} className="animate-spin" aria-hidden="true" />
              : <Trash2 size={13} aria-hidden="true" />}
            {t('memory.detail.delete')}
          </button>
        </div>
      </div>

      {state.detailError ? (
        <div className="mt-3 flex min-w-0 flex-wrap items-center gap-3 rounded-[8px] border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800" role="alert">
          <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">{t('memory.detail.refreshRetained')}{state.detailError}</span>
          {state.detailRetryMemoryId ? (
            <button
              type="button"
              className="h-7 shrink-0 rounded-[6px] border border-amber-200 bg-surface px-2.5 font-medium hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
              onClick={() => void state.retryDetail()}
            >
              {t('memory.common.retry')}
            </button>
          ) : null}
        </div>
      ) : null}

      <dl className="mt-4 grid min-w-0 grid-cols-2 gap-x-5 gap-y-3 border-y border-line-200 py-4 text-[10px] sm:grid-cols-5">
        <Metadata label={t('memory.metadata.scope')} value={t(`memory.scope.${detail.scope}`)} />
        <Metadata label={t('memory.metadata.type')} value={t(`memory.type.${detail.type}`)} />
        <Metadata label={t('memory.metadata.confidence')} value={t(`memory.confidence.${detail.confidence}`)} />
        <Metadata label={t('memory.metadata.review')} value={t(`memory.review.${detail.reviewStatus}`)} />
        <Metadata label={t('memory.metadata.version')} value={String(detail.revision)} />
        <Metadata label={t('memory.metadata.updatedAt')} value={formatI18nDateTime(detail.updatedAt, locale)} />
        <Metadata label={t('memory.metadata.createdAt')} value={formatI18nDateTime(detail.createdAt, locale)} />
        <Metadata label={t('memory.metadata.workspace')} value={detail.workspacePath ?? t('memory.metadata.global')} mono />
        <Metadata label={t('memory.metadata.supersedes')} value={String(detail.relationCounts.supersedes)} />
        <Metadata label={t('memory.metadata.conflicts')} value={String(detail.relationCounts.conflictsWith)} />
      </dl>

      <section className="mt-5 min-w-0" aria-labelledby={`memory-body-${detail.id}`}>
        <div className="flex items-center gap-2">
          <FileText size={14} className="text-ink-muted-400" aria-hidden="true" />
          <h3 id={`memory-body-${detail.id}`} className="text-[11px] font-semibold text-ink-700">{t('memory.detail.body')}</h3>
        </div>
        <p className="mt-2 whitespace-pre-wrap break-words text-[11px] leading-6 text-ink-700">{detail.body}</p>
      </section>

      <section className="mt-5 min-w-0 border-t border-line-200 pt-5" aria-labelledby={`memory-evidence-${detail.id}`}>
        <div className="flex items-center gap-2">
          <Quote size={14} className="text-ink-muted-400" aria-hidden="true" />
          <h3 id={`memory-evidence-${detail.id}`} className="text-[11px] font-semibold text-ink-700">{t('memory.detail.evidence')}</h3>
        </div>
        <dl className="mt-3 min-w-0 space-y-3 text-[10px]">
          <Evidence label={t('memory.detail.sourceQuote')} value={detail.sourceQuote} />
          <Evidence label={t('memory.detail.reasoning')} value={detail.reasoning} />
        </dl>
      </section>

      <section className="mt-5 min-w-0 border-t border-line-200 pt-5" aria-labelledby={`memory-aliases-${detail.id}`}>
        <div className="flex items-center gap-2">
          <Tags size={14} className="text-ink-muted-400" aria-hidden="true" />
          <h3 id={`memory-aliases-${detail.id}`} className="text-[11px] font-semibold text-ink-700">{t('memory.detail.aliases')}</h3>
        </div>
        {detail.aliases.length > 0 ? (
          <div className="mt-2 flex min-w-0 flex-wrap gap-1.5">
            {detail.aliases.map((alias) => (
              <span key={alias} className="max-w-full break-words rounded-full border border-line-200 bg-surface px-2 py-1 text-[9px] text-ink-muted-600">{alias}</span>
            ))}
          </div>
        ) : <p className="mt-2 text-[10px] text-ink-muted-400">{t('memory.detail.noAliases')}</p>}
      </section>

      <section className="mt-5 min-w-0 border-t border-line-200 pt-5" aria-labelledby={`memory-relations-${detail.id}`}>
        <div className="flex items-center gap-2">
          <Network size={14} className="text-ink-muted-400" aria-hidden="true" />
          <h3 id={`memory-relations-${detail.id}`} className="text-[11px] font-semibold text-ink-700">{t('memory.detail.relations')}</h3>
        </div>
        <div className="mt-3 grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-2">
          <RelationGroup
            title={t('memory.relation.supersedes')}
            icon={<ArrowRight size={13} />}
            relations={supersedes}
            onOpen={(relation) => void state.openRelation(relation)}
          />
          <RelationGroup
            title={t('memory.relation.conflicts-with')}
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
  const { t } = useI18n();
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 text-[10px] font-medium text-ink-muted-500">
        <span aria-hidden="true">{icon}</span>
        <span>{title} · {relations.length}</span>
      </div>
      {relations.length === 0 ? (
        <p className="mt-2 text-[10px] text-ink-muted-400">{t('memory.common.noRecords')}</p>
      ) : (
        <div className="mt-2 min-w-0 divide-y divide-divide-line border-y border-line-200">
          {relations.map((relation) => (
            <div key={`${relation.kind}:${relation.targetSlug}`} className="flex min-w-0 items-start gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="break-all font-mono text-[10px] font-medium text-ink-700">{relation.targetSlug}</p>
                {relation.targetDescription ? (
                  <p className="mt-1 break-words text-[9px] leading-4 text-ink-muted-500">{relation.targetDescription}</p>
                ) : null}
              </div>
              {relation.availability === 'available' && relation.targetId ? (
                <button
                  type="button"
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[6px] border border-line-200 bg-surface px-2 text-[9px] font-medium text-ink-muted-600 hover:border-teal-200 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
                  onClick={() => onOpen(relation)}
                  aria-label={t('memory.relation.openAria', { slug: relation.targetSlug })}
                >
                  {t('memory.relation.open')} <ArrowRight size={12} aria-hidden="true" />
                </button>
              ) : (
                <span className="shrink-0 rounded-full border border-amber-200 bg-amber-50 px-2 py-1 text-[9px] text-amber-700">{t('memory.relation.unavailable')}</span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function BrowseFeedback({ state }: { state: MemoryBrowserState }) {
  const { t } = useI18n();
  return (
    <>
      {state.error && state.page ? (
        <div className="mx-5 mt-3 flex shrink-0 flex-wrap items-center gap-3 rounded-[8px] border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800" role="alert">
          <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">
            {state.showingRetainedData
              ? t('memory.browser.refreshRetained')
              : t('memory.browser.requestFailed')}{state.error}
          </span>
          {state.browseRetryAvailable ? (
            <button
              type="button"
              className="h-7 shrink-0 rounded-[6px] border border-amber-200 bg-surface px-2.5 font-medium hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
              onClick={() => void state.retryBrowse()}
              disabled={state.loading}
            >
              {t('memory.common.retry')}
            </button>
          ) : null}
        </div>
      ) : null}
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {state.loading && state.page
          ? t('memory.browser.refreshing')
          : state.detailLoading
            ? t('memory.browser.readingDetail')
            : ''}
      </p>
    </>
  );
}

function MutationFeedback({
  state,
  suppressError,
}: {
  state: MemoryBrowserState;
  suppressError: boolean;
}) {
  const { t } = useI18n();
  const error = suppressError ? null : state.mutationError;
  return (
    <>
      {error ? (
        <div className="mx-5 mt-3 flex shrink-0 flex-wrap items-center gap-3 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-800" role="alert">
          <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">{error}</span>
          {state.mutationRetryAvailable ? (
            <button
              type="button"
              className="h-7 shrink-0 rounded-[6px] border border-rose-200 bg-surface px-2.5 font-medium hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:opacity-50"
              onClick={() => void state.retryMutation()}
              disabled={state.mutationPending !== null}
            >
              {t('memory.mutation.retry', {
                action: memoryMutationActionLabel(state.mutationErrorAction, t),
              })}
            </button>
          ) : null}
          <button
            type="button"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-rose-700 hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
            onClick={state.clearMutationFeedback}
            aria-label={t('memory.mutation.closeError')}
            title={t('memory.common.close')}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {state.successMessage ? (
        <div className="mx-5 mt-3 flex shrink-0 items-center gap-3 rounded-[8px] border border-teal-200 bg-teal-50 px-3 py-2 text-[11px] text-teal-800" role="status">
          <Check size={15} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">{state.successMessage}</span>
          <button
            type="button"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-teal-700 hover:bg-teal-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
            onClick={state.clearMutationFeedback}
            aria-label={t('memory.mutation.closeResult')}
            title={t('memory.common.close')}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      ) : null}
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {state.mutationPending
          ? t('memory.mutation.pending', {
            action: memoryMutationActionLabel(state.mutationPending, t),
          })
          : ''}
      </p>
    </>
  );
}

function MemoryEditorDialog({
  editor,
  state,
  onChange,
  onClose,
  onSubmit,
}: {
  editor: MemoryEditorState;
  state: MemoryBrowserState;
  onChange: (editor: MemoryEditorState) => void;
  onClose: () => void;
  onSubmit: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [validationErrors, setValidationErrors] = useState<MemoryEditorValidationErrors>({});
  const action = editor.mode === 'create' ? 'create' : 'update';
  const pending = state.mutationPending === action;
  const error = state.mutationErrorAction === action ? state.mutationError : null;
  const conflictOptions = createMemoryConflictOptions(state.page, editor);
  const selectedConflicts = new Set(
    editor.draft.relations
      .filter((relation) => relation.kind === 'conflicts-with')
      .map((relation) => relation.targetSlug),
  );
  const titleId = `memory-${editor.mode}-dialog-title`;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextValidationErrors = validateMemoryEditor(editor, t);
    setValidationErrors(nextValidationErrors);
    if (Object.keys(nextValidationErrors).length > 0) return;
    void onSubmit();
  };

  const handleDialogKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && state.mutationPending === null) {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = [...event.currentTarget.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])',
    )];
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const toggleConflict = (targetSlug: string, checked: boolean) => {
    const relations = editor.draft.relations.filter((relation) => (
      relation.kind !== 'conflicts-with' || relation.targetSlug !== targetSlug
    ));
    if (checked) relations.push({ kind: 'conflicts-with', targetSlug });
    onChange(updateMemoryEditorDraft(editor, { relations }));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onKeyDown={handleDialogKeyDown}
    >
      <div className="flex max-h-[calc(100vh-2rem)] w-full max-w-[860px] min-w-0 flex-col overflow-hidden rounded-[8px] border border-line-200 bg-surface shadow-2xl">
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-line-200 px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-[15px] font-semibold text-ink-900">
              {editor.mode === 'create'
                ? t('memory.editor.createTitle')
                : t('memory.editor.editTitle')}
            </h2>
            {editor.mode === 'edit' ? (
              <p className="mt-1 break-all font-mono text-[10px] text-ink-muted-500">{editor.slug}</p>
            ) : null}
          </div>
          <button
            type="button"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] text-ink-muted-500 hover:bg-surface-raised hover:text-ink-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 disabled:opacity-40"
            onClick={onClose}
            disabled={state.mutationPending !== null}
            aria-label={t('memory.editor.closeAria')}
            title={t('memory.common.close')}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <form className="flex min-h-0 min-w-0 flex-1 flex-col" onSubmit={submit} noValidate>
          <fieldset
            className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden border-0 px-5 py-4 disabled:opacity-70"
            disabled={state.mutationPending !== null}
            data-testid="memory-editor-scroll-pane"
          >
            {editor.mode === 'create' ? (
              <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-3">
                <label className="min-w-0 text-[10px] font-medium text-ink-muted-600">
                  {t('memory.editor.field.slug')}
                  <input
                    autoFocus
                    required
                    value={editor.draft.slug}
                    maxLength={MEMORY_SLUG_MAX_LENGTH}
                    pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                    aria-label={t('memory.editor.field.slug')}
                    aria-invalid={Boolean(validationErrors.slug)}
                    aria-describedby={validationErrors.slug ? 'memory-editor-slug-error' : undefined}
                    onChange={(event) => {
                      setValidationErrors((current) => ({ ...current, slug: undefined }));
                      onChange({
                        ...editor,
                        draft: { ...editor.draft, slug: event.target.value },
                      });
                    }}
                    className="mt-1.5 h-9 w-full min-w-0 rounded-[7px] border border-line-200 px-3 font-mono text-[11px] text-ink-800 outline-none focus:border-teal-300 focus:ring-2 focus:ring-teal-100"
                  />
                  {validationErrors.slug ? (
                    <span id="memory-editor-slug-error" className="mt-1 block text-[9px] text-rose-700">
                      {validationErrors.slug}
                    </span>
                  ) : null}
                </label>
                <label className="min-w-0 text-[10px] font-medium text-ink-muted-600">
                  {t('memory.editor.field.scope')}
                  <select
                    value={editor.draft.scope}
                    onChange={(event) => {
                      const scope = MEMORY_SCOPES.find((value) => value === event.target.value);
                      if (scope) onChange({
                        ...editor,
                        draft: {
                          ...editor.draft,
                          scope,
                          relations: createRelationsForScope(state.page, editor.draft.relations, scope),
                        },
                      });
                    }}
                    className="mt-1.5 h-9 w-full min-w-0 rounded-[7px] border border-line-200 bg-surface px-3 text-[11px] text-ink-800 outline-none focus:border-teal-300 focus:ring-2 focus:ring-teal-100"
                  >
                    {MEMORY_SCOPES.map((scope) => (
                      <option key={scope} value={scope}>{t(`memory.scope.${scope}`)}</option>
                    ))}
                  </select>
                </label>
                <label className="min-w-0 text-[10px] font-medium text-ink-muted-600">
                  {t('memory.editor.field.type')}
                  <select
                    value={editor.draft.type}
                    onChange={(event) => {
                      const type = MEMORY_WRITABLE_TYPE_OPTIONS.find((option) => option.value === event.target.value)?.value;
                      if (type) onChange({ ...editor, draft: { ...editor.draft, type } });
                    }}
                    className="mt-1.5 h-9 w-full min-w-0 rounded-[7px] border border-line-200 bg-surface px-3 text-[11px] text-ink-800 outline-none focus:border-teal-300 focus:ring-2 focus:ring-teal-100"
                  >
                    {MEMORY_WRITABLE_TYPE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{t(`memory.type.${option.value}`)}</option>
                    ))}
                  </select>
                </label>
              </div>
            ) : (
              <dl className="grid min-w-0 grid-cols-2 gap-4 border-b border-line-200 pb-4 text-[10px] sm:grid-cols-4">
                <Metadata label={t('memory.metadata.slug')} value={editor.slug} mono />
                <Metadata label={t('memory.metadata.scope')} value={t(`memory.scope.${editor.scope}`)} />
                <Metadata label={t('memory.metadata.type')} value={t(`memory.type.${editor.type}`)} />
                <Metadata label={t('memory.common.id')} value={editor.memoryId} mono />
              </dl>
            )}

            <div className="mt-4 grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_180px]">
              <label className="min-w-0 text-[10px] font-medium text-ink-muted-600">
                {t('memory.editor.field.description')}
                <input
                  autoFocus={editor.mode === 'edit'}
                  required
                  value={editor.draft.description}
                  maxLength={MEMORY_DESCRIPTION_MAX_LENGTH}
                  aria-label={t('memory.editor.field.description')}
                  aria-invalid={Boolean(validationErrors.description)}
                  aria-describedby={validationErrors.description ? 'memory-editor-description-error' : undefined}
                  onChange={(event) => {
                    setValidationErrors((current) => ({ ...current, description: undefined }));
                    onChange(updateMemoryEditorDraft(editor, { description: event.target.value }));
                  }}
                  className="mt-1.5 h-9 w-full min-w-0 rounded-[7px] border border-line-200 px-3 text-[11px] text-ink-800 outline-none focus:border-teal-300 focus:ring-2 focus:ring-teal-100"
                />
                {validationErrors.description ? (
                  <span id="memory-editor-description-error" className="mt-1 block text-[9px] text-rose-700">
                    {validationErrors.description}
                  </span>
                ) : null}
              </label>
              <label className="min-w-0 text-[10px] font-medium text-ink-muted-600">
                {t('memory.editor.field.confidence')}
                <select
                  value={editor.draft.confidence}
                  onChange={(event) => {
                    const confidence = MEMORY_CONFIDENCE_LEVELS.find((value) => value === event.target.value);
                    if (confidence) onChange(updateMemoryEditorDraft(editor, { confidence }));
                  }}
                  className="mt-1.5 h-9 w-full min-w-0 rounded-[7px] border border-line-200 bg-surface px-3 text-[11px] text-ink-800 outline-none focus:border-teal-300 focus:ring-2 focus:ring-teal-100"
                >
                  {MEMORY_CONFIDENCE_LEVELS.map((confidence) => (
                    <option key={confidence} value={confidence}>{t(`memory.confidence.${confidence}`)}</option>
                  ))}
                </select>
              </label>
            </div>

            <label className="mt-4 block min-w-0 text-[10px] font-medium text-ink-muted-600">
              {t('memory.editor.field.body')}
              <textarea
                required
                value={editor.draft.body}
                maxLength={MEMORY_BODY_MAX_LENGTH}
                rows={7}
                aria-label={t('memory.editor.field.body')}
                aria-invalid={Boolean(validationErrors.body)}
                aria-describedby={validationErrors.body ? 'memory-editor-body-error' : undefined}
                onChange={(event) => {
                  setValidationErrors((current) => ({ ...current, body: undefined }));
                  onChange(updateMemoryEditorDraft(editor, { body: event.target.value }));
                }}
                className="mt-1.5 w-full min-w-0 resize-y rounded-[7px] border border-line-200 px-3 py-2 text-[11px] leading-5 text-ink-800 outline-none focus:border-teal-300 focus:ring-2 focus:ring-teal-100"
              />
              {validationErrors.body ? (
                <span id="memory-editor-body-error" className="mt-1 block text-[9px] text-rose-700">
                  {validationErrors.body}
                </span>
              ) : null}
            </label>

            <div className="mt-4 grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
              <label className="min-w-0 text-[10px] font-medium text-ink-muted-600">
                {t('memory.editor.field.sourceQuote')}
                <textarea
                  value={editor.draft.sourceQuote ?? ''}
                  maxLength={MEMORY_SOURCE_QUOTE_MAX_LENGTH}
                  rows={4}
                  onChange={(event) => onChange(updateMemoryEditorDraft(editor, {
                    sourceQuote: event.target.value || null,
                  }))}
                  className="mt-1.5 w-full min-w-0 resize-y rounded-[7px] border border-line-200 px-3 py-2 text-[11px] leading-5 text-ink-800 outline-none focus:border-teal-300 focus:ring-2 focus:ring-teal-100"
                />
              </label>
              <label className="min-w-0 text-[10px] font-medium text-ink-muted-600">
                {t('memory.editor.field.reasoning')}
                <textarea
                  value={editor.draft.reasoning ?? ''}
                  maxLength={MEMORY_REASONING_MAX_LENGTH}
                  rows={4}
                  onChange={(event) => onChange(updateMemoryEditorDraft(editor, {
                    reasoning: event.target.value || null,
                  }))}
                  className="mt-1.5 w-full min-w-0 resize-y rounded-[7px] border border-line-200 px-3 py-2 text-[11px] leading-5 text-ink-800 outline-none focus:border-teal-300 focus:ring-2 focus:ring-teal-100"
                />
              </label>
            </div>

            <label className="mt-4 block min-w-0 text-[10px] font-medium text-ink-muted-600">
              {t('memory.editor.field.aliases')}
              <textarea
                value={editor.draft.aliases.join('\n')}
                maxLength={(MEMORY_ALIAS_MAX_LENGTH + 1) * MEMORY_MAX_ALIASES}
                rows={3}
                onChange={(event) => onChange(updateMemoryEditorDraft(editor, {
                  aliases: event.target.value.split(/\r?\n/),
                }))}
                className="mt-1.5 w-full min-w-0 resize-y rounded-[7px] border border-line-200 px-3 py-2 text-[11px] leading-5 text-ink-800 outline-none focus:border-teal-300 focus:ring-2 focus:ring-teal-100"
              />
            </label>

            <fieldset className="mt-5 min-w-0 border-t border-line-200 pt-4">
              <legend className="flex items-center gap-2 text-[11px] font-semibold text-ink-700">
                <GitCompareArrows size={14} className="text-ink-muted-400" aria-hidden="true" />
                {t('memory.editor.conflicts')}
              </legend>
              {conflictOptions.length === 0 ? (
                <p className="mt-3 text-[10px] text-ink-muted-400">{t('memory.editor.noConflictTargets')}</p>
              ) : (
                <div className="mt-3 grid max-h-48 min-w-0 grid-cols-1 gap-px overflow-y-auto rounded-[7px] border border-line-200 bg-surface-block sm:grid-cols-2">
                  {conflictOptions.map((option) => (
                    <label key={option.slug} className="flex min-w-0 cursor-pointer items-start gap-3 bg-surface px-3 py-2.5 text-[10px] hover:bg-surface-base">
                      <input
                        type="checkbox"
                        checked={selectedConflicts.has(option.slug)}
                        onChange={(event) => toggleConflict(option.slug, event.target.checked)}
                        className="mt-0.5 h-4 w-4 shrink-0 accent-teal-600"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="break-all font-mono font-medium text-ink-700">{option.slug}</span>
                          {option.missing ? <StatusChip tone="amber">{t('memory.editor.missing')}</StatusChip> : null}
                        </span>
                        {option.description ? (
                          <span className="mt-1 block break-words leading-4 text-ink-muted-500">{option.description}</span>
                        ) : null}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </fieldset>

            {error ? (
              <div className="mt-4 flex min-w-0 items-start gap-2 rounded-[7px] border border-rose-200 bg-rose-50 px-3 py-2 text-[10px] text-rose-800" role="alert">
                <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 break-words">{error}</span>
              </div>
            ) : null}
          </fieldset>

          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line-200 bg-surface-base px-5 py-3">
            <button
              type="button"
              className="inline-flex h-9 items-center justify-center rounded-[7px] border border-line-200 bg-surface px-4 text-[11px] font-medium text-ink-700 hover:bg-surface-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 disabled:opacity-40"
              onClick={onClose}
              disabled={state.mutationPending !== null}
            >
              {t('memory.common.cancel')}
            </button>
            <button
              type="submit"
              className="inline-flex h-9 items-center justify-center gap-2 rounded-[7px] bg-teal-600 px-4 text-[11px] font-medium text-white hover:bg-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 disabled:opacity-50"
              disabled={state.mutationPending !== null}
            >
              {pending
                ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
                : <Save size={14} aria-hidden="true" />}
              {pending ? t('memory.common.saving') : t('memory.common.save')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface MemoryConflictOption {
  slug: string;
  description: string | null;
  missing: boolean;
}

function createMemoryConflictOptions(
  page: MemoryBrowserState['page'],
  editor: MemoryEditorState,
): MemoryConflictOption[] {
  const sourceId = editor.mode === 'edit' ? editor.memoryId : null;
  const sourceScope = editor.mode === 'edit' ? editor.scope : editor.draft.scope;
  const options = new Map<string, MemoryConflictOption>();
  page?.items.forEach(({ memory }) => {
    if (memory.id === sourceId || (sourceScope === 'global' && memory.scope === 'project')) return;
    options.set(memory.slug, {
      slug: memory.slug,
      description: memory.description,
      missing: false,
    });
  });
  if (editor.mode === 'edit') {
    editor.existingConflicts.forEach((relation) => {
      if (!options.has(relation.targetSlug)) {
        options.set(relation.targetSlug, {
          slug: relation.targetSlug,
          description: relation.targetDescription,
          missing: relation.availability === 'missing',
        });
      }
    });
  }
  return [...options.values()];
}

function createRelationsForScope(
  page: MemoryBrowserState['page'],
  relations: MemoryEditableDraft['relations'],
  scope: MemoryScope,
): MemoryEditableDraft['relations'] {
  if (scope === 'project') return relations;
  const projectSlugs = new Set(
    page?.items
      .filter(({ memory }) => memory.scope === 'project')
      .map(({ memory }) => memory.slug) ?? [],
  );
  return relations.filter((relation) => !projectSlugs.has(relation.targetSlug));
}

function validateMemoryEditor(editor: MemoryEditorState, t: Translate): MemoryEditorValidationErrors {
  const errors: MemoryEditorValidationErrors = {};
  if (editor.mode === 'create') {
    const slug = editor.draft.slug.trim().toLocaleLowerCase('en-US');
    if (!slug || slug.length > MEMORY_SLUG_MAX_LENGTH || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
      errors.slug = t('memory.editor.validation.slug');
    }
  }
  if (!editor.draft.description.trim()) errors.description = t('memory.editor.validation.description');
  if (!editor.draft.body.trim()) errors.body = t('memory.editor.validation.body');
  return errors;
}

function createEmptyMemoryDraft(): MemoryCreateDraft {
  return {
    slug: '',
    scope: 'project',
    type: 'project',
    description: '',
    body: '',
    confidence: 'low',
    sourceQuote: null,
    reasoning: null,
    aliases: [],
    relations: [],
  };
}

function updateMemoryEditorDraft(
  editor: MemoryEditorState,
  patch: Partial<MemoryEditableDraft>,
): MemoryEditorState {
  if (editor.mode === 'create') {
    return { ...editor, draft: { ...editor.draft, ...patch } };
  }
  return { ...editor, draft: { ...editor.draft, ...patch } };
}

function memoryMutationActionLabel(
  action: MemoryBrowserState['mutationErrorAction'],
  t: Translate,
): string {
  switch (action) {
    case 'create': return t('memory.mutation.action.create');
    case 'update': return t('memory.mutation.action.update');
    case 'delete': return t('memory.mutation.action.delete');
    case 'accept': return t('memory.mutation.action.accept');
    case null: return t('memory.mutation.action.operation');
    default: return assertNever(action);
  }
}

function ConfidenceChip({ confidence }: { confidence: MemoryConfidence }) {
  const { t } = useI18n();
  const classes = confidence === 'high'
    ? 'border-teal-200 bg-teal-50 text-teal-700'
    : confidence === 'medium'
      ? 'border-sky-200 bg-sky-50 text-sky-700'
      : 'border-amber-200 bg-amber-50 text-amber-700';
  return (
    <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-medium ${classes}`}>
      {t('memory.confidence.chip', { level: t(`memory.confidence.${confidence}`) })}
    </span>
  );
}

function ReviewChip({ status }: { status: MemoryDetail['reviewStatus'] }) {
  const { t } = useI18n();
  return (
    <StatusChip tone={status === 'reviewed' ? 'teal' : 'amber'}>
      {t(`memory.review.${status}`)}
    </StatusChip>
  );
}

function StatusChip({ children, tone }: { children: ReactNode; tone: 'teal' | 'slate' | 'amber' }) {
  const classes = tone === 'teal'
    ? 'border-teal-200 bg-teal-50 text-teal-700'
    : tone === 'amber'
      ? 'border-amber-200 bg-amber-50 text-amber-800'
      : 'border-line-200 bg-surface-base text-ink-muted-600';
  return <span className={`rounded-full border px-2 py-0.5 text-[9px] font-medium ${classes}`}>{children}</span>;
}

function Metadata({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-ink-muted-400">{label}</dt>
      <dd className={`mt-1 min-w-0 break-all text-ink-700 ${mono ? 'font-mono' : ''}`}>{value}</dd>
    </div>
  );
}

function Evidence({ label, value }: { label: string; value: string | null }) {
  const { t } = useI18n();
  return (
    <div className="min-w-0">
      <dt className="text-ink-muted-400">{label}</dt>
      <dd className="mt-1 whitespace-pre-wrap break-words leading-5 text-ink-muted-600">{value ?? t('memory.common.notRecorded')}</dd>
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
        <h2 className="mt-3 break-words text-[14px] font-semibold text-ink-800">{title}</h2>
        {description ? <p className="mt-2 break-words text-[11px] leading-5 text-ink-muted-500">{description}</p> : null}
        {actionLabel && onAction ? (
          <button
            type="button"
            className="mt-4 inline-flex h-8 items-center rounded-[7px] border border-line-200 bg-surface px-3 text-[11px] font-medium text-ink-700 hover:bg-surface-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
            onClick={onAction}
          >
            {actionLabel}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function assertNever(value: never): never {
  throw new Error(`Unhandled Memory value: ${String(value)}`);
}
