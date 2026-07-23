import { AppError } from '../shared/types';

export const APP_SETTINGS_CAPABILITIES = {
  theme: 'simulated',
  language: 'simulated',
  general: 'simulated',
  about: 'simulated',
} as const;

export const APP_UPDATE_CAPABILITIES = {
  check: 'simulated',
  download: 'simulated',
} as const;

export type AppTheme = 'system' | 'light' | 'dark';
export type AppEffectiveTheme = 'light' | 'dark';
export type AppLanguage = 'zh-CN' | 'en-US';
export type AppReleaseChannel = 'stable' | 'beta' | 'dev';
export type AppUpdateStatus = 'available' | 'up-to-date' | 'ready';

export interface AppGeneralSettings {
  restoreLastSession: boolean;
  desktopNotifications: boolean;
  confirmBeforeQuit: boolean;
}

export interface AppAboutInfo {
  productName: string;
  version: string;
  channel: AppReleaseChannel;
  build: string;
  license: string;
  boundary: string;
}

export interface AppSettingsSnapshot {
  revision: number;
  capabilities: typeof APP_SETTINGS_CAPABILITIES;
  theme: AppTheme;
  effectiveTheme: AppEffectiveTheme;
  language: AppLanguage;
  general: AppGeneralSettings;
  about: AppAboutInfo;
}

export type AppSettingsMutationInput =
  | {
    action: 'set-theme';
    theme: AppTheme;
    expectedRevision: number;
  }
  | {
    action: 'set-language';
    language: AppLanguage;
    expectedRevision: number;
  }
  | {
    action: 'set-restore-last-session';
    enabled: boolean;
    expectedRevision: number;
  }
  | {
    action: 'set-desktop-notifications';
    enabled: boolean;
    expectedRevision: number;
  }
  | {
    action: 'set-confirm-before-quit';
    enabled: boolean;
    expectedRevision: number;
  };

export type RetriableAppSettingsMutationInput = AppSettingsMutationInput;

export interface AppUpdateRelease {
  version: string;
  name: string;
  notes: string;
  publishedAt: string;
  sizeLabel: string;
}

export interface AppUpdateSnapshot {
  revision: number;
  capabilities: typeof APP_UPDATE_CAPABILITIES;
  currentVersion: string;
  latestVersion: string;
  status: AppUpdateStatus;
  release: AppUpdateRelease | null;
  checkedAt: string | null;
  downloadedAt: string | null;
  progress: number;
}

export interface AppUpdateCommandInput {
  expectedRevision: number;
}

export const APP_THEME_PRESENTATIONS: ReadonlyArray<{
  value: AppTheme;
  label: string;
  description: string;
}> = [
  { value: 'system', label: '跟随系统', description: 'Mock 系统主题当前解析为浅色' },
  { value: 'light', label: '浅色', description: '适合明亮工作环境' },
  { value: 'dark', label: '深色', description: '降低夜间界面亮度' },
];

export const APP_LANGUAGE_PRESENTATIONS: ReadonlyArray<{
  value: AppLanguage;
  label: string;
}> = [
  { value: 'zh-CN', label: '简体中文' },
  { value: 'en-US', label: 'English' },
];

export const APP_GENERAL_PRESENTATIONS: ReadonlyArray<{
  key: keyof AppGeneralSettings;
  label: string;
  description: string;
}> = [
  {
    key: 'restoreLastSession',
    label: '启动时恢复上次会话',
    description: '仅记录 Mock 偏好，不会改变桌面启动行为。',
  },
  {
    key: 'desktopNotifications',
    label: '显示桌面通知',
    description: '仅记录通知偏好，不会调用系统通知 API。',
  },
  {
    key: 'confirmBeforeQuit',
    label: '退出前确认',
    description: '仅记录确认偏好，不会拦截窗口关闭。',
  },
];

export function resolveAppTheme(theme: AppTheme, systemTheme: AppEffectiveTheme = 'light'): AppEffectiveTheme {
  return theme === 'system' ? systemTheme : theme;
}

export function cloneAppSettingsSnapshot(snapshot: AppSettingsSnapshot): AppSettingsSnapshot {
  return {
    ...snapshot,
    capabilities: { ...snapshot.capabilities },
    general: { ...snapshot.general },
    about: { ...snapshot.about },
  };
}

export function cloneAppUpdateSnapshot(snapshot: AppUpdateSnapshot): AppUpdateSnapshot {
  return {
    ...snapshot,
    capabilities: { ...snapshot.capabilities },
    release: snapshot.release ? { ...snapshot.release } : null,
  };
}

export function cloneRetriableAppSettingsMutation(
  input: AppSettingsMutationInput,
): RetriableAppSettingsMutationInput {
  return { ...input } as RetriableAppSettingsMutationInput;
}

export function createAppThemeMutation(
  expectedRevision: number,
  theme: AppTheme,
): Extract<AppSettingsMutationInput, { action: 'set-theme' }> {
  return { action: 'set-theme', theme, expectedRevision };
}

export function createAppLanguageMutation(
  expectedRevision: number,
  language: AppLanguage,
): Extract<AppSettingsMutationInput, { action: 'set-language' }> {
  return { action: 'set-language', language, expectedRevision };
}

export function createAppGeneralMutation(
  expectedRevision: number,
  key: keyof AppGeneralSettings,
  enabled: boolean,
): Exclude<AppSettingsMutationInput, { action: 'set-theme' | 'set-language' }> {
  switch (key) {
    case 'restoreLastSession':
      return { action: 'set-restore-last-session', enabled, expectedRevision };
    case 'desktopNotifications':
      return { action: 'set-desktop-notifications', enabled, expectedRevision };
    case 'confirmBeforeQuit':
      return { action: 'set-confirm-before-quit', enabled, expectedRevision };
  }
}

export function appSettingsMutationValidationError(value: unknown): string | null {
  if (!isRecord(value) || !isPositiveRevision(value.expectedRevision)) {
    return '应用设置变更输入无效';
  }
  switch (value.action) {
    case 'set-theme':
      return isAppTheme(value.theme) ? null : '应用主题无效';
    case 'set-language':
      return isAppLanguage(value.language) ? null : '应用语言无效';
    case 'set-restore-last-session':
    case 'set-desktop-notifications':
    case 'set-confirm-before-quit':
      return typeof value.enabled === 'boolean' ? null : '应用通用设置值无效';
    default:
      return '应用设置变更动作无效';
  }
}

export function appUpdateCommandInputValidationError(value: unknown): string | null {
  return isRecord(value) && isPositiveRevision(value.expectedRevision)
    ? null
    : '应用更新命令输入无效';
}

export function appSettingsSnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value) || !isPositiveRevision(value.revision)) return '应用设置快照版本无效';
  if (!sameCapabilities(value.capabilities, APP_SETTINGS_CAPABILITIES)) {
    return '应用设置能力声明无效';
  }
  if (!isAppTheme(value.theme) || !isAppEffectiveTheme(value.effectiveTheme)) {
    return '应用主题快照无效';
  }
  if (value.effectiveTheme !== resolveAppTheme(value.theme)) return '应用主题解析结果无效';
  if (!isAppLanguage(value.language)) return '应用语言快照无效';
  if (!isRecord(value.general)) return '应用通用设置快照无效';
  for (const key of ['restoreLastSession', 'desktopNotifications', 'confirmBeforeQuit'] as const) {
    if (typeof value.general[key] !== 'boolean') return '应用通用设置快照无效';
  }
  if (!isRecord(value.about)) return '应用关于信息无效';
  if (!boundedText(value.about.productName, 1, 80)
    || !boundedText(value.about.version, 1, 32)
    || !boundedText(value.about.build, 1, 80)
    || !boundedText(value.about.license, 1, 80)
    || !boundedText(value.about.boundary, 1, 240)
    || !isReleaseChannel(value.about.channel)) {
    return '应用关于信息无效';
  }
  return null;
}

export function appUpdateSnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value) || !isPositiveRevision(value.revision)) return '应用更新快照版本无效';
  if (!sameCapabilities(value.capabilities, APP_UPDATE_CAPABILITIES)) return '应用更新能力声明无效';
  if (!boundedText(value.currentVersion, 1, 32) || !boundedText(value.latestVersion, 1, 32)) {
    return '应用版本信息无效';
  }
  if (value.status !== 'available' && value.status !== 'up-to-date' && value.status !== 'ready') {
    return '应用更新状态无效';
  }
  if (value.checkedAt !== null && !isCanonicalIsoTimestamp(value.checkedAt)) return '应用检查时间无效';
  if (value.downloadedAt !== null && !isCanonicalIsoTimestamp(value.downloadedAt)) return '应用下载时间无效';
  if (typeof value.progress !== 'number'
    || !Number.isInteger(value.progress)
    || value.progress < 0
    || value.progress > 100) {
    return '应用下载进度无效';
  }
  if (value.status === 'up-to-date' && value.release !== null) return '最新状态不应携带发布信息';
  if (value.status === 'available' || value.status === 'ready') {
    if (!isRelease(value.release)) return '可用更新必须携带发布信息';
    if (value.release.version !== value.latestVersion) return '发布版本与最新版本不一致';
  }
  if (value.status === 'available' && compareAppVersions(value.currentVersion, value.latestVersion) >= 0) {
    return '可用更新版本应高于当前版本';
  }
  if (value.status === 'up-to-date' && compareAppVersions(value.currentVersion, value.latestVersion) < 0) {
    return '最新状态版本不一致';
  }
  if (value.status === 'ready') {
    if (value.progress !== 100) return '已下载更新进度无效';
    if (value.downloadedAt === null) return '已下载更新缺少完成时间';
    if (compareAppVersions(value.currentVersion, value.latestVersion) >= 0) {
      return '已下载更新版本应高于当前版本';
    }
  } else {
    if (value.progress !== 0) return '未下载更新进度无效';
    if (value.downloadedAt !== null) return '未下载更新不应携带完成时间';
  }
  return null;
}

export function appUpdateStatusLabel(status: AppUpdateStatus): string {
  switch (status) {
    case 'available':
      return '发现 Mock 更新';
    case 'up-to-date':
      return '已是最新版本';
    case 'ready':
      return '更新已准备好';
  }
}

export function appUpdateStatusDescription(status: AppUpdateStatus): string {
  switch (status) {
    case 'available':
      return '可下载一个确定性的 Mock 发布包，不会连接网络。';
    case 'up-to-date':
      return '当前版本没有可用的 Mock 更新。';
    case 'ready':
      return 'Mock 发布包已准备好；不会自动安装或重启应用。';
  }
}

export function compareAppVersions(left: string, right: string): number {
  const leftParts = left.split('.').map((part) => Number.parseInt(part, 10) || 0);
  const rightParts = right.split('.').map((part) => Number.parseInt(part, 10) || 0);
  const length = Math.max(leftParts.length, rightParts.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function isAppTheme(value: unknown): value is AppTheme {
  return value === 'system' || value === 'light' || value === 'dark';
}

function isAppEffectiveTheme(value: unknown): value is AppEffectiveTheme {
  return value === 'light' || value === 'dark';
}

function isAppLanguage(value: unknown): value is AppLanguage {
  return value === 'zh-CN' || value === 'en-US';
}

function isReleaseChannel(value: unknown): value is AppReleaseChannel {
  return value === 'stable' || value === 'beta' || value === 'dev';
}

function isRelease(value: unknown): value is AppUpdateRelease {
  return isRecord(value)
    && boundedText(value.version, 1, 32)
    && boundedText(value.name, 1, 120)
    && boundedText(value.notes, 1, 1000)
    && isCanonicalIsoTimestamp(value.publishedAt)
    && boundedText(value.sizeLabel, 1, 32);
}

function sameCapabilities(
  value: unknown,
  expected: Record<string, string>,
): boolean {
  if (!isRecord(value)) return false;
  return Object.keys(expected).every((key) => value[key] === expected[key])
    && Object.keys(value).length === Object.keys(expected).length;
}

function isPositiveRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

function boundedText(value: unknown, minimum: number, maximum: number): value is string {
  return typeof value === 'string'
    && value.length >= minimum
    && value.length <= maximum
    && value === value.trim();
}

function isCanonicalIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function assertAppSettingsSnapshot(value: unknown): asserts value is AppSettingsSnapshot {
  const error = appSettingsSnapshotValidationError(value);
  if (error) throw new AppError('IPC_ERROR', error);
}

export function assertAppUpdateSnapshot(value: unknown): asserts value is AppUpdateSnapshot {
  const error = appUpdateSnapshotValidationError(value);
  if (error) throw new AppError('IPC_ERROR', error);
}
