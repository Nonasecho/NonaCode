import { describe, expect, it } from 'vitest';
import type { StageExecutionPolicyPreference } from './executionPolicy';
import {
  cloneExecutionPolicySnapshot,
  cloneRetriableExecutionPolicyOperation,
  executionPolicySnapshotValidationError,
  executionPolicyStateValidationError,
  executionPolicyRestoreRetryOperation,
  normalizeAllowedOutputPathText,
  projectExecutionPolicySnapshot,
  restoreExecutionPolicyDefaultsInput,
  stageExecutionPolicyPreferenceValidationError,
  updateStageExecutionPolicyInput,
  updateStageExecutionPolicyInputValidationError,
} from './executionPolicy';

const stages = [
  { id: 'design', enabled: true, required: true, label: 'Design' },
  { id: 'coding', enabled: true, required: true, label: 'Coding' },
];

const defaults: StageExecutionPolicyPreference[] = [
  { stageId: 'coding', mode: 'worktree', applyPolicy: 'explicit', allowedOutputPaths: ['src/**'] },
];

function snapshot() {
  return projectExecutionPolicySnapshot(
    '/workspace',
    {
      revision: 1,
      preferences: [
        { stageId: 'design', mode: 'readonly', applyPolicy: 'none', allowedOutputPaths: [] },
      ],
    },
    3,
    stages,
    defaults,
  );
}

describe('executionPolicy domain', () => {
  it('projects typed capabilities and fixture/default policies in canonical Stage order', () => {
    const projected = snapshot();
    expect(projected).toMatchObject({
      workspacePath: '/workspace',
      revision: 1,
      stageWorkflowRevision: 3,
      capabilities: {
        configuration: 'simulated',
        execution: 'unavailable',
        worktrees: 'unavailable',
        apply: 'unavailable',
        persistence: 'session-only',
        scope: 'workspace',
      },
    });
    expect(projected.stages.map((stage) => stage.stageId)).toEqual(['design', 'coding']);
    expect(projected.stages[1]).toMatchObject({
      mode: 'worktree',
      applyPolicy: 'explicit',
      allowedOutputPaths: ['src/**'],
    });
    expect(executionPolicySnapshotValidationError(projected)).toBeNull();
  });

  it('normalizes path drafts and constructs dual-revision update inputs', () => {
    expect(normalizeAllowedOutputPathText(' src\\**\n\nsrc//**\ntests/** ')).toEqual([
      'src/**',
      'tests/**',
    ]);
    const input = updateStageExecutionPolicyInput(
      snapshot(),
      ' coding ',
      'worktree',
      'auto',
      ' src\\**\ntests/** ',
    );
    expect(input).toMatchObject({
      workspacePath: '/workspace',
      expectedRevision: 1,
      expectedStageWorkflowRevision: 3,
      stageId: 'coding',
      mode: 'worktree',
      applyPolicy: 'auto',
      allowedOutputPaths: ['src/**', 'tests/**'],
    });
    expect(updateStageExecutionPolicyInputValidationError(input)).toBeNull();
  });

  it('accepts only the four legal policy shapes', () => {
    const valid = [
      { stageId: 'x', mode: 'readonly', applyPolicy: 'none', allowedOutputPaths: [] },
      { stageId: 'x', mode: 'worktree', applyPolicy: 'none', allowedOutputPaths: [] },
      { stageId: 'x', mode: 'worktree', applyPolicy: 'explicit', allowedOutputPaths: ['src/**'] },
      { stageId: 'x', mode: 'worktree', applyPolicy: 'auto', allowedOutputPaths: ['src/**'] },
    ];
    for (const preference of valid) {
      expect(stageExecutionPolicyPreferenceValidationError(preference)).toBeNull();
    }
    expect(stageExecutionPolicyPreferenceValidationError({
      stageId: 'x', mode: 'readonly', applyPolicy: 'explicit', allowedOutputPaths: ['src/**'],
    })).toContain('Readonly');
    expect(stageExecutionPolicyPreferenceValidationError({
      stageId: 'x', mode: 'worktree', applyPolicy: 'none', allowedOutputPaths: ['src/**'],
    })).toContain('cannot include');
    expect(stageExecutionPolicyPreferenceValidationError({
      stageId: 'x', mode: 'worktree', applyPolicy: 'auto', allowedOutputPaths: [],
    })).toContain('requires at least one');
  });

  it('rejects duplicate, absolute, traversal, unnormalized, and over-bound paths', () => {
    const preference = (paths: string[]) => ({
      stageId: 'coding', mode: 'worktree', applyPolicy: 'explicit', allowedOutputPaths: paths,
    });
    expect(stageExecutionPolicyPreferenceValidationError(preference(['src/**', 'src/**']))).toContain('unique');
    expect(stageExecutionPolicyPreferenceValidationError(preference(['/tmp/**']))).toContain('workspace-relative');
    expect(stageExecutionPolicyPreferenceValidationError(preference(['C:/tmp/**']))).toContain('workspace-relative');
    expect(stageExecutionPolicyPreferenceValidationError(preference(['src/../tmp']))).toContain('traversal');
    expect(stageExecutionPolicyPreferenceValidationError(preference(['src//**']))).toContain('normalized');
    expect(stageExecutionPolicyPreferenceValidationError(preference(['\\\\server\\share']))).toContain(
      'forward slashes',
    );
    expect(stageExecutionPolicyPreferenceValidationError(preference(['src/\0hidden']))).toContain('NUL');
    expect(stageExecutionPolicyPreferenceValidationError(preference([`src/${'x'.repeat(513)}`]))).toContain(
      'exceeds',
    );
    expect(stageExecutionPolicyPreferenceValidationError(preference(
      Array.from({ length: 25 }, (_, index) => `src/${index}/**`),
    ))).toContain('exceed');
  });

  it('validates complete snapshots/state and returns detached clones', () => {
    const projected = snapshot();
    const cloned = cloneExecutionPolicySnapshot(projected);
    cloned.stages[0].allowedOutputPaths.push('changed/**');
    (cloned.capabilities as { configuration: string }).configuration = 'changed';
    expect(projected.stages[0].allowedOutputPaths).toEqual([]);
    expect(projected.capabilities.configuration).toBe('simulated');

    expect(executionPolicyStateValidationError({
      revision: 1,
      preferences: [
        { stageId: 'design', mode: 'readonly', applyPolicy: 'none', allowedOutputPaths: [] },
        { stageId: 'design', mode: 'readonly', applyPolicy: 'none', allowedOutputPaths: [] },
      ],
    })).toContain('unique');
    expect(executionPolicySnapshotValidationError({
      ...projected,
      capabilities: { ...projected.capabilities, execution: 'simulated' },
    })).toContain('execution capability');
    expect(executionPolicySnapshotValidationError({
      ...projected,
      stages: [...projected.stages, { ...projected.stages[0] }],
    })).toContain('unique');
    expect(executionPolicySnapshotValidationError({ ...projected, revision: 0 })).toContain('positive');
    expect(executionPolicySnapshotValidationError({
      ...projected,
      stages: [{ ...projected.stages[0], stageEnabled: 'yes' }],
    })).toContain('enabled state');
    expect(executionPolicyStateValidationError({
      revision: 1,
      preferences: Array.from({ length: 33 }, (_, index) => ({
        stageId: `stage-${index}`,
        mode: 'readonly',
        applyPolicy: 'none',
        allowedOutputPaths: [],
      })),
    })).toContain('exceed');
  });

  it('rejects malformed base revisions and unknown policy enums', () => {
    const valid = updateStageExecutionPolicyInput(snapshot(), 'coding', 'worktree', 'explicit', 'src/**');
    expect(updateStageExecutionPolicyInputValidationError({ ...valid, expectedRevision: 0 })).toContain(
      'positive',
    );
    expect(updateStageExecutionPolicyInputValidationError({
      ...valid,
      expectedStageWorkflowRevision: 1.5,
    })).toContain('positive');
    expect(updateStageExecutionPolicyInputValidationError({ ...valid, mode: 'shared' })).toContain(
      'mode is invalid',
    );
    expect(updateStageExecutionPolicyInputValidationError({ ...valid, applyPolicy: 'always' })).toContain(
      'apply policy is invalid',
    );
  });

  it('retains only detached restore-defaults data for generic retry', () => {
    const input = restoreExecutionPolicyDefaultsInput(snapshot());
    const operation = cloneRetriableExecutionPolicyOperation(
      executionPolicyRestoreRetryOperation(input),
    );
    operation.input.workspacePath = '/changed';
    expect(input.workspacePath).toBe('/workspace');
  });
});
