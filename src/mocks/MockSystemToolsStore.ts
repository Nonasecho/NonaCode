import {
  cloneHookSnapshot,
  cloneSystemToolSettingsSnapshot,
  hookSettingsMutationValidationError,
  hookSnapshotValidationError,
  systemToolSettingsMutationValidationError,
  systemToolSettingsSnapshotValidationError,
  type HookSettingsMutationInput,
  type HookSnapshot,
  type SystemToolSettingsMutationInput,
  type SystemToolSettingsSnapshot,
} from '../domain/systemTools';
import { createHookSnapshotFixture, createSystemToolSettingsFixture } from './fixtures/systemToolsFixtures';
import { AppError } from '../shared/types';

export class MockSystemToolsStore {
  private systemToolsSnapshot: SystemToolSettingsSnapshot;
  private hookSnapshot: HookSnapshot;

  constructor() {
    this.systemToolsSnapshot = createSystemToolSettingsFixture();
    this.hookSnapshot = createHookSnapshotFixture();
  }

  readSystemTools(): SystemToolSettingsSnapshot {
    return cloneSystemToolSettingsSnapshot(this.systemToolsSnapshot);
  }

  readSystemToolSettings(): SystemToolSettingsSnapshot {
    return this.readSystemTools();
  }

  mutateSystemTools(input: SystemToolSettingsMutationInput): SystemToolSettingsSnapshot {
    const inputError = systemToolSettingsMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    if (input.expectedRevision !== this.systemToolsSnapshot.revision) {
      throw new AppError('VALIDATION_ERROR', '系统工具策略已变化，请刷新后重试');
    }

    const next = cloneSystemToolSettingsSnapshot(this.systemToolsSnapshot);
    if (input.action === 'set-permission') {
      const tool = next.tools.find((candidate) => candidate.id === input.toolId);
      if (!tool) throw new AppError('NOT_FOUND', '系统工具不存在');
      tool.permission = input.permission;
    } else {
      const defaults = createSystemToolSettingsFixture();
      next.tools = defaults.tools.map((entry) => ({ ...entry }));
    }
    next.revision += 1;
    const resultError = systemToolSettingsSnapshotValidationError(next);
    if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
    this.systemToolsSnapshot = next;
    return cloneSystemToolSettingsSnapshot(next);
  }

  setSystemToolPermission(input: Extract<SystemToolSettingsMutationInput, { action: 'set-permission' }>): SystemToolSettingsSnapshot {
    return this.mutateSystemTools(input);
  }

  resetSystemTools(input: Extract<SystemToolSettingsMutationInput, { action: 'reset' }>): SystemToolSettingsSnapshot {
    return this.mutateSystemTools(input);
  }

  readHooks(): HookSnapshot {
    return cloneHookSnapshot(this.hookSnapshot);
  }

  readHookSettings(): HookSnapshot {
    return this.readHooks();
  }

  mutateHooks(input: HookSettingsMutationInput): HookSnapshot {
    const inputError = hookSettingsMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    if (input.expectedRevision !== this.hookSnapshot.revision) {
      throw new AppError('VALIDATION_ERROR', 'Hooks 配置已变化，请刷新后重试');
    }

    const next = cloneHookSnapshot(this.hookSnapshot);
    if (input.action === 'set-enabled') {
      const hook = next.hooks.find((candidate) => candidate.id === input.hookId);
      if (!hook) throw new AppError('NOT_FOUND', 'Hook 不存在');
      hook.enabled = input.enabled;
    } else {
      const defaults = createHookSnapshotFixture();
      next.hooks = defaults.hooks.map((entry) => ({ ...entry }));
    }
    next.revision += 1;
    const resultError = hookSnapshotValidationError(next);
    if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
    this.hookSnapshot = next;
    return cloneHookSnapshot(next);
  }

  setHookEnabled(input: Extract<HookSettingsMutationInput, { action: 'set-enabled' }>): HookSnapshot {
    return this.mutateHooks(input);
  }

  resetHooks(input: Extract<HookSettingsMutationInput, { action: 'reset' }>): HookSnapshot {
    return this.mutateHooks(input);
  }

  reset(): void {
    this.systemToolsSnapshot = createSystemToolSettingsFixture();
    this.hookSnapshot = createHookSnapshotFixture();
  }
}
