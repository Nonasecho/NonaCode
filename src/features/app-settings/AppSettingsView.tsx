import { useEffect, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Download,
  Globe,
  Info,
  Languages,
  LoaderCircle,
  Monitor,
  Moon,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';

import {
  APP_GENERAL_PRESENTATIONS,
  APP_LANGUAGE_PRESENTATIONS,
  APP_NETWORK_PROXY_MODE_PRESENTATIONS,
  APP_THEME_PRESENTATIONS,
  appSettingsMutationValidationError,
  createAppNetworkMutation,
  isCustomNetworkProxyMode,
  type AppNetworkProxyMode,
  type AppSettingsSnapshot,
  type AppTheme,
} from '../../domain/appSettings';
import type { AppSettingsState } from '../../shared/appSettingsState';
import { useI18n } from '../../i18n';

export function AppSettingsView({ state }: { state: AppSettingsState }) {
  const { t } = useI18n();
  const settings = state.settingsSnapshot;
  const update = state.updateSnapshot;
  const busy = state.settingsMutationPending || state.settingsLoading;
  const updateBusy = state.updateLoading || state.updatePendingAction !== null;
  const persistedSettings = settings?.capabilities.persistence === 'config';
  const persistedUpdate = update?.capabilities.adapter === 'tauri';

  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-base"
      role="region"
      aria-label={t('appSettings.aria')}
      data-testid="app-settings-view"
      data-app-settings-version="s02"
    >
      <header className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line-200 bg-surface px-5 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-semibold text-ink-900">
            <Settings2 size={16} className="text-sky-600" />
            {t('appSettings.title')}
          </div>
          <p className="mt-0.5 text-[11px] text-ink-muted-500">
            {persistedUpdate
              ? t('appSettings.description.persisted')
              : t('appSettings.description.mock')}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {settings ? (
            <span className="rounded-md bg-surface-raised px-2 py-1 text-[10px] font-medium text-ink-muted-500">
              {t('appSettings.revision', { revision: settings.revision })}
            </span>
          ) : null}
          <button
            type="button"
            className="settings-secondary-button"
            onClick={() => void state.refreshSettings()}
            disabled={state.settingsLoading || busy}
            aria-label={t('appSettings.refreshAria')}
          >
            <RefreshCw size={13} className={state.settingsLoading ? 'animate-spin' : ''} />
            {t('appSettings.refresh')}
          </button>
        </div>
      </header>

      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden p-4">
        {state.settingsLoading && !settings ? (
          <StatusRow icon={LoaderCircle} iconClass="animate-spin text-sky-600">
            {t('appSettings.loading')}
          </StatusRow>
        ) : null}

        {state.settingsError ? (
          <ErrorNotice
            message={state.settingsError}
            retained={state.showingRetainedSettings}
            disabled={busy}
            onRetry={() => void state.refreshSettings()}
          />
        ) : null}

        {settings ? (
          <div className="grid min-w-0 grid-cols-1 gap-3 xl:grid-cols-2">
            <section className="min-w-0 border border-line-200 bg-surface p-4" aria-labelledby="app-theme-heading">
              <SectionHeading
                id="app-theme-heading"
                icon={Monitor}
                title={t('appSettings.theme.section')}
                description={t('appSettings.theme.effective', {
                  theme: t(settings.effectiveTheme === 'dark' ? 'appSettings.theme.dark' : 'appSettings.theme.light'),
                })}
              />
              <div
                className="mt-3 grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3"
                role="radiogroup"
                aria-label={t('appSettings.theme.aria')}
              >
                {APP_THEME_PRESENTATIONS.map((option) => {
                  const Icon = themeIcon(option.value);
                  const selected = settings.theme === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={[
                        'min-w-0 border px-3 py-2 text-left transition',
                        selected
                          ? 'border-sky-400 bg-sky-50 text-sky-900'
                          : 'border-line-200 bg-surface text-ink-muted-600 hover:bg-surface-base',
                      ].join(' ')}
                      disabled={busy}
                      onClick={() => void state.setTheme(option.value)}
                    >
                      <span className="flex items-center gap-2 text-[11px] font-semibold">
                        <Icon size={14} />
                        {t(themeLabelKey(option.value))}
                      </span>
                      <span className="mt-1 block break-words text-[10px] leading-4 text-ink-muted-500">
                        {t(themeDescriptionKey(option.value))}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="min-w-0 border border-line-200 bg-surface p-4" aria-labelledby="app-language-heading">
              <SectionHeading
                id="app-language-heading"
                icon={Languages}
                title={t('appSettings.language.section')}
                description={persistedSettings
                  ? t('appSettings.language.persistedDescription')
                  : t('appSettings.language.mockDescription')}
              />
              <label className="mt-3 block text-[11px] font-semibold text-ink-muted-600">
                {t('appSettings.language.label')}
                <select
                  className="settings-input mt-1.5"
                  value={settings.language}
                  onChange={(event) => void state.setLanguage(event.target.value as typeof settings.language)}
                  disabled={busy}
                >
                  {APP_LANGUAGE_PRESENTATIONS.map((option) => (
                    <option key={option.value} value={option.value}>{t(languageLabelKey(option.value))}</option>
                  ))}
                </select>
              </label>
              <p className="mt-2 text-[10px] leading-4 text-ink-muted-500">
                {persistedSettings
                  ? t('appSettings.language.persistedHint')
                  : t('appSettings.language.mockHint')}
              </p>
            </section>

            <section className="min-w-0 border border-line-200 bg-surface p-4" aria-labelledby="app-general-heading">
              <SectionHeading
                id="app-general-heading"
                icon={Bell}
                title={t('appSettings.general.section')}
                description={persistedSettings
                  ? t('appSettings.general.persistedDescription')
                  : t('appSettings.general.mockDescription')}
              />
              <div className="mt-3 divide-y divide-divide-line-subtle">
                {APP_GENERAL_PRESENTATIONS.map((option) => (
                  <label
                    key={option.key}
                    className="flex min-w-0 cursor-pointer items-start gap-3 py-2.5 first:pt-0 last:pb-0"
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-line-300 text-sky-600 focus:ring-sky-300"
                      checked={settings.general[option.key]}
                      disabled={busy}
                      onChange={(event) => {
                        void state.setGeneralPreference(option.key, event.target.checked);
                      }}
                    />
                    <span className="min-w-0">
                      <span className="block text-[11px] font-semibold text-ink-700">{t(generalLabelKey(option.key))}</span>
                      <span className="mt-0.5 block break-words text-[10px] leading-4 text-ink-muted-500">
                        {t(generalDescriptionKey(option.key))}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </section>

            <section className="min-w-0 border border-line-200 bg-surface p-4" aria-labelledby="app-network-heading">
              <NetworkProxySection settings={settings} state={state} busy={busy} />
            </section>

            <section className="min-w-0 border border-line-200 bg-surface p-4" aria-labelledby="app-about-heading">
              <SectionHeading
                id="app-about-heading"
                icon={Info}
                title={t('appSettings.about.title')}
                description={persistedSettings ? t('appSettings.about.persistedDescription') : t('appSettings.about.mockDescription')}
              />
              <dl className="mt-3 grid min-w-0 grid-cols-[92px_minmax(0,1fr)] gap-x-3 gap-y-2 text-[11px]">
                <Metadata label={t('appSettings.about.product')} value={settings.about.productName} />
                <Metadata label={t('appSettings.about.version')} value={settings.about.version} mono />
                <Metadata label={t('appSettings.about.channel')} value={settings.about.channel} />
                <Metadata label={t('appSettings.about.build')} value={settings.about.build} mono />
                <Metadata label={t('appSettings.about.license')} value={settings.about.license} />
              </dl>
              <p className="mt-3 break-words border-t border-line-100 pt-3 text-[10px] leading-4 text-ink-muted-500">
                {settings.about.boundary}
              </p>
            </section>

            <section
              className="min-w-0 border border-line-200 bg-surface p-4 xl:col-span-2"
              aria-labelledby="app-update-heading"
            >
              <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
                <SectionHeading
                  id="app-update-heading"
                  icon={Download}
                  title={t('appSettings.update.title')}
                  description={persistedUpdate
                    ? t('appSettings.update.persistedDescription')
                    : t('appSettings.update.mockDescription')}
                />
                <button
                  type="button"
                  className="settings-secondary-button"
                  aria-label={t('appSettings.update.refreshAria')}
                  disabled={updateBusy}
                  onClick={() => void state.refreshUpdate()}
                >
                  <RefreshCw size={13} className={state.updateLoading ? 'animate-spin' : ''} />
                  {t('appSettings.update.refresh')}
                </button>
              </div>

              {state.updateLoading && !update ? (
                <div className="mt-3">
                  <StatusRow icon={LoaderCircle} iconClass="animate-spin text-sky-600">
                    {t('appSettings.update.loading')}
                  </StatusRow>
                </div>
              ) : null}

              {state.updateError ? (
                <div className="mt-3">
                  <ErrorNotice
                    message={state.updateError}
                    retained={state.showingRetainedUpdate}
                    disabled={updateBusy}
                    onRetry={() => void state.refreshUpdate()}
                  />
                </div>
              ) : null}

              {update ? (
                <div className="mt-3 min-w-0">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className={updateStatusClass(update.status)}>
                      {update.status === 'ready' ? <CheckCircle2 size={12} /> : <Download size={12} />}
                      {t(updateStatusLabelKey(update.status, update.capabilities.adapter))}
                    </span>
                    <span className="break-all text-[10px] text-ink-muted-500">
                      {t('appSettings.update.currentLatest', {
                        current: update.currentVersion,
                        latest: update.latestVersion,
                        revision: update.revision,
                      })}
                    </span>
                  </div>
                  <p className="mt-2 break-words text-[11px] leading-5 text-ink-muted-600">
                    {t(updateStatusDescriptionKey(update.status, update.capabilities.adapter))}
                  </p>

                  {update.release ? (
                    <div className="mt-3 min-w-0 border-t border-line-100 pt-3">
                      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                        <span className="break-words text-[12px] font-semibold text-ink-800">
                          {update.release.name}
                        </span>
                        <span className="font-mono text-[10px] text-ink-muted-500">
                          v{update.release.version}
                        </span>
                      </div>
                      <p className="mt-1 break-words text-[10px] leading-4 text-ink-muted-500">
                        {update.release.notes}
                      </p>
                      <p className="mt-1 break-all font-mono text-[10px] text-ink-muted-400">
                        {update.release.publishedAt} · {update.release.sizeLabel}
                      </p>
                    </div>
                  ) : null}

                  <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className="settings-secondary-button"
                      disabled={updateBusy}
                      onClick={() => void state.checkForUpdates()}
                    >
                      {state.updatePendingAction === 'check'
                        ? <LoaderCircle size={13} className="animate-spin" />
                        : <RefreshCw size={13} />}
                      {t('appSettings.update.check')}
                    </button>
                    {update.status === 'available' ? (
                      <button
                        type="button"
                        className="settings-primary-button"
                        disabled={updateBusy}
                        onClick={() => void state.downloadUpdate()}
                      >
                        {state.updatePendingAction === 'download'
                          ? <LoaderCircle size={13} className="animate-spin" />
                          : <Download size={13} />}
                        {persistedUpdate ? t('appSettings.update.download') : t('appSettings.update.downloadMock')}
                      </button>
                    ) : null}
                    {update.checkedAt ? (
                      <span className="break-all text-[10px] text-ink-muted-400">
                        {t('appSettings.update.lastChecked', { value: update.checkedAt })}
                      </span>
                    ) : null}
                    {update.downloadedAt ? (
                      <span className="break-all text-[10px] text-ink-muted-400">
                        {t('appSettings.update.downloadedAt', { value: update.downloadedAt })}
                      </span>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {state.updateActionError ? (
                <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2" role="alert">
                  <AlertTriangle size={14} className="shrink-0 text-rose-500" />
                  <span className="min-w-0 flex-1 break-words text-[11px] text-rose-700">
                    {state.updateActionError}
                  </span>
                  {state.updateRetryAvailable ? (
                    <button type="button" className="settings-mini-button" onClick={state.retryUpdateAction}>
                      <RotateCcw size={12} />
                      {t('appSettings.retry')}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </section>
          </div>
        ) : null}

        {!settings && (state.updateLoading || state.updateError || update) ? (
          <section className="mt-3 min-w-0 border border-line-200 bg-surface p-4" aria-label={t('appSettings.update.title')}>
            <SectionHeading
              id="app-update-fallback-heading"
              icon={Download}
              title={t('appSettings.update.title')}
              description={persistedUpdate
                ? t('appSettings.update.fallbackPersisted')
                : t('appSettings.update.fallbackMock')}
            />
            {state.updateLoading && !update ? (
              <div className="mt-3">
                <StatusRow icon={LoaderCircle} iconClass="animate-spin text-sky-600">
                  {t('appSettings.update.loading')}
                </StatusRow>
              </div>
            ) : null}
            {state.updateError ? (
              <div className="mt-3">
                <ErrorNotice
                  message={state.updateError}
                  retained={state.showingRetainedUpdate}
                  disabled={updateBusy}
                  onRetry={() => void state.refreshUpdate()}
                />
              </div>
            ) : null}
            {update ? (
              <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2">
                <span className={updateStatusClass(update.status)}>
                  {update.status === 'ready' ? <CheckCircle2 size={12} /> : <Download size={12} />}
                  {t(updateStatusLabelKey(update.status, update.capabilities.adapter))}
                </span>
                <span className="break-all text-[10px] text-ink-muted-500">
                  {t('appSettings.update.currentLatest', {
                    current: update.currentVersion,
                    latest: update.latestVersion,
                    revision: update.revision,
                  })}
                </span>
                <button
                  type="button"
                  className="settings-secondary-button"
                  disabled={updateBusy}
                  onClick={() => void state.checkForUpdates()}
                >
                  <RefreshCw size={13} />
                  {t('appSettings.update.check')}
                </button>
                {update.status === 'available' ? (
                  <button
                    type="button"
                    className="settings-primary-button"
                    disabled={updateBusy}
                    onClick={() => void state.downloadUpdate()}
                  >
                    <Download size={13} />
                    {persistedUpdate ? t('appSettings.update.download') : t('appSettings.update.downloadMock')}
                  </button>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}

        {state.settingsMutationError ? (
          <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2 border border-rose-200 bg-rose-50 px-3 py-2" role="alert">
            <AlertTriangle size={14} className="shrink-0 text-rose-500" />
            <span className="min-w-0 flex-1 break-words text-[11px] text-rose-700">
              {state.settingsMutationError}
            </span>
            {state.settingsMutationRetryAvailable ? (
              <button type="button" className="settings-mini-button" onClick={state.retrySettingsMutation}>
                <RotateCcw size={12} />
                {t('appSettings.update.retryChange')}
              </button>
            ) : null}
          </div>
        ) : null}

        {state.feedback ? (
          <div className="mt-3 flex min-w-0 items-center gap-2 border border-emerald-200 bg-emerald-50 px-3 py-2" role="status">
            <ShieldCheck size={14} className="shrink-0 text-emerald-600" />
            <span className="min-w-0 flex-1 break-words text-[11px] text-emerald-800">{state.feedback}</span>
            <button
              type="button"
              className="icon-button h-7 w-7"
              aria-label={t('appSettings.update.feedback.closeAria')}
              title={t('appSettings.update.feedback.close')}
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

/**
 * 网络代理卡片：模式单选（系统/自定义/直连）+ 代理地址（支持
 * `user:pass@host` 内嵌凭据）+ write-only 密码（留空=保持）。本地表单态
 * 从快照同步（保存成功后 revision 变化触发重置），密码永不回显。
 */
function NetworkProxySection({
  settings,
  state,
  busy,
}: {
  settings: AppSettingsSnapshot;
  state: AppSettingsState;
  busy: boolean;
}) {
  const { t } = useI18n();
  const network = settings.network;
  const persisted = settings.capabilities.persistence === 'config';
  const [mode, setMode] = useState<AppNetworkProxyMode>(network.proxyMode);
  const [url, setUrl] = useState(network.proxyUrl);
  const [password, setPassword] = useState('');
  const [clearPassword, setClearPassword] = useState(false);
  // Re-sync the local form whenever the committed snapshot changes (load,
  // save, retry) — the committed URL is always the sanitized form.
  useEffect(() => {
    setMode(network.proxyMode);
    setUrl(network.proxyUrl);
    setPassword('');
    setClearPassword(false);
  }, [settings.revision, network.proxyMode, network.proxyUrl]);

  const effectivePassword: string | null | undefined = clearPassword
    ? ''
    : password.trim().length > 0
      ? password
      : undefined;
  const custom = isCustomNetworkProxyMode(mode);
  const draft = createAppNetworkMutation(
    settings.revision,
    mode,
    custom ? url : '',
    effectivePassword,
  );
  const draftError = appSettingsMutationValidationError(draft);
  const credentialConfigured = network.proxyCredential.status === 'configured';

  return (
    <>
      <SectionHeading
        id="app-network-heading"
        icon={Globe}
        title={t('appSettings.network.section')}
        description={persisted
          ? t('appSettings.network.persistedDescription')
          : t('appSettings.network.mockDescription')}
      />
      <div
        className="mt-3 grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3"
        role="radiogroup"
        aria-label={t('appSettings.network.modeAria')}
      >
        {APP_NETWORK_PROXY_MODE_PRESENTATIONS.map((option) => {
          const selected = mode === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              className={[
                'min-w-0 border px-3 py-2 text-left transition',
                selected
                  ? 'border-sky-400 bg-sky-50 text-sky-900'
                  : 'border-line-200 bg-surface text-ink-muted-600 hover:bg-surface-base',
              ].join(' ')}
              disabled={busy}
              onClick={() => setMode(option.value)}
            >
              <span className="block text-[11px] font-semibold">
                {t(`appSettings.network.mode.${option.value}`)}
              </span>
              <span className="mt-1 block break-words text-[10px] leading-4 text-ink-muted-500">
                {t(`appSettings.network.mode.${option.value}Description`)}
              </span>
            </button>
          );
        })}
      </div>

      <label className="mt-3 block text-[11px] font-semibold text-ink-muted-600">
        {t('appSettings.network.urlLabel')}
        <input
          className="settings-input mt-1.5 font-mono"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          disabled={busy || !custom}
          placeholder={t('appSettings.network.urlPlaceholder')}
          spellCheck={false}
          autoComplete="off"
          data-testid="app-network-proxy-url"
        />
      </label>
      <p className="mt-1.5 text-[10px] leading-4 text-ink-muted-500">
        {t('appSettings.network.urlHint')}
      </p>

      <label className="mt-3 block text-[11px] font-semibold text-ink-muted-600">
        {t('appSettings.network.passwordLabel')}
        <input
          className="settings-input mt-1.5"
          type="password"
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
            if (event.target.value.length > 0) setClearPassword(false);
          }}
          disabled={busy || clearPassword}
          placeholder={clearPassword || !credentialConfigured
            ? t('appSettings.network.passwordOptionalPlaceholder')
            : t('appSettings.network.passwordKeepPlaceholder')}
          autoComplete="new-password"
          data-testid="app-network-proxy-password"
        />
      </label>

      <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2">
        <span className={[
          'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[10px] font-semibold',
          credentialConfigured
            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
            : 'border-line-200 bg-surface-base text-ink-muted-500',
        ].join(' ')}>
          <span
            className={['h-1.5 w-1.5 rounded-full', credentialConfigured ? 'bg-emerald-500' : 'bg-dot-idle'].join(' ')}
            aria-hidden
          />
          {credentialConfigured
            ? t('appSettings.network.credential.configured')
            : t('appSettings.network.credential.missing')}
        </span>
        {credentialConfigured && !clearPassword ? (
          <button
            type="button"
            className="settings-mini-button"
            disabled={busy}
            onClick={() => {
              setClearPassword(true);
              setPassword('');
            }}
          >
            {t('appSettings.network.credential.clear')}
          </button>
        ) : null}
        {clearPassword ? (
          <span className="text-[10px] text-ink-muted-500">{t('appSettings.network.credential.clearPending')}</span>
        ) : null}
        <span className="min-w-0 flex-1" />
        <button
          type="button"
          className="settings-primary-button"
          disabled={busy || draftError !== null}
          onClick={() => void state.setNetworkProxy(
            mode,
            custom ? url : '',
            effectivePassword,
          )}
          data-testid="app-network-proxy-save"
        >
          {busy ? <LoaderCircle size={13} className="animate-spin" /> : <ShieldCheck size={13} />}
          {t('appSettings.network.save')}
        </button>
      </div>
      {draftError !== null ? (
        <p className="mt-2 break-words text-[10px] leading-4 text-rose-600" role="alert">
          {draftError}
        </p>
      ) : null}
    </>
  );
}

function SectionHeading({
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

function Metadata({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <>
      <dt className="text-ink-muted-400">{label}</dt>
      <dd className={['min-w-0 break-all text-ink-700', mono ? 'font-mono' : ''].join(' ')}>
        {value}
      </dd>
    </>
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
    <div className="flex min-w-0 items-center gap-2 border border-line-200 bg-surface px-3 py-3 text-[11px] text-ink-muted-600" role="status">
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
}: {
  message: string;
  retained: boolean;
  disabled: boolean;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 border border-rose-200 bg-rose-50 px-3 py-2" role="alert">
      <AlertTriangle size={14} className="shrink-0 text-rose-500" />
      <span className="min-w-0 flex-1 break-words text-[11px] text-rose-700">
        {message}{retained ? t('appSettings.retained') : ''}
      </span>
      <button type="button" className="settings-mini-button" onClick={onRetry} disabled={disabled}>
        <RotateCcw size={12} />
        {t('appSettings.retry')}
      </button>
    </div>
  );
}

function themeIcon(theme: AppTheme): LucideIcon {
  switch (theme) {
    case 'system':
      return Monitor;
    case 'light':
      return Sun;
    case 'dark':
      return Moon;
  }
}

function themeLabelKey(theme: AppTheme): string {
  return `appSettings.theme.${theme}`;
}

function themeDescriptionKey(theme: AppTheme): string {
  return `appSettings.theme.${theme}Description`;
}

function languageLabelKey(language: 'system' | 'zh-CN' | 'en-US'): string {
  if (language === 'system') return 'appSettings.language.system';
  return language === 'zh-CN' ? 'appSettings.language.zh' : 'appSettings.language.en';
}

function generalLabelKey(key: 'restoreLastSession' | 'desktopNotifications' | 'confirmBeforeQuit'): string {
  return `appSettings.general.${key}`;
}

function generalDescriptionKey(key: 'restoreLastSession' | 'desktopNotifications' | 'confirmBeforeQuit'): string {
  return `appSettings.general.${key}Description`;
}

function updateStatusLabelKey(status: 'available' | 'up-to-date' | 'ready', adapter: 'mock-scenario' | 'tauri'): string {
  if (status === 'available') return adapter === 'tauri' ? 'appSettings.status.available' : 'appSettings.status.availableMock';
  return status === 'up-to-date' ? 'appSettings.status.upToDate' : 'appSettings.status.ready';
}

function updateStatusDescriptionKey(status: 'available' | 'up-to-date' | 'ready', adapter: 'mock-scenario' | 'tauri'): string {
  const mock = adapter !== 'tauri';
  if (status === 'available') {
    return mock ? 'appSettings.status.availableMockDescription' : 'appSettings.status.availableDescription';
  }
  if (status === 'up-to-date') {
    return mock ? 'appSettings.status.upToDateMockDescription' : 'appSettings.status.upToDateDescription';
  }
  return mock ? 'appSettings.status.readyMockDescription' : 'appSettings.status.readyDescription';
}

function updateStatusClass(status: 'available' | 'up-to-date' | 'ready'): string {
  const tone = status === 'ready'
    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
    : status === 'up-to-date'
      ? 'border-line-200 bg-surface-base text-ink-muted-600'
      : 'border-sky-200 bg-sky-50 text-sky-700';
  return ['inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[10px] font-semibold', tone].join(' ');
}
