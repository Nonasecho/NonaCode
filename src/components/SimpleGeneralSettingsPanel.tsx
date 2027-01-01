import { Languages, LoaderCircle, Monitor, Moon, Sun } from 'lucide-react';
import {
  APP_LANGUAGE_PRESENTATIONS,
  APP_THEME_PRESENTATIONS,
  type AppLanguage,
  type AppTheme,
} from '../domain/appSettings';
import { SIMPLIFIED_SHORTCUT_SPECS } from '../features/settings/v4SettingsPresentation';
import { useI18n } from '../i18n';
import type { AppSettingsState } from '../shared/appSettingsState';

export function SimpleGeneralSettingsPanel({ state }: { state: AppSettingsState }) {
  const { t } = useI18n();
  const settings = state.settingsSnapshot;
  const busy = state.settingsMutationPending || state.settingsLoading;

  if (state.settingsLoading && !settings) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-ink-muted-400" role="status">
        <LoaderCircle size={18} className="animate-spin" />
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col gap-6 p-6">
      {state.settingsError || state.settingsMutationError ? (
        <div
          role="alert"
          className="rounded-[8px] border border-rose-200 bg-rose-50 px-3.5 py-2 text-[12px] text-rose-700"
        >
          {state.settingsMutationError ?? state.settingsError}
        </div>
      ) : null}

      <section className="space-y-2.5">
        <div className="flex items-center gap-2">
          <Languages size={15} className="text-sky-600" />
          <label htmlFor="simple-settings-language" className="text-[13px] font-semibold text-ink-900">
            {t('appSettings.language.section')}
          </label>
        </div>
        <select
          id="simple-settings-language"
          value={settings?.language ?? 'system'}
          disabled={!settings || busy}
          onChange={(event) => {
            void state.setLanguage(event.target.value as AppLanguage);
          }}
          aria-label={t('appSettings.language.label')}
          className="h-9 w-full max-w-[260px] rounded-[8px] border border-line-200 bg-surface px-3 text-[12.5px] text-ink-900 outline-none transition focus:border-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {APP_LANGUAGE_PRESENTATIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {t(languageLabelKey(option.value))}
            </option>
          ))}
        </select>
      </section>

      <section className="space-y-2.5 border-t border-line-100 pt-5">
        <h3 className="text-[13px] font-semibold text-ink-900">
          {t('appSettings.theme.section')}
        </h3>
        <div
          role="radiogroup"
          aria-label={t('appSettings.theme.aria')}
          className="grid max-w-[420px] grid-cols-3 gap-2"
        >
          {APP_THEME_PRESENTATIONS.map((option) => {
            const selected = (settings?.theme ?? 'system') === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={!settings || busy}
                onClick={() => {
                  void state.setTheme(option.value);
                }}
                className={[
                  'flex h-10 items-center justify-center gap-2 rounded-[9px] border px-3 text-[12px] font-medium transition disabled:cursor-not-allowed disabled:opacity-50',
                  selected
                    ? 'nona-sky-pill-active font-semibold'
                    : 'border-line-200 bg-surface-base text-ink-700 hover:border-line-300 hover:text-ink-900',
                ].join(' ')}
              >
                {renderThemeIcon(option.value)}
                <span>{t(themeLabelKey(option.value))}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="space-y-2.5 border-t border-line-100 pt-5">
        <h3 className="text-[13px] font-semibold text-ink-900">
          {t('settings.v4.shortcutsSection')}
        </h3>
        <div className="max-w-[420px] divide-y divide-line-100 rounded-[10px] border border-line-200 bg-surface-base/60">
          {SIMPLIFIED_SHORTCUT_SPECS.map((spec) => (
            <div
              key={spec.id}
              className="flex items-center justify-between px-3.5 py-2 text-[12px]"
            >
              <span className="text-ink-700">{t(spec.actionKey)}</span>
              <kbd className="rounded border border-line-200 bg-surface px-1.5 py-0.5 font-mono text-[10.5px] text-ink-muted-600">
                {spec.keys}
              </kbd>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function languageLabelKey(value: AppLanguage): string {
  if (value === 'zh-CN') return 'appSettings.language.zh';
  if (value === 'en-US') return 'appSettings.language.en';
  return 'appSettings.language.system';
}

function themeLabelKey(value: AppTheme): string {
  if (value === 'light') return 'appSettings.theme.light';
  if (value === 'dark') return 'appSettings.theme.dark';
  return 'appSettings.theme.system';
}

function renderThemeIcon(value: AppTheme) {
  if (value === 'light') return <Sun size={14} className="shrink-0" />;
  if (value === 'dark') return <Moon size={14} className="shrink-0" />;
  return <Monitor size={14} className="shrink-0" />;
}
