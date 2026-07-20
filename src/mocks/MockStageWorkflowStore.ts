import type {
  RestoreStageWorkflowDefaultsInput,
  StageWorkflowMutationInput,
  StageWorkflowSnapshot,
  StageWorkflowState,
  StoredStageDefinition,
} from '../domain/stageWorkflow';
import {
  cloneStageWorkflowSnapshot,
  cloneStageWorkflowState,
  projectStageWorkflowSnapshot,
  stageWorkflowLoadInputValidationError,
  stageWorkflowMutationValidationError,
  stageWorkflowRestoreDefaultsInputValidationError,
  stageWorkflowSnapshotValidationError,
  stageWorkflowStateValidationError,
} from '../domain/stageWorkflow';
import { projectProviderModelComposerCatalog } from '../domain/providerModelSettings';
import { AppError } from '../shared/types';
import { createStageWorkflowFixture } from './fixtures/stageWorkflowFixtures';
import type { ProviderModelStoreCapture } from './MockProviderModelStore';
import { MockProviderModelStore } from './MockProviderModelStore';

type StageWorkflowFixtureFactory = () => StageWorkflowState;

export interface StageIdentityCatalogEntry {
  id: string;
  enabled: boolean;
  required: boolean;
  label: string;
}

export interface StageIdentityCatalogCapture {
  generation: number;
  workspacePath: string;
  revision: number;
  stages: StageIdentityCatalogEntry[];
}

export class MockStageWorkflowStore {
  private readonly states = new Map<string, StageWorkflowState>();
  private generation = 0;

  constructor(
    private readonly providerModelStore: MockProviderModelStore,
    private readonly fixtureFactory: StageWorkflowFixtureFactory = createStageWorkflowFixture,
  ) {}

  getGeneration(): number {
    return this.generation;
  }

  assertGeneration(expected: number): void {
    if (expected !== this.generation) {
      throw new AppError('VALIDATION_ERROR', 'Stage workflow changed during the operation');
    }
  }

  captureIdentityCatalog(workspacePath: string): StageIdentityCatalogCapture {
    const inputError = stageWorkflowLoadInputValidationError({ workspacePath });
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const state = this.stateFor(workspacePath);
    return {
      generation: this.generation,
      workspacePath,
      revision: state.revision,
      stages: state.stages.map((stage) => ({
        id: stage.id,
        enabled: stage.enabled,
        required: stage.required,
        label: stage.label,
      })),
    };
  }

  assertIdentityCatalogCurrent(
    capture: StageIdentityCatalogCapture,
    expectedWorkspacePath: string = capture.workspacePath,
  ): void {
    const current = this.states.get(expectedWorkspacePath);
    if (
      capture.generation !== this.generation
      || capture.workspacePath !== expectedWorkspacePath
      || !current
      || capture.revision !== current.revision
    ) {
      throw new AppError('VALIDATION_ERROR', 'Stage workflow changed during the operation');
    }
  }

  read(
    workspacePath: string,
    providerCapture: ProviderModelStoreCapture = this.providerModelStore.captureVersionedSnapshot(),
  ): StageWorkflowSnapshot {
    const inputError = stageWorkflowLoadInputValidationError({ workspacePath });
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.providerModelStore.assertVersionedSnapshotCurrent(providerCapture);
    return this.project(workspacePath, this.stateFor(workspacePath), providerCapture);
  }

  mutate(
    input: StageWorkflowMutationInput,
    providerCapture: ProviderModelStoreCapture = this.providerModelStore.captureVersionedSnapshot(),
  ): StageWorkflowSnapshot {
    const inputError = stageWorkflowMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.providerModelStore.assertVersionedSnapshotCurrent(providerCapture);
    const current = this.stateFor(input.workspacePath);
    this.assertRevisions(
      current,
      input.expectedRevision,
      input.expectedModelCatalogRevision,
      providerCapture.revision,
    );

    const next = cloneStageWorkflowState(current);
    switch (input.action) {
      case 'create-stage':
        if (next.stages.some((stage) => stage.id === input.stage.id)) {
          throw new AppError('VALIDATION_ERROR', 'Stage ID already exists in this workspace');
        }
        this.assertPreferredModelAvailable(input.stage.preferredModelId, providerCapture);
        next.stages.push({ ...input.stage });
        break;
      case 'update-stage': {
        const stage = requireStage(next, input.stageId);
        this.assertPreferredModelAvailable(input.preferredModelId, providerCapture);
        stage.label = input.label;
        stage.description = input.description;
        stage.preferredModelId = input.preferredModelId;
        break;
      }
      case 'remove-stage':
        requireStage(next, input.stageId);
        next.stages = next.stages.filter((stage) => stage.id !== input.stageId);
        break;
      case 'toggle-stage':
        requireStage(next, input.stageId).enabled = input.enabled;
        break;
      case 'set-stage-required':
        requireStage(next, input.stageId).required = input.required;
        break;
      case 'reorder-stage':
        this.reorderStage(next, input.stageId, input.targetIndex);
        break;
      default:
        assertNever(input);
    }

    const stateError = stageWorkflowStateValidationError(next);
    if (stateError) throw new AppError('VALIDATION_ERROR', stateError);
    if (statesEqual(next, current)) {
      this.providerModelStore.assertVersionedSnapshotCurrent(providerCapture);
      return this.project(input.workspacePath, current, providerCapture);
    }
    next.revision = current.revision + 1;
    const projected = this.project(input.workspacePath, next, providerCapture);
    this.providerModelStore.assertVersionedSnapshotCurrent(providerCapture);
    this.states.set(input.workspacePath, cloneStageWorkflowState(next));
    return cloneStageWorkflowSnapshot(projected);
  }

  restoreDefaults(
    input: RestoreStageWorkflowDefaultsInput,
    providerCapture: ProviderModelStoreCapture = this.providerModelStore.captureVersionedSnapshot(),
  ): StageWorkflowSnapshot {
    const inputError = stageWorkflowRestoreDefaultsInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.providerModelStore.assertVersionedSnapshotCurrent(providerCapture);
    const current = this.stateFor(input.workspacePath);
    this.assertRevisions(
      current,
      input.expectedRevision,
      input.expectedModelCatalogRevision,
      providerCapture.revision,
    );
    const restored = this.createFixtureState();
    if (stageArraysEqual(restored.stages, current.stages)) {
      this.providerModelStore.assertVersionedSnapshotCurrent(providerCapture);
      return this.project(input.workspacePath, current, providerCapture);
    }
    restored.revision = current.revision + 1;
    const projected = this.project(input.workspacePath, restored, providerCapture);
    this.providerModelStore.assertVersionedSnapshotCurrent(providerCapture);
    this.states.set(input.workspacePath, cloneStageWorkflowState(restored));
    return cloneStageWorkflowSnapshot(projected);
  }

  reset(): void {
    this.generation += 1;
    this.states.clear();
  }

  private stateFor(workspacePath: string): StageWorkflowState {
    const existing = this.states.get(workspacePath);
    if (existing) return existing;
    const fixture = this.createFixtureState();
    this.states.set(workspacePath, cloneStageWorkflowState(fixture));
    return this.states.get(workspacePath)!;
  }

  private createFixtureState(): StageWorkflowState {
    const fixture = this.fixtureFactory();
    const validationError = stageWorkflowStateValidationError(fixture);
    if (validationError) throw new Error(validationError);
    return cloneStageWorkflowState(fixture);
  }

  private project(
    workspacePath: string,
    state: StageWorkflowState,
    providerCapture: ProviderModelStoreCapture,
  ): StageWorkflowSnapshot {
    const snapshot = projectStageWorkflowSnapshot(workspacePath, state, providerCapture.snapshot);
    const validationError = stageWorkflowSnapshotValidationError(snapshot);
    if (validationError) throw new AppError('VALIDATION_ERROR', validationError);
    return cloneStageWorkflowSnapshot(snapshot);
  }

  private assertRevisions(
    state: StageWorkflowState,
    expectedRevision: number,
    expectedModelCatalogRevision: number,
    modelCatalogRevision: number,
  ): void {
    if (expectedRevision !== state.revision) {
      throw new AppError('VALIDATION_ERROR', 'Stage workflow revision is stale');
    }
    if (expectedModelCatalogRevision !== modelCatalogRevision) {
      throw new AppError('VALIDATION_ERROR', 'Stage Model catalog revision is stale');
    }
  }

  private assertPreferredModelAvailable(
    modelId: string,
    providerCapture: ProviderModelStoreCapture,
  ): void {
    const catalog = projectProviderModelComposerCatalog(providerCapture.snapshot);
    if (!catalog.models.some((model) => model.id === modelId)) {
      throw new AppError('VALIDATION_ERROR', 'Preferred Stage Model is unavailable');
    }
  }

  private reorderStage(state: StageWorkflowState, stageId: string, targetIndex: number): void {
    const currentIndex = state.stages.findIndex((stage) => stage.id === stageId);
    if (currentIndex < 0) throw new AppError('NOT_FOUND', 'Stage definition was not found');
    if (targetIndex >= state.stages.length) {
      throw new AppError('VALIDATION_ERROR', 'Stage target index is outside the workflow');
    }
    if (currentIndex === targetIndex) return;
    const [stage] = state.stages.splice(currentIndex, 1);
    state.stages.splice(targetIndex, 0, stage);
  }
}

function requireStage(state: StageWorkflowState, stageId: string): StoredStageDefinition {
  const stage = state.stages.find((candidate) => candidate.id === stageId);
  if (!stage) throw new AppError('NOT_FOUND', 'Stage definition was not found');
  return stage;
}

function statesEqual(left: StageWorkflowState, right: StageWorkflowState): boolean {
  return left.revision === right.revision && stageArraysEqual(left.stages, right.stages);
}

function stageArraysEqual(
  left: readonly StoredStageDefinition[],
  right: readonly StoredStageDefinition[],
): boolean {
  return left.length === right.length
    && left.every((stage, index) => stageEqual(stage, right[index]));
}

function stageEqual(left: StoredStageDefinition, right: StoredStageDefinition | undefined): boolean {
  return Boolean(right)
    && left.id === right?.id
    && left.enabled === right.enabled
    && left.required === right.required
    && left.label === right.label
    && left.description === right.description
    && left.preferredModelId === right.preferredModelId;
}

function assertNever(value: never): never {
  throw new AppError('VALIDATION_ERROR', `Unhandled Stage workflow action: ${String(value)}`);
}
