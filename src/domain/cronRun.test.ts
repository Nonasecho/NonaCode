import { describe, expect, it } from 'vitest';

import {
  CRON_RUN_CAPABILITIES,
  cloneCronRunSnapshot,
  createCronRunHandoffInput,
  createCronRunInput,
  createCronRunRetryInput,
  cronRunHandoffCorrespondenceError,
  cronRunHandoffInputValidationError,
  cronRunValidationError,
  cronRunSnapshotValidationError,
  projectCronRunOutcome,
} from './cronRun';
import { createCronTaskFixture } from '../mocks/fixtures/cronTaskFixtures';
import { createCronRunFixture } from '../mocks/fixtures/cronRunFixtures';

describe('cronRun domain', () => {
  it('projects deterministic, content-free outcomes for every action kind', () => {
    expect(projectCronRunOutcome('bash', '2026-07-18T00:00:00.000Z', 18)).toMatchObject({
      status: 'succeeded',
      result: { kind: 'bash', exitCode: 0 },
    });
    expect(projectCronRunOutcome('http', '2026-07-18T00:00:00.000Z', 24)).toMatchObject({
      status: 'failed',
      failure: { code: 'SIMULATED_HTTP_FAILURE', retryable: true },
    });
    expect(projectCronRunOutcome('prompt', '2026-07-18T00:00:00.000Z', 16)).toMatchObject({
      status: 'succeeded',
      result: { kind: 'prompt', handoffAvailable: true },
    });
  });

  it('validates fixtures and detaches nested history values', () => {
    const snapshot = createCronRunFixture();
    expect(cronRunSnapshotValidationError(snapshot)).toBeNull();
    expect(snapshot.capabilities).toEqual(CRON_RUN_CAPABILITIES);
    const detached = cloneCronRunSnapshot(snapshot);
    detached.runs[0].logs[0].message = 'changed';
    expect(snapshot.runs[0].logs[0].message).not.toBe('changed');
    expect(cronRunSnapshotValidationError({ ...snapshot, capabilities: { ...snapshot.capabilities, logs: 'deferred' } })).toBe(
      'Cron run capabilities are invalid',
    );
  });

  it('accepts a bounded history flag while keeping the returned count honest', () => {
    const snapshot = createCronRunFixture();
    // Absent (the Mock store and fixtures omit it) and true are both valid.
    expect(cronRunSnapshotValidationError(snapshot)).toBeNull();
    expect(cronRunSnapshotValidationError({ ...snapshot, hasMore: true })).toBeNull();
    expect(cronRunSnapshotValidationError({ ...snapshot, hasMore: 'yes' })).toBe(
      'Cron run history truncation flag is invalid',
    );
    // `runs` counts only the returned page, so the flag is carried through the
    // clone the controller uses to detach every snapshot.
    expect(cloneCronRunSnapshot({ ...snapshot, hasMore: true }).hasMore).toBe(true);
  });

  it('accepts persisted Tauri capabilities and rejects unknown capability values', () => {
    const snapshot = createCronRunFixture();
    const persisted = {
      ...snapshot,
      capabilities: {
        ...snapshot.capabilities,
        adapter: 'tauri' as const,
        persistence: 'config' as const,
      },
    };
    expect(cronRunSnapshotValidationError(persisted)).toBeNull();
    expect(cronRunSnapshotValidationError({
      ...persisted,
      capabilities: { ...persisted.capabilities, adapter: 'unknown-adapter' },
    })).toMatch(/capabilities/i);
    expect(cronRunSnapshotValidationError({
      ...persisted,
      capabilities: { ...persisted.capabilities, persistence: 'cloud' },
    })).toMatch(/capabilities/i);
    expect(cronRunSnapshotValidationError({
      ...persisted,
      capabilities: { ...persisted.capabilities, execution: 'real' },
    })).toMatch(/capabilities/i);
  });

  it('creates revision-bound run and handoff inputs without authored payloads', () => {
    const task = createCronTaskFixture().tasks[0];
    const run = createCronRunInput(task, 1);
    const retry = createCronRunRetryInput(task, 1, 'cron-run-http-1');
    const handoff = createCronRunHandoffInput('cron-run-prompt-1', 1, '/mock/workspace', null);
    expect(run).toEqual({
      action: 'run',
      taskId: task.id,
      expectedCatalogRevision: 1,
      expectedTaskRevision: task.revision,
      trigger: 'manual',
    });
    expect(retry).toMatchObject({ action: 'retry', originalRunId: 'cron-run-http-1' });
    expect(handoff).not.toHaveProperty('prompt');
    expect(cronRunHandoffInputValidationError({ ...handoff, workspacePath: ' /private ' })).toBe(
      'Cron handoff workspace path is invalid',
    );
  });

  it('rejects mismatched filters, ordering, retry relations, and handoff scope', () => {
    const snapshot = createCronRunFixture();
    expect(cronRunSnapshotValidationError({
      ...snapshot,
      filter: { taskId: null, status: 'failed' },
    })).toBe('Cron run history status filter does not match');
    expect(cronRunSnapshotValidationError({
      ...snapshot,
      runs: [...snapshot.runs].reverse(),
    })).toBe('Cron run history order is invalid');
    expect(cronRunValidationError({
      ...snapshot.runs[0],
      trigger: 'retry',
      retryOf: null,
    })).toBe('Cron retry relation is invalid');

    const prompt = snapshot.runs.find((run) => run.id === 'cron-run-prompt-1')!;
    const handoff = {
      workspacePath: '/other/workspace',
      conversationId: 'conversation-architecture',
      messageId: 'message-user-handoff',
      acceptedAt: '2026-07-18T00:00:00.000Z',
    };
    const input = createCronRunHandoffInput(prompt.id, 1, '/mock/workspace', null);
    expect(cronRunHandoffCorrespondenceError(input, {
      run: { ...prompt, handoff },
      history: {
        ...snapshot,
        historyRevision: 2,
        runs: snapshot.runs.map((run) => run.id === prompt.id ? { ...prompt, handoff } : run),
      },
      taskSnapshot: createCronTaskFixture(),
      workspacePath: handoff.workspacePath,
      conversationId: handoff.conversationId,
      messageId: handoff.messageId,
    })).toBe('Cron handoff workspace does not match request');
  });
});
