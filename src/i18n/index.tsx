import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { MESSAGE_MODULES } from './messages';

export type Locale = 'zh-CN' | 'en-US';

const MESSAGES: Record<Locale, Record<string, string>> = {
  'zh-CN': Object.assign({}, ...MESSAGE_MODULES.map((module) => module['zh-CN'])),
  'en-US': Object.assign({}, ...MESSAGE_MODULES.map((module) => module['en-US'])),
};

export type TranslateParams = Record<string, string | number>;

/** 将 `{name}` 占位符替换为参数值；未提供的占位符原样保留。 */
function formatMessage(template: string, params?: TranslateParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (
    name in params ? String(params[name]) : match
  ));
}

export type Translate = (key: string, params?: TranslateParams) => string;

/** Format a timestamp with the active locale while keeping invalid values stable. */
export function formatI18nDateTime(value: string | number | Date | null | undefined, locale: Locale): string {
  if (value === null || value === undefined) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export interface I18nContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: Translate;
}

/**
 * 将操作系统语言解析为受支持的 Locale：`zh*` → `zh-CN`，其余（含无法读取）→ `en-US`。
 * 用于 `'system'` 语言偏好与 Provider 的初始默认值（首次打开、尚未加载持久化设置时）。
 */
export function resolveSystemLocale(): Locale {
  const language = typeof navigator !== 'undefined' ? navigator.language : '';
  return language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US';
}

/** 无 Provider 时（如独立组件测试）回退 zh-CN。 */
const defaultT: Translate = (key, params) => formatMessage(MESSAGES['zh-CN'][key] ?? key, params);
const I18nContext = createContext<I18nContextValue>({
  locale: 'zh-CN',
  setLocale: () => undefined,
  t: defaultT,
});

export function I18nProvider({
  children,
  initialLocale = resolveSystemLocale(),
}: {
  children: ReactNode;
  initialLocale?: Locale;
}) {
  const [locale, setLocale] = useState<Locale>(initialLocale);
  const t = useCallback<Translate>(
    (key, params) => formatMessage(MESSAGES[locale][key] ?? key, params),
    [locale],
  );
  const value = useMemo(
    () => ({ locale, setLocale, t }),
    [locale, t],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
