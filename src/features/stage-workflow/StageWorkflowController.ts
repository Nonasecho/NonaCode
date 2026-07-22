import type { StageWorkflowService } from '../../contracts/StageWorkflowService';
import type {
  RestoreStageWorkflowDefaultsInput,
  RetriableStageWorkflowOperation,
  StageWorkflowMutationInput,
  StageWorkflowSnapshot,
} from '../../domain/stageWorkflow';
import {
  cloneRetriableStageWorkflowMutation,
  cloneStageWorkflowSnapshot,
  stageWorkflowLoadInputValidationError,
  stageWorkflowMutationValidationError,
  stageWorkflowRestoreDefaultsInputValidationError,
  stageWorkflowSnapshotValidationError,
} from '../../domain/stageWorkflow';
import { AppError } from '../../shared/types';

export class StageWorkflowController {
  private activeWorkspacePath: string | null = null;
  private readEpoch = 0;
  private mutationEpoch = 0;

  constructor(private readonly service: StageWorkflowService) {}

  setActiveWorkspace(workspacePath: string | null): void {
    const normalized = workspacePath?.trim() || null;
    if (normalized !== null) {
      const inputError = stageWorkflowLoadInputValidationError({ workspacePath: normalized });
      if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    }
    if (normalized === this.activeWorkspacePath) return;
    this.activeWorkspacePath = normalized;
    this.cancelAll();
  }

  cancelAll(): void {
    this.readEpoch += 1;
    this.mutationEpoch += 1;
  }

  async refresh(): Promise<StageWorkflowSnapshot | null> {
    const workspacePath = this.requireActiveWorkspace();
    const epoch = ++this.readEpoch;
    try {
      const snapshot = await this.service.loadWorkflow({ workspacePath });
      if (epoch !== this.readEpoch || workspacePath !== this.activeWorkspacePath) return null;
      validateSnapshot(snapshot, workspacePath);
      return cloneStageWorkflowSnapshot(snapshot);
    } catch (error) {
      if (epoch !== this.readEpoch || workspacePath !== this.activeWorkspacePath) return null;
      throw error;
    }
  }

  async mutate(input: StageWorkflowMutationInput): Promise<StageWorkflowSnapshot | null> {
    const inputError = stageWorkflowMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertActiveScope(input.workspacePath);
    const workspacePath = input.workspacePath;
    const epoch = ++this.mutationEpoch;
    this.readEpoch += 1;
    try {
      const snapshot = await this.service.mutateWorkflow(input);
      if (epoch !== this.mutationEpoch || workspacePath !== this.activeWorkspacePath) return null;
      validateMutationSnapshot(snapshot, input);
      return cloneStageWorkflowSnapshot(snapshot);
    } catch (error) {
      if (epoch !== this.mutationEpoch || workspacePath !== this.activeWorkspacePath) return null;
      throw error;
    }
  }

  async restoreDefaults(
    input: RestoreStageWorkflowDefaultsInput,
  ): Promise<StageWorkflowSnapshot | null> {
    const inputError = stageWorkflowRestoreDefaultsInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertActiveScope(input.workspacePath);
    const workspacePath = input.workspacePath;
    const epoch = ++this.mutationEpoch;
    this.readEpoch += 1;
    try {
      const snapshot = await this.service.restoreDefaults(input);
      if (epoch !== this.mutationEpoch || workspacePath !== this.activeWorkspacePath) return null;
      validateMutationSnapshot(snapshot, input);
      return cloneStageWorkflowSnapshot(snapshot);
    } catch (error) {
      if (epoch !== this.mutationEpoch || workspacePath !== this.activeWorkspacePath) return null;
      throw error;
    }
  }

  retriableMutation(
    input: StageWorkflowMutationInput,
  ): RetriableStageWorkflowOperation | null {
    const inputError = stageWorkflowMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertActiveScope(input.workspacePath);
    const retryInput = cloneRetriableStageWorkflowMutation(input);
    return retryInput ? { operation: 'mutation', input: retryInput } : null;
  }

  retriableRestore(
    input: RestoreStageWorkflowDefaultsInput,
  ): RetriableStageWorkflowOperation {
    const inputError = stageWorkflowRestoreDefaultsInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertActiveScope(input.workspacePath);
    return { operation: 'restore-defaults', input: { ...input } };
  }

  private requireActiveWorkspace(): string {
    if (!this.activeWorkspacePath) {
      throw new AppError('VALIDATION_ERROR', 'Stage workflow requires an active workspace');
    }
    return this.activeWorkspacePath;
  }

  private assertActiveScope(workspacePath: string): void {
    if (!this.activeWorkspacePath || workspacePath !== this.activeWorkspacePath) {
      throw new AppError('VALIDATION_ERROR', 'Stage workflow input does not match the active workspace');
    }
  }
}

function validateSnapshot(snapshot: StageWorkflowSnapshot, expectedWorkspacePath: string): void {
  const validationError = stageWorkflowSnapshotValidationError(snapshot);
  if (validationError) throw new AppError('IPC_ERROR', validationError);
  if (snapshot.workspacePath !== expectedWorkspacePath) {
    throw new AppError('IPC_ERROR', 'Stage workflow result workspace is invalid');
  }
}

function validateMutationSnapshot(
  snapshot: StageWorkflowSnapshot,
  input: RestoreStageWorkflowDefaultsInput,
): void {
  validateSnapshot(snapshot, input.workspacePath);
  if (snapshot.revision !== input.expectedRevision && snapshot.revision !== input.expectedRevision + 1) {
    throw new AppError('IPC_ERROR', 'Stage workflow result revision is invalid');
  }
  if (snapshot.modelCatalogRevision !== input.expectedModelCatalogRevision) {
    throw new AppError('IPC_ERROR', 'Stage workflow result Model catalog revision is invalid');
  }
  if (snapshot.skillCatalogRevision !== input.expectedSkillCatalogRevision) {
    throw new AppError('IPC_ERROR', 'Stage workflow result Skill catalog revision is invalid');
  }
}
