import type { HookService } from '../../contracts/HookService';
import type { SystemToolSettingsService } from '../../contracts/SystemToolSettingsService';
import {
  cloneHookMutation,
  cloneHookSnapshot,
  cloneSystemToolSettingsMutation,
  cloneSystemToolSettingsSnapshot,
  hookSettingsMutationValidationError,
  hookSnapshotValidationError,
  systemToolSettingsMutationValidationError,
  systemToolSettingsSnapshotValidationError,
  type HookSettingsMutationInput,
  type HookSnapshot,
  type ResetHooksInput,
  type ResetSystemToolSettingsInput,
  type SetHookEnabledInput,
  type SetSystemToolPermissionInput,
  type SystemToolSettingsMutationInput,
  type SystemToolSettingsSnapshot,
} from '../../domain/systemTools';
import { AppError } from '../../shared/types';

export class SystemToolsController {
  private systemToolsReadEpoch = 0;
  private systemToolsMutationEpoch = 0;
  private hooksReadEpoch = 0;
  private hooksMutationEpoch = 0;

  constructor(
    private readonly systemToolSettingsService: SystemToolSettingsService,
    private readonly hookService: HookService,
  ) {}

  cancelAll(): void {
    this.systemToolsReadEpoch += 1;
    this.systemToolsMutationEpoch += 1;
    this.hooksReadEpoch += 1;
    this.hooksMutationEpoch += 1;
  }

  async loadSystemTools(): Promise<SystemToolSettingsSnapshot | null> {
    const epoch = ++this.systemToolsReadEpoch;
    try {
      const snapshot = await this.systemToolSettingsService.load();
      if (epoch !== this.systemToolsReadEpoch) return null;
      validateSystemToolsSnapshot(snapshot);
      return cloneSystemToolSettingsSnapshot(snapshot);
    } catch (cause) {
      if (epoch !== this.systemToolsReadEpoch) return null;
      throw cause;
    }
  }

  loadSystemToolSettings(): Promise<SystemToolSettingsSnapshot | null> {
    return this.loadSystemTools();
  }

  async setSystemToolPermission(
    input: SetSystemToolPermissionInput,
  ): Promise<SystemToolSettingsSnapshot | null> {
    return this.mutateSystemTools(input);
  }

  async resetSystemTools(
    input: ResetSystemToolSettingsInput,
  ): Promise<SystemToolSettingsSnapshot | null> {
    return this.mutateSystemTools(input);
  }

  async loadHooks(): Promise<HookSnapshot | null> {
    const epoch = ++this.hooksReadEpoch;
    try {
      const snapshot = await this.hookService.load();
      if (epoch !== this.hooksReadEpoch) return null;
      validateHookSnapshot(snapshot);
      return cloneHookSnapshot(snapshot);
    } catch (cause) {
      if (epoch !== this.hooksReadEpoch) return null;
      throw cause;
    }
  }

  async setHookEnabled(input: SetHookEnabledInput): Promise<HookSnapshot | null> {
    return this.mutateHooks(input);
  }

  async resetHooks(input: ResetHooksInput): Promise<HookSnapshot | null> {
    return this.mutateHooks(input);
  }

  retriableSystemToolsMutation<T extends SystemToolSettingsMutationInput>(input: T): T {
    return cloneSystemToolSettingsMutation(input);
  }

  retriableHookMutation<T extends HookSettingsMutationInput>(input: T): T {
    return cloneHookMutation(input);
  }

  private async mutateSystemTools(
    input: SystemToolSettingsMutationInput,
  ): Promise<SystemToolSettingsSnapshot | null> {
    const inputError = systemToolSettingsMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const epoch = ++this.systemToolsMutationEpoch;
    try {
      const snapshot = input.action === 'set-permission'
        ? await this.systemToolSettingsService.setPermission(input)
        : await this.systemToolSettingsService.reset(input);
      if (epoch !== this.systemToolsMutationEpoch) return null;
      validateSystemToolsSnapshot(snapshot);
      if (snapshot.revision !== input.expectedRevision + 1) {
        throw new AppError('IPC_ERROR', '系统工具变更结果版本无效');
      }
      if (input.action === 'set-permission'
        && snapshot.tools.find((tool) => tool.id === input.toolId)?.permission !== input.permission) {
        throw new AppError('IPC_ERROR', '系统工具权限变更结果不一致');
      }
      return cloneSystemToolSettingsSnapshot(snapshot);
    } catch (cause) {
      if (epoch !== this.systemToolsMutationEpoch) return null;
      throw cause;
    }
  }

  private async mutateHooks(input: HookSettingsMutationInput): Promise<HookSnapshot | null> {
    const inputError = hookSettingsMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const epoch = ++this.hooksMutationEpoch;
    try {
      const snapshot = input.action === 'set-enabled'
        ? await this.hookService.setEnabled(input)
        : await this.hookService.reset(input);
      if (epoch !== this.hooksMutationEpoch) return null;
      validateHookSnapshot(snapshot);
      if (snapshot.revision !== input.expectedRevision + 1) {
        throw new AppError('IPC_ERROR', 'Hook 变更结果版本无效');
      }
      if (input.action === 'set-enabled'
        && snapshot.hooks.find((hook) => hook.id === input.hookId)?.enabled !== input.enabled) {
        throw new AppError('IPC_ERROR', 'Hook 开关变更结果不一致');
      }
      return cloneHookSnapshot(snapshot);
    } catch (cause) {
      if (epoch !== this.hooksMutationEpoch) return null;
      throw cause;
    }
  }
}

function validateSystemToolsSnapshot(snapshot: SystemToolSettingsSnapshot): void {
  const error = systemToolSettingsSnapshotValidationError(snapshot);
  if (error) throw new AppError('IPC_ERROR', error);
}

function validateHookSnapshot(snapshot: HookSnapshot): void {
  const error = hookSnapshotValidationError(snapshot);
  if (error) throw new AppError('IPC_ERROR', error);
}

