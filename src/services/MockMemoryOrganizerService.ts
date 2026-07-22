import type { MemoryOrganizerService } from '../contracts/MemoryOrganizerService';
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
} from '../domain/memoryOrganizer';
import {
  cloneMemoryOrganizerApplyInput,
  cloneMemoryOrganizerHistoryInput,
  cloneMemoryOrganizerModelCatalog,
  cloneMemoryOrganizerRunInput,
  cloneMemoryOrganizerSettingsUpdateInput,
  memoryOrganizerApplyInputValidationError,
  memoryOrganizerApplyResultValidationError,
  memoryOrganizerClearMemoryInputValidationError,
  memoryOrganizerClearMemoryResultValidationError,
  memoryOrganizerHistoryClearInputValidationError,
  memoryOrganizerHistoryClearResultValidationError,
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
  projectMemoryOrganizerModelCatalog,
} from '../domain/memoryOrganizer';
import { MockMemoryStore } from '../mocks/MockMemoryStore';
import {
  MockProviderModelStore,
  type ProviderModelStoreCapture,
} from '../mocks/MockProviderModelStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

const READ_DELAY_MS = 30;
const SETTINGS_DELAY_MS = 45;
const RUN_DELAY_MS = 90;
const APPLY_DELAY_MS = 70;
const CLEAR_DELAY_MS = 55;

export class MockMemoryOrganizerService implements MemoryOrganizerService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly memoryStore: MockMemoryStore = new MockMemoryStore(),
    private readonly providerStore: MockProviderModelStore = new MockProviderModelStore(runtime),
  ) {}

  async listModels(): Promise<MemoryOrganizerModelRef[]> {
    const capture = this.providerStore.captureVersionedSnapshot();
    await this.prepare('memory.organizer.models.list', READ_DELAY_MS);
    this.providerStore.assertVersionedSnapshotCurrent(capture);
    const models = projectMemoryOrganizerModelCatalog(capture.snapshot);
    const error = memoryOrganizerModelCatalogValidationError(models);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneMemoryOrganizerModelCatalog(models);
  }

  async readSettings(): Promise<MemoryOrganizerSettings> {
    const generation = this.memoryStore.getGeneration();
    await this.prepare('memory.organizer.settings.read', READ_DELAY_MS);
    this.memoryStore.assertGeneration(generation);
    const settings = this.memoryStore.readOrganizerSettings();
    const error = memoryOrganizerSettingsValidationError(settings);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return settings;
  }

  async updateSettings(input: MemoryOrganizerSettingsUpdateInput): Promise<MemoryOrganizerSettings> {
    const inputError = memoryOrganizerSettingsUpdateInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detachedInput = cloneMemoryOrganizerSettingsUpdateInput(input);
    const providerCapture = this.providerStore.captureVersionedSnapshot();
    this.assertAvailableModel(detachedInput.draft.model, providerCapture);
    this.runtime.logEvent('memory.organizer.settings.update');
    this.runtime.maybeThrow('memory.organizer.settings.update');
    const transaction = this.memoryStore.beginOrganizerSettingsUpdate(
      detachedInput,
      this.runtime.nextId('memory-organizer-settings'),
    );
    try {
      await this.runtime.delay(SETTINGS_DELAY_MS);
      this.memoryStore.assertGeneration(transaction.generation);
      this.providerStore.assertVersionedSnapshotCurrent(providerCapture);
      const settings = this.memoryStore.completeOrganizerSettingsUpdate(transaction, this.runtime.isoNow());
      const resultError = memoryOrganizerSettingsValidationError(settings)
        ?? memoryOrganizerSettingsUpdateCorrespondenceError(detachedInput, settings);
      if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
      return settings;
    } catch (cause) {
      this.memoryStore.rollbackOrganizerSettingsUpdate(transaction);
      throw cause;
    }
  }

  async readQuota(input: MemoryQuotaReadInput): Promise<MemoryQuotaSummary> {
    const detachedInput = { ...input };
    if (detachedInput.workspacePath !== null
      && (typeof detachedInput.workspacePath !== 'string' || !detachedInput.workspacePath.trim())) {
      throw new AppError('VALIDATION_ERROR', 'Memory quota workspace is invalid');
    }
    const generation = this.memoryStore.getGeneration();
    await this.prepare('memory.organizer.quota.read', READ_DELAY_MS);
    this.memoryStore.assertGeneration(generation);
    const quota = this.memoryStore.readOrganizerQuota(detachedInput, this.runtime.isoNow());
    const error = memoryQuotaSummaryValidationError(quota);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return quota;
  }

  async listHistory(input: MemoryOrganizerHistoryInput): Promise<MemoryOrganizerHistorySnapshot> {
    const inputError = memoryOrganizerHistoryInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detachedInput = cloneMemoryOrganizerHistoryInput(input);
    const generation = this.memoryStore.getGeneration();
    await this.prepare('memory.organizer.history.list', READ_DELAY_MS);
    this.memoryStore.assertGeneration(generation);
    const snapshot = this.memoryStore.listOrganizerHistory(detachedInput);
    const resultError = memoryOrganizerHistorySnapshotValidationError(snapshot);
    if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
    return snapshot;
  }

  async readRun(input: MemoryOrganizerRunReadInput): Promise<MemoryOrganizerRunDetail> {
    const inputError = memoryOrganizerRunReadInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detachedInput = { ...input };
    const generation = this.memoryStore.getGeneration();
    await this.prepare('memory.organizer.run.read', READ_DELAY_MS);
    this.memoryStore.assertGeneration(generation);
    const run = this.memoryStore.readOrganizerRun(detachedInput);
    const resultError = memoryOrganizerRunDetailValidationError(run);
    if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
    return run;
  }

  async runNow(input: MemoryOrganizerRunInput): Promise<MemoryOrganizerRunDetail> {
    const inputError = memoryOrganizerRunInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detachedInput = cloneMemoryOrganizerRunInput(input);
    const settings = this.memoryStore.readOrganizerSettings();
    const providerCapture = this.providerStore.captureVersionedSnapshot();
    this.assertAvailableModel(settings.model, providerCapture, true);
    this.runtime.logEvent('memory.organizer.run');
    this.runtime.maybeThrow('memory.organizer.run');
    const transaction = this.memoryStore.beginOrganizerRun(
      detachedInput,
      this.runtime.nextId('memory-organizer-run-operation'),
      this.runtime.nextId('memory-organizer-run'),
      this.runtime.isoNow(),
    );
    try {
      await this.runtime.delay(RUN_DELAY_MS);
      this.memoryStore.assertGeneration(transaction.generation);
      this.providerStore.assertVersionedSnapshotCurrent(providerCapture);
      const run = this.memoryStore.completeOrganizerRun(transaction, this.runtime.isoNow());
      const resultError = memoryOrganizerRunDetailValidationError(run);
      if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
      return run;
    } catch (cause) {
      this.memoryStore.failOrganizerRun(transaction, this.runtime.isoNow(), cause);
      throw cause;
    }
  }

  async apply(input: MemoryOrganizerApplyInput): Promise<MemoryOrganizerApplyResult> {
    const inputError = memoryOrganizerApplyInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detachedInput = cloneMemoryOrganizerApplyInput(input);
    this.runtime.logEvent('memory.organizer.apply');
    this.runtime.maybeThrow('memory.organizer.apply');
    const transaction = this.memoryStore.beginOrganizerApply(
      detachedInput,
      this.runtime.nextId('memory-organizer-apply'),
    );
    try {
      await this.runtime.delay(APPLY_DELAY_MS);
      this.memoryStore.assertGeneration(transaction.generation);
      const result = this.memoryStore.completeOrganizerApply(transaction, this.runtime.isoNow());
      const resultError = memoryOrganizerApplyResultValidationError(result);
      if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
      return result;
    } catch (cause) {
      this.memoryStore.rollbackOrganizerApply(transaction);
      throw cause;
    }
  }

  async clearHistory(input: MemoryOrganizerHistoryClearInput): Promise<MemoryOrganizerHistoryClearResult> {
    const inputError = memoryOrganizerHistoryClearInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detachedInput = { ...input };
    this.runtime.logEvent('memory.organizer.history.clear');
    this.runtime.maybeThrow('memory.organizer.history.clear');
    const transaction = this.memoryStore.beginOrganizerHistoryClear(
      detachedInput,
      this.runtime.nextId('memory-organizer-history-clear'),
    );
    try {
      await this.runtime.delay(CLEAR_DELAY_MS);
      this.memoryStore.assertGeneration(transaction.generation);
      const result = this.memoryStore.completeOrganizerHistoryClear(transaction);
      const resultError = memoryOrganizerHistoryClearResultValidationError(result);
      if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
      return result;
    } catch (cause) {
      this.memoryStore.rollbackOrganizerHistoryClear(transaction);
      throw cause;
    }
  }

  async clearMemory(input: MemoryOrganizerClearMemoryInput): Promise<MemoryOrganizerClearMemoryResult> {
    const inputError = memoryOrganizerClearMemoryInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detachedInput = { ...input };
    this.runtime.logEvent('memory.organizer.memory.clear');
    this.runtime.maybeThrow('memory.organizer.memory.clear');
    const transaction = this.memoryStore.beginOrganizerMemoryClear(
      detachedInput,
      this.runtime.nextId('memory-organizer-memory-clear'),
    );
    try {
      await this.runtime.delay(CLEAR_DELAY_MS);
      this.memoryStore.assertGeneration(transaction.generation);
      const result = this.memoryStore.completeOrganizerMemoryClear(transaction);
      const resultError = memoryOrganizerClearMemoryResultValidationError(result);
      if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
      return result;
    } catch (cause) {
      this.memoryStore.rollbackOrganizerMemoryClear(transaction);
      throw cause;
    }
  }

  reset(): void {
    this.memoryStore.reset();
  }

  private assertAvailableModel(
    model: MemoryOrganizerModelRef | null,
    capture: ProviderModelStoreCapture,
    required = false,
  ): void {
    if (!model) {
      if (required) throw new AppError('VALIDATION_ERROR', 'Memory Organizer requires an available Model');
      return;
    }
    const available = projectMemoryOrganizerModelCatalog(capture.snapshot).find((candidate) => (
      candidate.id === model.id && candidate.providerId === model.providerId
    ));
    if (!available || available.label !== model.label) {
      throw new AppError('VALIDATION_ERROR', 'Memory Organizer Model is unavailable');
    }
  }

  private async prepare(operation: string, delayMs: number): Promise<void> {
    this.runtime.logEvent(operation);
    this.runtime.maybeThrow(operation);
    await this.runtime.delay(delayMs);
  }
}
