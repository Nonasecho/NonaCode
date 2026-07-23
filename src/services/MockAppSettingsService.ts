import type { AppSettingsService } from '../contracts/AppSettingsService';
import {
  appSettingsMutationValidationError,
  type AppSettingsMutationInput,
  type AppSettingsSnapshot,
} from '../domain/appSettings';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { MockAppSettingsStore } from '../mocks/MockAppSettingsStore';
import { AppError } from '../shared/types';

export class MockAppSettingsService implements AppSettingsService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockAppSettingsStore,
  ) {}

  async loadSettings(): Promise<AppSettingsSnapshot> {
    this.runtime.logEvent('appSettings.load');
    await this.runtime.delay();
    this.runtime.maybeThrow('appSettings.load');
    return this.store.readSettings();
  }

  async mutateSettings(input: AppSettingsMutationInput): Promise<AppSettingsSnapshot> {
    const inputError = appSettingsMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.runtime.logEvent('appSettings.mutate');
    await this.runtime.delay();
    this.runtime.maybeThrow('appSettings.mutate');
    return this.store.mutateSettings(input);
  }
}
