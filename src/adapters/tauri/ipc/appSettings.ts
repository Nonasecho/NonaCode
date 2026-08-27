/**
 * App settings IPC wire types (Task 10.1.1).
 *
 * These types document the transport shape only. The Tauri service projects
 * caller inputs onto the declared request DTO and the mapper validates every
 * response from `unknown` before it becomes domain data.
 */

export interface AppSettingsCapabilitiesIpcDto {
  adapter: string;
  persistence: string;
  theme: string;
  language: string;
  general: string;
  about: string;
  network: string;
}

export interface AppGeneralSettingsIpcDto {
  restoreLastSession: boolean;
  desktopNotifications: boolean;
  confirmBeforeQuit: boolean;
}

export interface AppProxyCredentialStateIpcDto {
  status: 'missing' | 'configured';
  updatedAt: string | null;
}

export interface AppNetworkSettingsIpcDto {
  proxyMode: 'system' | 'custom' | 'direct';
  proxyUrl: string;
  proxyCredential: AppProxyCredentialStateIpcDto;
}

export interface AppAboutInfoIpcDto {
  productName: string;
  version: string;
  channel: string;
  build: string;
  license: string;
  boundary: string;
}

export interface AppSettingsSnapshotIpcDto {
  revision: number;
  capabilities: AppSettingsCapabilitiesIpcDto;
  theme: string;
  effectiveTheme: string;
  language: string;
  general: AppGeneralSettingsIpcDto;
  about: AppAboutInfoIpcDto;
  network: AppNetworkSettingsIpcDto;
}

export type AppSettingsMutationActionIpc =
  | 'set-theme'
  | 'set-language'
  | 'set-restore-last-session'
  | 'set-desktop-notifications'
  | 'set-confirm-before-quit'
  | 'set-network';

/**
 * Shared App settings mutation wire shape: `action` discriminates and only
 * the fields required by that action are present.
 */
export interface AppSettingsMutationIpcArgs extends Record<string, unknown> {
  input: {
    action: AppSettingsMutationActionIpc;
    expectedRevision: number;
    theme?: string;
    language?: string;
    enabled?: boolean;
    mode?: string;
    url?: string;
    password?: string | null;
  };
}

/**
 * App Updates wire types (Task 10.2.1).
 *
 * These types document the transport shape only. The Tauri service projects
 * caller inputs onto the declared request DTO and the mapper validates every
 * response from `unknown` before it becomes domain data.
 */

export interface AppUpdateCapabilitiesIpcDto {
  adapter: string;
  persistence: string;
  check: string;
  download: string;
}

export interface AppUpdateReleaseIpcDto {
  version: string;
  name: string;
  notes: string;
  publishedAt: string;
  sizeLabel: string;
}

export interface AppUpdateSnapshotIpcDto {
  revision: number;
  capabilities: AppUpdateCapabilitiesIpcDto;
  currentVersion: string;
  latestVersion: string;
  status: string;
  release: AppUpdateReleaseIpcDto | null;
  checkedAt: string | null;
  downloadedAt: string | null;
  progress: number;
}

export interface AppUpdateCommandInputIpcArgs {
  input: {
    expectedRevision: number;
  };
}
