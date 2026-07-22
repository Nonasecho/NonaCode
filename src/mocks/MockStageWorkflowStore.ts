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
  cloneStoredStageDefinition,
  projectStageWorkflowSnapshot,
  stageWorkflowLoadInputValidationError,
  stageWorkflowMutationValidationError,
  stageWorkflowRestoreDefaultsInputValidationError,
  stageWorkflowSnapshotValidationError,
  stageWorkflowStateValidationError,
} from '../domain/stageWorkflow';
import { projectProviderModelComposerCatalog } from '../domain/providerModelSettings';
import { skillLibraryIdValidationError } from '../domain/skillLibrary';
import { AppError } from '../shared/types';
import { createStageWorkflowFixture } from './fixtures/stageWorkflowFixtures';
import type { ProviderModelStoreCapture } from './MockProviderModelStore';
import { MockProviderModelStore } from './MockProviderModelStore';
import type { SkillLibraryStoreCapture } from './MockSkillLibraryStore';
import { MockSkillLibraryStore } from './MockSkillLibraryStore';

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

export interface StageSkillBindingReference {
  workspacePath: string;
  stageId: string;
  stageLabel: string;
}

export interface StageSkillBindingCapture {
  generation: number;
  skillId: string;
  workspaceRevisions: Array<{ workspacePath: string; revision: number }>;
  references: StageSkillBindingReference[];
}

export interface StageSkillBindingInspector {
  captureSkillBindings(skillId: string): StageSkillBindingCapture;
  assertSkillBindingCaptureCurrent(capture: StageSkillBindingCapture): void;
}

export class MockStageWorkflowStore {
  private readonly states = new Map<string, StageWorkflowState>();
  private generation = 0;

  constructor(
    private readonly providerModelStore: MockProviderModelStore,
    private readonly skillLibraryStore: MockSkillLibraryStore = new MockSkillLibraryStore(),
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
    skillCapture: SkillLibraryStoreCapture = this.skillLibraryStore.captureVersionedSnapshot(),
  ): StageWorkflowSnapshot {
    const inputError = stageWorkflowLoadInputValidationError({ workspacePath });
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.providerModelStore.assertVersionedSnapshotCurrent(providerCapture);
    this.skillLibraryStore.assertVersionedSnapshotCurrent(skillCapture);
    return this.project(workspacePath, this.stateFor(workspacePath), providerCapture, skillCapture);
  }

  mutate(
    input: StageWorkflowMutationInput,
    providerCapture: ProviderModelStoreCapture = this.providerModelStore.captureVersionedSnapshot(),
    skillCapture: SkillLibraryStoreCapture = this.skillLibraryStore.captureVersionedSnapshot(),
  ): StageWorkflowSnapshot {
    const inputError = stageWorkflowMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.providerModelStore.assertVersionedSnapshotCurrent(providerCapture);
    this.skillLibraryStore.assertVersionedSnapshotCurrent(skillCapture);
    const current = this.stateFor(input.workspacePath);
    this.assertRevisions(
      current,
      input.expectedRevision,
      input.expectedModelCatalogRevision,
      providerCapture.revision,
      input.expectedSkillCatalogRevision,
      skillCapture.catalogRevision,
    );

    const next = cloneStageWorkflowState(current);
    switch (input.action) {
      case 'create-stage':
        if (next.stages.some((stage) => stage.id === input.stage.id)) {
          throw new AppError('VALIDATION_ERROR', 'Stage ID already exists in this workspace');
        }
        this.assertPreferredModelAvailable(input.stage.preferredModelId, providerCapture);
        this.assertSkillsAvailable(input.stage.skillIds, skillCapture);
        next.stages.push(cloneStoredStageDefinition(input.stage));
        break;
      case 'update-stage': {
        const stage = requireStage(next, input.stageId);
        this.assertPreferredModelAvailable(input.preferredModelId, providerCapture);
        this.assertSkillsAvailable(input.skillIds, skillCapture);
        stage.label = input.label;
        stage.description = input.description;
        stage.preferredModelId = input.preferredModelId;
        stage.skillIds = [...input.skillIds];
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
      this.skillLibraryStore.assertVersionedSnapshotCurrent(skillCapture);
      return this.project(input.workspacePath, current, providerCapture, skillCapture);
    }
    next.revision = current.revision + 1;
    const projected = this.project(input.workspacePath, next, providerCapture, skillCapture);
    this.providerModelStore.assertVersionedSnapshotCurrent(providerCapture);
    this.skillLibraryStore.assertVersionedSnapshotCurrent(skillCapture);
    this.states.set(input.workspacePath, cloneStageWorkflowState(next));
    return cloneStageWorkflowSnapshot(projected);
  }

  restoreDefaults(
    input: RestoreStageWorkflowDefaultsInput,
    providerCapture: ProviderModelStoreCapture = this.providerModelStore.captureVersionedSnapshot(),
    skillCapture: SkillLibraryStoreCapture = this.skillLibraryStore.captureVersionedSnapshot(),
  ): StageWorkflowSnapshot {
    const inputError = stageWorkflowRestoreDefaultsInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.providerModelStore.assertVersionedSnapshotCurrent(providerCapture);
    this.skillLibraryStore.assertVersionedSnapshotCurrent(skillCapture);
    const current = this.stateFor(input.workspacePath);
    this.assertRevisions(
      current,
      input.expectedRevision,
      input.expectedModelCatalogRevision,
      providerCapture.revision,
      input.expectedSkillCatalogRevision,
      skillCapture.catalogRevision,
    );
    const restored = this.createFixtureState();
    if (stageArraysEqual(restored.stages, current.stages)) {
      this.providerModelStore.assertVersionedSnapshotCurrent(providerCapture);
      this.skillLibraryStore.assertVersionedSnapshotCurrent(skillCapture);
      return this.project(input.workspacePath, current, providerCapture, skillCapture);
    }
    restored.revision = current.revision + 1;
    const projected = this.project(input.workspacePath, restored, providerCapture, skillCapture);
    this.providerModelStore.assertVersionedSnapshotCurrent(providerCapture);
    this.skillLibraryStore.assertVersionedSnapshotCurrent(skillCapture);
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
    skillCapture: SkillLibraryStoreCapture,
  ): StageWorkflowSnapshot {
    const snapshot = projectStageWorkflowSnapshot(
      workspacePath,
      state,
      providerCapture.snapshot,
      skillCapture.snapshot,
    );
    const validationError = stageWorkflowSnapshotValidationError(snapshot);
    if (validationError) throw new AppError('VALIDATION_ERROR', validationError);
    return cloneStageWorkflowSnapshot(snapshot);
  }

  private assertRevisions(
    state: StageWorkflowState,
    expectedRevision: number,
    expectedModelCatalogRevision: number,
    modelCatalogRevision: number,
    expectedSkillCatalogRevision: number,
    skillCatalogRevision: number,
  ): void {
    if (expectedRevision !== state.revision) {
      throw new AppError('VALIDATION_ERROR', 'Stage workflow revision is stale');
    }
    if (expectedModelCatalogRevision !== modelCatalogRevision) {
      throw new AppError('VALIDATION_ERROR', 'Stage Model catalog revision is stale');
    }
    if (expectedSkillCatalogRevision !== skillCatalogRevision) {
      throw new AppError('VALIDATION_ERROR', 'Stage Skill catalog revision is stale');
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

  captureSkillBindings(skillId: string): StageSkillBindingCapture {
    const inputError = skillLibraryIdValidationError(skillId);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const workspaceRevisions = [...this.states.entries()]
      .map(([workspacePath, state]) => ({ workspacePath, revision: state.revision }))
      .sort((left, right) => left.workspacePath.localeCompare(right.workspacePath));
    const references = [...this.states.entries()]
      .flatMap(([workspacePath, state]) => state.stages
        .filter((stage) => stage.skillIds.includes(skillId))
        .map((stage) => ({
          workspacePath,
          stageId: stage.id,
          stageLabel: stage.label,
        })))
      .sort((left, right) => (
        left.workspacePath.localeCompare(right.workspacePath)
        || left.stageId.localeCompare(right.stageId)
      ));
    return {
      generation: this.generation,
      skillId,
      workspaceRevisions,
      references,
    };
  }

  assertSkillBindingCaptureCurrent(capture: StageSkillBindingCapture): void {
    const inputError = skillLibraryIdValidationError(capture.skillId);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const current = this.captureSkillBindings(capture.skillId);
    if (
      capture.generation !== current.generation
      || capture.workspaceRevisions.length !== current.workspaceRevisions.length
      || capture.workspaceRevisions.some((entry, index) => {
        const currentEntry = current.workspaceRevisions[index];
        return !currentEntry
          || entry.workspacePath !== currentEntry.workspacePath
          || entry.revision !== currentEntry.revision;
      })
      || capture.references.length !== current.references.length
      || capture.references.some((reference, index) => {
        const currentReference = current.references[index];
        return !currentReference
          || reference.workspacePath !== currentReference.workspacePath
          || reference.stageId !== currentReference.stageId
          || reference.stageLabel !== currentReference.stageLabel;
      })
    ) {
      throw new AppError('VALIDATION_ERROR', 'Stage Skill bindings changed during the operation');
    }
  }

  getSkillLibraryStore(): MockSkillLibraryStore {
    return this.skillLibraryStore;
  }

  private assertSkillsAvailable(
    skillIds: readonly string[],
    skillCapture: SkillLibraryStoreCapture,
  ): void {
    const available = new Set(skillCapture.snapshot.skills.map((skill) => skill.id));
    if (skillIds.some((skillId) => !available.has(skillId))) {
      throw new AppError('VALIDATION_ERROR', 'Bound Stage Skill is unavailable');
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
    && left.preferredModelId === right.preferredModelId
    && left.skillIds.length === right.skillIds.length
    && left.skillIds.every((skillId, index) => skillId === right.skillIds[index]);
}

function assertNever(value: never): never {
  throw new AppError('VALIDATION_ERROR', `Unhandled Stage workflow action: ${String(value)}`);
}
