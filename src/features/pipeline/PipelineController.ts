import type { PipelineService } from '../../contracts/PipelineService';
import type { CreatePipelineInput, PipelineSummary } from '../../domain/pipeline';
import { AppError } from '../../shared/types';

/** Coordinates workspace-scoped ledger requests without allowing late results to replace current state. */
export class PipelineController {
  private activeWorkspacePath: string | null = null;
  private requestEpoch = 0;

  constructor(private readonly service: PipelineService) {}

  setActiveWorkspacePath(path: string | null): void {
    if (path === this.activeWorkspacePath) {
      return;
    }
    this.activeWorkspacePath = path;
    this.requestEpoch += 1;
  }

  getActiveWorkspacePath(): string | null {
    return this.activeWorkspacePath;
  }

  async refresh(cwd: string): Promise<PipelineSummary[] | null> {
    const epoch = ++this.requestEpoch;
    try {
      const pipelines = await this.service.queryActive(cwd);
      if (epoch !== this.requestEpoch || this.activeWorkspacePath !== cwd) {
        return null;
      }
      return pipelines;
    } catch (error) {
      if (epoch !== this.requestEpoch || this.activeWorkspacePath !== cwd) {
        return null;
      }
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

    const epoch = this.requestEpoch;
    const pipeline = await this.service.create(input);
    if (epoch !== this.requestEpoch || this.activeWorkspacePath !== input.cwd) {
      throw new AppError('VALIDATION_ERROR', 'Active workspace changed during pipeline creation', {
        requestedWorkspacePath: input.cwd,
      });
    }
    return pipeline;
  }
}
