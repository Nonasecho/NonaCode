import type { AppUpdateService } from '../contracts/AppUpdateService';
import {
  appUpdateCommandInputValidationError,
  type AppUpdateCommandInput,
  type AppUpdateSnapshot,
} from '../domain/appSettings';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { MockAppSettingsStore } from '../mocks/MockAppSettingsStore';
import { AppError } from '../shared/types';

export class MockAppUpdateService implements AppUpdateService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockAppSettingsStore,
  ) {}

  async loadUpdate(): Promise<AppUpdateSnapshot> {
    this.runtime.logEvent('appUpdate.load');
    await this.runtime.delay();
    this.runtime.maybeThrow('appUpdate.load');
    return this.store.readUpdate();
  }

  async checkForUpdates(input: AppUpdateCommandInput): Promise<AppUpdateSnapshot> {
    const inputError = appUpdateCommandInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.runtime.logEvent('appUpdate.check');
    await this.runtime.delay();
    this.runtime.maybeThrow('appUpdate.check');
    return this.store.checkForUpdates(input);
  }

  async downloadUpdate(input: AppUpdateCommandInput): Promise<AppUpdateSnapshot> {
    const inputError = appUpdateCommandInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.runtime.logEvent('appUpdate.download');
    await this.runtime.delay();
    this.runtime.maybeThrow('appUpdate.download');
    return this.store.downloadUpdate(input);
  }
}
