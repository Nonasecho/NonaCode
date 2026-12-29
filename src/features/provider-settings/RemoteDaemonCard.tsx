import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Server,
  Unplug,
} from 'lucide-react';
import type { ProviderModelSettingsService } from '../../contracts/ProviderModelSettingsService';
import {
  applyRemoteDaemonConfig,
  DEFAULT_REMOTE_DAEMON_ENDPOINT,
  findActiveRemoteDaemonConfig,
  remoteDaemonConnectionConfig,
} from '../../domain/cliHarnessSettings';
import type {
  ProviderModelSettingsSnapshot,
  RemoteDaemonHealth,
} from '../../domain/providerModelSettings';
import { useI18n } from '../../i18n';

export interface RemoteDaemonCardProps {
  service: ProviderModelSettingsService;
  snapshot: ProviderModelSettingsSnapshot | null;
  onSettingsChanged: () => Promise<boolean>;
}

export function RemoteDaemonCard({
  service,
  snapshot,
  onSettingsChanged,
}: RemoteDaemonCardProps) {
  const { t } = useI18n();
  const activeRemote = snapshot ? findActiveRemoteDaemonConfig(snapshot.providers) : null;

  const [expanded, setExpanded] = useState(Boolean(activeRemote));
  const [endpointUrl, setEndpointUrl] = useState(activeRemote?.endpointUrl ?? DEFAULT_REMOTE_DAEMON_ENDPOINT);
  const [remoteWorkspace, setRemoteWorkspace] = useState(activeRemote?.remoteWorkspace ?? '');
  const [token, setToken] = useState('');
  const [probing, setProbing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [probeResult, setProbeResult] = useState<RemoteDaemonHealth | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!activeRemote) return;
    setEndpointUrl(activeRemote.endpointUrl);
    setRemoteWorkspace(activeRemote.remoteWorkspace);
  }, [activeRemote?.endpointUrl, activeRemote?.remoteWorkspace]);

  const handleProbe = async () => {
    if (!service.probeRemoteDaemon) return;
    setProbing(true);
    setErrorMessage(null);
    setProbeResult(null);
    try {
      const health = await service.probeRemoteDaemon(endpointUrl.trim(), token.trim());
      setProbeResult(health);
      if (!remoteWorkspace.trim() && health.defaultWorkspace) {
        setRemoteWorkspace(health.defaultWorkspace);
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Remote daemon probe failed');
    } finally {
      setProbing(false);
    }
  };

  const handleSaveRemote = async () => {
    const trimmedUrl = endpointUrl.trim();
    if (!trimmedUrl) return;
    setSaving(true);
    setErrorMessage(null);
    try {
      await applyRemoteDaemonConfig(
        service,
        remoteDaemonConnectionConfig(trimmedUrl, remoteWorkspace),
        token,
      );
      setToken('');
      await onSettingsChanged();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to save remote daemon config');
    } finally {
      setSaving(false);
    }
  };

  const handleDisconnect = async () => {
    setSaving(true);
    setErrorMessage(null);
    setProbeResult(null);
    try {
      await applyRemoteDaemonConfig(service, null, '');
      await onSettingsChanged();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to disconnect remote daemon');
    } finally {
      setSaving(false);
    }
  };

  const installedCliCount = probeResult?.clis.filter((c) => c.installed).length ?? 0;

  return (
    <div className="mt-3 rounded-[10px] border border-line-200 bg-surface-base/60">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left"
      >
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] border border-line-200 bg-surface text-sky-600">
            <Server size={12.5} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12px] font-semibold text-ink-900">
                {t('settings.v4.remoteTitle')}
              </span>
              {activeRemote ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-px text-[10px] font-semibold text-emerald-700">
                  <CheckCircle2 size={10} />
                  <span>{t('settings.v4.remoteStatusConnected', { endpoint: activeRemote.endpointUrl })}</span>
                </span>
              ) : (
                <span className="rounded-full border border-line-200 bg-surface px-2 py-px text-[10px] font-medium text-ink-muted-500">
                  {t('settings.v4.remoteStatusLocal')}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] leading-4 text-ink-muted-500">
              {t('settings.v4.remoteDesc')}
            </p>
          </div>
        </div>

        <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-ink-muted-500">
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </span>
      </button>

      {expanded ? (
        <div className="border-t border-line-100 px-3.5 py-3">
          <p className="rounded-[6px] border border-line-200 bg-surface px-2.5 py-1.5 font-mono text-[10.5px] text-ink-muted-600">
            {t('settings.v4.remoteCommandHint')}
          </p>

          <div className="mt-3 grid gap-2.5 md:grid-cols-3">
            <div>
              <label className="block text-[10.5px] font-medium text-ink-muted-500">
                {t('settings.v4.remoteEndpointLabel')}
              </label>
              <input
                type="text"
                value={endpointUrl}
                onChange={(e) => setEndpointUrl(e.target.value)}
                placeholder={t('settings.v4.remoteEndpointPlaceholder')}
                className="mt-1 h-7 w-full rounded-[6px] border border-line-200 bg-surface px-2 font-mono text-[11px] text-ink-800 outline-none focus:border-sky-400"
              />
            </div>

            <div>
              <label className="block text-[10.5px] font-medium text-ink-muted-500">
                {t('settings.v4.remoteWorkspaceLabel')}
              </label>
              <input
                type="text"
                value={remoteWorkspace}
                onChange={(e) => setRemoteWorkspace(e.target.value)}
                placeholder={t('settings.v4.remoteWorkspacePlaceholder')}
                className="mt-1 h-7 w-full rounded-[6px] border border-line-200 bg-surface px-2 font-mono text-[11px] text-ink-800 outline-none focus:border-sky-400"
              />
            </div>

            <div>
              <label className="block text-[10.5px] font-medium text-ink-muted-500">
                {t('settings.v4.remoteTokenLabel')}
              </label>
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={t('settings.v4.remoteTokenPlaceholder')}
                className="mt-1 h-7 w-full rounded-[6px] border border-line-200 bg-surface px-2 font-mono text-[11px] text-ink-800 outline-none focus:border-sky-400"
              />
            </div>
          </div>

          {probeResult ? (
            <div className="mt-2.5 rounded-[6px] border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-medium text-emerald-700">
              {t('settings.v4.remoteProbeSuccess', {
                hostname: probeResult.hostname,
                os: probeResult.os,
                count: String(installedCliCount),
              })}
            </div>
          ) : null}

          {errorMessage ? (
            <div className="mt-2.5 rounded-[6px] border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700">
              {errorMessage}
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
            {activeRemote ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleDisconnect()}
                className="inline-flex h-7 items-center gap-1 rounded-[7px] border border-line-200 bg-surface px-2.5 text-[11px] font-medium text-ink-700 transition hover:border-rose-300 hover:text-rose-700 disabled:opacity-50"
              >
                <Unplug size={11.5} />
                <span>{t('settings.v4.remoteDisconnectBtn')}</span>
              </button>
            ) : null}

            {service.probeRemoteDaemon ? (
              <button
                type="button"
                disabled={probing || !endpointUrl.trim()}
                onClick={() => void handleProbe()}
                className="inline-flex h-7 items-center gap-1 rounded-[7px] border border-line-200 bg-surface px-2.5 text-[11px] font-medium text-ink-800 transition hover:border-line-300 disabled:opacity-50"
              >
                {probing ? <Loader2 size={11.5} className="animate-spin" /> : null}
                <span>{probing ? t('settings.v4.remoteTesting') : t('settings.v4.remoteTestBtn')}</span>
              </button>
            ) : null}

            <button
              type="button"
              disabled={saving || !endpointUrl.trim()}
              onClick={() => void handleSaveRemote()}
              className="nona-sky-btn inline-flex h-7 items-center gap-1 rounded-[7px] px-3 text-[11px] font-semibold disabled:opacity-50"
            >
              {saving ? <Loader2 size={11.5} className="animate-spin" /> : null}
              <span>{t('settings.v4.remoteSaveBtn')}</span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
