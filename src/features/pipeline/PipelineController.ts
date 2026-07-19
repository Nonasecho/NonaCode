import type { PipelineService } from '../../contracts/PipelineService';
import type {
  CreatePipelineInput,
  PipelineCapabilities,
  PipelineDetail,
  PipelineLifecycleMutationInput,
  PipelineLifecycleMutationResult,
  PipelineLifecycleScopeInput,
  PipelineLifecycleSnapshot,
  PipelineSummary,
} from '../../domain/pipeline';
import {
  clonePipelineDetail,
  clonePipelineLifecycleMutationResult,
  clonePipelineLifecycleSnapshot,
  pipelineLifecycleMutationResultValidationError,
  pipelineLifecycleSnapshotValidationError,
} from '../../domain/pipeline';
import { AppError } from '../../shared/types';

/** Coordinates workspace-scoped ledger requests without allowing late results to replace current state. */
export class PipelineController {
  private activeWorkspacePath: string | null = null;
  private workspaceEpoch = 0;
  private listRequestEpoch = 0;
  private detailRequestEpoch = 0;
  private lifecycleRequestEpoch = 0;
  private lifecycleMutationEpoch = 0;
  private selectedPipelineId: string | null = null;

  constructor(private readonly service: PipelineService) {}

  getCapabilities(): PipelineCapabilities {
    return { ...this.service.capabilities };
  }

  setActiveWorkspacePath(path: string | null): void {
    if (path === this.activeWorkspacePath) {
      return;
    }
    this.activeWorkspacePath = path;
    this.workspaceEpoch += 1;
    this.listRequestEpoch += 1;
    this.detailRequestEpoch += 1;
    this.lifecycleRequestEpoch += 1;
    this.lifecycleMutationEpoch += 1;
    this.selectedPipelineId = null;
  }

  getActiveWorkspacePath(): string | null {
    return this.activeWorkspacePath;
  }

  getSelectedPipelineId(): string | null {
    return this.selectedPipelineId;
  }

  clearDetailSelection(): void {
    if (this.selectedPipelineId === null) return;
    this.selectedPipelineId = null;
    this.detailRequestEpoch += 1;
    this.lifecycleRequestEpoch += 1;
    this.lifecycleMutationEpoch += 1;
  }

  async refresh(cwd: string): Promise<PipelineSummary[] | null> {
    const epoch = ++this.listRequestEpoch;
    try {
      const pipelines = await this.service.queryActive(cwd);
      if (epoch !== this.listRequestEpoch || this.activeWorkspacePath !== cwd) {
        return null;
      }
      return pipelines;
    } catch (error) {
      if (epoch !== this.listRequestEpoch || this.activeWorkspacePath !== cwd) {
        return null;
      }
      throw error;
    }
  }

  async loadDetail(pipelineId: string): Promise<PipelineDetail | null> {
    if (!this.activeWorkspacePath) {
      throw new AppError('VALIDATION_ERROR', 'Cannot load Pipeline detail without an active workspace');
    }
    this.selectPipeline(pipelineId);
    const epoch = ++this.detailRequestEpoch;
    try {
      const detail = await this.service.queryDetail(pipelineId);
      if (epoch !== this.detailRequestEpoch || this.selectedPipelineId !== pipelineId) {
        return null;
      }
      validatePipelineDetail(detail, pipelineId, this.activeWorkspacePath);
      return clonePipelineDetail(detail);
    } catch (error) {
      if (epoch !== this.detailRequestEpoch || this.selectedPipelineId !== pipelineId) {
        return null;
      }
      throw error;
    }
  }

  async loadLifecycle(input: PipelineLifecycleScopeInput): Promise<PipelineLifecycleSnapshot | null> {
    this.assertLifecycleWorkspace(input);
    this.selectPipeline(input.pipelineId);
    const epoch = ++this.lifecycleRequestEpoch;
    try {
      const lifecycle = await this.service.queryLifecycle(input);
      if (!this.isCurrentLifecycleRequest(epoch, input)) return null;
      const validationError = pipelineLifecycleSnapshotValidationError(lifecycle, input);
      if (validationError) throw new AppError('VALIDATION_ERROR', validationError);
      return clonePipelineLifecycleSnapshot(lifecycle);
    } catch (error) {
      if (!this.isCurrentLifecycleRequest(epoch, input)) return null;
      throw error;
    }
  }

  async mutateLifecycle(
    input: PipelineLifecycleMutationInput,
  ): Promise<PipelineLifecycleMutationResult | null> {
    this.assertLifecycleScope(input);
    if (this.service.capabilities.lifecycleMutations !== 'simulated') {
      throw AppError.unsupported('pipeline lifecycle mutation');
    }
    const epoch = ++this.lifecycleMutationEpoch;
    try {
      const result = await this.service.mutateLifecycle(input);
      if (!this.isCurrentLifecycleMutation(epoch, input)) return null;
      validatePipelineDetail(result.detail, input.pipelineId, input.workspacePath);
      const validationError = pipelineLifecycleMutationResultValidationError(result, input);
      if (validationError) throw new AppError('VALIDATION_ERROR', validationError);
      return clonePipelineLifecycleMutationResult(result);
    } catch (error) {
      if (!this.isCurrentLifecycleMutation(epoch, input)) return null;
      throw error;
    }
  }

  async create(input: CreatePipelineInput): Promise<PipelineSummary> {
    if (this.activeWorkspacePath !== input.cwd) {
      throw new AppError('VALIDATION_ERROR', 'Cannot create a pipeline outside the active workspace', {
        expectedWorkspacePath: this.activeWorkspacePath,
        requestedWorkspacePath: input.cwd,
      });
    }

    const epoch = this.workspaceEpoch;
    const pipeline = await this.service.create(input);
    if (epoch !== this.workspaceEpoch || this.activeWorkspacePath !== input.cwd) {
      throw new AppError('VALIDATION_ERROR', 'Active workspace changed during pipeline creation', {
        requestedWorkspacePath: input.cwd,
      });
    }
    return pipeline;
  }

  private selectPipeline(pipelineId: string): void {
    if (pipelineId === this.selectedPipelineId) return;
    this.selectedPipelineId = pipelineId;
    this.detailRequestEpoch += 1;
    this.lifecycleRequestEpoch += 1;
    this.lifecycleMutationEpoch += 1;
  }

  private assertLifecycleScope(input: PipelineLifecycleScopeInput): void {
    this.assertLifecycleWorkspace(input);
    if (input.pipelineId !== this.selectedPipelineId) {
      throw new AppError('VALIDATION_ERROR', 'Pipeline lifecycle request is outside the selected Pipeline');
    }
  }

  private assertLifecycleWorkspace(input: PipelineLifecycleScopeInput): void {
    if (!this.activeWorkspacePath || input.workspacePath !== this.activeWorkspacePath) {
      throw new AppError('VALIDATION_ERROR', 'Pipeline lifecycle request is outside the active workspace');
    }
  }

  private isCurrentLifecycleRequest(epoch: number, input: PipelineLifecycleScopeInput): boolean {
    return epoch === this.lifecycleRequestEpoch
      && input.workspacePath === this.activeWorkspacePath
      && input.pipelineId === this.selectedPipelineId;
  }

  private isCurrentLifecycleMutation(epoch: number, input: PipelineLifecycleScopeInput): boolean {
    return epoch === this.lifecycleMutationEpoch
      && input.workspacePath === this.activeWorkspacePath
      && input.pipelineId === this.selectedPipelineId;
  }
}

function validatePipelineDetail(
  detail: PipelineDetail,
  requestedPipelineId: string,
  expectedWorkspacePath: string,
): void {
  if (detail.pipeline.pipelineId !== requestedPipelineId) {
    throw new AppError('VALIDATION_ERROR', 'Pipeline detail does not match the requested Pipeline', {
      requestedPipelineId,
      receivedPipelineId: detail.pipeline.pipelineId,
    });
  }
  if (detail.pipeline.cwd !== expectedWorkspacePath) {
    throw new AppError('VALIDATION_ERROR', 'Pipeline detail belongs to another workspace', {
      expectedWorkspacePath,
      receivedWorkspacePath: detail.pipeline.cwd,
    });
  }

  const entryIds = new Set<number>();
  for (const entry of detail.entries) {
    if (entry.pipelineId !== requestedPipelineId) {
      throw new AppError('VALIDATION_ERROR', 'Pipeline detail contains an entry for another Pipeline', {
        requestedPipelineId,
        entryPipelineId: entry.pipelineId,
        entryId: entry.id,
      });
    }
    if (entryIds.has(entry.id)) {
      throw new AppError('VALIDATION_ERROR', 'Pipeline detail entries must have unique identities', {
        requestedPipelineId,
        entryId: entry.id,
      });
    }
    entryIds.add(entry.id);
  }
}
