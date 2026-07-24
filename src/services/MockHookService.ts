import type { HookService } from '../contracts/HookService';
import {
  hookSettingsMutationValidationError,
  type HookSnapshot,
  type ResetHooksInput,
  type SetHookEnabledInput,
} from '../domain/systemTools';
import { MockSystemToolsStore } from '../mocks/MockSystemToolsStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

export class MockHookService implements HookService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockSystemToolsStore,
  ) {}

  async load(): Promise<HookSnapshot> {
    this.runtime.logEvent('hooks.load');
    await this.runtime.delay();
    this.runtime.maybeThrow('hooks.load');
    return this.store.readHooks();
  }

  loadHooks(): Promise<HookSnapshot> {
    return this.load();
  }

  async setEnabled(input: SetHookEnabledInput): Promise<HookSnapshot> {
    validateMutation(input);
    this.runtime.logEvent('hooks.setEnabled');
    await this.runtime.delay();
    this.runtime.maybeThrow('hooks.setEnabled');
    return this.store.setHookEnabled(input);
  }

  async reset(input: ResetHooksInput): Promise<HookSnapshot> {
    validateMutation(input);
    this.runtime.logEvent('hooks.reset');
    await this.runtime.delay();
    this.runtime.maybeThrow('hooks.reset');
    return this.store.resetHooks(input);
  }

  resetHooks(input: ResetHooksInput): Promise<HookSnapshot> {
    return this.reset(input);
  }
}

function validateMutation(input: SetHookEnabledInput | ResetHooksInput): void {
  const error = hookSettingsMutationValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
}

