import type { StageWorkflowService } from '../contracts/StageWorkflowService';
import type {
  LoadStageWorkflowInput,
  RestoreStageWorkflowDefaultsInput,
  StageWorkflowMutationInput,
  StageWorkflowSnapshot,
} from '../domain/stageWorkflow';
import {
  cloneStageWorkflowMutationInput,
  stageWorkflowLoadInputValidationError,
  stageWorkflowMutationValidationError,
  stageWorkflowRestoreDefaultsInputValidationError,
} from '../domain/stageWorkflow';
import { MockProviderModelStore } from '../mocks/MockProviderModelStore';
import { MockStageWorkflowStore } from '../mocks/MockStageWorkflowStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

export class MockStageWorkflowService implements StageWorkflowService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockStageWorkflowStore,
    private readonly providerModelStore: MockProviderModelStore,
  ) {}

  async loadWorkflow(input: LoadStageWorkflowInput): Promise<StageWorkflowSnapshot> {
    const inputError = stageWorkflowLoadInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detachedInput = { ...input };
    const generation = this.store.getGeneration();
    const providerCapture = this.providerModelStore.captureVersionedSnapshot();
    await this.prepare('stageWorkflow.load', 45);
    this.assertCurrent(generation, providerCapture);
    return this.store.read(detachedInput.workspacePath, providerCapture);
  }

  async mutateWorkflow(input: StageWorkflowMutationInput): Promise<StageWorkflowSnapshot> {
    const inputError = stageWorkflowMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detachedInput = cloneStageWorkflowMutationInput(input);
    const generation = this.store.getGeneration();
    const providerCapture = this.providerModelStore.captureVersionedSnapshot();
    await this.prepare(`stageWorkflow.${input.action}`, 70);
    this.assertCurrent(generation, providerCapture);
    return this.store.mutate(detachedInput, providerCapture);
  }

  async restoreDefaults(input: RestoreStageWorkflowDefaultsInput): Promise<StageWorkflowSnapshot> {
    const inputError = stageWorkflowRestoreDefaultsInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detachedInput = { ...input };
    const generation = this.store.getGeneration();
    const providerCapture = this.providerModelStore.captureVersionedSnapshot();
    await this.prepare('stageWorkflow.restore-defaults', 70);
    this.assertCurrent(generation, providerCapture);
    return this.store.restoreDefaults(detachedInput, providerCapture);
  }

  reset(): void {
    this.store.reset();
  }

  private assertCurrent(
    generation: number,
    providerCapture: ReturnType<MockProviderModelStore['captureVersionedSnapshot']>,
  ): void {
    this.store.assertGeneration(generation);
    this.providerModelStore.assertVersionedSnapshotCurrent(providerCapture);
  }

  private async prepare(operation: string, delayMs: number): Promise<void> {
    this.runtime.logEvent(operation);
    this.runtime.maybeThrow(operation);
    await this.runtime.delay(delayMs);
  }
}
