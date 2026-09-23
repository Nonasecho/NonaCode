import { useEffect, useState } from 'react';
import { CircleStop, LoaderCircle, Play, RadioTower, RefreshCw } from 'lucide-react';
import type { Workspace } from '../../domain/workspace';
import {
  TUNNEL_PORT_MAX,
  TUNNEL_PORT_MIN,
  parseTunnelPortDraft,
  tunnelIsActive,
  type TunnelStatus,
} from '../../domain/tunnel';
import type { TunnelState } from './useTunnelState';
import { formatI18nDateTime, useI18n, type Translate } from '../../i18n';

export function TunnelDockSurface({
  workspace,
  state,
}: {
  workspace: Workspace | null;
  state: TunnelState;
}) {
  const { t, locale } = useI18n();
  const [portDraft, setPortDraft] = useState('');
  const [portError, setPortError] = useState<string | null>(null);
  const available = Boolean(state.workspacePath && workspace?.status === 'available');
  const tunnel = state.snapshot?.tunnel ?? null;
  const active = tunnelIsActive(tunnel);
  // Capability-driven copy (Task 9.2.1): the real route persists the simulated
  // tunnel in the config database (adapter=tauri, persistence=config), while
  // the Mock route is session-only; both keep network exposure disabled.
  const realBackend = state.snapshot?.capabilities.adapter === 'tauri';
  const canMutate = Boolean(
    available
    && state.snapshot
    && !state.loading
    && state.mutationPending === null,
  );

  async function createTunnel() {
    let localPort: number;
    try {
      localPort = parseTunnelPortDraft(portDraft);
      setPortError(null);
    } catch (cause) {
      setPortError(t(/^\d+$/.test(portDraft.trim())
        ? 'dock.tunnel.validation.portRange'
        : 'dock.tunnel.validation.wholeNumber', {
        min: TUNNEL_PORT_MIN,
        max: TUNNEL_PORT_MAX,
      }));
      return;
    }
    const accepted = await state.createTunnel(localPort);
    if (accepted) setPortDraft('');
  }

  useEffect(() => {
    setPortDraft('');
    setPortError(null);
  }, [state.workspacePath]);

  return (
    <div
      className="flex h-full min-h-0 min-w-0 flex-col"
      data-tunnel-surface-version="t03"
      aria-busy={state.mutationPending !== null}
    >
      <header className="flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-line-100 px-4 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <RadioTower size={17} className="shrink-0 text-ink-muted-600" />
          <div className="min-w-0">
            <h2 className="truncate text-[14px] font-semibold text-ink-900">{t('dock.tunnel.title')}</h2>
            <p className="truncate text-[10px] text-ink-muted-500">
              {t(realBackend ? 'dock.tunnel.description.persisted' : 'dock.tunnel.description.mock')}
            </p>
          </div>
        </div>
        <button
          type="button"
          className="icon-button shrink-0"
          aria-label={t('dock.tunnel.refresh')}
          title={t('dock.tunnel.refresh')}
          disabled={!available || state.loading || state.mutationPending !== null}
          onClick={() => void state.refresh()}
        >
          <RefreshCw size={16} className={state.loading ? 'animate-spin' : undefined} />
        </button>
      </header>

      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-4">
        {!available ? (
          <div className="rounded-[8px] border border-amber-200 bg-amber-50 px-3 py-3 text-[12px] text-amber-800" role="status">
            {t('dock.tunnel.unavailable')}
          </div>
        ) : null}

        {available && state.error ? (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700" role="alert">
            <span className="min-w-0 break-words">{state.error}</span>
            <button type="button" className="shrink-0 text-[11px] font-semibold underline" onClick={() => void state.refresh()}>
              {t('dock.retry')}
            </button>
          </div>
        ) : null}

        {available && state.mutationError ? (
          <div className="mb-4 flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700" role="alert">
            <span className="min-w-0 break-words">{state.mutationError}</span>
            {active && tunnel ? (
              <button
                type="button"
                className="shrink-0 font-semibold underline disabled:text-rose-300"
                disabled={!canMutate}
                onClick={() => void state.stopTunnel(tunnel.id)}
              >
                {t('dock.tunnel.retryStop')}
              </button>
            ) : portDraft.trim() ? (
              <button
                type="button"
                className="shrink-0 font-semibold underline disabled:text-rose-300"
                disabled={!canMutate}
                onClick={() => void createTunnel()}
              >
                {t('dock.tunnel.recreate')}
              </button>
            ) : null}
          </div>
        ) : null}

        {available && state.mutationPending ? (
          <p className="mb-4 text-[11px] text-ink-muted-500" role="status" aria-live="polite" data-testid="tunnel-mutation-pending">
            {state.mutationPending === 'create'
              ? t(realBackend ? 'dock.tunnel.creating' : 'dock.tunnel.creatingMock')
              : t(realBackend ? 'dock.tunnel.stopping' : 'dock.tunnel.stoppingMock')}
          </p>
        ) : null}

        {available && state.loading && !state.snapshot ? (
          <div className="flex min-h-40 items-center justify-center text-[12px] text-ink-muted-500" role="status">
            {t('dock.tunnel.loading')}
          </div>
        ) : null}

        {available && state.snapshot && tunnel ? (
          <section className="min-w-0" aria-label={t('dock.tunnel.statusAria')}>
            <div className="flex min-w-0 items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase text-ink-muted-400">{t('dock.tunnel.current')}</p>
                <h3 className="mt-1 break-all font-mono text-[12px] font-semibold text-ink-800">{tunnel.id}</h3>
              </div>
              <TunnelStatusBadge status={tunnel.status} t={t} />
            </div>

            <dl className="mt-4 grid min-w-0 grid-cols-2 gap-x-4 gap-y-3 text-[11px]">
              <div className="min-w-0">
                <dt className="text-ink-muted-400">{t('dock.tunnel.localPort')}</dt>
                <dd className="mt-1 font-mono text-ink-700">{tunnel.localPort}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-ink-muted-400">{t('dock.tunnel.status')}</dt>
                <dd className="mt-1 text-ink-700">{localizedTunnelStatus(tunnel.status, t)}</dd>
              </div>
              <div className="col-span-2 min-w-0">
                <dt className="text-ink-muted-400">{t('dock.tunnel.createdAt')}</dt>
                <dd className="mt-1 break-all text-ink-700">{formatI18nDateTime(tunnel.createdAt, locale)}</dd>
              </div>
              <div className="col-span-2 min-w-0">
                <dt className="text-ink-muted-400">{t('dock.tunnel.updatedAt')}</dt>
                <dd className="mt-1 break-all text-ink-700">{formatI18nDateTime(tunnel.updatedAt, locale)}</dd>
              </div>
              {tunnel.stoppedAt ? (
                <div className="col-span-2 min-w-0">
                  <dt className="text-ink-muted-400">{t('dock.tunnel.stoppedAt')}</dt>
                  <dd className="mt-1 break-all text-ink-700">{formatI18nDateTime(tunnel.stoppedAt, locale)}</dd>
                </div>
              ) : null}
            </dl>

            {tunnel.publicUrl ? (
              <div className="mt-4 min-w-0 border-t border-line-100 pt-4">
                <p className="text-[10px] font-semibold text-ink-muted-500">{t(realBackend ? 'dock.tunnel.publicUrl' : 'dock.tunnel.mockPublicUrl')}</p>
                <code className="mt-2 block min-w-0 break-all rounded-[7px] bg-surface-raised px-2.5 py-2 text-[11px] text-ink-700" aria-label={t('dock.tunnel.urlAria')}>
                  {tunnel.publicUrl}
                </code>
                <p className="mt-2 text-[10px] leading-4 text-ink-muted-400">{t('dock.tunnel.urlNote')}</p>
              </div>
            ) : null}

            {tunnel.failureMessage ? (
              <div className="mt-4 min-w-0 border-t border-line-100 pt-4">
                <p className="text-[10px] font-semibold text-rose-600">{t('dock.tunnel.failure')}</p>
                <p className="mt-2 break-words text-[11px] leading-5 text-rose-700">{tunnel.failureMessage}</p>
              </div>
            ) : null}

            {active ? (
              <div className="mt-5 flex justify-end border-t border-line-100 pt-4">
                <button
                  type="button"
                  className="icon-button text-rose-600"
                  aria-label={t('dock.tunnel.stop')}
                  title={t('dock.tunnel.stop')}
                  disabled={!canMutate}
                  onClick={() => void state.stopTunnel(tunnel.id)}
                >
                  {state.mutationPending === 'stop'
                    ? <LoaderCircle size={17} className="animate-spin" />
                    : <CircleStop size={17} />}
                </button>
              </div>
            ) : null}
          </section>
        ) : null}

        {available && state.snapshot && !active ? (
          <form
            className={tunnel ? 'mt-5 border-t border-line-100 pt-4' : ''}
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void createTunnel();
            }}
          >
            {!tunnel ? (
              <div className="mb-5 flex min-h-28 flex-col items-center justify-center gap-2 text-center text-ink-muted-500">
                <RadioTower size={24} className="text-ink-faint" />
                <p className="text-[12px]">{t(realBackend ? 'dock.tunnel.empty' : 'dock.tunnel.emptyMock')}</p>
              </div>
            ) : null}
            <div className="flex min-w-0 items-end gap-2">
              <label className="min-w-0 flex-1 text-[10px] text-ink-muted-500">
                {t('dock.tunnel.localPort')}
                <input
                  type="number"
                  inputMode="numeric"
                  min={TUNNEL_PORT_MIN}
                  max={TUNNEL_PORT_MAX}
                  step={1}
                  value={portDraft}
                  disabled={!canMutate}
                  onChange={(event) => {
                    setPortDraft(event.target.value);
                    setPortError(null);
                  }}
                  className="mt-1 h-9 w-full min-w-0 rounded-[6px] border border-line-200 bg-surface px-2 font-mono text-[11px] text-ink-800 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100 disabled:bg-surface-base disabled:text-ink-muted-400"
                  placeholder={`${TUNNEL_PORT_MIN}-${TUNNEL_PORT_MAX}`}
                />
              </label>
              <button
                type="submit"
                className="icon-button h-9 w-9 shrink-0"
                aria-label={t('dock.tunnel.create')}
                title={t('dock.tunnel.create')}
                disabled={!canMutate}
              >
                {state.mutationPending === 'create'
                  ? <LoaderCircle size={15} className="animate-spin" />
                  : <Play size={15} />}
              </button>
            </div>
            {portError ? <p className="mt-2 break-words text-[11px] text-rose-600" role="alert">{portError}</p> : null}
          </form>
        ) : null}
      </div>
    </div>
  );
}

function TunnelStatusBadge({ status, t }: { status: TunnelStatus; t: Translate }) {
  const tone = {
    active: 'bg-emerald-50 text-emerald-700',
    stopped: 'bg-surface-raised text-ink-muted-600',
    failed: 'bg-rose-50 text-rose-700',
  }[status];
  return (
    <span className={`shrink-0 rounded-full px-2 py-1 text-[9px] font-semibold ${tone}`}>
      {localizedTunnelStatus(status, t)}
    </span>
  );
}

function localizedTunnelStatus(status: TunnelStatus, t: Translate): string {
  return t(status === 'active' ? 'dock.status.running' : `dock.status.${status}`);
}
