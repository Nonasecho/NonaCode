import type {
  AppSettingsCapabilities,
  AppSettingsSnapshot,
} from '../../../domain/appSettings';
import {
  APP_SETTINGS_CAPABILITIES,
  appSettingsSnapshotValidationError,
  appSettingsTauriCapabilities,
} from '../../../domain/appSettings';
import { AppError } from '../../../shared/types';
import {
  expectBoolean,
  expectEnum,
  expectNumber,
  expectRecord,
  expectRecordField,
  expectString,
} from './validation';

const CAPABILITY_ADAPTERS = ['mock-scenario', 'tauri'] as const;
const CAPABILITY_PERSISTENCE = ['session-only', 'config'] as const;
const CAPABILITY_THEME = ['simulated', 'persisted'] as const;
const CAPABILITY_LANGUAGE = ['simulated', 'persisted'] as const;
const CAPABILITY_GENERAL = ['simulated', 'persisted'] as const;
const CAPABILITY_ABOUT = ['simulated', 'real'] as const;
const CAPABILITY_NETWORK = ['simulated', 'persisted'] as const;
const APP_THEMES = ['system', 'light', 'dark'] as const;
const APP_EFFECTIVE_THEMES = ['light', 'dark'] as const;
const APP_LANGUAGES = ['zh-CN', 'en-US'] as const;
const APP_RELEASE_CHANNELS = ['stable', 'beta', 'dev'] as const;
const APP_PROXY_MODES = ['system', 'custom', 'direct'] as const;
const APP_PROXY_CREDENTIAL_STATUSES = ['missing', 'configured'] as const;

export function mapAppSettingsSnapshotIpc(value: unknown): AppSettingsSnapshot {
  const context = 'App settings snapshot';
  const dto = expectRecord(value, context);
  const result: AppSettingsSnapshot = {
    revision: expectNumber(dto, 'revision', context),
    capabilities: mapAppSettingsCapabilities(
      expectRecordField(dto, 'capabilities', context),
    ),
    theme: expectEnum(dto, 'theme', APP_THEMES, context),
    effectiveTheme: expectEnum(dto, 'effectiveTheme', APP_EFFECTIVE_THEMES, context),
    language: expectEnum(dto, 'language', APP_LANGUAGES, context),
    general: mapAppGeneralSettings(expectRecordField(dto, 'general', context)),
    about: mapAppAboutInfo(expectRecordField(dto, 'about', context)),
    network: mapAppNetworkSettings(expectRecordField(dto, 'network', context)),
  };
  const validationError = appSettingsSnapshotValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

function mapAppSettingsCapabilities(value: unknown): AppSettingsCapabilities {
  const context = 'App settings capabilities';
  const dto = expectRecord(value, context);
  // The exact capability key set is fixed and code-owned (mirroring the
  // domain's exact-key fail-closed rule); unknown keys are rejected before the
  // known fields are projected.
  if (Object.keys(dto).length !== 7) {
    throw invalidDomain(context, 'capability keys are invalid');
  }
  const capabilities = {
    adapter: expectEnum(dto, 'adapter', CAPABILITY_ADAPTERS, context),
    persistence: expectEnum(dto, 'persistence', CAPABILITY_PERSISTENCE, context),
    theme: expectEnum(dto, 'theme', CAPABILITY_THEME, context),
    language: expectEnum(dto, 'language', CAPABILITY_LANGUAGE, context),
    general: expectEnum(dto, 'general', CAPABILITY_GENERAL, context),
    about: expectEnum(dto, 'about', CAPABILITY_ABOUT, context),
    network: expectEnum(dto, 'network', CAPABILITY_NETWORK, context),
  };
  // The wire may only carry one of the two known variants (Mock vs Tauri),
  // matching the Rust projection and the domain's capability validator.
  const known = [
    APP_SETTINGS_CAPABILITIES,
    appSettingsTauriCapabilities,
  ] as const;
  if (!known.some((variant) => variant.adapter === capabilities.adapter
    && variant.persistence === capabilities.persistence
    && variant.theme === capabilities.theme
    && variant.language === capabilities.language
    && variant.general === capabilities.general
    && variant.about === capabilities.about
    && variant.network === capabilities.network)) {
    throw invalidDomain(context, 'capabilities variant is invalid');
  }
  return capabilities;
}

function mapAppGeneralSettings(value: unknown): AppSettingsSnapshot['general'] {
  const context = 'App general settings';
  const dto = expectRecord(value, context);
  return {
    restoreLastSession: expectBoolean(dto, 'restoreLastSession', context),
    desktopNotifications: expectBoolean(dto, 'desktopNotifications', context),
    confirmBeforeQuit: expectBoolean(dto, 'confirmBeforeQuit', context),
  };
}

function mapAppNetworkSettings(value: unknown): AppSettingsSnapshot['network'] {
  const context = 'App network settings';
  const dto = expectRecord(value, context);
  const credential = expectRecordField(dto, 'proxyCredential', context);
  return {
    proxyMode: expectEnum(dto, 'proxyMode', APP_PROXY_MODES, context),
    proxyUrl: expectString(dto, 'proxyUrl', context),
    proxyCredential: {
      status: expectEnum(credential, 'status', APP_PROXY_CREDENTIAL_STATUSES, context),
      updatedAt: expectStringOrNull(credential, 'updatedAt', context),
    },
  };
}

function expectStringOrNull(
  dto: Record<string, unknown>,
  key: string,
  context: string,
): string | null {
  const value = dto[key];
  if (value === null) return null;
  return expectString(dto, key, context);
}

function mapAppAboutInfo(value: unknown): AppSettingsSnapshot['about'] {
  const context = 'App about info';
  const dto = expectRecord(value, context);
  return {
    productName: expectString(dto, 'productName', context),
    version: expectString(dto, 'version', context),
    channel: expectEnum(dto, 'channel', APP_RELEASE_CHANNELS, context),
    build: expectString(dto, 'build', context),
    license: expectString(dto, 'license', context),
    boundary: expectString(dto, 'boundary', context),
  };
}

function invalidDomain(context: string, detail: string): never {
  throw new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
