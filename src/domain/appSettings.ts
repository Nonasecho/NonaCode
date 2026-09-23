import { AppError } from '../shared/types';

export interface AppSettingsCapabilities {
  adapter: 'mock-scenario' | 'tauri';
  persistence: 'session-only' | 'config';
  theme: 'simulated' | 'persisted';
  language: 'simulated' | 'persisted';
  general: 'simulated' | 'persisted';
  about: 'simulated' | 'real';
  network: 'simulated' | 'persisted';
}

/**
 * Mock 路由的能力投影（会话内存）：adapter=mock-scenario、persistence=
 * session-only；theme/language/general/about/network 均为 simulated（会话内设置，
 * 不持久化、不调用宿主能力）。
 */
export const APP_SETTINGS_CAPABILITIES: AppSettingsCapabilities = {
  adapter: 'mock-scenario',
  persistence: 'session-only',
  theme: 'simulated',
  language: 'simulated',
  general: 'simulated',
  about: 'simulated',
  network: 'simulated',
} as const;

/**
 * Tauri 真实路由的能力投影（Task 10.1.1）：config DB application-scoped
 * 单例持久化（adapter=tauri、persistence=config）；theme/language/general/network
 * 偏好与 about 信息为真实后端数据（persisted/real）。与 Rust
 * `app_settings::store::app_settings_capabilities` 一致，由
 * `TauriAppSettingsService.loadSettings/mutateSettings` 同步返回。
 */
export const appSettingsTauriCapabilities: AppSettingsCapabilities = {
  adapter: 'tauri',
  persistence: 'config',
  theme: 'persisted',
  language: 'persisted',
  general: 'persisted',
  about: 'real',
  network: 'persisted',
} as const;

export interface AppUpdateCapabilities {
  adapter: 'mock-scenario' | 'tauri';
  persistence: 'session-only' | 'config';
  check: 'simulated';
  download: 'simulated';
}

/**
 * Mock 路由的能力投影（会话内存）：adapter=mock-scenario、
 * persistence=session-only；check/download 为确定性模拟（不联网、不校验签名、
 * 不安装）。
 */
export const APP_UPDATE_CAPABILITIES: AppUpdateCapabilities = {
  adapter: 'mock-scenario',
  persistence: 'session-only',
  check: 'simulated',
  download: 'simulated',
} as const;

/**
 * Tauri 真实路由的能力投影（Task 10.2.1）：更新状态持久化在 config DB
 * application-scoped 单例（adapter=tauri、persistence=config），check/download
 * 仍是确定性模拟（simulated）——无网络、无签名校验、无安装/重启。与 Rust
 * `app_settings::store::app_update_capabilities` 一致，由
 * `TauriAppUpdateService` 返回。
 */
export const appUpdateTauriCapabilities: AppUpdateCapabilities = {
  adapter: 'tauri',
  persistence: 'config',
  check: 'simulated',
  download: 'simulated',
} as const;

export type AppTheme = 'system' | 'light' | 'dark';
export type AppEffectiveTheme = 'light' | 'dark';
/** `'system'` 表示跟随操作系统语言（由前端在展示层解析为具体 Locale）。 */
export type AppLanguage = 'system' | 'zh-CN' | 'en-US';
export type AppReleaseChannel = 'stable' | 'beta' | 'dev';
export type AppUpdateStatus = 'available' | 'up-to-date' | 'ready';
export type AppNetworkProxyMode = 'system' | 'custom' | 'direct';

export interface AppGeneralSettings {
  restoreLastSession: boolean;
  desktopNotifications: boolean;
  confirmBeforeQuit: boolean;
}

/**
 * 代理凭据状态（镜像 Rust `AppProxyCredentialStateDto`）：只回状态元数据，
 * 密码本身仅存 keystore 加密表，永不回传前端。
 */
export interface AppProxyCredentialState {
  status: 'missing' | 'configured';
  updatedAt: string | null;
}

/**
 * 网络代理设置（镜像 Rust `AppNetworkSettingsDto`）：`proxyUrl` 为脱敏形式
 * （保留用户名、剥离密码）。
 */
export interface AppNetworkSettings {
  proxyMode: AppNetworkProxyMode;
  proxyUrl: string;
  proxyCredential: AppProxyCredentialState;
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
  capabilities: AppSettingsCapabilities;
  theme: AppTheme;
  effectiveTheme: AppEffectiveTheme;
  language: AppLanguage;
  general: AppGeneralSettings;
  about: AppAboutInfo;
  network: AppNetworkSettings;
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
  }
  | {
    /**
     * `url` 允许内嵌 `user:pass@` 形式（后端拆分后持久化脱敏 URL）；密码
     * 三态：`undefined`/null = 保持，`''` = 清除，非空 = 设置（显式密码
     * 优先于 URL 内嵌密码）。
     */
    action: 'set-network';
    mode: AppNetworkProxyMode;
    url: string;
    password?: string | null;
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
  capabilities: AppUpdateCapabilities;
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
}> = [
  { value: 'system' },
  { value: 'light' },
  { value: 'dark' },
];

export const APP_LANGUAGE_PRESENTATIONS: ReadonlyArray<{
  value: AppLanguage;
}> = [
  { value: 'system' },
  { value: 'zh-CN' },
  { value: 'en-US' },
];

export const APP_GENERAL_PRESENTATIONS: ReadonlyArray<{
  key: keyof AppGeneralSettings;
}> = [
  { key: 'restoreLastSession' },
  { key: 'desktopNotifications' },
  { key: 'confirmBeforeQuit' },
];

export const APP_NETWORK_PROXY_MODE_PRESENTATIONS: ReadonlyArray<{
  value: AppNetworkProxyMode;
}> = [
  { value: 'system' },
  { value: 'custom' },
  { value: 'direct' },
];

/** 代理 URL 的 UTF-16 上界，与 Rust `MAX_PROXY_URL_UTF16` 一致。 */
export const APP_PROXY_URL_MAX_LENGTH = 512;

/** 代理密码的 UTF-16 上界，与 Rust `MAX_PROXY_PASSWORD_UTF16` 一致。 */
export const APP_PROXY_PASSWORD_MAX_LENGTH = 256;

export function resolveAppTheme(theme: AppTheme, systemTheme: AppEffectiveTheme = 'light'): AppEffectiveTheme {
  return theme === 'system' ? systemTheme : theme;
}

export function cloneAppSettingsSnapshot(snapshot: AppSettingsSnapshot): AppSettingsSnapshot {
  return {
    ...snapshot,
    capabilities: { ...snapshot.capabilities },
    general: { ...snapshot.general },
    about: { ...snapshot.about },
    network: {
      ...snapshot.network,
      proxyCredential: { ...snapshot.network.proxyCredential },
    },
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

export function createAppNetworkMutation(
  expectedRevision: number,
  mode: AppNetworkProxyMode,
  url: string,
  password?: string | null,
): Extract<AppSettingsMutationInput, { action: 'set-network' }> {
  return { action: 'set-network', mode, url, password, expectedRevision };
}

/** custom 模式才需要代理地址（UI 层禁止内嵌 'custom' 字面量）。 */
export function isCustomNetworkProxyMode(mode: AppNetworkProxyMode): boolean {
  return mode === 'custom';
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
    case 'set-network':
      return appNetworkMutationValidationError(value);
    default:
      return '应用设置变更动作无效';
  }
}

/**
 * `set-network` 输入校验，与 Rust `validate_network_mutation` 平行：mode
 * 枚举；custom 必须带合法代理 URL（http/https/socks5、非空 host、UTF-16
 * ≤512，允许内嵌 user:pass@）；非 custom 模式 URL 必须为空；密码三态且
 * UTF-16 ≤256。
 */
function appNetworkMutationValidationError(value: Record<string, unknown>): string | null {
  if (!isAppNetworkProxyMode(value.mode)) return '应用网络代理模式无效';
  const url = typeof value.url === 'string' ? value.url.trim() : '';
  if (value.mode === 'custom') {
    if (url.length === 0) return '应用网络代理地址必填';
    if (url.length > APP_PROXY_URL_MAX_LENGTH || !isProxyUrlShape(url)) {
      return '应用网络代理地址无效';
    }
  } else if (url.length !== 0) {
    return '应用网络代理地址必须为空';
  }
  if (value.password !== undefined && value.password !== null) {
    if (typeof value.password !== 'string') return '应用网络代理密码无效';
    if (value.password.trim().length > APP_PROXY_PASSWORD_MAX_LENGTH) {
      return '应用网络代理密码无效';
    }
  }
  return null;
}

/** 代理 URL 形状校验（与 Rust `parse_proxy_url` 平行）。 */
function isProxyUrlShape(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'socks5:')
      && url.hostname.length > 0;
  } catch {
    return false;
  }
}

function isAppNetworkProxyMode(value: unknown): value is AppNetworkProxyMode {
  return value === 'system' || value === 'custom' || value === 'direct';
}

export function appUpdateCommandInputValidationError(value: unknown): string | null {
  return isRecord(value) && isPositiveRevision(value.expectedRevision)
    ? null
    : '应用更新命令输入无效';
}

export function appSettingsSnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value) || !isPositiveRevision(value.revision)) return '应用设置快照版本无效';
  if (!appSettingsCapabilitiesValid(value.capabilities)) {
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
  if (appNetworkSnapshotValidationError(value.network) !== null) {
    return '应用网络代理设置无效';
  }
  return null;
}

/**
 * 快照 network 块校验，与 Rust `validate_app_network` 平行：mode 枚举；
 * custom 模式要求脱敏 URL 合法且不含密码 userinfo；非 custom 模式 URL
 * 必须为空；凭据状态枚举且 `updatedAt` 与 configured 精确对应。
 */
function appNetworkSnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value)) return '应用网络代理设置无效';
  if (!isAppNetworkProxyMode(value.proxyMode)) return '应用网络代理模式无效';
  if (typeof value.proxyUrl !== 'string') return '应用网络代理地址无效';
  if (value.proxyMode === 'custom') {
    const url = value.proxyUrl;
    if (url.length === 0
      || url !== url.trim()
      || url.length > APP_PROXY_URL_MAX_LENGTH
      || !isProxyUrlShape(url)) {
      return '应用网络代理地址无效';
    }
    try {
      if (new URL(url).password !== '') return '应用网络代理地址不得携带密码';
    } catch {
      return '应用网络代理地址无效';
    }
  } else if (value.proxyUrl !== '') {
    return '应用网络代理地址必须为空';
  }
  const credential = value.proxyCredential;
  if (!isRecord(credential)) return '应用网络代理凭据无效';
  if (credential.status !== 'missing' && credential.status !== 'configured') {
    return '应用网络代理凭据无效';
  }
  const configured = credential.status === 'configured';
  if (configured !== (credential.updatedAt !== null)) {
    return '应用网络代理凭据状态不一致';
  }
  if (credential.updatedAt !== null && !isCanonicalIsoTimestamp(credential.updatedAt)) {
    return '应用网络代理凭据时间无效';
  }
  return null;
}

export function appUpdateSnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value) || !isPositiveRevision(value.revision)) return '应用更新快照版本无效';
  if (!appUpdateCapabilitiesValid(value.capabilities)) return '应用更新能力声明无效';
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

export function appUpdateStatusLabel(
  status: AppUpdateStatus,
  adapter?: AppUpdateCapabilities['adapter'],
): string {
  const mock = adapter !== 'tauri';
  switch (status) {
    case 'available':
      return mock ? '发现 Mock 更新' : '发现新版本';
    case 'up-to-date':
      return '已是最新版本';
    case 'ready':
      return '更新已准备好';
  }
}

export function appUpdateStatusDescription(
  status: AppUpdateStatus,
  adapter?: AppUpdateCapabilities['adapter'],
): string {
  const mock = adapter !== 'tauri';
  switch (status) {
    case 'available':
      return mock
        ? '可下载一个确定性的 Mock 发布包，不会连接网络。'
        : '可下载一个确定性的发布包，不会连接网络。';
    case 'up-to-date':
      return mock ? '当前版本没有可用的 Mock 更新。' : '当前版本没有可用更新。';
    case 'ready':
      return mock
        ? 'Mock 发布包已准备好；不会自动安装或重启应用。'
        : '发布包已准备好；不会自动安装或重启应用。';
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
  return value === 'system' || value === 'zh-CN' || value === 'en-US';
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

/**
 * App Update capabilities validator（Task 10.2.1）：精确 4 键
 * （adapter/persistence/check/download），adapter/persistence 双变体接受
 * （Mock vs Tauri），check/download 固定 simulated；未知键 fail-closed。
 * 与 Rust `validate_app_update_snapshot`（Tauri 投影）和 `appUpdateTauriCapabilities`
 * 投影一致。
 */
function appUpdateCapabilitiesValid(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (value.adapter === 'mock-scenario' || value.adapter === 'tauri')
    && (value.persistence === 'session-only' || value.persistence === 'config')
    && value.check === 'simulated'
    && value.download === 'simulated'
    && Object.keys(value).length === 4;
}

function appSettingsCapabilitiesValid(value: unknown): boolean {
  if (!isRecord(value)) return false;
  // The adapter/persistence and the four area keys vary by implementation
  // (Mock vs Tauri, Task 10.1.1); the exact key set is fixed, so unknown
  // capability keys fail closed (matching the domain's exact-key rule) while
  // both known variants are accepted.
  return (value.adapter === 'mock-scenario' || value.adapter === 'tauri')
    && (value.persistence === 'session-only' || value.persistence === 'config')
    && (value.theme === 'simulated' || value.theme === 'persisted')
    && (value.language === 'simulated' || value.language === 'persisted')
    && (value.general === 'simulated' || value.general === 'persisted')
    && (value.about === 'simulated' || value.about === 'real')
    && (value.network === 'simulated' || value.network === 'persisted')
    && Object.keys(value).length === 7;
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
  if (error) throw new AppError('IPC_ERROR', 'appSettings.error.settingsLoad');
}

export function assertAppUpdateSnapshot(value: unknown): asserts value is AppUpdateSnapshot {
  const error = appUpdateSnapshotValidationError(value);
  if (error) throw new AppError('IPC_ERROR', 'appSettings.error.updateLoad');
}
