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
import { MCP_HUB_QUERY_MAX_LENGTH } from '../../domain/mcpHub';
import { formatI18nDateTime, useI18n, type Translate } from '../../i18n';
import type { McpHubState } from './useMcpHubState';

export function McpHubView({
  state,
  onConfigureServer,
}: {
  state: McpHubState;
  onConfigureServer?: (entryId: string) => void;
}) {
  const { locale, t } = useI18n();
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
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-block-50 px-5 pb-5"
      aria-label={t('mcp.hub.aria')}
      data-testid="m01-mcp-hub"
    >
      <header className="flex shrink-0 flex-wrap items-start justify-between gap-4 pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Zap size={19} className="shrink-0 text-violet-500" aria-hidden="true" />
            <h1 className="text-[18px] font-semibold text-ink-900">{t('mcp.hub.title')}</h1>
            {result ? (
              <>
                <span className="rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-medium text-violet-700">
                  {hubCapabilityLabel('adapter', result.capabilities.adapter, t)}
                </span>
                <span className="rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-medium text-violet-700">
                  {hubCapabilityLabel('catalog', result.capabilities.catalog, t)}
                </span>
                <span className="rounded-full border border-line-200 bg-surface px-2 py-0.5 text-[10px] font-medium text-ink-muted-500">
                  {hubCapabilityLabel('persistence', result.capabilities.persistence, t)}
                </span>
              </>
            ) : null}
          </div>
          <p className="mt-1.5 max-w-3xl break-words text-[11px] leading-5 text-ink-muted-500">
            {result
              ? t(result.capabilities.adapter === 'mock-scenario'
                ? 'mcp.hub.description.mock'
                : 'mcp.hub.description.persisted')
              : t('mcp.hub.description.mock')}
          </p>
        </div>
        <button
          type="button"
          className="inline-flex h-9 shrink-0 items-center gap-2 rounded-[7px] border border-line-200 bg-surface px-3 text-[12px] font-medium text-ink-700 shadow-sm hover:bg-surface-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
          onClick={() => void state.refresh()}
          disabled={state.loading}
          aria-label={t('mcp.hub.refreshAria')}
        >
          {state.loading ? <LoaderCircle size={15} className="animate-spin" /> : <RefreshCw size={15} />}
          {t('mcp.common.refresh')}
        </button>
      </header>

      <div className="shrink-0 rounded-[10px] border border-line-200 bg-surface p-3 shadow-sm">
        <form className="flex min-w-0 flex-col gap-2 sm:flex-row" role="search" onSubmit={submitSearch}>
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">{t('mcp.hub.searchAria')}</span>
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={state.draftQuery}
              maxLength={MCP_HUB_QUERY_MAX_LENGTH}
              onChange={(event) => state.setDraftQuery(event.target.value)}
              placeholder={t('mcp.hub.searchPlaceholder')}
              className="h-9 w-full min-w-0 rounded-[7px] border border-line-200 bg-surface-base pl-9 pr-3 text-[12px] text-ink-800 outline-none transition focus:border-violet-300 focus:bg-surface focus:ring-2 focus:ring-violet-100"
            />
          </label>
          <button
            type="submit"
            className="inline-flex h-9 shrink-0 items-center justify-center rounded-[7px] bg-accent px-4 text-[12px] font-medium text-white hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:opacity-50"
            disabled={state.loading}
          >
            {t('mcp.common.search')}
          </button>
          <button
            type="button"
            className="inline-flex h-9 shrink-0 items-center justify-center rounded-[7px] border border-line-200 bg-surface px-3 text-[12px] font-medium text-ink-muted-600 hover:bg-surface-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:cursor-not-allowed disabled:opacity-40"
            onClick={() => void state.clearSearch()}
            disabled={state.loading || (!state.draftQuery && !state.committedQuery)}
          >
            {t('mcp.common.clear')}
          </button>
        </form>

        <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2" role="group" aria-label={t('mcp.hub.categoryAria')}>
          <CategoryButton
            label={t('mcp.hub.category.all')}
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

      <div className="mt-3 flex shrink-0 flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted-500">
        <p role="status" aria-live="polite">
          {state.loading && result
            ? t('mcp.hub.status.updating')
            : result
              ? t('mcp.hub.status.display', { count: result.total })
              : t('mcp.hub.status.waiting')}
        </p>
        {result ? <span>{t('mcp.hub.status.revision', { revision: result.revision })}</span> : null}
      </div>

      {state.error && result ? (
        <div className="mt-3 flex shrink-0 flex-wrap items-center gap-3 rounded-[8px] border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800" role="alert">
          <AlertTriangle size={15} className="shrink-0" />
          <span className="min-w-0 flex-1 break-words">
            {state.showingRetainedData ? t('mcp.hub.feedback.retained') : t('mcp.hub.feedback.failed')} {state.error}
          </span>
          <button
            type="button"
            className="shrink-0 rounded-[6px] border border-amber-200 bg-surface px-2.5 py-1 font-medium hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
            onClick={() => void state.refresh()}
          >
            {t('mcp.hub.feedback.retryBrowse')}
          </button>
        </div>
      ) : null}

      {state.installError ? (
        <div className="mt-3 flex shrink-0 flex-wrap items-center gap-3 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700" role="alert">
          <AlertTriangle size={15} className="shrink-0" />
          <span className="min-w-0 flex-1 break-words">{t('mcp.hub.feedback.installFailed')}{state.installError}</span>
          {state.installRetryEntryId ? (
            <button
              type="button"
              className="shrink-0 rounded-[6px] border border-rose-200 bg-surface px-2.5 py-1 font-medium hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:opacity-50"
              onClick={() => void state.retryInstall()}
              disabled={state.installingEntryId !== null}
            >
              {t('mcp.hub.feedback.retryInstall')}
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
        {state.installingEntryId ? t('mcp.hub.feedback.installing') : ''}
      </p>

      <div className="mt-3 min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden pr-1" data-testid="mcp-hub-scroll-pane">
        {state.loading && !result ? (
          <CenteredState icon={<LoaderCircle size={24} className="animate-spin text-violet-500" />} title={t('mcp.hub.loading')} />
        ) : state.error && !result ? (
          <CenteredState
            icon={<AlertTriangle size={28} className="text-rose-400" />}
            title={t('mcp.hub.unavailable')}
            description={state.error}
            actionLabel={t('mcp.hub.retryLoad')}
            onAction={() => void state.refresh()}
          />
        ) : result?.total === 0 ? (
          <CenteredState
            icon={<Search size={28} className="text-ink-faint" />}
            title={result.normalizedQuery === '' && result.categoryId === null ? t('mcp.hub.empty') : t('mcp.hub.noMatches')}
            description={result.normalizedQuery === '' && result.categoryId === null
              ? t('mcp.hub.fixtureEmpty')
              : t('mcp.hub.adjustSearch')}
            actionLabel={result.normalizedQuery === '' && result.categoryId === null ? undefined : t('mcp.hub.clearSearch')}
            onAction={result.normalizedQuery === '' && result.categoryId === null
              ? undefined
              : () => void state.clearSearch()}
          />
        ) : result ? (
          <div className="grid min-w-0 grid-cols-1 gap-3 xl:grid-cols-2" aria-label={t('mcp.hub.catalogAria')}>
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
                locale={locale}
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
        : 'border-line-200 bg-surface text-ink-muted-600 hover:bg-surface-base'}`}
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
  locale,
}: {
  entry: McpHubCatalogEntry;
  categoryLabels: ReadonlyMap<string, string>;
  globalInstallPending: boolean;
  onInstall: () => void;
  onConfigureServer?: () => void;
  locale: 'zh-CN' | 'en-US';
}) {
  const { t } = useI18n();
  const categoryCopy = entry.categoryIds
    .map((categoryId) => categoryLabels.get(categoryId) ?? categoryId)
    .join(' · ');
  return (
    <article
      className="flex min-w-0 flex-col rounded-[10px] border border-line-200 bg-surface p-4 shadow-sm"
      data-mcp-entry-id={entry.id}
    >
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words text-[14px] font-semibold leading-5 text-ink-900">{entry.name}</h2>
          <p className="mt-0.5 break-words text-[10px] text-ink-muted-500">{t('mcp.hub.publisher', { publisher: entry.publisher })}</p>
        </div>
        <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${entry.installationStatus === 'installed'
          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
          : entry.installationStatus === 'installing'
            ? 'border-violet-200 bg-violet-50 text-violet-700'
            : 'border-line-200 bg-surface-base text-ink-muted-600'}`}>
          {t(`mcp.hub.status.${entry.installationStatus}`)}
        </span>
      </div>
      <p className="mt-3 min-w-0 flex-1 break-words text-[11px] leading-5 text-ink-muted-600">{entry.summary}</p>
      <div className="mt-3 flex min-w-0 items-start gap-1.5 text-[10px] text-ink-muted-500">
        <Tags size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 break-words">{entry.tags.join(' · ')}</span>
      </div>
      <p className="mt-2 min-w-0 break-words text-[10px] text-ink-muted-400">{categoryCopy}</p>
      <div className="mt-4 flex min-w-0 items-center justify-between gap-3 border-t border-line-100 pt-3">
        <span className="min-w-0 break-words text-[10px] text-ink-muted-400">
          {entry.installationStatus === 'installed' && entry.installedAt
            ? t('mcp.hub.installedAt', { time: formatI18nDateTime(entry.installedAt, locale) })
            : entry.id}
        </span>
        {entry.installationStatus === 'available' ? (
          <button
            type="button"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[7px] bg-violet-600 px-3 text-[11px] font-medium text-white hover:bg-violet-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:cursor-not-allowed disabled:opacity-45"
            onClick={onInstall}
            disabled={globalInstallPending}
            aria-label={t('mcp.hub.installAria', { name: entry.name })}
          >
            <Download size={14} />
            {t('mcp.hub.install')}
          </button>
        ) : entry.installationStatus === 'installing' ? (
          <span className="inline-flex h-8 shrink-0 items-center gap-1.5 text-[11px] font-medium text-violet-700" role="status">
            <LoaderCircle size={14} className="animate-spin" />
            {t('mcp.hub.installing')}
          </span>
        ) : onConfigureServer ? (
          <button
            type="button"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[7px] border border-emerald-200 bg-emerald-50 px-3 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            onClick={onConfigureServer}
            aria-label={t('mcp.hub.configureAria', { name: entry.name })}
          >
            <Settings2 size={14} aria-hidden="true" />
            {t('mcp.hub.configure')}
          </button>
        ) : (
          <span className="inline-flex h-8 shrink-0 items-center gap-1.5 text-[11px] font-medium text-emerald-700">
            <CheckCircle2 size={14} />
            {t('mcp.hub.added')}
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
        <h2 className="mt-3 break-words text-[14px] font-semibold text-ink-800">{title}</h2>
        {description ? <p className="mt-2 break-words text-[11px] leading-5 text-ink-muted-500">{description}</p> : null}
        {actionLabel && onAction ? (
          <button
            type="button"
            className="mt-4 inline-flex h-8 items-center rounded-[7px] border border-line-200 bg-surface px-3 text-[11px] font-medium text-ink-700 hover:bg-surface-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
            onClick={onAction}
          >
            {actionLabel}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function hubCapabilityLabel(
  kind: 'adapter' | 'catalog' | 'persistence',
  value: string,
  t: Translate,
): string {
  if (kind === 'adapter') return t(value === 'mock-scenario' ? 'mcp.hub.adapter.mock' : 'mcp.hub.adapter.tauri');
  if (kind === 'catalog') return t(value === 'fixture' ? 'mcp.hub.catalog.mock' : 'mcp.hub.catalog.persisted');
  return t(value === 'session-only' ? 'mcp.hub.persistence.session' : 'mcp.hub.persistence.persisted');
}
