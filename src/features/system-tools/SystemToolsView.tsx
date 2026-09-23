import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  FileCog,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ToggleRight,
  Wrench,
  X,
} from 'lucide-react';

import {
  SYSTEM_TOOL_PERMISSION_PRESENTATIONS,
  type HookEntry,
  type SystemToolEntry,
  type SystemToolPermission,
} from '../../domain/systemTools';
import type { SystemToolsPanel, SystemToolsState } from '../../shared/systemToolsState';
import { useI18n } from '../../i18n';

export function SystemToolsView({ state }: { state: SystemToolsState }) {
  const { t } = useI18n();
  const [panel, setPanel] = useState<SystemToolsPanel>('permissions');
  const viewResetVersionRef = useRef(state.viewResetVersion);
  const systemBusy = state.systemToolsLoading || state.systemToolsMutationPending;
  const hooksBusy = state.hooksLoading || state.hooksMutationPending;
  // 文案随能力投影（feature-routing 完成边界）：adapter=tauri 表示真实后端
  // 的持久化配置记录，不再描述为 session-only Mock。
  const persisted = state.systemToolsSnapshot?.capabilities.adapter === 'tauri'
    || state.hooksSnapshot?.capabilities.adapter === 'tauri';

  useEffect(() => {
    if (viewResetVersionRef.current === state.viewResetVersion) return;
    viewResetVersionRef.current = state.viewResetVersion;
    setPanel('permissions');
  }, [state.viewResetVersion]);

  const handlePanelKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const nextPanel = panelForKey(panel, event.key);
    if (!nextPanel) return;
    event.preventDefault();
    setPanel(nextPanel);
    event.currentTarget.parentElement
      ?.querySelector<HTMLButtonElement>(`#system-tools-tab-${nextPanel}`)
      ?.focus();
  };

  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-base"
      role="region"
      aria-label={t('systemTools.aria')}
      data-testid="system-tools-view"
      data-system-tools-version="s02"
    >
      <header className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line-200 bg-surface px-5 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-semibold text-ink-900">
            <Wrench size={16} className="text-sky-600" />
            {t('systemTools.title')}
          </div>
          <p className="mt-0.5 break-words text-[11px] text-ink-muted-500">
            {persisted
              ? t('systemTools.description.persisted')
              : t('systemTools.description.mock')}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {state.systemToolsSnapshot ? (
            <span className="rounded-md bg-surface-raised px-2 py-1 text-[10px] font-medium text-ink-muted-500">
              {t('systemTools.revision.tools', { revision: state.systemToolsSnapshot.revision })}
            </span>
          ) : null}
          {state.hooksSnapshot ? (
            <span className="rounded-md bg-surface-raised px-2 py-1 text-[10px] font-medium text-ink-muted-500">
              {t('systemTools.revision.hooks', { revision: state.hooksSnapshot.revision })}
            </span>
          ) : null}
        </div>
      </header>

      <div className="flex min-h-0 shrink-0 items-center overflow-x-auto border-b border-line-200 bg-surface px-4">
        <div className="flex h-11 min-w-max items-center gap-1" role="tablist" aria-label={t('systemTools.tabs.aria')}>
          <PanelTab
            active={panel === 'permissions'}
            icon={FileCog}
            id="system-tools-tab-permissions"
            label={t('systemTools.tabs.permissions')}
            panelId="system-tools-panel-permissions"
            onClick={() => setPanel('permissions')}
            onKeyDown={handlePanelKeyDown}
          />
          <PanelTab
            active={panel === 'hooks'}
            icon={ToggleRight}
            id="system-tools-tab-hooks"
            label={t('systemTools.tabs.hooks')}
            panelId="system-tools-panel-hooks"
            onClick={() => setPanel('hooks')}
            onKeyDown={handlePanelKeyDown}
          />
        </div>
      </div>

      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden p-4">
        <div className="flex min-w-0 flex-wrap items-start gap-2 border border-sky-200 bg-sky-50 px-3 py-2.5 text-[10px] leading-4 text-sky-800">
          <ShieldCheck size={14} className="mt-0.5 shrink-0 text-sky-600" />
          <span className="min-w-0 flex-1 break-words">
            {persisted
              ? t('systemTools.boundary.persisted')
              : t('systemTools.boundary.mock')}
          </span>
        </div>

        {panel === 'permissions' ? (
          <div
            id="system-tools-panel-permissions"
            role="tabpanel"
            aria-labelledby="system-tools-tab-permissions"
            className="mt-3 min-w-0"
          >
            <SystemToolsPanelView state={state} busy={systemBusy} />
          </div>
        ) : null}
        {panel === 'hooks' ? (
          <div
            id="system-tools-panel-hooks"
            role="tabpanel"
            aria-labelledby="system-tools-tab-hooks"
            className="mt-3 min-w-0"
          >
            <HooksPanelView state={state} busy={hooksBusy} />
          </div>
        ) : null}

        {state.feedback ? (
          <div className="mt-3 flex min-w-0 items-center gap-2 border border-emerald-200 bg-emerald-50 px-3 py-2" role="status">
            <CheckCircle2 size={14} className="shrink-0 text-emerald-600" />
            <span className="min-w-0 flex-1 break-words text-[11px] text-emerald-800">{state.feedback}</span>
            <button
              type="button"
              className="icon-button h-7 w-7"
              aria-label={t('systemTools.feedback.closeAria')}
              title={t('systemTools.close')}
              onClick={state.clearFeedback}
            >
              <X size={13} />
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function SystemToolsPanelView({ state, busy }: { state: SystemToolsState; busy: boolean }) {
  const { t } = useI18n();
  const snapshot = state.systemToolsSnapshot;
  return (
    <section className="min-w-0 border border-line-200 bg-surface p-4" aria-labelledby="system-tools-heading">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <PanelHeading
          id="system-tools-heading"
          icon={FileCog}
          title={t('systemTools.permissions.title')}
          description={t('systemTools.permissions.description')}
        />
        <div className="flex shrink-0 flex-wrap gap-2">
          <button
            type="button"
            className="settings-secondary-button"
            aria-label={t('systemTools.permissions.refreshAria')}
            disabled={busy}
            onClick={() => void state.refreshSystemTools()}
          >
            <RefreshCw size={13} className={state.systemToolsLoading ? 'animate-spin' : ''} />
            {t('systemTools.permissions.refresh')}
          </button>
          <button
            type="button"
            className="settings-secondary-button"
            aria-label={t('systemTools.permissions.resetAria')}
            disabled={busy || !snapshot}
            onClick={() => void state.resetSystemTools()}
          >
            <RotateCcw size={13} />
            {t('systemTools.permissions.reset')}
          </button>
        </div>
      </div>

      {state.systemToolsLoading && !snapshot ? (
        <StatusRow icon={LoaderCircle} iconClass="animate-spin text-sky-600">{t('systemTools.permissions.loading')}</StatusRow>
      ) : null}
      {state.systemToolsError ? (
        <ErrorNotice
          message={state.systemToolsError}
          retained={state.showingRetainedSystemTools}
          disabled={busy}
          onRetry={() => void state.refreshSystemTools()}
          label={t('systemTools.permissions.retryLoad')}
        />
      ) : null}
      {!snapshot && !state.systemToolsLoading && !state.systemToolsError ? (
        <StatusRow icon={CircleHelp}>{t('systemTools.permissions.unavailable')}</StatusRow>
      ) : null}

      {snapshot ? (
        <div className="mt-3 grid min-w-0 grid-cols-1 gap-3 xl:grid-cols-2">
          {snapshot.tools.map((tool) => (
            <SystemToolCard key={tool.id} tool={tool} busy={busy} onPermission={state.setPermission} />
          ))}
        </div>
      ) : null}

      {state.systemToolsMutationError ? (
        <MutationError
          message={state.systemToolsMutationError}
          retryAvailable={state.systemToolsMutationRetryAvailable}
          retryLabel={t('systemTools.permissions.retryMutation')}
          onRetry={state.retrySystemToolsMutation}
        />
      ) : null}
    </section>
  );
}

function HooksPanelView({ state, busy }: { state: SystemToolsState; busy: boolean }) {
  const { t } = useI18n();
  const snapshot = state.hooksSnapshot;
  const persisted = snapshot?.capabilities.adapter === 'tauri';
  return (
    <section className="min-w-0 border border-line-200 bg-surface p-4" aria-labelledby="hooks-heading">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <PanelHeading
          id="hooks-heading"
          icon={ToggleRight}
          title={t('systemTools.hooks.title')}
          description={t('systemTools.hooks.description')}
        />
        <div className="flex shrink-0 flex-wrap gap-2">
          <button
            type="button"
            className="settings-secondary-button"
            aria-label={t('systemTools.hooks.refreshAria')}
            disabled={busy}
            onClick={() => void state.refreshHooks()}
          >
            <RefreshCw size={13} className={state.hooksLoading ? 'animate-spin' : ''} />
            {t('systemTools.hooks.refresh')}
          </button>
          <button
            type="button"
            className="settings-secondary-button"
            aria-label={t('systemTools.hooks.resetAria')}
            disabled={busy || !snapshot}
            onClick={() => void state.resetHooks()}
          >
            <RotateCcw size={13} />
            {t('systemTools.hooks.reset')}
          </button>
        </div>
      </div>

      {state.hooksLoading && !snapshot ? (
        <StatusRow icon={LoaderCircle} iconClass="animate-spin text-sky-600">{t('systemTools.hooks.loading')}</StatusRow>
      ) : null}
      {state.hooksError ? (
        <ErrorNotice
          message={state.hooksError}
          retained={state.showingRetainedHooks}
          disabled={busy}
          onRetry={() => void state.refreshHooks()}
          label={t('systemTools.hooks.retryLoad')}
        />
      ) : null}
      {!snapshot && !state.hooksLoading && !state.hooksError ? (
        <StatusRow icon={CircleHelp}>{t('systemTools.hooks.unavailable')}</StatusRow>
      ) : null}

      {snapshot ? (
        <div className="mt-3 grid min-w-0 grid-cols-1 gap-3 xl:grid-cols-2">
          {snapshot.hooks.map((hook) => (
            <HookCard key={hook.id} hook={hook} busy={busy} persisted={persisted} onEnabled={state.setHookEnabled} />
          ))}
        </div>
      ) : null}

      {state.hooksMutationError ? (
        <MutationError
          message={state.hooksMutationError}
          retryAvailable={state.hooksMutationRetryAvailable}
          retryLabel={t('systemTools.hooks.retryMutation')}
          onRetry={state.retryHooksMutation}
        />
      ) : null}
    </section>
  );
}

function SystemToolCard({
  tool,
  busy,
  onPermission,
}: {
  tool: SystemToolEntry;
  busy: boolean;
  onPermission: (toolId: SystemToolEntry['id'], permission: SystemToolPermission) => Promise<boolean>;
}) {
  const { t } = useI18n();
  return (
    <article className="min-w-0 border border-line-200 p-3">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-words text-[12px] font-semibold text-ink-800">{tool.label}</h3>
          <p className="mt-0.5 break-all font-mono text-[10px] text-ink-muted-400">{tool.id}</p>
        </div>
        <span className="shrink-0 rounded-md bg-surface-raised px-2 py-1 text-[10px] text-ink-muted-500">
          {t(`systemTools.category.${tool.category}`)}
        </span>
      </div>
      <p className="mt-2 break-words text-[11px] leading-5 text-ink-muted-600">{tool.description}</p>
      <p className="mt-2 flex min-w-0 items-start gap-1.5 break-words text-[10px] leading-4 text-ink-muted-500">
        <CircleHelp size={12} className="mt-0.5 shrink-0 text-sky-500" />
        <span className="min-w-0">{tool.capabilityExplanation}</span>
      </p>
      <label className="mt-3 block text-[10px] font-semibold text-ink-muted-600">
        {t('systemTools.permission.label')}
        <span className="relative mt-1.5 block">
          <select
            className="settings-input appearance-none pr-8"
            aria-label={t('systemTools.permission.aria', { name: tool.label })}
            value={tool.permission}
            disabled={busy}
            onChange={(event) => {
              const option = SYSTEM_TOOL_PERMISSION_PRESENTATIONS
                .find((candidate) => candidate.value === event.target.value);
              if (option) void onPermission(tool.id, option.value);
            }}
          >
            {SYSTEM_TOOL_PERMISSION_PRESENTATIONS.map((option) => (
              <option key={option.value} value={option.value}>{t(`systemTools.permission.${option.value}`)}</option>
            ))}
          </select>
          <ChevronDown size={13} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-muted-400" />
        </span>
      </label>
      <p className="mt-1 break-words text-[10px] leading-4 text-ink-muted-400">
        {t(`systemTools.permissionDescription.${tool.permission}`)}
      </p>
    </article>
  );
}

function HookCard({
  hook,
  busy,
  persisted,
  onEnabled,
}: {
  hook: HookEntry;
  busy: boolean;
  persisted: boolean;
  onEnabled: (hookId: HookEntry['id'], enabled: boolean) => Promise<boolean>;
}) {
  const { t } = useI18n();
  return (
    <article className="min-w-0 border border-line-200 p-3">
      <div className="flex min-w-0 items-start gap-3">
        <label className="flex shrink-0 cursor-pointer items-center gap-2 pt-0.5">
          <input
            type="checkbox"
            className="h-4 w-4 rounded border-line-300 text-sky-600 focus:ring-sky-300"
            aria-label={t('systemTools.hook.enableAria', { name: hook.label })}
            checked={hook.enabled}
            disabled={busy}
            onChange={(event) => void onEnabled(hook.id, event.target.checked)}
          />
          <span className="sr-only">{t('systemTools.hook.enable')}</span>
        </label>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="break-words text-[12px] font-semibold text-ink-800">{hook.label}</h3>
              <p className="mt-0.5 break-all font-mono text-[10px] text-ink-muted-400">{hook.id}</p>
            </div>
            <span className="shrink-0 rounded-md bg-surface-raised px-2 py-1 text-[10px] text-ink-muted-500">
              {t(`systemTools.hookEvent.${hook.event}`)}
            </span>
          </div>
          <p className="mt-2 break-words text-[11px] leading-5 text-ink-muted-600">{hook.description}</p>
          <p className="mt-2 flex min-w-0 items-start gap-1.5 break-words text-[10px] leading-4 text-ink-muted-500">
            <CircleHelp size={12} className="mt-0.5 shrink-0 text-sky-500" />
            <span className="min-w-0">{hook.capabilityExplanation}</span>
          </p>
          <p className="mt-2 text-[10px] font-medium text-ink-muted-400">
            {t(`systemTools.hookStatus.${hook.enabled ? 'enabled' : 'disabled'}.${persisted ? 'persisted' : 'mock'}`)}
          </p>
        </div>
      </div>
    </article>
  );
}

function PanelTab({
  active,
  icon: Icon,
  id,
  label,
  panelId,
  onClick,
  onKeyDown,
}: {
  active: boolean;
  icon: LucideIcon;
  id: string;
  label: string;
  panelId: string;
  onClick: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      id={id}
      aria-controls={panelId}
      aria-selected={active}
      tabIndex={active ? 0 : -1}
      className={[
        'inline-flex h-8 items-center gap-1.5 rounded-[6px] px-3 text-[11px] font-semibold outline-none transition focus-visible:ring-2 focus-visible:ring-sky-300',
        active ? 'bg-sky-50 text-sky-800' : 'text-ink-muted-500 hover:bg-surface-base hover:text-ink-800',
      ].join(' ')}
      onClick={onClick}
      onKeyDown={onKeyDown}
    >
      <Icon size={14} />
      {label}
    </button>
  );
}

function panelForKey(panel: SystemToolsPanel, key: string): SystemToolsPanel | null {
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowRight':
      return panel === 'permissions' ? 'hooks' : 'permissions';
    case 'Home':
      return 'permissions';
    case 'End':
      return 'hooks';
    default:
      return null;
  }
}

function PanelHeading({
  id,
  icon: Icon,
  title,
  description,
}: {
  id: string;
  icon: LucideIcon;
  title: string;
  description: string;
}) {
  return (
    <div className="min-w-0">
      <h2 id={id} className="flex items-center gap-2 text-[12px] font-semibold text-ink-800">
        <Icon size={14} className="shrink-0 text-sky-600" />
        {title}
      </h2>
      <p className="mt-1 break-words text-[10px] leading-4 text-ink-muted-500">{description}</p>
    </div>
  );
}

function StatusRow({
  icon: Icon,
  iconClass,
  children,
}: {
  icon: LucideIcon;
  iconClass?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mt-3 flex min-w-0 items-center gap-2 border border-line-200 bg-surface px-3 py-3 text-[11px] text-ink-muted-600" role="status">
      <Icon size={15} className={['shrink-0', iconClass ?? 'text-ink-muted-500'].join(' ')} />
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}

function ErrorNotice({
  message,
  retained,
  disabled,
  onRetry,
  label,
}: {
  message: string;
  retained: boolean;
  disabled: boolean;
  onRetry: () => void;
  label: string;
}) {
  const { t } = useI18n();
  return (
    <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2 border border-rose-200 bg-rose-50 px-3 py-2" role="alert">
      <AlertTriangle size={14} className="shrink-0 text-rose-500" />
      <span className="min-w-0 flex-1 break-words text-[11px] text-rose-700">
        {message}{retained ? t('systemTools.retained') : ''}
      </span>
      <button type="button" className="settings-mini-button" onClick={onRetry} disabled={disabled}>
        <RotateCcw size={12} />
        {label}
      </button>
    </div>
  );
}

function MutationError({
  message,
  retryAvailable,
  retryLabel,
  onRetry,
}: {
  message: string;
  retryAvailable: boolean;
  retryLabel: string;
  onRetry: () => void;
}) {
  return (
    <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2 border border-rose-200 bg-rose-50 px-3 py-2" role="alert">
      <AlertTriangle size={14} className="shrink-0 text-rose-500" />
      <span className="min-w-0 flex-1 break-words text-[11px] text-rose-700">{message}</span>
      {retryAvailable ? (
        <button type="button" className="settings-mini-button" onClick={onRetry}>
          <RotateCcw size={12} />
          {retryLabel}
        </button>
      ) : null}
    </div>
  );
}
