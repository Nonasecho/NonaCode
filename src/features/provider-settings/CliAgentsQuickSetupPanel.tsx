import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitFork,
  Loader2,
  RefreshCw,
  Terminal,
  TriangleAlert,
} from 'lucide-react';
import type { ProviderModelSettingsService } from '../../contracts/ProviderModelSettingsService';
import {
  applyCliAgentSetup,
  CLI_AGENT_CARDS,
  extractCollabFromBaseUrl,
  extractCustomBinFromBaseUrl,
  type CliAgentCardSpec,
} from '../../domain/cliHarnessSettings';
import type {
  CliAgentDetection,
  ProviderModelSettingsSnapshot,
} from '../../domain/providerModelSettings';
import { useI18n } from '../../i18n';

export interface CliAgentsQuickSetupPanelProps {
  service: ProviderModelSettingsService;
  snapshot: ProviderModelSettingsSnapshot | null;
  onSettingsChanged: () => Promise<boolean>;
}

export function CliAgentsQuickSetupPanel({
  service,
  snapshot,
  onSettingsChanged,
}: CliAgentsQuickSetupPanelProps) {
  const { t } = useI18n();
  const [detections, setDetections] = useState<CliAgentDetection[]>([]);
  const [detecting, setDetecting] = useState(false);
  const [busyCliId, setBusyCliId] = useState<string | null>(null);
  const [binDrafts, setBinDrafts] = useState<Record<string, string>>({});
  const [expandedBins, setExpandedBins] = useState<Record<string, boolean>>({});
  const [claudeCollabEnabled, setClaudeCollabEnabled] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const runDetection = useCallback(async () => {
    if (!service.detectCliAgents) return;
    setDetecting(true);
    try {
      const list = await service.detectCliAgents();
      setDetections(list);
    } catch {
      // Non-fatal: manual binary path entry still works even if detection fails.
    } finally {
      setDetecting(false);
    }
  }, [service]);

  useEffect(() => {
    void runDetection();
  }, [runDetection]);

  useEffect(() => {
    if (!snapshot) return;
    setBinDrafts((prev) => {
      const next = { ...prev };
      for (const spec of CLI_AGENT_CARDS) {
        const existingProvider = snapshot.providers.find(
          (p) => p.id === spec.providerId || p.models.some((m) => m.protocol === spec.protocol),
        );
        if (next[spec.cliId] === undefined) {
          next[spec.cliId] = extractCustomBinFromBaseUrl(existingProvider?.baseUrl);
        }
        if (spec.cliId === 'claude') {
          setClaudeCollabEnabled(extractCollabFromBaseUrl(existingProvider?.baseUrl));
        }
      }
      return next;
    });
  }, [snapshot]);

  const handleEnableOrSetDefault = async (
    spec: CliAgentCardSpec,
    makeDefault: boolean,
    nextCollab?: boolean,
  ) => {
    setBusyCliId(spec.cliId);
    setActionError(null);
    try {
      const customBin = binDrafts[spec.cliId] ?? '';
      const collab = spec.cliId === 'claude' ? (nextCollab ?? claudeCollabEnabled) : false;
      await applyCliAgentSetup(service, spec, customBin, makeDefault, collab);
      if (spec.cliId === 'claude' && nextCollab !== undefined) {
        setClaudeCollabEnabled(nextCollab);
      }
      await onSettingsChanged();
      await runDetection();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'CLI setup failed');
    } finally {
      setBusyCliId(null);
    }
  };

  return (
    <section className="bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-[14px] font-semibold text-ink-900">
            {t('settings.v4.cliTitle')}
          </h3>
          <p className="mt-1 max-w-xl text-[12px] leading-5 text-ink-muted-500">
            {t('settings.v4.cliSubtitle')}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void runDetection()}
          disabled={detecting}
          className="inline-flex h-7 items-center gap-1.5 rounded-[7px] border border-line-200 bg-surface-base px-2.5 text-[11.5px] font-medium text-ink-700 transition hover:border-line-300 hover:text-ink-900 disabled:opacity-50"
        >
          <RefreshCw size={12} className={detecting ? 'animate-spin' : ''} />
          <span>{detecting ? t('settings.v4.cliDetecting') : t('settings.v4.cliRedetect')}</span>
        </button>
      </div>

      {actionError ? (
        <div className="mt-3 rounded-[7px] border border-rose-200 bg-rose-50 px-3 py-2 text-[11.5px] text-rose-700">
          {actionError}
        </div>
      ) : null}

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {CLI_AGENT_CARDS.map((spec) => {
          const detected = detections.find((d) => d.id === spec.cliId);
          const provider = snapshot?.providers.find(
            (p) => p.id === spec.providerId || p.models.some((m) => m.protocol === spec.protocol),
          );
          const model = provider?.models.find((m) => m.protocol === spec.protocol && m.enabled);
          const isDefault = Boolean(model && snapshot?.defaultModelId === model.id);
          const isBusy = busyCliId === spec.cliId;
          const draftValue = binDrafts[spec.cliId] ?? '';
          const binExpanded = Boolean(expandedBins[spec.cliId] || draftValue.trim().length > 0);

          return (
            <div
              key={spec.cliId}
              className={[
                'flex flex-col justify-between rounded-[11px] border p-3.5 transition',
                isDefault
                  ? 'border-sky-300 bg-sky-50/30'
                  : 'border-line-200 bg-surface-base/60',
              ].join(' ')}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] border border-line-200 bg-surface text-sky-600">
                      <Terminal size={14} />
                    </div>
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="whitespace-nowrap text-[13px] font-semibold text-ink-900">
                        {spec.displayName}
                      </span>
                      <code className="shrink-0 rounded bg-surface-raised px-1.5 py-px font-mono text-[10.5px] text-ink-muted-500">
                        {spec.cliId}
                      </code>
                    </div>
                  </div>

                  {detected?.installed ? (
                    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700">
                      <CheckCircle2 size={11} />
                      <span>{t('settings.v4.cliDetected')}</span>
                    </span>
                  ) : (
                    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-medium text-amber-700">
                      <TriangleAlert size={11} />
                      <span>{t('settings.v4.cliMissing')}</span>
                    </span>
                  )}
                </div>

                <p className="mt-2 truncate font-mono text-[11px] text-ink-muted-500" title={detected?.executablePath ?? spec.description}>
                  {detected?.executablePath
                    ? `${detected.executablePath}${detected.version ? ` · ${detected.version}` : ''}`
                    : spec.description}
                </p>

                <div className="mt-2.5">
                  <button
                    type="button"
                    onClick={() => setExpandedBins((prev) => ({ ...prev, [spec.cliId]: !binExpanded }))}
                    aria-expanded={binExpanded}
                    className="inline-flex items-center gap-1 text-[10.5px] font-medium text-ink-muted-500 transition hover:text-ink-900"
                  >
                    {binExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                    <span>{t('components.v4.cliCustomPathToggle')}</span>
                  </button>
                  {binExpanded ? (
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <input
                        type="text"
                        value={draftValue}
                        onChange={(event) =>
                          setBinDrafts((prev) => ({ ...prev, [spec.cliId]: event.target.value }))}
                        placeholder={t('settings.v4.cliBinPlaceholder')}
                        aria-label={t('settings.v4.cliBinLabel')}
                        className="h-7 min-w-0 flex-1 rounded-[6px] border border-line-200 bg-surface px-2 font-mono text-[11px] text-ink-800 outline-none focus:border-sky-400"
                      />
                      {model ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleEnableOrSetDefault(spec, isDefault)}
                          className="h-7 shrink-0 rounded-[6px] border border-line-200 bg-surface px-2.5 text-[11px] font-medium text-ink-700 transition hover:border-line-300 hover:text-ink-900 disabled:opacity-50"
                        >
                          {t('settings.v4.cliSaveBin')}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-line-100 pt-2.5">
                {isDefault ? (
                  <span className="text-[11px] font-semibold text-sky-700">
                    ✓ {t('settings.v4.cliEnabledDefault')}
                  </span>
                ) : model ? (
                  <span className="text-[11px] font-medium text-emerald-700">
                    ● {t('settings.v4.cliEnabled')}
                  </span>
                ) : (
                  <span className="text-[11px] text-ink-muted-400">
                    {spec.protocol}
                  </span>
                )}

                <div className="flex items-center gap-1.5">
                  {!model ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleEnableOrSetDefault(spec, true)}
                      className="nona-sky-btn inline-flex h-7 items-center gap-1.5 rounded-[7px] px-3 text-[11.5px] font-semibold disabled:opacity-50"
                    >
                      {isBusy ? <Loader2 size={12} className="animate-spin" /> : null}
                      <span>{t('settings.v4.cliEnableBtn')}</span>
                    </button>
                  ) : !isDefault ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleEnableOrSetDefault(spec, true)}
                      className="inline-flex h-7 items-center gap-1.5 rounded-[7px] border border-line-200 bg-surface px-2.5 text-[11.5px] font-medium text-ink-800 transition hover:border-sky-300 hover:text-sky-700 disabled:opacity-50"
                    >
                      {isBusy ? <Loader2 size={12} className="animate-spin" /> : null}
                      <span>{t('settings.v4.cliSetDefaultBtn')}</span>
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-3 flex items-center justify-between gap-3 rounded-[10px] border border-line-200 bg-surface-base/60 px-3.5 py-2.5">
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] border border-line-200 bg-surface text-sky-600">
            <GitFork size={12.5} />
          </div>
          <div className="min-w-0">
            <div className="text-[12px] font-semibold text-ink-900">
              {t('settings.v4.collabToggleLabel')}
            </div>
            <p className="mt-0.5 text-[11px] leading-4 text-ink-muted-500">
              {t('settings.v4.collabToggleDesc')}
            </p>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={claudeCollabEnabled}
          aria-label={t('settings.v4.collabToggleLabel')}
          disabled={busyCliId === 'claude'}
          onClick={() => {
            const claudeSpec = CLI_AGENT_CARDS[0];
            const claudeProvider = snapshot?.providers.find(
              (p) => p.id === claudeSpec.providerId || p.models.some((m) => m.protocol === claudeSpec.protocol),
            );
            const claudeModel = claudeProvider?.models.find(
              (m) => m.protocol === claudeSpec.protocol && m.enabled,
            );
            const isClaudeDefault = Boolean(claudeModel && snapshot?.defaultModelId === claudeModel.id);
            void handleEnableOrSetDefault(claudeSpec, isClaudeDefault || !claudeModel, !claudeCollabEnabled);
          }}
          className={[
            'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition disabled:opacity-50',
            claudeCollabEnabled
              ? 'border-sky-600 bg-sky-600'
              : 'border-line-300 bg-surface-raised',
          ].join(' ')}
        >
          <span
            className={[
              'inline-block h-3.5 w-3.5 rounded-full bg-surface shadow transition-transform',
              claudeCollabEnabled ? 'translate-x-4' : 'translate-x-0.5',
            ].join(' ')}
          />
        </button>
      </div>
    </section>
  );
}
