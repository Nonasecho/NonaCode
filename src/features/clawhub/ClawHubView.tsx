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
  clawHubMutationActionForStatus,
  compareClawHubVersions,
} from '../../domain/clawHub';
import type { ClawHubState } from './useClawHubState';
import { formatI18nDateTime, useI18n, type Translate } from '../../i18n';

export function ClawHubView({ state }: { state: ClawHubState }) {
  const { t } = useI18n();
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
  const adapterLabel = t(capabilities?.adapter === 'tauri' ? 'clawhub.capabilities.localBackend' : 'clawhub.capabilities.mock');
  const persistenceLabel = t(capabilities?.persistence === 'config' ? 'clawhub.capabilities.persisted' : 'clawhub.capabilities.sessionOnly');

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
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-block-50"
      data-testid="clawhub-view"
      aria-busy={state.loading || operationPending}
    >
      <header className="shrink-0 border-b border-line-200 bg-surface px-5 py-4">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Store size={19} className="shrink-0 text-emerald-600" aria-hidden="true" />
              <h1 className="text-[18px] font-semibold text-ink-900">{t('clawhub.title')}</h1>
              <StatusChip tone="emerald">{adapterLabel}</StatusChip>
              <StatusChip tone="slate">{persistenceLabel}</StatusChip>
              <StatusChip tone="amber">{t('clawhub.capabilities.disabled')}</StatusChip>
            </div>
          </div>
          <button
            type="button"
            className="inline-flex h-9 shrink-0 items-center gap-2 rounded-[7px] border border-line-200 bg-surface px-3 text-[12px] font-medium text-ink-700 shadow-sm hover:bg-surface-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => void state.refresh()}
            disabled={state.loading}
            aria-label={t('clawhub.refresh')}
          >
            {state.loading ? <LoaderCircle size={15} className="animate-spin" /> : <RefreshCw size={15} />}
            {t('clawhub.refreshShort')}
          </button>
        </div>
      </header>

      <div className="shrink-0 border-b border-line-200 bg-surface px-5 py-3">
        <form className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_160px_auto_auto]" role="search" onSubmit={submitSearch}>
          <label className="relative min-w-0">
            <span className="sr-only">{t('clawhub.search.label')}</span>
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted-400" aria-hidden="true" />
            <input
              type="search"
              value={state.draftQuery}
              maxLength={CLAW_HUB_QUERY_MAX_LENGTH}
              onChange={(event) => state.setDraftQuery(event.target.value)}
              placeholder={t('clawhub.search.placeholder')}
              className="h-9 w-full min-w-0 rounded-[7px] border border-line-200 bg-surface-base pl-9 pr-3 text-[12px] text-ink-800 outline-none focus:border-emerald-300 focus:bg-surface focus:ring-2 focus:ring-emerald-100"
            />
          </label>
          <select
            aria-label={t('clawhub.sort.aria')}
            value={state.sort}
            onChange={(event) => {
              const next = CLAW_HUB_SORT_OPTIONS.find((option) => option.value === event.target.value)?.value;
              if (next) void state.setSort(next);
            }}
            className="h-9 min-w-0 rounded-[7px] border border-line-200 bg-surface px-2.5 text-[11px] text-ink-700 outline-none focus:border-emerald-300 focus:ring-2 focus:ring-emerald-100"
          >
            {CLAW_HUB_SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{clawHubSortLabel(option.value, t)}</option>
            ))}
          </select>
          <button
            type="submit"
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-[7px] bg-accent px-4 text-[12px] font-medium text-white hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:opacity-50"
            disabled={state.loading}
          >
            <Search size={14} aria-hidden="true" />
            {t('clawhub.search.submit')}
          </button>
          <button
            type="button"
            className="inline-flex h-9 items-center justify-center rounded-[7px] border border-line-200 bg-surface px-3 text-[11px] font-medium text-ink-muted-600 hover:bg-surface-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:opacity-40"
            onClick={() => void state.clearSearch()}
            disabled={state.loading || (!state.draftQuery && !state.committedQuery)}
          >
            {t('clawhub.search.clearShort')}
          </button>
        </form>
      </div>

      <Feedback state={state} />

      {state.result?.hasMore ? (
        <div
          className="mx-5 mt-3 flex shrink-0 items-start gap-3 rounded-[8px] border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800"
          role="status"
          data-testid="clawhub-catalog-truncated"
        >
          <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">
            <span className="font-semibold">{t('clawhub.catalog.truncatedTitle')}</span>{' '}
            {t('clawhub.catalog.truncatedMessage')}
          </span>
        </div>
      ) : null}

      {!state.result && state.loading ? (
        <CenteredState icon={<LoaderCircle size={26} className="animate-spin text-emerald-600" />} title={t('clawhub.loading')} />
      ) : !state.result ? (
        <CenteredState
          icon={<AlertTriangle size={28} className="text-rose-400" />}
          title={t('clawhub.unavailable')}
          description={state.browseError ?? undefined}
          actionLabel={t('clawhub.retry')}
          onAction={() => void state.refresh()}
        />
      ) : state.result.entries.length === 0 ? (
        <CenteredState
          icon={<PackageSearch size={30} className="text-ink-faint" />}
          title={t(state.result.normalizedQuery ? 'clawhub.empty.filtered' : 'clawhub.empty.catalog')}
          actionLabel={state.result.normalizedQuery ? t('clawhub.search.clear') : undefined}
          onAction={state.result.normalizedQuery ? () => void state.clearSearch() : undefined}
        />
      ) : (
        <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[minmax(270px,0.78fr)_minmax(0,1.42fr)] lg:divide-x lg:divide-divide-line">
          <section className="flex min-h-0 min-w-0 flex-col bg-surface" aria-label={t('clawhub.catalog.aria')}>
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line-100 px-4 py-2.5 text-[10px] text-ink-muted-500">
              <span>{t('clawhub.catalog.count', { count: state.result.total })}</span>
              <span className="break-words text-right">{t('clawhub.catalog.revision', { catalog: state.result.catalogRevision, skill: state.result.libraryCatalogRevision })}</span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden" role="listbox" aria-label={t('clawhub.catalog.entriesAria')} data-testid="clawhub-list-scroll-pane">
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

          <section className="min-h-0 min-w-0 overflow-y-auto overflow-x-hidden bg-surface-block-50" aria-label={t('clawhub.detail.aria')} data-testid="clawhub-detail-scroll-pane">
            {!selected ? (
              <CenteredState icon={<PackageSearch size={28} className="text-ink-faint" />} title={t('clawhub.detail.select')} />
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
  const { t, locale } = useI18n();
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      className={`flex w-full min-w-0 items-start gap-3 border-b border-line-100 px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400 ${selected
        ? 'bg-emerald-50/70'
        : 'bg-surface hover:bg-surface-base'}`}
      onClick={onSelect}
      onKeyDown={onKeyDown}
      data-clawhub-entry-id={entry.id}
    >
      <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] ${selected
        ? 'bg-emerald-100 text-emerald-700'
        : 'bg-surface-raised text-ink-muted-500'}`} aria-hidden="true">
        {pending ? <LoaderCircle size={15} className="animate-spin" /> : <Store size={15} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="break-words text-[12px] font-semibold leading-5 text-ink-900">{entry.name}</span>
          <InstallStatusChip status={entry.installStatus} />
        </span>
        <span className="mt-0.5 block break-all font-mono text-[9px] text-ink-muted-400">{entry.slug}</span>
        <span className="mt-1 line-clamp-2 break-words text-[10px] leading-4 text-ink-muted-500">{entry.summary}</span>
        <span className="mt-2 flex min-w-0 flex-wrap gap-x-2 gap-y-1 text-[9px] text-ink-muted-400">
          <span className="break-words">{entry.publisher}</span>
          <span>v{entry.latestVersion}</span>
          <span>{new Intl.NumberFormat(locale).format(entry.downloads)}</span>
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
  const { t, locale } = useI18n();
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
            <h2 className="break-words text-[17px] font-semibold text-ink-900">{entry.name}</h2>
            <InstallStatusChip status={entry.installStatus} />
          </div>
          <p className="mt-1 break-all font-mono text-[10px] text-ink-muted-400">{entry.slug} · {entry.id}</p>
          <p className="mt-2 break-words text-[11px] leading-5 text-ink-muted-600">{entry.summary}</p>
        </div>
        <span className="min-w-0 max-w-full text-right text-[10px] text-ink-muted-400 sm:max-w-[45%]">
          <span className="block break-all">{entry.publisher}</span>
          <span className="mt-1 block break-words">{formatI18nDateTime(entry.updatedAt, locale)}</span>
        </span>
      </div>

      <dl className="mt-4 grid min-w-0 grid-cols-2 gap-x-5 gap-y-3 border-y border-line-200 py-4 text-[10px] sm:grid-cols-4">
        <Metadata label={t('clawhub.metadata.latest')} value={entry.latestVersion} mono />
        <Metadata label={t('clawhub.metadata.installed')} value={entry.installedVersion ?? t('clawhub.metadata.notInstalled')} mono />
        <Metadata label={t('clawhub.metadata.downloads')} value={new Intl.NumberFormat(locale).format(entry.downloads)} />
        <Metadata label={t('clawhub.metadata.skillRevision')} value={entry.installedSkillRevision ? String(entry.installedSkillRevision) : '—'} />
      </dl>

      {entry.conflictReason ? (
        <div className={`mt-4 flex min-w-0 items-start gap-2 rounded-[8px] border px-3 py-2 text-[11px] ${entry.installStatus === 'protected-conflict'
          ? 'border-rose-200 bg-rose-50 text-rose-700'
          : 'border-amber-200 bg-amber-50 text-amber-800'}`} role="status">
          <ShieldAlert size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{t(entry.installStatus === 'protected-conflict'
            ? 'clawhub.conflictReason.protected'
            : 'clawhub.conflictReason.existing')}</span>
        </div>
      ) : null}

      <div className="mt-4 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-[minmax(150px,0.8fr)_minmax(180px,1fr)_auto] sm:items-end">
        <label className="min-w-0 text-[10px] font-medium text-ink-muted-500">
          {t('clawhub.targetVersion')}
          <select
            aria-label={t('clawhub.targetVersion')}
            value={state.targetVersion}
            onChange={(event) => state.setTargetVersion(event.target.value)}
            disabled={pending}
            className="mt-1 h-9 w-full min-w-0 rounded-[7px] border border-line-200 bg-surface px-2.5 font-mono text-[11px] text-ink-700 outline-none focus:border-emerald-300 focus:ring-2 focus:ring-emerald-100 disabled:opacity-50"
          >
            {entry.versions.map((version) => <option key={version} value={version}>{version}</option>)}
          </select>
        </label>

        <label className={`min-w-0 text-[10px] font-medium text-ink-muted-500 ${entry.installStatus === 'conflict' ? '' : 'invisible'}`} aria-hidden={entry.installStatus !== 'conflict'}>
          {t('clawhub.conflictPolicy')}
          <select
            aria-label={t('clawhub.conflictPolicy')}
            value={state.conflictPolicy}
            onChange={(event) => {
              const next = CLAW_HUB_CONFLICT_POLICY_OPTIONS.find((option) => option.value === event.target.value)?.value;
              if (next) state.setConflictPolicy(next);
            }}
            disabled={pending || entry.installStatus !== 'conflict'}
            className="mt-1 h-9 w-full min-w-0 rounded-[7px] border border-line-200 bg-surface px-2.5 text-[11px] text-ink-700 outline-none focus:border-amber-300 focus:ring-2 focus:ring-amber-100 disabled:opacity-50"
          >
            {CLAW_HUB_CONFLICT_POLICY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{clawHubConflictPolicyLabel(option.value, t)}</option>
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
          {mutationButtonLabel(entry, state.conflictPolicy, pending, updateAllowed, t)}
        </button>
      </div>

      {operation?.error ? (
        <div className="mt-3 flex min-w-0 flex-wrap items-center gap-3 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700" role="alert">
          <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">{t('clawhub.operation.failed')} {operation.error}</span>
          {operation.retryAvailable ? (
            <button
              type="button"
              className="h-7 shrink-0 rounded-[6px] border border-rose-200 bg-surface px-2.5 font-medium hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
              onClick={() => void state.retryMutation(entry.id)}
            >
              {t('clawhub.retry')}
            </button>
          ) : null}
        </div>
      ) : null}

      <section className="mt-5 min-w-0" aria-labelledby={`clawhub-tags-${entry.id}`}>
        <div className="flex items-center gap-2">
          <Tags size={14} className="text-ink-muted-400" aria-hidden="true" />
          <h3 id={`clawhub-tags-${entry.id}`} className="text-[11px] font-semibold text-ink-700">{t('clawhub.tags')}</h3>
        </div>
        <div className="mt-2 flex min-w-0 flex-wrap gap-1.5">
          {entry.tags.map((tag) => (
            <span key={tag} className="max-w-full break-words rounded-full border border-line-200 bg-surface px-2 py-1 text-[9px] text-ink-muted-600">{tag}</span>
          ))}
        </div>
      </section>

      <section className="mt-5 min-w-0 border-t border-line-200 pt-5" aria-labelledby={`clawhub-detail-${entry.id}`}>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <h3 id={`clawhub-detail-${entry.id}`} className="text-[12px] font-semibold text-ink-800">{t('clawhub.detail.sourceTitle')}</h3>
          {state.detail.loading ? (
            <span className="inline-flex items-center gap-1.5 text-[10px] text-ink-muted-500" role="status">
              <LoaderCircle size={13} className="animate-spin" />{t('clawhub.detail.reading')}
            </span>
          ) : null}
        </div>

        {state.detail.error ? (
          <div className="mt-3 flex min-w-0 flex-wrap items-center gap-3 rounded-[8px] border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800" role="alert">
            <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 break-words">
              {t(state.detail.showingRetainedData ? 'clawhub.detail.retainedError' : 'clawhub.detail.error')} {state.detail.error}
            </span>
            <button
              type="button"
              className="h-7 shrink-0 rounded-[6px] border border-amber-200 bg-surface px-2.5 font-medium hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
              onClick={() => void state.retryDetail()}
            >
              {t('clawhub.retry')}
            </button>
          </div>
        ) : null}

        {state.detail.data?.entry.id === entry.id ? (
          <>
            <p className="mt-3 break-words text-[11px] leading-5 text-ink-muted-600">{state.detail.data.description}</p>
            <pre className="mt-3 max-h-[360px] min-w-0 overflow-auto whitespace-pre-wrap break-words rounded-[8px] border border-line-200 bg-accent-strong p-4 font-mono text-[10px] leading-5 text-ink-on-dark-100" data-testid="clawhub-markdown-source">
              {state.detail.data.markdown}
            </pre>
          </>
        ) : state.detail.loading ? (
          <div className="mt-3 flex min-h-36 items-center justify-center rounded-[8px] border border-line-200 bg-surface text-[11px] text-ink-muted-500">
            <LoaderCircle size={18} className="mr-2 animate-spin text-emerald-600" />{t('clawhub.detail.loading')}
          </div>
        ) : null}
      </section>
    </div>
  );
}

function Feedback({ state }: { state: ClawHubState }) {
  const { t } = useI18n();
  return (
    <>
      {state.browseError && state.result ? (
        <div className="mx-5 mt-3 flex shrink-0 flex-wrap items-center gap-3 rounded-[8px] border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800" role="alert">
          <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">
            {t(state.showingRetainedData ? 'clawhub.feedback.retainedError' : 'clawhub.feedback.error')} {state.browseError}
          </span>
          <button type="button" className="h-7 shrink-0 rounded-[6px] border border-amber-200 bg-surface px-2.5 font-medium hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400" onClick={() => void state.refresh()}>{t('clawhub.retry')}</button>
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
          ? t('clawhub.sr.refreshing')
          : Object.values(state.targetOperations).some((operation) => operation.pendingAction)
            ? t('clawhub.sr.operationPending')
            : ''}
      </p>
    </>
  );
}

function InstallStatusChip({ status }: { status: ClawHubInstallStatus }) {
  const { t } = useI18n();
  const tone = status === 'installed'
    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
    : status === 'update-available'
      ? 'border-sky-200 bg-sky-50 text-sky-700'
      : status === 'conflict'
        ? 'border-amber-200 bg-amber-50 text-amber-800'
        : status === 'protected-conflict'
          ? 'border-rose-200 bg-rose-50 text-rose-700'
          : 'border-line-200 bg-surface-base text-ink-muted-600';
  return <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-medium ${tone}`}>{clawHubInstallStatusLabel(status, t)}</span>;
}

function mutationButtonLabel(
  entry: ClawHubEntryProjection,
  policy: ClawHubConflictPolicy,
  pending: boolean,
  updateAllowed: boolean,
  t: Translate,
): string {
  if (pending) return t(entry.installStatus === 'update-available' ? 'clawhub.action.updating' : 'clawhub.action.pending');
  if (entry.installStatus === 'protected-conflict') return t('clawhub.action.protected');
  if (entry.installStatus === 'installed' && !updateAllowed) return t('clawhub.action.currentVersion');
  if (entry.installStatus === 'update-available' || entry.installStatus === 'installed') return t('clawhub.action.update');
  if (entry.installStatus === 'conflict') {
    if (policy === 'fail') return t('clawhub.action.keepExisting');
    if (policy === 'overwrite') return t('clawhub.action.confirmReplace');
    return t('clawhub.action.recordReplace');
  }
  return t('clawhub.action.install');
}

function Metadata({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-ink-muted-400">{label}</dt>
      <dd className={`mt-1 min-w-0 break-all text-ink-700 ${mono ? 'font-mono' : ''}`}>{value}</dd>
    </div>
  );
}

function StatusChip({ children, tone }: { children: React.ReactNode; tone: 'emerald' | 'slate' | 'amber' }) {
  const classes = tone === 'emerald'
    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
    : tone === 'amber'
      ? 'border-amber-200 bg-amber-50 text-amber-800'
      : 'border-line-200 bg-surface-base text-ink-muted-600';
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
        <h2 className="mt-3 break-words text-[14px] font-semibold text-ink-800">{title}</h2>
        {description ? <p className="mt-2 break-words text-[11px] leading-5 text-ink-muted-500">{description}</p> : null}
        {actionLabel && onAction ? (
          <button type="button" className="mt-4 inline-flex h-8 items-center rounded-[7px] border border-line-200 bg-surface px-3 text-[11px] font-medium text-ink-700 hover:bg-surface-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400" onClick={onAction}>{actionLabel}</button>
        ) : null}
      </div>
    </div>
  );
}

function clawHubInstallStatusLabel(status: ClawHubInstallStatus, t: Translate): string {
  return t(`clawhub.status.${status}`);
}

function clawHubSortLabel(value: 'relevance' | 'recent' | 'downloads' | 'name', t: Translate): string {
  return t(`clawhub.sort.${value}`);
}

function clawHubConflictPolicyLabel(value: ClawHubConflictPolicy, t: Translate): string {
  return t(`clawhub.conflict.${value}`);
}
