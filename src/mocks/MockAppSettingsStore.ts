import type { ScenarioRuntimeLike } from './scenarioRuntime';
import {
  appSettingsMutationValidationError,
  appSettingsSnapshotValidationError,
  appUpdateCommandInputValidationError,
  appUpdateSnapshotValidationError,
  cloneAppSettingsSnapshot,
  cloneAppUpdateSnapshot,
  compareAppVersions,
  resolveAppTheme,
  type AppSettingsMutationInput,
  type AppSettingsSnapshot,
  type AppUpdateCommandInput,
  type AppUpdateSnapshot,
} from '../domain/appSettings';
import { createAppSettingsFixture, createAppUpdateFixture } from './fixtures/appSettingsFixtures';
import { AppError } from '../shared/types';

export class MockAppSettingsStore {
  private settingsSnapshot: AppSettingsSnapshot;
  private updateSnapshot: AppUpdateSnapshot;
  /** Mock-only proxy password (mirrors the keystore row); never snapshotted. */
  private proxyPassword: string | null = null;

  constructor(private readonly runtime: ScenarioRuntimeLike) {
    this.settingsSnapshot = createAppSettingsFixture();
    this.updateSnapshot = createAppUpdateFixture();
  }

  readSettings(): AppSettingsSnapshot {
    return cloneAppSettingsSnapshot(this.settingsSnapshot);
  }

  mutateSettings(input: AppSettingsMutationInput): AppSettingsSnapshot {
    const inputError = appSettingsMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    if (input.expectedRevision !== this.settingsSnapshot.revision) {
      throw new AppError('VALIDATION_ERROR', '应用设置已变化，请刷新后重试');
    }
    const next = cloneAppSettingsSnapshot(this.settingsSnapshot);
    switch (input.action) {
      case 'set-theme':
        next.theme = input.theme;
        next.effectiveTheme = resolveAppTheme(input.theme);
        break;
      case 'set-language':
        next.language = input.language;
        break;
      case 'set-restore-last-session':
        next.general.restoreLastSession = input.enabled;
        break;
      case 'set-desktop-notifications':
        next.general.desktopNotifications = input.enabled;
        break;
      case 'set-confirm-before-quit':
        next.general.confirmBeforeQuit = input.enabled;
        break;
      case 'set-network': {
        // Mirror the Rust apply semantics: split a URL-embedded password,
        // persist the sanitized URL (username kept, password stripped), and
        // apply the tri-state password field. The password itself stays in
        // mock-private state and never enters the snapshot.
        const mode = input.mode;
        const trimmedUrl = input.url.trim();
        let sanitizedUrl = '';
        let embeddedPassword: string | null = null;
        if (mode === 'custom') {
          try {
            const parsed = new URL(trimmedUrl);
            embeddedPassword = parsed.password || null;
            const userinfo = parsed.username ? `${parsed.username}@` : '';
            const port = parsed.port ? `:${parsed.port}` : '';
            sanitizedUrl = `${parsed.protocol}//${userinfo}${parsed.hostname}${port}`;
          } catch {
            throw new AppError('VALIDATION_ERROR', '应用网络代理地址无效');
          }
        }
        const explicitPassword = input.password === undefined || input.password === null
          ? null
          : input.password.trim();
        if (explicitPassword === null) {
          if (embeddedPassword !== null) {
            this.proxyPassword = embeddedPassword;
            next.network.proxyCredential = {
              status: 'configured',
              updatedAt: this.runtime.isoNow(),
            };
          }
        } else if (explicitPassword === '') {
          this.proxyPassword = null;
          next.network.proxyCredential = { status: 'missing', updatedAt: null };
        } else {
          this.proxyPassword = explicitPassword;
          next.network.proxyCredential = {
            status: 'configured',
            updatedAt: this.runtime.isoNow(),
          };
        }
        next.network.proxyMode = mode;
        next.network.proxyUrl = sanitizedUrl;
        break;
      }
    }
    next.revision += 1;
    const resultError = appSettingsSnapshotValidationError(next);
    if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
    this.settingsSnapshot = next;
    return cloneAppSettingsSnapshot(next);
  }

  readUpdate(): AppUpdateSnapshot {
    return cloneAppUpdateSnapshot(this.updateSnapshot);
  }

  checkForUpdates(input: AppUpdateCommandInput): AppUpdateSnapshot {
    const inputError = appUpdateCommandInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    if (input.expectedRevision !== this.updateSnapshot.revision) {
      throw new AppError('VALIDATION_ERROR', '应用更新状态已变化，请刷新后重试');
    }
    const next = cloneAppUpdateSnapshot(this.updateSnapshot);
    next.revision += 1;
    next.checkedAt = this.runtime.isoNow();
    if (next.status === 'ready') {
      next.progress = 100;
    } else if (compareAppVersions(next.currentVersion, next.latestVersion) >= 0) {
      next.status = 'up-to-date';
      next.release = null;
      next.progress = 0;
    } else {
      next.status = 'available';
      if (!next.release) throw new AppError('VALIDATION_ERROR', 'Mock 更新发布信息缺失');
      next.progress = 0;
    }
    const resultError = appUpdateSnapshotValidationError(next);
    if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
    this.updateSnapshot = next;
    return cloneAppUpdateSnapshot(next);
  }

  downloadUpdate(input: AppUpdateCommandInput): AppUpdateSnapshot {
    const inputError = appUpdateCommandInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    if (input.expectedRevision !== this.updateSnapshot.revision) {
      throw new AppError('VALIDATION_ERROR', '应用更新状态已变化，请刷新后重试');
    }
    if (this.updateSnapshot.status !== 'available' || !this.updateSnapshot.release) {
      throw new AppError('VALIDATION_ERROR', '当前没有可下载的 Mock 更新');
    }
    const next = cloneAppUpdateSnapshot(this.updateSnapshot);
    next.revision += 1;
    next.status = 'ready';
    next.progress = 100;
    next.downloadedAt = this.runtime.isoNow();
    const resultError = appUpdateSnapshotValidationError(next);
    if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
    this.updateSnapshot = next;
    return cloneAppUpdateSnapshot(next);
  }

  reset(): void {
    this.settingsSnapshot = createAppSettingsFixture();
    this.updateSnapshot = createAppUpdateFixture();
    this.proxyPassword = null;
  }
}
