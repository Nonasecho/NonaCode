import { describe, expect, it } from 'vitest';

import { AppError } from '../shared/types';
import {
  CRON_TASK_CAPABILITIES,
  cloneCronTaskMutationInput,
  cloneCronTaskSnapshot,
  cloneRetriableCronTaskMutationInput,
  createCronTaskCreateInput,
  createCronTaskTargetInput,
  createCronTaskUpdateInput,
  cronExpressionValidationError,
  cronTaskDraftValidationError,
  cronTaskFromDraft,
  cronTaskMutationResultCorrespondenceError,
  cronTaskSnapshotValidationError,
  nextCronOccurrence,
  projectCronTaskNextRunAt,
  type CronTask,
  type CronTaskDraft,
  type CronTaskSnapshot,
} from './cronTask';

const REFERENCE = new Date('2026-07-23T10:07:30.123Z');
const CREATED_AT = '2026-07-23T10:00:00.000Z';

function bashDraft(): CronTaskDraft {
  return {
    name: 'Workspace snapshot',
    description: 'Capture a deterministic workspace snapshot.',
    cronExpression: '*/15 9-17 * * MON-FRI',
    remainingRuns: 4,
    action: {
      kind: 'bash',
      script: 'pnpm test --run',
      workingDirectory: '/workspace/demo',
    },
  };
}

function task(overrides: Partial<CronTask> = {}): CronTask {
  return {
    ...cronTaskFromDraft('cron-workspace-snapshot', bashDraft(), true, CREATED_AT, REFERENCE),
    ...overrides,
  };
}

function snapshot(tasks: CronTask[] = [task()]): CronTaskSnapshot {
  return {
    catalogRevision: 1,
    capabilities: { ...CRON_TASK_CAPABILITIES },
    tasks,
  };
}

describe('Cron task domain', () => {
  it('validates strict five-field expressions and projects the next UTC occurrence without a timer', () => {
    expect(cronExpressionValidationError('*/15 9-17 * * MON-FRI')).toBeNull();
    expect(cronExpressionValidationError('0 0 12 * * MON')).toMatch(/five fields/i);
    expect(cronExpressionValidationError('@daily')).toMatch(/five fields/i);
    expect(cronExpressionValidationError('61 * * * *')).toMatch(/invalid/i);
    expect(nextCronOccurrence('*/15 9-17 * * MON-FRI', REFERENCE)).toBe('2026-07-23T10:15:00.000Z');
    expect(projectCronTaskNextRunAt('* * * * *', false, null, REFERENCE)).toBeNull();
    expect(projectCronTaskNextRunAt('* * * * *', true, 0, REFERENCE)).toBeNull();
    expect(() => nextCronOccurrence('invalid schedule', REFERENCE)).toThrow(AppError);
  });

  it('normalizes complete drafts while preserving authored multiline content', () => {
    const create = createCronTaskCreateInput(1, {
      ...bashDraft(),
      name: '  Workspace snapshot  ',
      description: '   ',
      cronExpression: '  */15   9-17 * * MON-FRI ',
      action: {
        kind: 'bash',
        script: '  echo "keep indentation"\n  pwd',
        workingDirectory: '  /workspace/demo  ',
      },
    }, true);

    expect(create.draft).toMatchObject({
      name: 'Workspace snapshot',
      description: null,
      cronExpression: '*/15 9-17 * * MON-FRI',
      action: {
        kind: 'bash',
        script: '  echo "keep indentation"\n  pwd',
        workingDirectory: '/workspace/demo',
      },
    });
  });

  it('validates Bash, HTTP, and Prompt actions including remaining-run and header rules', () => {
    expect(cronTaskDraftValidationError(bashDraft())).toBeNull();
    expect(cronTaskDraftValidationError({
      ...bashDraft(),
      remainingRuns: null,
      action: {
        kind: 'http',
        method: 'POST',
        url: 'https://fixtures.invalid/tasks',
        headers: [{ name: 'Authorization', value: 'private-token' }],
        body: '{"mode":"fixture"}',
      },
    })).toBeNull();
    expect(cronTaskDraftValidationError({
      ...bashDraft(),
      action: { kind: 'prompt', prompt: 'Summarize the workspace.', workingDirectory: null },
    })).toBeNull();
    expect(cronTaskDraftValidationError({ ...bashDraft(), remainingRuns: 0 })).toMatch(/positive/i);
    expect(cronTaskDraftValidationError({
      ...bashDraft(),
      action: {
        kind: 'http',
        method: 'GET',
        url: 'file:///workspace/private',
        headers: [],
        body: null,
      },
    })).toMatch(/URL/i);
    expect(cronTaskDraftValidationError({
      ...bashDraft(),
      action: {
        kind: 'http',
        method: 'GET',
        url: 'https://fixtures.invalid',
        headers: [
          { name: 'Authorization', value: 'first' },
          { name: 'authorization', value: 'second' },
        ],
        body: null,
      },
    })).toMatch(/unique/i);
  });

  it('validates complete snapshots and returns detached nested values', () => {
    const source = snapshot();
    expect(cronTaskSnapshotValidationError(source)).toBeNull();
    expect(cronTaskSnapshotValidationError(snapshot([
      task(),
      task({ id: 'cron-second', name: 'WORKSPACE SNAPSHOT' }),
    ]))).toMatch(/names.*unique/i);
    expect(cronTaskSnapshotValidationError(snapshot([
      task({ enabled: false, nextRunAt: '2026-07-24T10:00:00.000Z' }),
    ]))).toMatch(/inactive/i);

    const detached = cloneCronTaskSnapshot(source);
    detached.tasks[0].action = { kind: 'prompt', prompt: 'Changed', workingDirectory: null };
    expect(source.tasks[0].action.kind).toBe('bash');
  });

  it('accepts persisted Tauri capabilities and rejects unknown capability values', () => {
    const persisted: CronTaskSnapshot = {
      catalogRevision: 1,
      capabilities: {
        ...CRON_TASK_CAPABILITIES,
        adapter: 'tauri',
        persistence: 'config',
      },
      tasks: [task()],
    };
    expect(cronTaskSnapshotValidationError(persisted)).toBeNull();
    expect(cronTaskSnapshotValidationError({
      ...persisted,
      capabilities: { ...persisted.capabilities, adapter: 'unknown-adapter' },
    })).toMatch(/capabilities/i);
    expect(cronTaskSnapshotValidationError({
      ...persisted,
      capabilities: { ...persisted.capabilities, persistence: 'cloud' },
    })).toMatch(/capabilities/i);
    expect(cronTaskSnapshotValidationError({
      ...persisted,
      capabilities: { ...persisted.capabilities, hostExecution: 'allowed' },
    })).toMatch(/capabilities/i);
  });

  it('constructs revisioned mutations, excludes authored drafts from retry, and clones before use', () => {
    const current = task();
    const update = createCronTaskUpdateInput(current, 1, {
      ...bashDraft(),
      name: 'Updated task',
    });
    const cloned = cloneCronTaskMutationInput(update);
    if (cloned.action !== 'update') throw new Error('Expected update input');
    cloned.draft.name = 'Mutated clone';
    expect(update.draft.name).toBe('Updated task');
    expect(cloneRetriableCronTaskMutationInput(update)).toBeNull();
    expect(cloneRetriableCronTaskMutationInput(createCronTaskCreateInput(1, bashDraft(), false))).toBeNull();
    expect(cloneRetriableCronTaskMutationInput(createCronTaskTargetInput('disable', current, 1))).toEqual({
      action: 'disable',
      taskId: current.id,
      expectedCatalogRevision: 1,
      expectedTaskRevision: current.revision,
    });
  });

  it('checks mutation result correspondence without requiring private payloads in errors', () => {
    const current = task();
    const disable = createCronTaskTargetInput('disable', current, 1);
    const disabled = task({ revision: 2, enabled: false, nextRunAt: null, updatedAt: '2026-07-23T10:10:00.000Z' });
    expect(cronTaskMutationResultCorrespondenceError(disable, {
      action: 'disable',
      taskId: current.id,
      snapshot: snapshot([disabled]),
    })).toBeNull();
    expect(cronTaskMutationResultCorrespondenceError(disable, {
      action: 'enable',
      taskId: current.id,
      snapshot: snapshot([disabled]),
    })).toBe('Cron task mutation result action does not match request');
  });
});
