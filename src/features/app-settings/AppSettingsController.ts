import type { AppSettingsService } from '../../contracts/AppSettingsService';
import type { AppUpdateService } from '../../contracts/AppUpdateService';
import {
  appSettingsMutationValidationError,
  appSettingsSnapshotValidationError,
  appUpdateCommandInputValidationError,
  appUpdateSnapshotValidationError,
  cloneAppSettingsSnapshot,
  cloneAppUpdateSnapshot,
  type AppSettingsMutationInput,
  type AppSettingsSnapshot,
  type AppUpdateCommandInput,
  type AppUpdateSnapshot,
} from '../../domain/appSettings';
import { AppError } from '../../shared/types';

export class AppSettingsController {
  private settingsReadEpoch = 0;
  private settingsMutationEpoch = 0;
  private updateReadEpoch = 0;
  private updateCheckEpoch = 0;
  private updateDownloadEpoch = 0;

  constructor(
    private readonly settingsService: AppSettingsService,
    private readonly updateService: AppUpdateService,
  ) {}

  cancelAll(): void {
    this.settingsReadEpoch += 1;
    this.settingsMutationEpoch += 1;
    this.updateReadEpoch += 1;
    this.updateCheckEpoch += 1;
    this.updateDownloadEpoch += 1;
  }

  async loadSettings(): Promise<AppSettingsSnapshot | null> {
    const epoch = ++this.settingsReadEpoch;
    try {
      const snapshot = await this.settingsService.loadSettings();
      if (epoch !== this.settingsReadEpoch) return null;
      validateSettingsSnapshot(snapshot);
      return cloneAppSettingsSnapshot(snapshot);
    } catch (cause) {
      if (epoch !== this.settingsReadEpoch) return null;
      throw cause;
    }
  }

  async mutateSettings(input: AppSettingsMutationInput): Promise<AppSettingsSnapshot | null> {
    const inputError = appSettingsMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const epoch = ++this.settingsMutationEpoch;
    try {
      const snapshot = await this.settingsService.mutateSettings(input);
      if (epoch !== this.settingsMutationEpoch) return null;
      validateSettingsSnapshot(snapshot);
      if (snapshot.revision !== input.expectedRevision + 1) {
        throw new AppError('IPC_ERROR', 'appSettings.error.revision');
      }
      return cloneAppSettingsSnapshot(snapshot);
    } catch (cause) {
      if (epoch !== this.settingsMutationEpoch) return null;
      throw cause;
    }
  }

  async loadUpdate(): Promise<AppUpdateSnapshot | null> {
    const epoch = ++this.updateReadEpoch;
    try {
      const snapshot = await this.updateService.loadUpdate();
      if (epoch !== this.updateReadEpoch) return null;
      validateUpdateSnapshot(snapshot);
      return cloneAppUpdateSnapshot(snapshot);
    } catch (cause) {
      if (epoch !== this.updateReadEpoch) return null;
      throw cause;
    }
  }

  async checkForUpdates(input: AppUpdateCommandInput): Promise<AppUpdateSnapshot | null> {
    return this.runUpdateAction('check', input);
  }

  async downloadUpdate(input: AppUpdateCommandInput): Promise<AppUpdateSnapshot | null> {
    return this.runUpdateAction('download', input);
  }

  private async runUpdateAction(
    action: 'check' | 'download',
    input: AppUpdateCommandInput,
  ): Promise<AppUpdateSnapshot | null> {
    const inputError = appUpdateCommandInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const epoch = action === 'check'
      ? ++this.updateCheckEpoch
      : ++this.updateDownloadEpoch;
    try {
      const snapshot = action === 'check'
        ? await this.updateService.checkForUpdates(input)
        : await this.updateService.downloadUpdate(input);
      const currentEpoch = action === 'check' ? this.updateCheckEpoch : this.updateDownloadEpoch;
      if (epoch !== currentEpoch) return null;
      validateUpdateSnapshot(snapshot);
      if (snapshot.revision !== input.expectedRevision + 1) {
        throw new AppError('IPC_ERROR', 'appSettings.error.updateRevision');
      }
      return cloneAppUpdateSnapshot(snapshot);
    } catch (cause) {
      const currentEpoch = action === 'check' ? this.updateCheckEpoch : this.updateDownloadEpoch;
      if (epoch !== currentEpoch) return null;
      throw cause;
    }
  }
}

function validateSettingsSnapshot(snapshot: AppSettingsSnapshot): void {
  const error = appSettingsSnapshotValidationError(snapshot);
  if (error) throw new AppError('IPC_ERROR', 'appSettings.error.settingsLoad');
}

function validateUpdateSnapshot(snapshot: AppUpdateSnapshot): void {
  const error = appUpdateSnapshotValidationError(snapshot);
  if (error) throw new AppError('IPC_ERROR', 'appSettings.error.updateLoad');
}
