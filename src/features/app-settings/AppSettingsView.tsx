import type { LucideIcon } from 'lucide-react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Download,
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
  APP_THEME_PRESENTATIONS,
  appUpdateStatusDescription,
  appUpdateStatusLabel,
  type AppTheme,
} from '../../domain/appSettings';
import type { AppSettingsState } from '../../shared/appSettingsState';

export function AppSettingsView({ state }: { state: AppSettingsState }) {
  const settings = state.settingsSnapshot;
  const update = state.updateSnapshot;
  const busy = state.settingsMutationPending || state.settingsLoading;
  const updateBusy = state.updateLoading || state.updatePendingAction !== null;
  const persistedSettings = settings?.capabilities.persistence === 'config';
  const persistedUpdate = update?.capabilities.adapter === 'tauri';

  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-slate-50"
      role="region"
      aria-label="应用设置"
      data-testid="app-settings-view"
      data-app-settings-version="s02"
    >
      <header className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Settings2 size={16} className="text-sky-600" />
            应用设置
          </div>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {persistedUpdate
              ? '主题、语言、通用偏好、版本信息与确定性更新状态'
              : '主题、语言、通用偏好、版本信息与确定性 Mock 更新'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {settings ? (
            <span className="rounded-md bg-slate-100 px-2 py-1 text-[10px] font-medium text-slate-500">
              revision {settings.revision}
            </span>
          ) : null}
          <button
            type="button"
            className="settings-secondary-button"
            onClick={() => void state.refreshSettings()}
            disabled={state.settingsLoading || busy}
            aria-label="刷新应用设置"
          >
            <RefreshCw size={13} className={state.settingsLoading ? 'animate-spin' : ''} />
            刷新
          </button>
        </div>
      </header>

      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden p-4">
        {state.settingsLoading && !settings ? (
          <StatusRow icon={LoaderCircle} iconClass="animate-spin text-sky-600">
            正在读取应用设置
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
            <section className="min-w-0 border border-slate-200 bg-white p-4" aria-labelledby="app-theme-heading">
              <SectionHeading
                id="app-theme-heading"
                icon={Monitor}
                title="外观"
                description={'当前生效：' + (settings.effectiveTheme === 'dark' ? '深色' : '浅色')}
              />
              <div
                className="mt-3 grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3"
                role="radiogroup"
                aria-label="应用主题"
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
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
                      ].join(' ')}
                      disabled={busy}
                      onClick={() => void state.setTheme(option.value)}
                    >
                      <span className="flex items-center gap-2 text-[11px] font-semibold">
                        <Icon size={14} />
                        {option.label}
                      </span>
                      <span className="mt-1 block break-words text-[10px] leading-4 text-slate-500">
                        {option.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="min-w-0 border border-slate-200 bg-white p-4" aria-labelledby="app-language-heading">
              <SectionHeading
                id="app-language-heading"
                icon={Languages}
                title="界面语言"
                description={persistedSettings
                  ? '偏好已保存到应用配置；完整产品翻译不属于 S01。'
                  : 'session-only 偏好；完整产品翻译不属于 S01。'}
              />
              <label className="mt-3 block text-[11px] font-semibold text-slate-600">
                语言
                <select
                  className="settings-input mt-1.5"
                  value={settings.language}
                  onChange={(event) => void state.setLanguage(event.target.value as typeof settings.language)}
                  disabled={busy}
                >
                  {APP_LANGUAGE_PRESENTATIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>
              <p className="mt-2 text-[10px] leading-4 text-slate-500">
                {persistedSettings
                  ? '该选择已保存到应用配置数据库，不读取或修改系统区域设置。'
                  : '该选择由 typed Mock store 保存至当前会话，不读取或修改系统区域设置。'}
              </p>
            </section>

            <section className="min-w-0 border border-slate-200 bg-white p-4" aria-labelledby="app-general-heading">
              <SectionHeading
                id="app-general-heading"
                icon={Bell}
                title="通用"
                description={persistedSettings
                  ? '这些开关已保存为应用偏好，不调用宿主平台能力。'
                  : '这些开关只模拟设置状态，不调用宿主平台能力。'}
              />
              <div className="mt-3 divide-y divide-slate-100">
                {APP_GENERAL_PRESENTATIONS.map((option) => (
                  <label
                    key={option.key}
                    className="flex min-w-0 cursor-pointer items-start gap-3 py-2.5 first:pt-0 last:pb-0"
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-sky-600 focus:ring-sky-300"
                      checked={settings.general[option.key]}
                      disabled={busy}
                      onChange={(event) => {
                        void state.setGeneralPreference(option.key, event.target.checked);
                      }}
                    />
                    <span className="min-w-0">
                      <span className="block text-[11px] font-semibold text-slate-700">{option.label}</span>
                      <span className="mt-0.5 block break-words text-[10px] leading-4 text-slate-500">
                        {option.description}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </section>

            <section className="min-w-0 border border-slate-200 bg-white p-4" aria-labelledby="app-about-heading">
              <SectionHeading
                id="app-about-heading"
                icon={Info}
                title="关于 NonaCode"
                description={persistedSettings ? '应用与版本信息' : '只读的 Mock 构建与版本信息'}
              />
              <dl className="mt-3 grid min-w-0 grid-cols-[92px_minmax(0,1fr)] gap-x-3 gap-y-2 text-[11px]">
                <Metadata label="产品" value={settings.about.productName} />
                <Metadata label="版本" value={settings.about.version} mono />
                <Metadata label="通道" value={settings.about.channel} />
                <Metadata label="构建" value={settings.about.build} mono />
                <Metadata label="许可" value={settings.about.license} />
              </dl>
              <p className="mt-3 break-words border-t border-slate-100 pt-3 text-[10px] leading-4 text-slate-500">
                {settings.about.boundary}
              </p>
            </section>

            <section
              className="min-w-0 border border-slate-200 bg-white p-4 xl:col-span-2"
              aria-labelledby="app-update-heading"
            >
              <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
                <SectionHeading
                  id="app-update-heading"
                  icon={Download}
                  title="应用更新"
                  description={persistedUpdate
                    ? '检查与下载为 config DB 中的确定性流程；不会联网、安装或重启。'
                    : '检查与下载均为确定性 Mock；不会联网、安装或重启。'}
                />
                <button
                  type="button"
                  className="settings-secondary-button"
                  aria-label="刷新更新状态"
                  disabled={updateBusy}
                  onClick={() => void state.refreshUpdate()}
                >
                  <RefreshCw size={13} className={state.updateLoading ? 'animate-spin' : ''} />
                  刷新状态
                </button>
              </div>

              {state.updateLoading && !update ? (
                <div className="mt-3">
                  <StatusRow icon={LoaderCircle} iconClass="animate-spin text-sky-600">
                    正在读取更新状态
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
                      {appUpdateStatusLabel(update.status, update.capabilities.adapter)}
                    </span>
                    <span className="break-all text-[10px] text-slate-500">
                      当前 {update.currentVersion} · 最新 {update.latestVersion} · revision {update.revision}
                    </span>
                  </div>
                  <p className="mt-2 break-words text-[11px] leading-5 text-slate-600">
                    {appUpdateStatusDescription(update.status, update.capabilities.adapter)}
                  </p>

                  {update.release ? (
                    <div className="mt-3 min-w-0 border-t border-slate-100 pt-3">
                      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                        <span className="break-words text-[12px] font-semibold text-slate-800">
                          {update.release.name}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">
                          v{update.release.version}
                        </span>
                      </div>
                      <p className="mt-1 break-words text-[10px] leading-4 text-slate-500">
                        {update.release.notes}
                      </p>
                      <p className="mt-1 break-all font-mono text-[10px] text-slate-400">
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
                      检查更新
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
                        {persistedUpdate ? '下载更新' : '下载 Mock 更新'}
                      </button>
                    ) : null}
                    {update.checkedAt ? (
                      <span className="break-all text-[10px] text-slate-400">
                        上次检查 {update.checkedAt}
                      </span>
                    ) : null}
                    {update.downloadedAt ? (
                      <span className="break-all text-[10px] text-slate-400">
                        下载完成 {update.downloadedAt}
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
                      重试
                    </button>
                  ) : null}
                </div>
              ) : null}
            </section>
          </div>
        ) : null}

        {!settings && (state.updateLoading || state.updateError || update) ? (
          <section className="mt-3 min-w-0 border border-slate-200 bg-white p-4" aria-label="应用更新">
            <SectionHeading
              id="app-update-fallback-heading"
              icon={Download}
              title="应用更新"
              description={persistedUpdate
                ? '更新状态独立于应用设置读取；状态已持久化到应用配置。'
                : '更新状态独立于应用设置读取；所有操作仍为 session-only Mock。'}
            />
            {state.updateLoading && !update ? (
              <div className="mt-3">
                <StatusRow icon={LoaderCircle} iconClass="animate-spin text-sky-600">
                  正在读取更新状态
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
                  {appUpdateStatusLabel(update.status, update.capabilities.adapter)}
                </span>
                <span className="break-all text-[10px] text-slate-500">
                  当前 {update.currentVersion} · 最新 {update.latestVersion} · revision {update.revision}
                </span>
                <button
                  type="button"
                  className="settings-secondary-button"
                  disabled={updateBusy}
                  onClick={() => void state.checkForUpdates()}
                >
                  <RefreshCw size={13} />
                  检查更新
                </button>
                {update.status === 'available' ? (
                  <button
                    type="button"
                    className="settings-primary-button"
                    disabled={updateBusy}
                    onClick={() => void state.downloadUpdate()}
                  >
                    <Download size={13} />
                    {persistedUpdate ? '下载更新' : '下载 Mock 更新'}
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
                重试变更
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
              aria-label="关闭应用设置反馈"
              title="关闭"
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
      <h2 id={id} className="flex items-center gap-2 text-[12px] font-semibold text-slate-800">
        <Icon size={14} className="shrink-0 text-sky-600" />
        {title}
      </h2>
      <p className="mt-1 break-words text-[10px] leading-4 text-slate-500">{description}</p>
    </div>
  );
}

function Metadata({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <>
      <dt className="text-slate-400">{label}</dt>
      <dd className={['min-w-0 break-all text-slate-700', mono ? 'font-mono' : ''].join(' ')}>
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
    <div className="flex min-w-0 items-center gap-2 border border-slate-200 bg-white px-3 py-3 text-[11px] text-slate-600" role="status">
      <Icon size={15} className={['shrink-0', iconClass ?? 'text-slate-500'].join(' ')} />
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
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 border border-rose-200 bg-rose-50 px-3 py-2" role="alert">
      <AlertTriangle size={14} className="shrink-0 text-rose-500" />
      <span className="min-w-0 flex-1 break-words text-[11px] text-rose-700">
        {message}{retained ? '（保留上次结果）' : ''}
      </span>
      <button type="button" className="settings-mini-button" onClick={onRetry} disabled={disabled}>
        <RotateCcw size={12} />
        重试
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

function updateStatusClass(status: 'available' | 'up-to-date' | 'ready'): string {
  const tone = status === 'ready'
    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
    : status === 'up-to-date'
      ? 'border-slate-200 bg-slate-50 text-slate-600'
      : 'border-sky-200 bg-sky-50 text-sky-700';
  return ['inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[10px] font-semibold', tone].join(' ');
}
