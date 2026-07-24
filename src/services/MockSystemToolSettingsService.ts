import type { SystemToolSettingsService } from '../contracts/SystemToolSettingsService';
import {
  systemToolSettingsMutationValidationError,
  type ResetSystemToolSettingsInput,
  type SetSystemToolPermissionInput,
  type SystemToolSettingsSnapshot,
} from '../domain/systemTools';
import { MockSystemToolsStore } from '../mocks/MockSystemToolsStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

export class MockSystemToolSettingsService implements SystemToolSettingsService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockSystemToolsStore,
  ) {}

  async load(): Promise<SystemToolSettingsSnapshot> {
    this.runtime.logEvent('systemTools.load');
    await this.runtime.delay();
    this.runtime.maybeThrow('systemTools.load');
    return this.store.readSystemTools();
  }

  loadSettings(): Promise<SystemToolSettingsSnapshot> {
    return this.load();
  }

  async setPermission(input: SetSystemToolPermissionInput): Promise<SystemToolSettingsSnapshot> {
    validateMutation(input);
    this.runtime.logEvent('systemTools.setPermission');
    await this.runtime.delay();
    this.runtime.maybeThrow('systemTools.setPermission');
    return this.store.setSystemToolPermission(input);
  }

  async reset(input: ResetSystemToolSettingsInput): Promise<SystemToolSettingsSnapshot> {
    validateMutation(input);
    this.runtime.logEvent('systemTools.reset');
    await this.runtime.delay();
    this.runtime.maybeThrow('systemTools.reset');
    return this.store.resetSystemTools(input);
  }

  resetSettings(input: ResetSystemToolSettingsInput): Promise<SystemToolSettingsSnapshot> {
    return this.reset(input);
  }
}

function validateMutation(input: SetSystemToolPermissionInput | ResetSystemToolSettingsInput): void {
  const error = systemToolSettingsMutationValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
}

