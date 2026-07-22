import type { MemoryOrganizerService } from '../../contracts/MemoryOrganizerService';
import type {
  MemoryOrganizerApplyInput,
  MemoryOrganizerApplyResult,
  MemoryOrganizerClearMemoryInput,
  MemoryOrganizerClearMemoryResult,
  MemoryOrganizerHistoryClearInput,
  MemoryOrganizerHistoryClearResult,
  MemoryOrganizerHistoryInput,
  MemoryOrganizerHistorySnapshot,
  MemoryOrganizerModelRef,
  MemoryOrganizerRunDetail,
  MemoryOrganizerRunInput,
  MemoryOrganizerRunReadInput,
  MemoryOrganizerSettings,
  MemoryOrganizerSettingsUpdateInput,
  MemoryQuotaReadInput,
  MemoryQuotaSummary,
} from '../../domain/memoryOrganizer';
import {
  cloneMemoryOrganizerApplyInput,
  cloneMemoryOrganizerApplyResult,
  cloneMemoryOrganizerHistoryInput,
  cloneMemoryOrganizerHistorySnapshot,
  cloneMemoryOrganizerModelCatalog,
  cloneMemoryOrganizerRunDetail,
  cloneMemoryOrganizerRunInput,
  cloneMemoryOrganizerSettings,
  cloneMemoryOrganizerSettingsUpdateInput,
  cloneMemoryQuotaSummary,
  memoryOrganizerApplyCorrespondenceError,
  memoryOrganizerApplyInputValidationError,
  memoryOrganizerApplyResultValidationError,
  memoryOrganizerClearMemoryInputValidationError,
  memoryOrganizerClearMemoryResultValidationError,
  memoryOrganizerHistoryClearInputValidationError,
  memoryOrganizerHistoryClearResultValidationError,
  memoryOrganizerHistoryCorrespondenceError,
  memoryOrganizerHistoryInputValidationError,
  memoryOrganizerHistorySnapshotValidationError,
  memoryOrganizerModelCatalogValidationError,
  memoryOrganizerRunDetailValidationError,
  memoryOrganizerRunInputValidationError,
  memoryOrganizerRunReadInputValidationError,
  memoryOrganizerSettingsUpdateCorrespondenceError,
  memoryOrganizerSettingsUpdateInputValidationError,
  memoryOrganizerSettingsValidationError,
  memoryQuotaSummaryValidationError,
} from '../../domain/memoryOrganizer';
import { AppError } from '../../shared/types';

type OrganizerRequestKey =
  | 'settings-read'
  | 'models-list'
  | 'settings-update'
  | 'quota-read'
  | 'history-list'
  | 'run-read'
  | 'run-now'
  | 'apply'
  | 'history-clear'
  | 'memory-clear';

export class MemoryOrganizerController {
  private activeWorkspacePath: string | null = null;
  private epoch = 0;
  private readonly requests = new Map<OrganizerRequestKey, symbol>();

  constructor(private readonly service: MemoryOrganizerService) {}

  setActiveWorkspacePath(path: string | null): void {
    if (path === this.activeWorkspacePath) return;
    this.activeWorkspacePath = path;
    this.cancelAll();
  }

  cancelAll(): void {
    this.epoch += 1;
    this.requests.clear();
  }

  listModels(): Promise<MemoryOrganizerModelRef[] | null> {
    return this.run(
      'models-list',
      () => this.service.listModels(),
      (result) => {
        const error = memoryOrganizerModelCatalogValidationError(result);
        if (error) throw new AppError('IPC_ERROR', error);
        return cloneMemoryOrganizerModelCatalog(result);
      },
    );
  }

  readSettings(): Promise<MemoryOrganizerSettings | null> {
    return this.run(
      'settings-read',
      () => this.service.readSettings(),
      (result) => {
        const error = memoryOrganizerSettingsValidationError(result);
        if (error) throw new AppError('IPC_ERROR', error);
        return cloneMemoryOrganizerSettings(result);
      },
    );
  }

  updateSettings(input: MemoryOrganizerSettingsUpdateInput): Promise<MemoryOrganizerSettings | null> {
    const inputError = memoryOrganizerSettingsUpdateInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detached = cloneMemoryOrganizerSettingsUpdateInput(input);
    return this.run(
      'settings-update',
      () => this.service.updateSettings(detached),
      (result) => {
        const error = memoryOrganizerSettingsValidationError(result)
          ?? memoryOrganizerSettingsUpdateCorrespondenceError(detached, result);
        if (error) throw new AppError('IPC_ERROR', error);
        return cloneMemoryOrganizerSettings(result);
      },
    );
  }

  readQuota(input: MemoryQuotaReadInput): Promise<MemoryQuotaSummary | null> {
    this.assertActiveWorkspace(input.workspacePath);
    const detached = { ...input };
    return this.run(
      'quota-read',
      () => this.service.readQuota(detached),
      (result) => {
        const error = memoryQuotaSummaryValidationError(result);
        if (error) throw new AppError('IPC_ERROR', error);
        return cloneMemoryQuotaSummary(result);
      },
    );
  }

  listHistory(input: MemoryOrganizerHistoryInput): Promise<MemoryOrganizerHistorySnapshot | null> {
    const inputError = memoryOrganizerHistoryInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detached = cloneMemoryOrganizerHistoryInput(input);
    return this.run(
      'history-list',
      () => this.service.listHistory(detached),
      (result) => {
        const error = memoryOrganizerHistorySnapshotValidationError(result)
          ?? memoryOrganizerHistoryCorrespondenceError(detached, result);
        if (error) throw new AppError('IPC_ERROR', error);
        return cloneMemoryOrganizerHistorySnapshot(result);
      },
    );
  }

  readRun(input: MemoryOrganizerRunReadInput): Promise<MemoryOrganizerRunDetail | null> {
    const inputError = memoryOrganizerRunReadInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detached = { ...input };
    return this.run(
      'run-read',
      () => this.service.readRun(detached),
      (result) => {
        const error = memoryOrganizerRunDetailValidationError(result);
        if (error || result.id !== detached.runId) {
          throw new AppError('IPC_ERROR', error ?? 'Memory Organizer returned another run');
        }
        return cloneMemoryOrganizerRunDetail(result);
      },
    );
  }

  runNow(input: MemoryOrganizerRunInput): Promise<MemoryOrganizerRunDetail | null> {
    const inputError = memoryOrganizerRunInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertActiveWorkspace(input.workspacePath);
    const detached = cloneMemoryOrganizerRunInput(input);
    return this.run(
      'run-now',
      () => this.service.runNow(detached),
      (result) => {
        const error = memoryOrganizerRunDetailValidationError(result);
        if (error
          || result.trigger !== 'manual'
          || result.settings.revision !== detached.expectedSettingsRevision
          || result.workspacePath !== detached.workspacePath) {
          throw new AppError('IPC_ERROR', error ?? 'Memory Organizer run does not match its request');
        }
        return cloneMemoryOrganizerRunDetail(result);
      },
    );
  }

  apply(input: MemoryOrganizerApplyInput): Promise<MemoryOrganizerApplyResult | null> {
    const inputError = memoryOrganizerApplyInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detached = cloneMemoryOrganizerApplyInput(input);
    return this.run(
      'apply',
      () => this.service.apply(detached),
      (result) => {
        const error = memoryOrganizerApplyResultValidationError(result)
          ?? memoryOrganizerApplyCorrespondenceError(detached, result);
        if (error) throw new AppError('IPC_ERROR', error);
        return cloneMemoryOrganizerApplyResult(result);
      },
    );
  }

  clearHistory(
    input: MemoryOrganizerHistoryClearInput,
  ): Promise<MemoryOrganizerHistoryClearResult | null> {
    const inputError = memoryOrganizerHistoryClearInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detached = { ...input };
    return this.run(
      'history-clear',
      () => this.service.clearHistory(detached),
      (result) => {
        const error = memoryOrganizerHistoryClearResultValidationError(result);
        if (error || result.historyRevision !== detached.expectedHistoryRevision + 1) {
          throw new AppError('IPC_ERROR', error ?? 'Memory Organizer history clear revision is invalid');
        }
        return { ...result, removedRunIds: [...result.removedRunIds] };
      },
    );
  }

  clearMemory(
    input: MemoryOrganizerClearMemoryInput,
  ): Promise<MemoryOrganizerClearMemoryResult | null> {
    const inputError = memoryOrganizerClearMemoryInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detached = { ...input };
    return this.run(
      'memory-clear',
      () => this.service.clearMemory(detached),
      (result) => {
        const error = memoryOrganizerClearMemoryResultValidationError(result);
        if (error || result.catalogRevision !== detached.expectedCatalogRevision + 1) {
          throw new AppError('IPC_ERROR', error ?? 'Memory clear catalog revision is invalid');
        }
        return { ...result };
      },
    );
  }

  private async run<TResult>(
    key: OrganizerRequestKey,
    execute: () => Promise<TResult>,
    validateAndClone: (result: TResult) => TResult,
  ): Promise<TResult | null> {
    const request = Symbol(key);
    const epoch = this.epoch;
    this.requests.set(key, request);
    try {
      const result = await execute();
      if (epoch !== this.epoch || this.requests.get(key) !== request) return null;
      return validateAndClone(result);
    } catch (cause) {
      if (epoch !== this.epoch || this.requests.get(key) !== request) return null;
      throw cause;
    } finally {
      if (this.requests.get(key) === request) this.requests.delete(key);
    }
  }

  private assertActiveWorkspace(workspacePath: string | null): void {
    if (workspacePath !== null && workspacePath !== this.activeWorkspacePath) {
      throw new AppError('VALIDATION_ERROR', 'Memory Organizer request is outside the active workspace', {
        expectedWorkspacePath: this.activeWorkspacePath,
        requestedWorkspacePath: workspacePath,
      });
    }
  }
}
