import type { PipelineService } from '../contracts/PipelineService';
import type { CreatePipelineInput, PipelineSummary } from '../domain/pipeline';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { createPipelineFixture } from '../mocks/fixtures/pipelineFixture';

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
