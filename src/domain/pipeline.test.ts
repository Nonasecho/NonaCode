import { describe, expect, it } from 'vitest';
import {
  PIPELINE_REJECTION_REASON_MAX_LENGTH,
  clonePipelineLifecycleMutationResult,
  pipelineLifecycleActionsForPhase,
  pipelineLifecycleMutationInput,
  pipelineLifecycleMutationInputValidationError,
  pipelineLifecycleMutationResultValidationError,
  pipelineLifecycleScopeInput,
  pipelineLifecycleSnapshotValidationError,
  type PipelineLifecycleMutationResult,
} from './pipeline';
import {
  initialPipelineLifecycleFixtures,
  initialPipelineWorkspaceFixtures,
} from '../mocks/fixtures/pipelineFixture';

const scope = pipelineLifecycleScopeInput('/mock/workspace', 'pipeline-1');

function result(): PipelineLifecycleMutationResult {
  return {
    workspacePath: scope.workspacePath,
    summary: {
      pipelineId: scope.pipelineId,
      cwd: scope.workspacePath,
      taskSummary: 'Lifecycle test',
      pipelineStatus: 'running',
      createdAt: '2026-07-18T00:00:00.000Z',
      lastStageId: 'coding',
      entryCount: 1,
    },
    detail: {
      pipeline: {
        pipelineId: scope.pipelineId,
        cwd: scope.workspacePath,
        taskSummary: 'Lifecycle test',
        pipelineStatus: 'running',
        stagesSnapshotJson: null,
        createdAt: '2026-07-18T00:00:00.000Z',
        finishedAt: null,
      },
      entries: [{
        id: 1,
        pipelineId: scope.pipelineId,
        stageId: 'coding',
        subagentRunId: null,
        providerId: null,
        model: null,
        startedAt: '2026-07-18T00:00:01.000Z',
        endedAt: null,
        outcome: 'running',
        summary: null,
        retryCount: 1,
      }],
    },
    lifecycle: {
      ...scope,
      phase: 'retrying',
      revision: 2,
      activeStageId: 'coding',
      availableActions: pipelineLifecycleActionsForPhase('retrying'),
      rejectionReason: 'Please revise the implementation.',
      appliedAt: null,
    },
  };
}

describe('Pipeline lifecycle domain', () => {
  it('owns deterministic legal action order for every phase', () => {
    expect(pipelineLifecycleActionsForPhase('idle')).toEqual([]);
    expect(pipelineLifecycleActionsForPhase('reviewing')).toEqual(['complete-stage', 'reject-review']);
    expect(pipelineLifecycleActionsForPhase('rejected')).toEqual(['retry-stage']);
    expect(pipelineLifecycleActionsForPhase('completed')).toEqual(['apply-result']);
  });

  it('keeps every lifecycle fixture aligned with its workspace detail and fixture-owned Stage order', () => {
    const details = new Map(initialPipelineWorkspaceFixtures.flatMap((workspace) => (
      workspace.details.map((detail) => [detail.pipeline.pipelineId, detail] as const)
    )));

    for (const fixture of initialPipelineLifecycleFixtures) {
      const detail = details.get(fixture.pipelineId);
      expect(detail?.pipeline.cwd).toBe(fixture.workspacePath);
      expect(fixture.stageSequence).toEqual(['intake', 'design', 'coding', 'review']);
      expect(pipelineLifecycleSnapshotValidationError(fixture.initial, {
        workspacePath: fixture.workspacePath,
        pipelineId: fixture.pipelineId,
      })).toBeNull();
      if (fixture.initial.activeStageId) {
        expect(detail?.entries.at(-1)?.stageId).toBe(fixture.initial.activeStageId);
      }
    }
  });

  it('canonicalizes and validates lifecycle mutation inputs', () => {
    const input = pipelineLifecycleMutationInput(
      scope.workspacePath,
      scope.pipelineId,
      1,
      'reject-review',
      '  Please revise this.  ',
    );
    expect(input.rejectionReason).toBe('Please revise this.');
    expect(pipelineLifecycleMutationInputValidationError(input)).toBeNull();
    expect(pipelineLifecycleMutationInputValidationError({ ...input, rejectionReason: ' ' }))
      .toBe('Pipeline rejection reason is required');
    expect(pipelineLifecycleMutationInputValidationError({
      ...input,
      rejectionReason: 'x'.repeat(PIPELINE_REJECTION_REASON_MAX_LENGTH + 1),
    })).toBe('Pipeline rejection reason is too long');
    expect(pipelineLifecycleMutationInputValidationError({
      ...input,
      action: 'complete-stage',
    })).toBe('Only review rejection may include a rejection reason');
  });

  it('validates phase/action, active Stage, rejection, and applied timestamp invariants', () => {
    const lifecycle = result().lifecycle;
    expect(pipelineLifecycleSnapshotValidationError(lifecycle, scope)).toBeNull();
    expect(pipelineLifecycleSnapshotValidationError({
      ...lifecycle,
      availableActions: ['apply-result'],
    }, scope)).toBe('Pipeline lifecycle actions do not match its phase');
    expect(pipelineLifecycleSnapshotValidationError({
      ...lifecycle,
      phase: 'rejected',
      availableActions: ['retry-stage'],
      rejectionReason: null,
    }, scope)).toBe('Rejected Pipeline lifecycle requires a rejection reason');
    expect(pipelineLifecycleSnapshotValidationError({
      ...lifecycle,
      phase: 'applied',
      activeStageId: null,
      availableActions: [],
      appliedAt: null,
    }, scope)).toBe('Applied Pipeline lifecycle requires an applied timestamp');
  });

  it('carries the truncation flag through cloning while entryCount stays the returned page size', () => {
    const input = pipelineLifecycleMutationInput(
      scope.workspacePath,
      scope.pipelineId,
      1,
      'retry-stage',
    );
    const truncated: PipelineLifecycleMutationResult = {
      ...result(),
      detail: { ...result().detail, hasMore: true },
    };

    // `entryCount` counts the RETURNED entries (the bounded page), not the true
    // total, so a truncated detail still satisfies the validator's pin.
    expect(truncated.summary.entryCount).toBe(truncated.detail.entries.length);
    expect(pipelineLifecycleMutationResultValidationError(truncated, input)).toBeNull();

    const cloned = clonePipelineLifecycleMutationResult(truncated);
    expect(cloned.detail.hasMore).toBe(true);
    expect(pipelineLifecycleMutationResultValidationError(cloned, input)).toBeNull();
  });

  it('validates and deeply clones atomic mutation results', () => {
    const input = pipelineLifecycleMutationInput(
      scope.workspacePath,
      scope.pipelineId,
      1,
      'retry-stage',
    );
    const source = result();
    expect(pipelineLifecycleMutationResultValidationError(source, input)).toBeNull();

    const cloned = clonePipelineLifecycleMutationResult(source);
    cloned.summary.taskSummary = 'outside mutation';
    cloned.detail.entries[0].summary = 'outside mutation';
    cloned.lifecycle.availableActions.length = 0;
    expect(source.summary.taskSummary).toBe('Lifecycle test');
    expect(source.detail.entries[0].summary).toBeNull();
    expect(source.lifecycle.availableActions).toEqual(['complete-stage']);

    expect(pipelineLifecycleMutationResultValidationError({
      ...source,
      summary: { ...source.summary, entryCount: 2 },
    }, input)).toBe('Pipeline lifecycle mutation summary does not match its detail');
    expect(pipelineLifecycleMutationResultValidationError({
      ...source,
      detail: {
        ...source.detail,
        entries: [{ ...source.detail.entries[0], outcome: 'completed', endedAt: '2026-07-18T00:00:02.000Z' }],
      },
    }, input)).toBe('Active Pipeline lifecycle requires a running latest detail entry');
  });
});
