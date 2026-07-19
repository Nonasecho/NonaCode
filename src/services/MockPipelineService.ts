import type { PipelineService } from '../contracts/PipelineService';
import type {
  CreatePipelineInput,
  PipelineCapabilities,
  PipelineDetail,
  PipelineLedgerEntry,
  PipelineLifecycleAction,
  PipelineLifecycleMutationInput,
  PipelineLifecycleMutationResult,
  PipelineLifecycleScopeInput,
  PipelineLifecycleSnapshot,
  PipelineSummary,
} from '../domain/pipeline';
import {
  clonePipelineDetail,
  clonePipelineLifecycleMutationResult,
  clonePipelineLifecycleSnapshot,
  clonePipelineSummary,
  pipelineLifecycleActionsForPhase,
  pipelineLifecycleMutationInputValidationError,
  pipelineLifecycleMutationResultValidationError,
  pipelineLifecycleSnapshotValidationError,
} from '../domain/pipeline';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import {
  clonePipelineLifecycleFixture,
  clonePipelineWorkspaceFixture,
  createNewPipelineDetailFixture,
  createNewPipelineLifecycleFixture,
  createPipelineApplyReceiptEntryFixture,
  createPipelineSummaryFixture,
  createRunningPipelineLifecycleEntryFixture,
  initialPipelineLifecycleFixtures,
  initialPipelineWorkspaceFixtures,
  type PipelineLifecycleFixture,
  type PipelineWorkspaceFixture,
} from '../mocks/fixtures/pipelineFixture';
import { AppError } from '../shared/types';

interface PipelineLifecyclePolicy {
  stageSequence: string[];
  applySummary: string;
}

export class MockPipelineService implements PipelineService {
  readonly capabilities: PipelineCapabilities = {
    source: 'mock-scenario',
    execution: 'simulated',
    detail: 'full',
    lifecycleMutations: 'simulated',
  };

  private pipelines = new Map<string, PipelineSummary[]>();
  private details = new Map<string, PipelineDetail>();
  private lifecycleStates = new Map<string, PipelineLifecycleSnapshot>();
  private lifecyclePolicies = new Map<string, PipelineLifecyclePolicy>();

  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly fixtures: readonly PipelineWorkspaceFixture[] = initialPipelineWorkspaceFixtures,
    private readonly lifecycleFixtures: readonly PipelineLifecycleFixture[] = initialPipelineLifecycleFixtures,
  ) {
    this.reset();
  }

  reset(): void {
    this.pipelines = new Map();
    this.details = new Map();
    this.lifecycleStates = new Map();
    this.lifecyclePolicies = new Map();
    for (const sourceFixture of this.fixtures) {
      const fixture = clonePipelineWorkspaceFixture(sourceFixture);
      const summaries = fixture.details.map(createPipelineSummaryFixture);
      this.pipelines.set(fixture.workspacePath, summaries);
      for (const detail of fixture.details) {
        this.details.set(detail.pipeline.pipelineId, detail);
      }
    }
    for (const sourceFixture of this.lifecycleFixtures) {
      const fixture = clonePipelineLifecycleFixture(sourceFixture);
      const detail = this.details.get(fixture.pipelineId);
      if (!detail || detail.pipeline.cwd !== fixture.workspacePath) {
        throw new Error(`Pipeline lifecycle fixture is not aligned: ${fixture.pipelineId}`);
      }
      const validationError = pipelineLifecycleSnapshotValidationError(fixture.initial, {
        workspacePath: fixture.workspacePath,
        pipelineId: fixture.pipelineId,
      });
      if (validationError) throw new Error(validationError);
      this.lifecycleStates.set(fixture.pipelineId, fixture.initial);
      this.lifecyclePolicies.set(fixture.pipelineId, {
        stageSequence: [...fixture.stageSequence],
        applySummary: fixture.applySummary,
      });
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

  async queryLifecycle(input: PipelineLifecycleScopeInput): Promise<PipelineLifecycleSnapshot> {
    this.runtime.logEvent('pipeline.queryLifecycle');
    this.runtime.maybeThrow('pipeline.queryLifecycle');
    await this.runtime.delay(50);

    const detail = this.details.get(input.pipelineId);
    const lifecycle = this.lifecycleStates.get(input.pipelineId);
    if (!detail || !lifecycle) {
      throw new AppError('NOT_FOUND', `Pipeline lifecycle not found: ${input.pipelineId}`);
    }
    if (detail.pipeline.cwd !== input.workspacePath) {
      throw new AppError('VALIDATION_ERROR', 'Pipeline lifecycle belongs to another workspace');
    }
    return clonePipelineLifecycleSnapshot(lifecycle);
  }

  async mutateLifecycle(input: PipelineLifecycleMutationInput): Promise<PipelineLifecycleMutationResult> {
    const operation = `pipeline.lifecycle.${input.action}`;
    this.runtime.logEvent(operation);
    this.runtime.maybeThrow(operation);
    await this.runtime.delay(100);

    const inputError = pipelineLifecycleMutationInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);

    const currentDetail = this.details.get(input.pipelineId);
    const currentLifecycle = this.lifecycleStates.get(input.pipelineId);
    const policy = this.lifecyclePolicies.get(input.pipelineId);
    if (!currentDetail || !currentLifecycle || !policy) {
      throw new AppError('NOT_FOUND', `Pipeline lifecycle not found: ${input.pipelineId}`);
    }
    if (currentDetail.pipeline.cwd !== input.workspacePath) {
      throw new AppError('VALIDATION_ERROR', 'Pipeline lifecycle mutation belongs to another workspace');
    }
    if (currentLifecycle.revision !== input.expectedRevision) {
      throw new AppError('VALIDATION_ERROR', 'Pipeline lifecycle revision is stale');
    }
    if (!currentLifecycle.availableActions.includes(input.action)) {
      throw new AppError('VALIDATION_ERROR', `Pipeline lifecycle action is not available: ${input.action}`);
    }

    const detail = clonePipelineDetail(currentDetail);
    const lifecycle = clonePipelineLifecycleSnapshot(currentLifecycle);
    const timestamp = nextLifecycleTimestamp(detail, this.runtime.now());
    this.applyLifecycleAction(input, detail, lifecycle, policy, timestamp);
    lifecycle.revision += 1;
    lifecycle.availableActions = pipelineLifecycleActionsForPhase(lifecycle.phase);

    const summary = createPipelineSummaryFixture(detail);
    const result: PipelineLifecycleMutationResult = {
      workspacePath: input.workspacePath,
      summary,
      detail,
      lifecycle,
    };
    const resultError = pipelineLifecycleMutationResultValidationError(result, input);
    if (resultError) throw new AppError('VALIDATION_ERROR', resultError);

    const summaries = this.pipelines.get(input.workspacePath);
    const summaryIndex = summaries?.findIndex((candidate) => candidate.pipelineId === input.pipelineId) ?? -1;
    if (!summaries || summaryIndex < 0) {
      throw new AppError('VALIDATION_ERROR', 'Pipeline lifecycle summary is absent from its workspace list');
    }
    const nextSummaries = summaries.map((candidate, index) => (
      index === summaryIndex ? clonePipelineSummary(summary) : clonePipelineSummary(candidate)
    ));

    this.pipelines.set(input.workspacePath, nextSummaries);
    this.details.set(input.pipelineId, clonePipelineDetail(detail));
    this.lifecycleStates.set(input.pipelineId, clonePipelineLifecycleSnapshot(lifecycle));
    return clonePipelineLifecycleMutationResult(result);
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
    const lifecycleFixture = createNewPipelineLifecycleFixture(params.cwd, pipeline.pipelineId);

    const existing = this.pipelines.get(params.cwd) || [];
    this.pipelines.set(params.cwd, [...existing, pipeline]);
    this.details.set(pipeline.pipelineId, detail);
    this.lifecycleStates.set(pipeline.pipelineId, clonePipelineLifecycleSnapshot(lifecycleFixture.initial));
    this.lifecyclePolicies.set(pipeline.pipelineId, {
      stageSequence: [...lifecycleFixture.stageSequence],
      applySummary: lifecycleFixture.applySummary,
    });

    return clonePipelineSummary(pipeline);
  }

  private applyLifecycleAction(
    input: PipelineLifecycleMutationInput,
    detail: PipelineDetail,
    lifecycle: PipelineLifecycleSnapshot,
    policy: PipelineLifecyclePolicy,
    timestamp: string,
  ): void {
    switch (input.action) {
      case 'complete-stage':
        completeStage(detail, lifecycle, policy, timestamp, this.runtime);
        return;
      case 'reject-review':
        rejectReview(detail, lifecycle, input.rejectionReason!, timestamp);
        return;
      case 'retry-stage':
        retryStage(detail, lifecycle, policy, timestamp, this.runtime);
        return;
      case 'apply-result':
        applyResult(detail, lifecycle, policy, timestamp);
        return;
      default:
        assertNever(input.action);
    }
  }
}

function completeStage(
  detail: PipelineDetail,
  lifecycle: PipelineLifecycleSnapshot,
  policy: PipelineLifecyclePolicy,
  timestamp: string,
  runtime: ScenarioRuntimeLike,
): void {
  const current = activeRunningEntry(detail, lifecycle);
  current.outcome = 'completed';
  current.endedAt = timestamp;

  if (lifecycle.phase === 'reviewing') {
    detail.pipeline.pipelineStatus = 'completed';
    detail.pipeline.finishedAt = timestamp;
    lifecycle.phase = 'completed';
    lifecycle.activeStageId = null;
    return;
  }

  const currentIndex = policy.stageSequence.indexOf(current.stageId);
  const nextStageId = currentIndex >= 0 ? policy.stageSequence[currentIndex + 1] : undefined;
  if (!nextStageId) {
    throw new AppError('VALIDATION_ERROR', 'Pipeline lifecycle Stage has no configured successor');
  }
  detail.entries.push(runningEntry(detail, nextStageId, timestamp, runtime));
  lifecycle.phase = nextStageId === policy.stageSequence.at(-1) ? 'reviewing' : 'executing';
  lifecycle.activeStageId = nextStageId;
}

function rejectReview(
  detail: PipelineDetail,
  lifecycle: PipelineLifecycleSnapshot,
  rejectionReason: string,
  timestamp: string,
): void {
  const current = activeRunningEntry(detail, lifecycle);
  current.outcome = 'rejected';
  current.endedAt = timestamp;
  current.summary = rejectionReason;
  lifecycle.phase = 'rejected';
  lifecycle.rejectionReason = rejectionReason;
}

function retryStage(
  detail: PipelineDetail,
  lifecycle: PipelineLifecycleSnapshot,
  policy: PipelineLifecyclePolicy,
  timestamp: string,
  runtime: ScenarioRuntimeLike,
): void {
  const rejectedStageId = lifecycle.activeStageId;
  const rejectedIndex = rejectedStageId ? policy.stageSequence.indexOf(rejectedStageId) : -1;
  if (rejectedIndex <= 0) {
    throw new AppError('VALIDATION_ERROR', 'Rejected Pipeline Stage has no configured correction Stage');
  }
  const correctionStageId = policy.stageSequence[rejectedIndex - 1];
  detail.entries.push(runningEntry(
    detail,
    correctionStageId,
    timestamp,
    runtime,
    lifecycle.rejectionReason,
  ));
  detail.pipeline.pipelineStatus = 'running';
  detail.pipeline.finishedAt = null;
  lifecycle.phase = 'retrying';
  lifecycle.activeStageId = correctionStageId;
}

function applyResult(
  detail: PipelineDetail,
  lifecycle: PipelineLifecycleSnapshot,
  policy: PipelineLifecyclePolicy,
  timestamp: string,
): void {
  if (detail.pipeline.pipelineStatus !== 'completed') {
    throw new AppError('VALIDATION_ERROR', 'Only a completed Pipeline can record Apply');
  }
  detail.entries.push(createPipelineApplyReceiptEntryFixture(
    nextEntryId(detail),
    detail.pipeline.pipelineId,
    timestamp,
    policy.applySummary,
  ));
  lifecycle.phase = 'applied';
  lifecycle.activeStageId = null;
  lifecycle.appliedAt = timestamp;
}

function activeRunningEntry(
  detail: PipelineDetail,
  lifecycle: PipelineLifecycleSnapshot,
): PipelineLedgerEntry {
  const current = detail.entries.at(-1);
  if (
    !current
    || current.stageId !== lifecycle.activeStageId
    || current.outcome !== 'running'
    || current.endedAt !== null
  ) {
    throw new AppError('VALIDATION_ERROR', 'Pipeline lifecycle active Stage is inconsistent with its ledger');
  }
  return current;
}

function runningEntry(
  detail: PipelineDetail,
  stageId: string,
  timestamp: string,
  runtime: ScenarioRuntimeLike,
  summary: string | null = null,
): PipelineLedgerEntry {
  const previous = [...detail.entries].reverse().find((entry) => entry.stageId === stageId) ?? null;
  const retryCount = detail.entries
    .filter((entry) => entry.stageId === stageId)
    .reduce((highest, entry) => Math.max(highest, entry.retryCount), -1) + 1;
  return createRunningPipelineLifecycleEntryFixture(
    nextEntryId(detail),
    detail.pipeline.pipelineId,
    stageId,
    runtime.nextId('pipeline-run'),
    previous?.providerId ?? null,
    previous?.model ?? null,
    timestamp,
    summary,
    Math.max(0, retryCount),
  );
}

function nextEntryId(detail: PipelineDetail): number {
  return detail.entries.reduce((highest, entry) => Math.max(highest, entry.id), 0) + 1;
}

function nextLifecycleTimestamp(detail: PipelineDetail, runtimeNow: number): string {
  const timestamps = [detail.pipeline.createdAt, detail.pipeline.finishedAt]
    .concat(detail.entries.flatMap((entry) => [entry.startedAt, entry.endedAt]))
    .filter((value): value is string => value !== null)
    .map((value) => new Date(value).getTime())
    .filter(Number.isFinite);
  const latest = timestamps.length > 0 ? Math.max(...timestamps) : runtimeNow;
  return new Date(Math.max(runtimeNow, latest + 1_000)).toISOString();
}

function assertNever(value: never): never {
  throw new AppError('VALIDATION_ERROR', `Unknown Pipeline lifecycle action: ${String(value)}`);
}
