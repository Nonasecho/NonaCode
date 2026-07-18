import type { PipelineService } from '../contracts/PipelineService';
import type { CreatePipelineInput, PipelineDetail, PipelineSummary } from '../domain/pipeline';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { createPipelineDetailFixture, createPipelineFixture } from '../mocks/fixtures/pipelineFixture';
import { AppError } from '../shared/types';

export class MockPipelineService implements PipelineService {
  private pipelines: Map<string, PipelineSummary[]> = new Map();

  constructor(private readonly runtime: ScenarioRuntimeLike) {}

  async queryActive(cwd: string): Promise<PipelineSummary[]> {
    this.runtime.logEvent('pipeline.queryActive');
    this.runtime.maybeThrow('pipeline.queryActive');
    await this.runtime.delay(50);
    const stored = this.pipelines.get(cwd) || [];
    return stored.map((pipeline) => ({ ...pipeline }));
  }

  async queryDetail(pipelineId: string): Promise<PipelineDetail> {
    this.runtime.logEvent('pipeline.queryDetail');
    this.runtime.maybeThrow('pipeline.queryDetail');
    await this.runtime.delay(50);

    const pipeline = Array.from(this.pipelines.values())
      .flat()
      .find((item) => item.pipelineId === pipelineId);
    if (!pipeline) {
      throw new AppError('NOT_FOUND', `Pipeline not found: ${pipelineId}`);
    }

    return createPipelineDetailFixture(pipeline);
  }

  async create(params: CreatePipelineInput): Promise<PipelineSummary> {
    this.runtime.logEvent('pipeline.create');
    this.runtime.maybeThrow('pipeline.create');
    await this.runtime.delay(100);

    const pipeline = createPipelineFixture(
      this.runtime.nextId('mock-pipeline'),
      params.cwd,
      params.taskSummary,
      this.runtime.isoNow(),
    );

    const existing = this.pipelines.get(params.cwd) || [];
    this.pipelines.set(params.cwd, [...existing, pipeline]);

    return { ...pipeline };
  }
}
