import { useEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  FileSearch,
  KeyRound,
  ListTree,
  LoaderCircle,
  Pencil,
  Plus,
  Power,
  PowerOff,
  RefreshCw,
  RotateCw,
  ServerCog,
  Stethoscope,
  Trash2,
  X,
} from 'lucide-react';
import {
  canDeleteMcpServer,
  canDiagnoseMcpServer,
  canDisableMcpServer,
  canEnableMcpServer,
  canListMcpServerTools,
  canRestartMcpServer,
  canTestMcpServer,
  canUpdateMcpServer,
  MCP_SERVER_ARGUMENT_MAX_LENGTH,
  MCP_SERVER_COMMAND_MAX_LENGTH,
  MCP_SERVER_CONFIGURED_NAME_MAX_LENGTH,
  MCP_SERVER_DESCRIPTION_MAX_LENGTH,
  MCP_SERVER_NAME_MAX_LENGTH,
  MCP_SERVER_TRANSIENT_VALUE_MAX_LENGTH,
  MCP_SERVER_URL_MAX_LENGTH,
  MCP_SERVER_WORKING_DIRECTORY_MAX_LENGTH,
  mcpServerLifecycleTone,
  type McpServer,
} from '../../domain/mcpServer';
import {
  appendMcpServerConfiguredValueRow,
  canKeepMcpServerConfiguredValueRow,
  createMcpServerForm,
  editMcpServerForm,
  mcpServerFormToDraft,
  type McpServerConfiguredValueRow,
  type McpServerFormModel,
} from '../../domain/mcpServerForm';
import type {
  McpServerState,
  McpServerTargetOperationState,
} from './useMcpServerState';
import { formatI18nDateTime, useI18n, type Translate } from '../../i18n';

type DetailTab = 'overview' | 'checks' | 'tools';

export function McpServerManagementView({ state }: { state: McpServerState }) {
  const { t } = useI18n();
  const [form, setForm] = useState<McpServerFormModel | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('overview');
  const formKeyRef = useRef(0);
  const rowKeyRef = useRef(0);

  const nextFormKey = () => {
    formKeyRef.current += 1;
    return formKeyRef.current;
  };
  const nextRowKey = () => {
    rowKeyRef.current += 1;
    return rowKeyRef.current;
  };

  useEffect(() => {
    setForm(null);
    setDetailTab('overview');
  }, [state.draftResetVersion]);

  useEffect(() => {
    const intent = state.sourceIntent;
    if (intent === null || state.snapshot === null) return;
    if (!state.snapshot.installedSources.some((source) => source.id === intent.sourceEntryId)) return;
    setForm(createMcpServerForm(nextFormKey(), intent.sourceEntryId));
    state.consumeSourceIntent(intent.version);
  }, [state.sourceIntent, state.snapshot, state.consumeSourceIntent]);

  useEffect(() => {
    if (form?.mode === 'edit' && form.serverId !== state.selectedServerId) setForm(null);
  }, [form?.mode, form?.serverId, state.selectedServerId]);

  const selected = state.selectedServer;
  const selectedOperation = selected === null ? null : state.targetOperations[selected.id] ?? null;
  const busy = selectedOperation?.pendingAction !== null && selectedOperation?.pendingAction !== undefined;

  const openCreate = () => {
    state.clearCreateError();
    setForm(createMcpServerForm(nextFormKey(), ''));
  };
  const openEdit = () => {
    if (selected === null || !canUpdateMcpServer(selected)) return;
    state.clearServerError(selected.id);
    setForm(editMcpServerForm(selected, nextFormKey(), nextRowKey));
  };

  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-block-50 px-5 pb-5"
      aria-label={t('mcp.server.aria')}
      data-testid="m02-mcp-server-management"
    >
      <header className="flex shrink-0 flex-wrap items-start justify-between gap-4 pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <ServerCog size={19} className="shrink-0 text-emerald-600" aria-hidden="true" />
            <h1 className="text-[18px] font-semibold text-ink-900">{t('mcp.server.title')}</h1>
            <CapabilityBadge label={t('mcp.server.capability.mock')} tone="emerald" />
            <CapabilityBadge label={t('mcp.server.capability.session')} tone="slate" />
            <CapabilityBadge label={t('mcp.server.capability.noHost')} tone="amber" />
          </div>
          <p className="mt-1.5 max-w-3xl break-words text-[11px] leading-5 text-ink-muted-500">
            {t('mcp.server.description')}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => void state.refresh()}
            disabled={state.loading}
            aria-label={t('mcp.server.refreshAria')}
          >
            {state.loading ? <LoaderCircle size={15} className="animate-spin" /> : <RefreshCw size={15} />}
            {t('mcp.common.refresh')}
          </button>
          <button
            type="button"
            className={primaryButtonClass}
            onClick={openCreate}
            disabled={state.snapshot === null || state.createPending}
          >
            <Plus size={15} aria-hidden="true" />
            {t('mcp.server.create')}
          </button>
        </div>
      </header>

      {state.loadError && state.snapshot ? (
        <InlineAlert tone="warning">
          <span className="min-w-0 flex-1 break-words">
            {state.showingRetainedData ? t('mcp.server.refreshRetained') : t('mcp.server.refreshFailed')} {state.loadError}
          </span>
          <button type="button" className={alertButtonClass} onClick={() => void state.refresh()}>
            {t('mcp.server.retryLoad')}
          </button>
        </InlineAlert>
      ) : null}

      {state.successMessage ? (
        <div
          className="mb-3 flex shrink-0 items-center gap-2 rounded-[7px] border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-700"
          role="status"
          aria-live="polite"
        >
          <CheckCircle2 size={15} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">{state.successMessage}</span>
          <button
            type="button"
            className="rounded-[5px] p-1 hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            onClick={state.clearSuccessMessage}
            aria-label={t('mcp.server.success.closeAria')}
            title={t('mcp.common.close')}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      ) : null}

      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden rounded-[8px] border border-line-200 bg-surface shadow-sm">
        {state.loading && state.snapshot === null ? (
          <CenteredState
            icon={<LoaderCircle size={25} className="animate-spin text-emerald-600" />}
            title={t('mcp.server.loading')}
          />
        ) : state.loadError && state.snapshot === null ? (
          <CenteredState
            icon={<AlertTriangle size={27} className="text-rose-500" />}
            title={t('mcp.server.unavailable')}
            description={state.loadError}
            actionLabel={t('mcp.server.retryLoad')}
            onAction={() => void state.refresh()}
          />
        ) : state.snapshot ? (
          <div className="grid min-h-full min-w-0 grid-cols-1 lg:grid-cols-[minmax(230px,0.78fr)_minmax(0,2.22fr)]">
            <ServerRail state={state} onCreate={openCreate} />
            <div className="min-h-[420px] min-w-0 overflow-hidden lg:border-l lg:border-line-200">
              {form ? (
                <ServerEditor
                  key={form.key}
                  form={form}
                  setForm={setForm}
                  state={state}
                  nextRowKey={nextRowKey}
                  onCancel={() => setForm(null)}
                />
              ) : selected ? (
                <ServerDetail
                  server={selected}
                  operation={selectedOperation}
                  busy={busy}
                  detailTab={detailTab}
                  setDetailTab={setDetailTab}
                  state={state}
                  onEdit={openEdit}
                />
              ) : (
                <CenteredState
                  icon={<ServerCog size={28} className="text-ink-faint" />}
                  title={state.snapshot.servers.length === 0 ? t('mcp.server.empty') : t('mcp.server.select')}
                  description={state.snapshot.servers.length === 0 ? t('mcp.server.emptyDescription') : undefined}
                  actionLabel={state.snapshot.servers.length === 0 ? t('mcp.server.create') : undefined}
                  onAction={state.snapshot.servers.length === 0 ? openCreate : undefined}
                />
              )}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function ServerRail({
  state,
  onCreate,
}: {
  state: McpServerState;
  onCreate: () => void;
}) {
  const { t } = useI18n();
  const servers = state.snapshot?.servers ?? [];
  return (
    <aside className="min-w-0 bg-surface-block-50" aria-label={t('mcp.server.listAria')}>
      <div className="flex h-11 items-center justify-between border-b border-line-200 px-3">
        <span className="text-[11px] font-semibold uppercase text-ink-muted-500">{t('mcp.server.railCount', { count: servers.length })}</span>
        <button
          type="button"
          className="rounded-[6px] p-1.5 text-ink-muted-500 hover:bg-surface hover:text-ink-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          onClick={onCreate}
          aria-label={t('mcp.server.createAria')}
          title={t('mcp.server.createTitle')}
        >
          <Plus size={15} aria-hidden="true" />
        </button>
      </div>
      {servers.length === 0 ? (
        <div className="px-4 py-10 text-center text-[11px] text-ink-muted-500">{t('mcp.server.listEmpty')}</div>
      ) : (
        <div className="min-w-0 divide-y divide-divide-line">
          {servers.map((server) => {
            const operation = state.targetOperations[server.id];
            const pending = operation?.pendingAction ?? null;
            return (
              <button
                key={server.id}
                type="button"
                className={`block w-full min-w-0 px-3 py-3 text-left transition focus-visible:relative focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400 ${state.selectedServerId === server.id
                  ? 'bg-surface shadow-[inset_3px_0_0_0_#059669]'
                  : 'hover:bg-surface-panel'}`}
                aria-pressed={state.selectedServerId === server.id}
                onClick={() => state.selectServer(server.id)}
              >
                <span className="flex min-w-0 items-start justify-between gap-2">
                  <span className="min-w-0 break-words text-[12px] font-semibold text-ink-800">{server.name}</span>
                  {pending ? <LoaderCircle size={13} className="mt-0.5 shrink-0 animate-spin text-emerald-600" /> : null}
                </span>
                <span className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5">
                  <StatusBadge status={server.lifecycleStatus} />
                  <span className="rounded-[5px] border border-line-200 bg-surface px-1.5 py-0.5 text-[9px] text-ink-muted-500">
                    {t(`mcp.server.transport.${server.transport.kind}`)}
                  </span>
                </span>
                <span className="mt-1.5 block break-all text-[9px] text-ink-muted-400">{server.id} · {t('mcp.server.revision')} {server.revision}</span>
              </button>
            );
          })}
        </div>
      )}
    </aside>
  );
}

function ServerDetail({
  server,
  operation,
  busy,
  detailTab,
  setDetailTab,
  state,
  onEdit,
}: {
  server: McpServer;
  operation: McpServerTargetOperationState | null;
  busy: boolean;
  detailTab: DetailTab;
  setDetailTab: (tab: DetailTab) => void;
  state: McpServerState;
  onEdit: () => void;
}) {
  const { t } = useI18n();
  const tabOrder: DetailTab[] = ['overview', 'checks', 'tools'];
  const handleTabKey = (event: KeyboardEvent<HTMLButtonElement>, current: DetailTab) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const index = tabOrder.indexOf(current);
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const next = tabOrder[(index + delta + tabOrder.length) % tabOrder.length];
    setDetailTab(next);
    event.currentTarget.parentElement
      ?.querySelector<HTMLButtonElement>(`[data-detail-tab="${next}"]`)
      ?.focus();
  };
  return (
    <article className="min-w-0" aria-label={t('mcp.server.detailAria', { name: server.name })}>
      <div className="min-w-0 border-b border-line-200 px-4 py-4 sm:px-5">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 className="min-w-0 break-words text-[16px] font-semibold text-ink-900">{server.name}</h2>
              <StatusBadge status={server.lifecycleStatus} />
              <span className="rounded-[5px] border border-line-200 bg-surface-base px-2 py-0.5 text-[10px] text-ink-muted-600">
                {t(`mcp.server.health.${server.healthStatus === 'healthy' ? 'healthy' : server.healthStatus === 'unhealthy' ? 'unhealthy' : 'untested'}`)}
              </span>
            </div>
            <p className="mt-1 break-all text-[10px] text-ink-muted-400">{server.id} · {t('mcp.server.revision')} {server.revision}</p>
            {server.description ? <p className="mt-2 break-words text-[11px] leading-5 text-ink-muted-600">{server.description}</p> : null}
          </div>
          <div className="flex max-w-full flex-wrap items-center gap-2">
            <ActionButton
              label={t('mcp.server.edit')}
              icon={<Pencil size={14} />}
              onClick={onEdit}
              disabled={busy || !canUpdateMcpServer(server)}
            />
            <ActionButton
              label={t('mcp.server.enable')}
              icon={<Power size={14} />}
              onClick={() => void state.enableServer(server.id)}
              disabled={busy || !canEnableMcpServer(server)}
            />
            <ActionButton
              label={t('mcp.server.disable')}
              icon={<PowerOff size={14} />}
              onClick={() => void state.disableServer(server.id)}
              disabled={busy || !canDisableMcpServer(server)}
            />
            <ActionButton
              label={t('mcp.server.restart')}
              icon={<RotateCw size={14} />}
              onClick={() => void state.restartServer(server.id)}
              disabled={busy || !canRestartMcpServer(server)}
            />
            <ActionButton
              label={t('mcp.server.delete')}
              icon={<Trash2 size={14} />}
              onClick={() => void state.deleteServer(server.id)}
              disabled={busy
                || state.confirmingDeleteServerId !== null
                || !canDeleteMcpServer(server)}
              destructive
            />
          </div>
        </div>
        {operation?.pendingAction ? (
          <p className="mt-3 flex items-center gap-2 text-[11px] text-emerald-700" role="status" aria-live="polite">
            <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
            {t('mcp.server.operation.pending', { action: operationLabel(operation.pendingAction, t) })}
          </p>
        ) : null}
        {operation?.error ? (
          <div className="mt-3">
            <InlineAlert tone="error">
              <span className="min-w-0 flex-1 break-words">{operation.error}</span>
              {operation.retryAvailable ? (
                <button type="button" className={alertButtonClass} onClick={() => void state.retryServerOperation(server.id)}>
                  {t('mcp.server.operation.retry', {
                    action: operation.failedAction ? operationLabel(operation.failedAction, t) : t('mcp.server.operation.action'),
                  })}
                </button>
              ) : null}
              <button type="button" className={alertButtonClass} onClick={() => state.clearServerError(server.id)}>
                {t('mcp.server.operation.close')}
              </button>
            </InlineAlert>
          </div>
        ) : null}
      </div>

      <div className="flex h-11 min-w-0 items-end gap-1 overflow-x-auto border-b border-line-200 px-4" role="tablist" aria-label={t('mcp.server.detail.aria')}>
        <DetailTabButton tab="overview" active={detailTab === 'overview'} onSelect={setDetailTab} onKeyDown={handleTabKey}>
          {t('mcp.server.tab.overview')}
        </DetailTabButton>
        <DetailTabButton tab="checks" active={detailTab === 'checks'} onSelect={setDetailTab} onKeyDown={handleTabKey}>
          {t('mcp.server.tab.checks')}
        </DetailTabButton>
        <DetailTabButton tab="tools" active={detailTab === 'tools'} onSelect={setDetailTab} onKeyDown={handleTabKey}>
          {t('mcp.server.tab.tools')}
        </DetailTabButton>
      </div>

      {tabOrder.map((tab) => (
        <div
          key={tab}
          id={`mcp-server-detail-panel-${tab}`}
          className="min-w-0 px-4 py-4 sm:px-5"
          role="tabpanel"
          aria-labelledby={`mcp-server-detail-tab-${tab}`}
          hidden={detailTab !== tab}
        >
          {tab === 'overview' ? <OverviewPanel server={server} state={state} /> : null}
          {tab === 'checks' ? <ChecksPanel server={server} state={state} busy={busy} /> : null}
          {tab === 'tools' ? <ToolsPanel server={server} state={state} busy={busy} /> : null}
        </div>
      ))}
    </article>
  );
}

function OverviewPanel({ server, state }: { server: McpServer; state: McpServerState }) {
  const { locale, t } = useI18n();
  const source = server.sourceEntryId === null
    ? null
    : state.snapshot?.installedSources.find((candidate) => candidate.id === server.sourceEntryId) ?? null;
  const configuredValues = server.transport.kind === 'stdio'
    ? server.transport.environment
    : server.transport.headers;
  return (
    <div className="min-w-0 space-y-5">
      <section className="min-w-0" aria-labelledby="transport-heading">
        <h3 id="transport-heading" className="text-[12px] font-semibold text-ink-800">{t('mcp.server.overview.transport')}</h3>
        <dl className="mt-2 grid min-w-0 grid-cols-1 gap-x-5 gap-y-3 text-[11px] sm:grid-cols-2">
          <DetailValue label={t('mcp.server.overview.type')} value={t(`mcp.server.transport.${server.transport.kind}`)} />
          <DetailValue label={t('mcp.server.overview.hubSource')} value={source ? `${source.name} · ${source.publisher}` : t('mcp.server.overview.standalone')} />
          {server.transport.kind === 'stdio' ? (
            <>
              <DetailValue label={t('mcp.server.overview.command')} value={server.transport.command} breakAll />
              <DetailValue label={t('mcp.server.overview.workingDirectory')} value={server.transport.workingDirectory ?? t('mcp.common.notSet')} breakAll />
              <DetailValue
                label={t('mcp.server.overview.arguments')}
                value={server.transport.arguments.length > 0 ? server.transport.arguments.join(' ') : t('mcp.server.overview.noArguments')}
                breakAll
              />
            </>
          ) : (
            <DetailValue label={t('mcp.server.overview.url')} value={server.transport.url} breakAll />
          )}
          <DetailValue label={t('mcp.server.overview.createdAt')} value={formatI18nDateTime(server.createdAt, locale)} breakAll />
          <DetailValue label={t('mcp.server.overview.updatedAt')} value={formatI18nDateTime(server.updatedAt, locale)} breakAll />
          <DetailValue label={t('mcp.server.overview.lastStarted')} value={server.lastStartedAt ? formatI18nDateTime(server.lastStartedAt, locale) : t('mcp.server.overview.notStarted')} breakAll />
          <DetailValue label={t('mcp.server.overview.lastRestarted')} value={server.lastRestartedAt ? formatI18nDateTime(server.lastRestartedAt, locale) : t('mcp.server.overview.notRestarted')} breakAll />
        </dl>
      </section>
      <section className="min-w-0 border-t border-line-200 pt-4" aria-labelledby="configured-values-heading">
        <div className="flex items-center gap-2">
          <KeyRound size={14} className="text-ink-muted-500" aria-hidden="true" />
          <h3 id="configured-values-heading" className="text-[12px] font-semibold text-ink-800">
            {server.transport.kind === 'stdio' ? t('mcp.server.overview.environment') : t('mcp.server.overview.headers')}
          </h3>
          <span className="text-[10px] text-ink-muted-400">{t('mcp.server.overview.statusRecord')}</span>
        </div>
        {configuredValues.length === 0 ? (
          <p className="mt-3 text-[11px] text-ink-muted-500">{t('mcp.server.overview.noConfiguredValues')}</p>
        ) : (
          <div className="mt-3 min-w-0 divide-y divide-divide-line-subtle border-y border-line-100">
            {configuredValues.map((value) => (
              <div key={value.name} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2 text-[11px]">
                <span className="min-w-0 break-all font-medium text-ink-700">{value.name}</span>
                <span className="shrink-0 text-[10px] text-ink-muted-500">
                  {t(`mcp.server.value.${value.status === 'configured' ? 'configured' : 'needsAttention'}`)} · {formatI18nDateTime(value.updatedAt, locale)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function ChecksPanel({ server, state, busy }: { server: McpServer; state: McpServerState; busy: boolean }) {
  const { locale, t } = useI18n();
  return (
    <div className="min-w-0 space-y-5">
      <section className="min-w-0">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-[12px] font-semibold text-ink-800">{t('mcp.server.checks.connection')}</h3>
            <p className="mt-1 text-[10px] text-ink-muted-500">{t('mcp.server.checks.health', { status: t(`mcp.server.health.${server.healthStatus === 'healthy' ? 'healthy' : server.healthStatus === 'unhealthy' ? 'unhealthy' : 'untested'}`) })}</p>
          </div>
          <ActionButton
            label={t('mcp.server.checks.test')}
            icon={<Activity size={14} />}
            onClick={() => void state.testConnection(server.id)}
            disabled={busy || !canTestMcpServer(server)}
          />
        </div>
        {server.lastTest ? (
          <div className="mt-3 min-w-0 border-l-2 border-emerald-300 pl-3">
            <p className="break-words text-[11px] font-medium text-ink-700">{server.lastTest.summary}</p>
            <p className="mt-1 break-all text-[10px] text-ink-muted-400">
              {t(`mcp.server.health.${server.lastTest.outcome}`)} · {formatI18nDateTime(server.lastTest.testedAt, locale)} · {server.lastTest.id}
            </p>
          </div>
        ) : <p className="mt-3 text-[11px] text-ink-muted-500">{t('mcp.server.checks.noTest')}</p>}
      </section>

      <section className="min-w-0 border-t border-line-200 pt-4">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-[12px] font-semibold text-ink-800">{t('mcp.server.checks.diagnostics')}</h3>
            <p className="mt-1 text-[10px] text-ink-muted-500">{t('mcp.server.checks.fixture')}</p>
          </div>
          <ActionButton
            label={t('mcp.server.checks.run')}
            icon={<Stethoscope size={14} />}
            onClick={() => void state.runDiagnostics(server.id)}
            disabled={busy || !canDiagnoseMcpServer(server)}
          />
        </div>
        {server.lastDiagnostics ? (
          <div className="mt-3 min-w-0">
            <p className="break-all text-[10px] text-ink-muted-400">
              {t(`mcp.server.severity.${server.lastDiagnostics.overallSeverity}`)} · {formatI18nDateTime(server.lastDiagnostics.generatedAt, locale)} · {server.lastDiagnostics.id}
            </p>
            <div className="mt-2 min-w-0 divide-y divide-divide-line-subtle border-y border-line-100">
              {server.lastDiagnostics.checks.map((check) => (
                <div key={check.id} className="min-w-0 py-3">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className={severityClass(check.severity)}>{t(`mcp.server.severity.${check.severity}`)}</span>
                    <span className="min-w-0 break-words text-[11px] font-medium text-ink-700">{check.summary}</span>
                  </div>
                  <p className="mt-1.5 break-words text-[10px] leading-5 text-ink-muted-500">{check.detail}</p>
                  <p className="mt-1 break-all text-[9px] text-ink-muted-400">{check.id}</p>
                </div>
              ))}
            </div>
          </div>
        ) : <p className="mt-3 text-[11px] text-ink-muted-500">{t('mcp.server.checks.noReport')}</p>}
      </section>
    </div>
  );
}

function ToolsPanel({ server, state, busy }: { server: McpServer; state: McpServerState; busy: boolean }) {
  const { t } = useI18n();
  const tools = state.tools;
  return (
    <section className="min-w-0">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[12px] font-semibold text-ink-800">{t('mcp.server.tools.title')}</h3>
          <p className="mt-1 text-[10px] text-ink-muted-500">
            {tools.result ? t('mcp.server.tools.count', { count: tools.result.total, revision: tools.result.toolsRevision }) : t('mcp.server.tools.notLoaded')}
          </p>
        </div>
        <ActionButton
          label={tools.result ? t('mcp.server.tools.reload') : t('mcp.server.tools.load')}
          icon={tools.loading ? <LoaderCircle size={14} className="animate-spin" /> : <ListTree size={14} />}
          onClick={() => void state.listTools(server.id)}
          disabled={busy || tools.loading || !canListMcpServerTools(server)}
        />
      </div>
      {tools.error ? (
        <div className="mt-3">
          <InlineAlert tone="error">
            <span className="min-w-0 flex-1 break-words">
              {tools.result ? t('mcp.server.tools.refreshFailed') : t('mcp.server.tools.readFailed')} {tools.error}
            </span>
            <button type="button" className={alertButtonClass} onClick={() => void state.retryTools()} disabled={tools.loading}>
              {t('mcp.server.tools.retry')}
            </button>
          </InlineAlert>
        </div>
      ) : null}
      {tools.stale && tools.result ? (
        <p className="mt-3 flex items-center gap-2 text-[10px] text-amber-700" role="status">
          <AlertTriangle size={13} aria-hidden="true" />
          {t('mcp.server.tools.stale')}
        </p>
      ) : null}
      {tools.loading && tools.result === null ? (
        <p className="mt-6 flex items-center gap-2 text-[11px] text-ink-muted-500" role="status">
          <LoaderCircle size={14} className="animate-spin" /> {t('mcp.server.tools.loading')}
        </p>
      ) : tools.result?.tools.length === 0 ? (
        <p className="mt-6 text-[11px] text-ink-muted-500">{t('mcp.server.tools.empty')}</p>
      ) : tools.result ? (
        <div className="mt-4 min-w-0 divide-y divide-divide-line border-y border-line-200">
          {tools.result.tools.map((tool) => (
            <article key={tool.id} className="min-w-0 py-4">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h4 className="min-w-0 break-words text-[12px] font-semibold text-ink-800">{tool.name}</h4>
                {tool.hints?.readOnly ? <span className={toolHintClass}>{t('mcp.server.tools.readOnly')}</span> : null}
                {tool.hints?.destructive ? <span className={destructiveHintClass}>{t('mcp.server.tools.destructive')}</span> : null}
              </div>
              <p className="mt-1.5 break-words text-[11px] leading-5 text-ink-muted-600">{tool.description}</p>
              <p className="mt-1 break-all text-[9px] text-ink-muted-400">{tool.id}</p>
              <pre className="mt-3 max-h-48 min-w-0 overflow-auto rounded-[6px] bg-accent-strong p-3 text-[10px] leading-5 text-ink-on-dark-200">
                {JSON.stringify(tool.inputSchema, null, 2)}
              </pre>
            </article>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function ServerEditor({
  form,
  setForm,
  state,
  nextRowKey,
  onCancel,
}: {
  form: McpServerFormModel;
  setForm: (next: McpServerFormModel | null) => void;
  state: McpServerState;
  nextRowKey: () => number;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const submitting = form.mode === 'create'
    ? state.createPending
    : form.serverId !== null && state.targetOperations[form.serverId]?.pendingAction === 'update';
  const error = form.mode === 'create'
    ? state.createError
    : form.serverId === null
      ? null
      : state.targetOperations[form.serverId]?.error ?? null;

  useEffect(() => nameInputRef.current?.focus(), []);

  const update = (patch: Partial<McpServerFormModel>) => setForm({ ...form, ...patch });
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const draft = mcpServerFormToDraft(form);
    const accepted = form.mode === 'create'
      ? await state.createServer(draft)
      : form.serverId !== null && await state.updateServer(form.serverId, draft);
    if (accepted) setForm(null);
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === 'Escape' && !submitting) {
      event.preventDefault();
      onCancel();
    }
  };
  const configuredLabel = form.transportKind === 'stdio'
    ? t('mcp.server.overview.environment')
    : t('mcp.server.overview.headers');
  const configuredRowLabel = form.transportKind === 'stdio'
    ? t('mcp.server.editor.environmentVariable')
    : t('mcp.server.editor.header');

  return (
    <form className="min-w-0" onSubmit={(event) => void submit(event)} onKeyDown={handleKeyDown} aria-label={form.mode === 'create' ? t('mcp.server.editor.createAria') : t('mcp.server.editor.editAria')}>
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-line-200 px-4 py-4 sm:px-5">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-ink-900">{form.mode === 'create' ? t('mcp.server.editor.createAria') : t('mcp.server.editor.editAria')}</h2>
          <p className="mt-1 text-[10px] text-ink-muted-500">{t(`mcp.server.transport.${form.transportKind}`)} · {t('mcp.server.editor.statusOnly')}</p>
        </div>
        <button
          type="button"
          className="rounded-[6px] p-1.5 text-ink-muted-500 hover:bg-surface-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          onClick={onCancel}
          disabled={submitting}
          aria-label={t('mcp.server.editor.cancelAria')}
          title={t('mcp.common.cancel')}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </header>

      <div className="min-w-0 space-y-5 px-4 py-4 sm:px-5">
        {error ? <InlineAlert tone="error"><span className="min-w-0 break-words">{error}</span></InlineAlert> : null}
        <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={t('mcp.server.editor.name')} required>
            <input
              ref={nameInputRef}
              value={form.name}
              maxLength={MCP_SERVER_NAME_MAX_LENGTH}
              onChange={(event) => update({ name: event.target.value })}
              className={inputClass}
              required
            />
          </Field>
          <Field label={t('mcp.server.editor.hubSource')}>
            <select
              value={form.sourceEntryId}
              onChange={(event) => update({ sourceEntryId: event.target.value })}
              className={inputClass}
            >
              <option value="">{t('mcp.server.editor.standalone')}</option>
              {state.snapshot?.installedSources.map((source) => (
                <option key={source.id} value={source.id}>{source.name} · {source.publisher}</option>
              ))}
            </select>
          </Field>
        </div>
        <Field label={t('mcp.server.editor.description')}>
          <textarea
            value={form.description}
            maxLength={MCP_SERVER_DESCRIPTION_MAX_LENGTH}
            rows={3}
            onChange={(event) => update({ description: event.target.value })}
            className={`${inputClass} min-h-20 resize-y py-2`}
          />
        </Field>

        <fieldset className="min-w-0 border-t border-line-200 pt-4">
          <legend className="px-0 text-[11px] font-semibold text-ink-700">{t('mcp.server.editor.transport')}</legend>
          <div className="mt-2 grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t('mcp.server.editor.transportAria')}>
            {(['stdio', 'streamable-http', 'sse'] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                role="radio"
                aria-checked={form.transportKind === kind}
                className={`min-w-0 rounded-[7px] border px-3 py-2 text-[11px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${form.transportKind === kind
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                  : 'border-line-200 bg-surface text-ink-muted-600 hover:bg-surface-base'}`}
                onClick={() => update({ transportKind: kind, configuredValues: [] })}
                disabled={submitting}
              >
                <span className="block truncate">{t(`mcp.server.transport.${kind}`)}</span>
              </button>
            ))}
          </div>
        </fieldset>

        {form.transportKind === 'stdio' ? (
          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={t('mcp.server.overview.command')} required>
              <input
                value={form.command}
                maxLength={MCP_SERVER_COMMAND_MAX_LENGTH}
                onChange={(event) => update({ command: event.target.value })}
                className={inputClass}
                required
              />
            </Field>
            <Field label={t('mcp.server.overview.workingDirectory')}>
              <input
                value={form.workingDirectory}
                maxLength={MCP_SERVER_WORKING_DIRECTORY_MAX_LENGTH}
                onChange={(event) => update({ workingDirectory: event.target.value })}
                className={inputClass}
              />
            </Field>
            <div className="sm:col-span-2">
              <Field label={t('mcp.server.editor.arguments')}>
                <textarea
                  value={form.argumentsText}
                  maxLength={MCP_SERVER_ARGUMENT_MAX_LENGTH * 64}
                  rows={4}
                  onChange={(event) => update({ argumentsText: event.target.value })}
                  className={`${inputClass} min-h-24 resize-y py-2 font-mono`}
                />
              </Field>
            </div>
          </div>
        ) : (
          <Field label={t('mcp.server.overview.url')} required>
            <input
              type="url"
              value={form.url}
              maxLength={MCP_SERVER_URL_MAX_LENGTH}
              onChange={(event) => update({ url: event.target.value })}
              className={inputClass}
              required
            />
          </Field>
        )}

        <section className="min-w-0 border-t border-line-200 pt-4" aria-label={t('mcp.server.editor.configured', { label: configuredLabel })}>
          <div className="flex min-w-0 items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-[11px] font-semibold text-ink-700">{configuredLabel}</h3>
              <p className="mt-1 text-[10px] text-ink-muted-500">{t('mcp.server.editor.configuredDescription')}</p>
            </div>
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() => update({
                configuredValues: appendMcpServerConfiguredValueRow(
                  form.configuredValues,
                  nextRowKey(),
                ),
              })}
              disabled={submitting}
            >
              <Plus size={14} aria-hidden="true" /> {t('mcp.server.editor.addValue')}
            </button>
          </div>
          {form.configuredValues.length === 0 ? (
            <p className="mt-3 text-[11px] text-ink-muted-500">{t('mcp.server.overview.noConfiguredValues')}</p>
          ) : (
            <div className="mt-3 min-w-0 space-y-2">
              {form.configuredValues.map((row) => (
                <ConfiguredValueEditor
                  key={row.key}
                  row={row}
                  label={configuredRowLabel}
                  disabled={submitting}
                  onChange={(next) => update({
                    configuredValues: form.configuredValues.map((candidate) => candidate.key === row.key ? next : candidate),
                  })}
                  onRemove={() => update({
                    configuredValues: form.configuredValues.filter((candidate) => candidate.key !== row.key),
                  })}
                />
              ))}
            </div>
          )}
        </section>
      </div>

      <footer className="flex min-w-0 flex-wrap justify-end gap-2 border-t border-line-200 bg-surface-base px-4 py-3 sm:px-5">
        <button type="button" className={secondaryButtonClass} onClick={onCancel} disabled={submitting}>{t('mcp.common.cancel')}</button>
        <button type="submit" className={primaryButtonClass} disabled={submitting}>
          {submitting ? <LoaderCircle size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
          {form.mode === 'create' ? t('mcp.server.editor.createSubmit') : t('mcp.server.editor.saveSubmit')}
        </button>
      </footer>
    </form>
  );
}

function ConfiguredValueEditor({
  row,
  label,
  disabled,
  onChange,
  onRemove,
}: {
  row: McpServerConfiguredValueRow;
  label: string;
  disabled: boolean;
  onChange: (next: McpServerConfiguredValueRow) => void;
  onRemove: () => void;
}) {
  const { locale, t } = useI18n();
  const canKeep = canKeepMcpServerConfiguredValueRow(row);
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_32px] gap-2">
      <label className="min-w-0">
        <span className="sr-only">{t('mcp.server.editor.valueNameAria', { label })}</span>
        <input
          aria-label={t('mcp.server.editor.valueNameAria', { label })}
          value={row.name}
          maxLength={MCP_SERVER_CONFIGURED_NAME_MAX_LENGTH}
          placeholder={t('mcp.server.editor.name')}
          onChange={(event) => onChange({ ...row, name: event.target.value })}
          className={inputClass}
          disabled={disabled}
          required
        />
      </label>
      <label className="min-w-0">
        <span className="sr-only">{t('mcp.server.editor.value', { label })}</span>
        <input
          aria-label={t('mcp.server.editor.value', { label })}
          type="password"
          value={row.value}
          maxLength={MCP_SERVER_TRANSIENT_VALUE_MAX_LENGTH}
          placeholder={canKeep ? t('mcp.server.editor.keepPlaceholder') : t('mcp.server.editor.valuePlaceholder')}
          onChange={(event) => onChange({ ...row, value: event.target.value })}
          className={inputClass}
          disabled={disabled}
          required={!canKeep}
          autoComplete="off"
        />
        {row.status && row.updatedAt ? (
          <span className="mt-1 block break-all text-[9px] text-ink-muted-400">
            {t(`mcp.server.value.${row.status === 'configured' ? 'configured' : 'needsAttention'}`)} · {formatI18nDateTime(row.updatedAt, locale)}
          </span>
        ) : null}
      </label>
      <button
        type="button"
        className="flex h-9 w-8 items-center justify-center rounded-[6px] text-ink-muted-400 hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
        onClick={onRemove}
        disabled={disabled}
        aria-label={t('mcp.server.editor.removeAria', { label, name: row.name || t('mcp.common.none') })}
        title={t('mcp.server.editor.removeTitle')}
      >
        <Trash2 size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

function DetailTabButton({
  tab,
  active,
  onSelect,
  onKeyDown,
  children,
}: {
  tab: DetailTab;
  active: boolean;
  onSelect: (tab: DetailTab) => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>, tab: DetailTab) => void;
  children: React.ReactNode;
}) {
  return (
    <button
      id={`mcp-server-detail-tab-${tab}`}
      type="button"
      data-detail-tab={tab}
      role="tab"
      aria-controls={`mcp-server-detail-panel-${tab}`}
      aria-selected={active}
      tabIndex={active ? 0 : -1}
      className={`h-10 shrink-0 border-b-2 px-3 text-[11px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400 ${active
        ? 'border-emerald-600 text-emerald-700'
        : 'border-transparent text-ink-muted-500 hover:text-ink-800'}`}
      onClick={() => onSelect(tab)}
      onKeyDown={(event) => onKeyDown(event, tab)}
    >
      {children}
    </button>
  );
}

function Field({ label, required = false, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-[10px] font-medium text-ink-muted-600">
        {label}{required ? <span className="text-rose-500"> *</span> : null}
      </span>
      {children}
    </label>
  );
}

function DetailValue({ label, value, breakAll = false }: { label: string; value: string; breakAll?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[9px] font-medium uppercase text-ink-muted-400">{label}</dt>
      <dd className={`mt-1 min-w-0 text-ink-700 ${breakAll ? 'break-all' : 'break-words'}`}>{value}</dd>
    </div>
  );
}

function ActionButton({
  label,
  icon,
  onClick,
  disabled,
  destructive = false,
}: {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  disabled: boolean;
  destructive?: boolean;
}) {
  return (
    <button
      type="button"
      className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] border px-2.5 text-[10px] font-medium focus-visible:outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-40 ${destructive
        ? 'border-rose-200 bg-surface text-rose-600 hover:bg-rose-50 focus-visible:ring-rose-400'
        : 'border-line-200 bg-surface text-ink-muted-600 hover:bg-surface-base focus-visible:ring-emerald-400'}`}
      onClick={onClick}
      disabled={disabled}
    >
      {icon}{label}
    </button>
  );
}

function InlineAlert({ tone, children }: { tone: 'warning' | 'error'; children: React.ReactNode }) {
  return (
    <div
      className={`mb-3 flex min-w-0 shrink-0 flex-wrap items-center gap-3 rounded-[7px] border px-3 py-2 text-[11px] ${tone === 'warning'
        ? 'border-amber-200 bg-amber-50 text-amber-800'
        : 'border-rose-200 bg-rose-50 text-rose-700'}`}
      role="alert"
    >
      <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
      {children}
    </div>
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
    <div className="flex min-h-[420px] items-center justify-center px-6 py-10 text-center" role="status">
      <div className="max-w-md min-w-0">
        <div className="flex justify-center" aria-hidden="true">{icon}</div>
        <h2 className="mt-3 break-words text-[14px] font-semibold text-ink-800">{title}</h2>
        {description ? <p className="mt-2 break-words text-[11px] leading-5 text-ink-muted-500">{description}</p> : null}
        {actionLabel && onAction ? (
          <button type="button" className={`${secondaryButtonClass} mt-4`} onClick={onAction}>{actionLabel}</button>
        ) : null}
      </div>
    </div>
  );
}

function CapabilityBadge({ label, tone }: { label: string; tone: 'emerald' | 'slate' | 'amber' }) {
  const toneClass = tone === 'emerald'
    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
    : tone === 'amber'
      ? 'border-amber-200 bg-amber-50 text-amber-700'
      : 'border-line-200 bg-surface text-ink-muted-500';
  return <span className={`rounded-full border px-2 py-0.5 text-[9px] font-medium ${toneClass}`}>{label}</span>;
}

function StatusBadge({ status }: { status: McpServer['lifecycleStatus'] }) {
  const { t } = useI18n();
  const tone = mcpServerLifecycleTone(status);
  const toneClass = tone === 'positive'
    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
    : tone === 'danger'
      ? 'border-rose-200 bg-rose-50 text-rose-700'
      : tone === 'warning'
        ? 'border-amber-200 bg-amber-50 text-amber-700'
        : 'border-line-200 bg-surface-base text-ink-muted-600';
  return <span className={`rounded-[5px] border px-1.5 py-0.5 text-[9px] font-medium ${toneClass}`}>{t(`mcp.server.lifecycle.${status}`)}</span>;
}

function operationLabel(
  action: McpServerTargetOperationState['pendingAction'] | McpServerTargetOperationState['failedAction'],
  t: Translate,
): string {
  switch (action) {
    case 'update': return t('mcp.server.operation.update');
    case 'delete': return t('mcp.server.operation.delete');
    case 'enable': return t('mcp.server.operation.enable');
    case 'disable': return t('mcp.server.operation.disable');
    case 'restart': return t('mcp.server.operation.restart');
    case 'test-connection': return t('mcp.server.operation.test-connection');
    case 'run-diagnostics': return t('mcp.server.operation.run-diagnostics');
    case 'list-tools': return t('mcp.server.operation.list-tools');
    case null: return t('mcp.server.operation.action');
    default: return assertNever(action);
  }
}

function severityClass(severity: 'pass' | 'warning' | 'fail'): string {
  return severity === 'pass'
    ? 'rounded-[5px] bg-emerald-50 px-1.5 py-0.5 text-[9px] font-medium text-emerald-700'
    : severity === 'warning'
      ? 'rounded-[5px] bg-amber-50 px-1.5 py-0.5 text-[9px] font-medium text-amber-700'
      : 'rounded-[5px] bg-rose-50 px-1.5 py-0.5 text-[9px] font-medium text-rose-700';
}

function assertNever(value: never): never {
  throw new Error(`Unhandled MCP Server view value: ${String(value)}`);
}

const inputClass = 'h-9 w-full min-w-0 rounded-[7px] border border-line-200 bg-surface px-3 text-[11px] text-ink-800 outline-none transition placeholder:text-ink-muted-400 focus:border-emerald-300 focus:ring-2 focus:ring-emerald-100 disabled:cursor-not-allowed disabled:bg-surface-raised disabled:text-ink-muted-500';
const primaryButtonClass = 'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-[7px] bg-accent px-3 text-[11px] font-medium text-white hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-45';
const secondaryButtonClass = 'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-[7px] border border-line-200 bg-surface px-3 text-[11px] font-medium text-ink-muted-600 hover:bg-surface-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-45';
const alertButtonClass = 'shrink-0 rounded-[6px] border border-current/20 bg-surface px-2.5 py-1 text-[10px] font-medium hover:bg-surface-panel focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current disabled:opacity-45';
const toolHintClass = 'rounded-[5px] bg-emerald-50 px-1.5 py-0.5 text-[9px] font-medium text-emerald-700';
const destructiveHintClass = 'rounded-[5px] bg-rose-50 px-1.5 py-0.5 text-[9px] font-medium text-rose-700';
