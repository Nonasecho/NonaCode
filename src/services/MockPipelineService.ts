import type { PipelineService } from '../contracts/PipelineService';
import type { CreatePipelineInput, PipelineCapabilities, PipelineDetail, PipelineSummary } from '../domain/pipeline';
import { clonePipelineDetail, clonePipelineSummary } from '../domain/pipeline';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import {
  clonePipelineWorkspaceFixture,
  createNewPipelineDetailFixture,
  createPipelineSummaryFixture,
  initialPipelineWorkspaceFixtures,
  type PipelineWorkspaceFixture,
} from '../mocks/fixtures/pipelineFixture';
import { AppError } from '../shared/types';

export class MockPipelineService implements PipelineService {
  readonly capabilities: PipelineCapabilities = {
    source: 'mock-scenario',
    execution: 'simulated',
    detail: 'full',
    lifecycleMutations: 'deferred',
  };

  private pipelines = new Map<string, PipelineSummary[]>();
  private details = new Map<string, PipelineDetail>();

  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly fixtures: readonly PipelineWorkspaceFixture[] = initialPipelineWorkspaceFixtures,
  ) {
    this.reset();
  }

  reset(): void {
    this.pipelines = new Map();
    this.details = new Map();
    for (const sourceFixture of this.fixtures) {
      const fixture = clonePipelineWorkspaceFixture(sourceFixture);
      const summaries = fixture.details.map(createPipelineSummaryFixture);
      this.pipelines.set(fixture.workspacePath, summaries);
      for (const detail of fixture.details) {
        this.details.set(detail.pipeline.pipelineId, detail);
      }
    }
  }

  async queryActive(cwd: string): Promise<PipelineSummary[]> {
    this.runtime.logEvent('pipeline.queryActive');
    this.runtime.maybeThrow('pipeline.queryActive');
    await this.runtime.delay(50);
    const stored = this.pipelines.get(cwd) || [];
    return stored.map(clonePipelineSummary);
  }

  async queryDetail(pipelineId: string): Promise<PipelineDetail> {
    this.runtime.logEvent('pipeline.queryDetail');
    this.runtime.maybeThrow('pipeline.queryDetail');
    await this.runtime.delay(50);

    const detail = this.details.get(pipelineId);
    if (!detail) {
      throw new AppError('NOT_FOUND', `Pipeline not found: ${pipelineId}`);
    }

    return clonePipelineDetail(detail);
  }

  async create(params: CreatePipelineInput): Promise<PipelineSummary> {
    this.runtime.logEvent('pipeline.create');
    this.runtime.maybeThrow('pipeline.create');
    await this.runtime.delay(100);

    const detail = createNewPipelineDetailFixture(
      this.runtime.nextId('mock-pipeline'),
      params.cwd,
      params.taskSummary,
      this.runtime.isoNow(),
    );
    const pipeline = createPipelineSummaryFixture(detail);

    const existing = this.pipelines.get(params.cwd) || [];
    this.pipelines.set(params.cwd, [...existing, pipeline]);
    this.details.set(pipeline.pipelineId, detail);

    return clonePipelineSummary(pipeline);
  }
}
