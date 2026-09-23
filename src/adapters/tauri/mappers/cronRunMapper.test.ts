import { describe, expect, it } from 'vitest';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import {
  mapCronRunHandoffResultIpc,
  mapCronRunMutationResultIpc,
  mapCronRunSnapshotIpc,
} from './cronRunMapper';

interface CronRunLogPayload {
  timestamp: string;
  level: string;
  message: string;
}

interface CronRunPayload {
  id: string;
  taskId: string;
  taskRevision: number;
  attempt: number;
  trigger: string;
  retryOf: string | null;
  status: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  logs: CronRunLogPayload[];
  result: Record<string, unknown> | null;
  failure: Record<string, unknown> | null;
  handoff: Record<string, unknown> | null;
}

function createRunPayload(overrides: Partial<CronRunPayload> = {}): CronRunPayload {
  return {
    id: 'cron-run-bash-1',
    taskId: 'cron-workspace-check',
    taskRevision: 1,
    attempt: 1,
    trigger: 'manual',
    retryOf: null,
    status: 'succeeded',
    startedAt: '2026-07-17T08:30:00.000Z',
    completedAt: '2026-07-17T08:30:00.000Z',
    durationMs: 18,
    logs: [
      {
        timestamp: '2026-07-17T08:30:00.000Z',
        level: 'info',
        message: 'Mock Bash action completed without host execution.',
      },
    ],
    result: { kind: 'bash', exitCode: 0, summary: 'Mock Bash action completed in 18 ms.' },
    failure: null,
    handoff: null,
    ...overrides,
  };
}

function createHttpRunPayload(): CronRunPayload {
  return {
    ...createRunPayload({ id: 'cron-run-http-1', taskId: 'cron-http-summary', status: 'failed' }),
    result: null,
    failure: {
      code: 'SIMULATED_HTTP_FAILURE',
      message: 'The Mock HTTP action was rejected without contacting the configured endpoint.',
      retryable: true,
    },
  };
}

interface CronRunSnapshotPayload {
  historyRevision: number;
  capabilities: Record<string, unknown>;
  filter: { taskId: string | null; status: string | null };
  runs: CronRunPayload[];
  hasMore: boolean;
}

function createSnapshotPayload(): CronRunSnapshotPayload {
  return {
    historyRevision: 1,
    capabilities: {
      adapter: 'tauri',
      persistence: 'config',
      execution: 'simulated',
      logs: 'simulated',
      results: 'simulated',
      retry: 'simulated',
      promptHandoff: 'simulated',
      hostExecution: 'disabled',
      networkAccess: 'disabled',
      modelExecution: 'disabled',
    },
    filter: { taskId: null, status: null },
    // History is ordered by completedAt descending (09:15 then 08:30).
    runs: [createHttpRunPayload(), createRunPayload()],
    hasMore: false,
  };
}

function createTaskSnapshotPayload(): Record<string, unknown> {
  return {
    catalogRevision: 1,
    capabilities: {
      adapter: 'tauri',
      persistence: 'config',
      scheduler: 'simulated',
      mutations: 'simulated',
      hostExecution: 'disabled',
      networkAccess: 'disabled',
      modelExecution: 'disabled',
      logs: 'simulated',
      results: 'simulated',
      promptHandoff: 'simulated',
    },
    tasks: [
      {
        id: 'cron-workspace-check',
        revision: 1,
        enabled: true,
        name: 'Workspace health check',
        description: 'A finite Bash configuration.',
        cronExpression: '*/30 * * * *',
        remainingRuns: 6,
        nextRunAt: '2026-07-18T00:30:00.000Z',
        createdAt: '2026-07-17T08:00:00.000Z',
        updatedAt: '2026-07-17T08:00:00.000Z',
        action: { kind: 'bash', script: 'pnpm check', workingDirectory: '/workspace/nona' },
      },
    ],
  };
}

function createMutationResultPayload(): Record<string, unknown> {
  const snapshot = createSnapshotPayload();
  return {
    action: 'run',
    run: {
      ...snapshot.runs[0],
      id: 'cron-run-new',
      attempt: 2,
      taskRevision: 2,
    },
    taskSnapshot: createTaskSnapshotPayload(),
    history: { ...snapshot, historyRevision: 2 },
  };
}

function createPromptRunPayload(overrides: Partial<CronRunPayload> = {}): CronRunPayload {
  return {
    ...createRunPayload({
      id: 'cron-run-prompt-1',
      taskId: 'cron-prompt-review',
      durationMs: 16,
      completedAt: '2026-07-17T16:00:00.000Z',
      startedAt: '2026-07-17T16:00:00.000Z',
      result: {
        kind: 'prompt',
        handoffAvailable: true,
        summary: 'Prompt accepted by the Mock runtime; assistant execution remains disabled.',
      },
    }),
    ...overrides,
  };
}

function createHandoffResultPayload(): Record<string, unknown> {
  const run = createPromptRunPayload({
    handoff: {
      workspacePath: '/mock/workspace',
      conversationId: 'conversation-handoff',
      messageId: 'message-user-handoff',
      acceptedAt: '2026-07-23T10:00:00.000Z',
    },
  });
  return {
    run,
    history: {
      historyRevision: 2,
      capabilities: createSnapshotPayload().capabilities,
      filter: { taskId: null, status: null },
      runs: [run, createHttpRunPayload(), createRunPayload()],
      hasMore: false,
    },
    taskSnapshot: createTaskSnapshotPayload(),
    workspacePath: '/mock/workspace',
    conversationId: 'conversation-handoff',
    messageId: 'message-user-handoff',
  };
}

describe('cronRunMapper', () => {
  it('maps a valid snapshot into a deeply detached domain value', () => {
    const payload = createSnapshotPayload();
    const snapshot = mapCronRunSnapshotIpc(payload);

    expect(snapshot).toEqual(payload);
    expect(snapshot).not.toBe(payload);
    expect(snapshot.capabilities).not.toBe(payload.capabilities);
    expect(snapshot.filter).not.toBe(payload.filter);
    expect(snapshot.runs).not.toBe(payload.runs);
    expect(snapshot.runs[0]).not.toBe(payload.runs[0]);
    expect(snapshot.runs[0].logs).not.toBe(payload.runs[0].logs);
    expect(snapshot.runs[0].logs[0]).not.toBe(payload.runs[0].logs[0]);
    expect(snapshot.runs[1].result).not.toBe(payload.runs[1].result);
    expect(snapshot.runs[0].failure).not.toBe(payload.runs[0].failure);
  });

  it('accepts a bounded history that reports older runs', () => {
    const payload = { ...createSnapshotPayload(), hasMore: true };
    const snapshot = mapCronRunSnapshotIpc(payload);

    expect(snapshot.hasMore).toBe(true);
    expect(snapshot).toEqual(payload);
  });

  it('rejects a malformed truncation flag', () => {
    expectIpcMapperError(
      () => mapCronRunSnapshotIpc({ ...createSnapshotPayload(), hasMore: 'yes' }),
      { context: { context: 'cron run snapshot', field: 'hasMore' } },
    );
  });

  it('maps a valid mutation result into a detached domain value', () => {
    const payload = createMutationResultPayload();
    const result = mapCronRunMutationResultIpc(payload);

    expect(result).toEqual(payload);
    expect(result).not.toBe(payload);
    expect(result.run).not.toBe(payload.run);
    expect(result.taskSnapshot).not.toBe(payload.taskSnapshot);
    expect(result.history).not.toBe(payload.history);
  });

  it('maps a valid handoff result into a detached domain value', () => {
    const payload = createHandoffResultPayload();
    const run = payload.run as Record<string, unknown>;
    const result = mapCronRunHandoffResultIpc(payload);

    expect(result).toEqual(payload);
    expect(result).not.toBe(payload);
    expect(result.run).not.toBe(payload.run);
    expect(result.run.handoff).not.toBe(run.handoff);
    expect(result.taskSnapshot).not.toBe(payload.taskSnapshot);
    expect(result.history).not.toBe(payload.history);
    expect(result.run.handoff).toMatchObject({
      workspacePath: '/mock/workspace',
      conversationId: 'conversation-handoff',
      messageId: 'message-user-handoff',
    });
  });

  it.each([
    ['run', null, { context: 'cron run handoff result run', field: 'payload' }],
    ['history', [], { context: 'cron run handoff result history', field: 'payload' }],
    ['taskSnapshot', null, { context: 'cron run handoff result taskSnapshot', field: 'payload' }],
    ['workspacePath', 7, { context: 'cron run handoff result', field: 'workspacePath' }],
    ['conversationId', null, { context: 'cron run handoff result', field: 'conversationId' }],
    ['messageId', '', { context: 'cron run handoff result' }],
  ])('rejects malformed handoff result field %s', (field, value, expectedContext) => {
    expectIpcMapperError(
      () => mapCronRunHandoffResultIpc({ ...createHandoffResultPayload(), [field]: value }),
      { context: expectedContext },
    );
  });

  it('rejects a handoff result where a non-Prompt run carries the record', () => {
    const payload = createHandoffResultPayload();
    const run = payload.run as Record<string, unknown>;
    expectIpcMapperError(
      () => mapCronRunHandoffResultIpc({
        ...payload,
        run: {
          ...run,
          result: { kind: 'bash', exitCode: 0, summary: 'Mock Bash action completed in 18 ms.' },
        },
      }),
      { context: { context: 'cron run handoff result' } },
    );
  });

  it.each([
    ['historyRevision', '1'],
    ['capabilities', null],
    ['filter', []],
    ['runs', {}],
  ])('rejects malformed snapshot field %s', (field, value) => {
    expectIpcMapperError(
      () => mapCronRunSnapshotIpc({ ...createSnapshotPayload(), [field]: value }),
      { context: field === 'capabilities'
        ? { context: 'cron run snapshot capabilities', field: 'payload' }
        : field === 'filter'
          ? { context: 'cron run snapshot filter', field: 'payload' }
          : { context: 'cron run snapshot', field } },
    );
  });

  it('rejects unsupported capability, status, trigger, level, and failure enums', () => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapCronRunSnapshotIpc({
        ...payload,
        capabilities: { ...payload.capabilities, adapter: 'mock' },
      }),
      { context: { field: 'adapter', value: 'mock' } },
    );
    expectIpcMapperError(
      () => mapCronRunSnapshotIpc({
        ...payload,
        capabilities: { ...payload.capabilities, persistence: 'cloud' },
      }),
      { context: { field: 'persistence', value: 'cloud' } },
    );
    expectIpcMapperError(
      () => mapCronRunSnapshotIpc({
        ...payload,
        capabilities: { ...payload.capabilities, execution: 'real' },
      }),
      { context: { field: 'execution', value: 'real' } },
    );
    expectIpcMapperError(
      () => mapCronRunSnapshotIpc({
        ...payload,
        runs: [{ ...payload.runs[0], status: 'running' }],
      }),
      { context: { field: 'status', value: 'running' } },
    );
    expectIpcMapperError(
      () => mapCronRunSnapshotIpc({
        ...payload,
        runs: [{ ...payload.runs[0], trigger: 'scheduled' }],
      }),
      { context: { field: 'trigger', value: 'scheduled' } },
    );
    expectIpcMapperError(
      () => mapCronRunSnapshotIpc({
        ...payload,
        runs: [{
          ...payload.runs[0],
          logs: [{ ...payload.runs[0].logs[0], level: 'debug' }],
        }],
      }),
      { context: { field: 'level', value: 'debug' } },
    );
    expectIpcMapperError(
      () => mapCronRunSnapshotIpc({
        ...payload,
        runs: [{
          ...payload.runs[1],
          failure: { ...payload.runs[1].failure, code: 'HTTP_TIMEOUT' },
        }],
      }),
      { context: { field: 'code', value: 'HTTP_TIMEOUT' } },
    );
  });

  it('rejects malformed nested runs, logs, results, failures, and handoffs', () => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapCronRunSnapshotIpc({ ...payload, runs: [null] }),
      { context: { context: 'cron run 0', field: 'payload' } },
    );
    expectIpcMapperError(
      () => mapCronRunSnapshotIpc({
        ...payload,
        runs: [{ ...payload.runs[0], taskId: 7 }],
      }),
      { context: { context: 'cron run 0', field: 'taskId' } },
    );
    expectIpcMapperError(
      () => mapCronRunSnapshotIpc({
        ...payload,
        runs: [{ ...payload.runs[0], durationMs: '18' }],
      }),
      { context: { context: 'cron run 0', field: 'durationMs' } },
    );
    expectIpcMapperError(
      () => mapCronRunSnapshotIpc({
        ...payload,
        runs: [{ ...payload.runs[0], logs: [null] }],
      }),
      { context: { context: 'cron run 0 log 0', field: 'payload' } },
    );
    expectIpcMapperError(
      () => mapCronRunSnapshotIpc({
        ...payload,
        runs: [{
          ...payload.runs[0],
          result: { kind: 'bash', exitCode: 1, summary: 'bad exit' },
        }],
      }),
      { context: { context: 'cron run snapshot' } },
    );
    expectIpcMapperError(
      () => mapCronRunSnapshotIpc({
        ...payload,
        runs: [{
          ...payload.runs[0],
          result: { kind: 'bash', exitCode: 0, summary: '' },
        }],
      }),
      { context: { context: 'cron run snapshot' } },
    );
    expectIpcMapperError(
      () => mapCronRunSnapshotIpc({
        ...payload,
        runs: [{
          ...payload.runs[0],
          failure: null,
          result: { kind: 'bash', exitCode: 0, summary: 'x' },
        }],
      }),
      { context: { context: 'cron run snapshot' } },
    );
    expectIpcMapperError(
      () => mapCronRunSnapshotIpc({
        ...payload,
        runs: [{
          ...payload.runs[0],
          handoff: {
            workspacePath: '/workspace',
            conversationId: 'conversation-a',
            messageId: 'message-a',
            acceptedAt: '2026-07-18T00:00:00.000Z',
          },
        }],
      }),
      { context: { context: 'cron run snapshot' } },
    );
  });

  it('rejects aggregate invariants and mismatched mutation results', () => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapCronRunSnapshotIpc({
        ...payload,
        runs: [payload.runs[0], payload.runs[0]],
      }),
      { context: { context: 'cron run snapshot' } },
    );
    expectIpcMapperError(
      () => mapCronRunSnapshotIpc({
        ...payload,
        filter: { taskId: 'cron-other', status: null },
      }),
      { context: { context: 'cron run snapshot' } },
    );
    expectIpcMapperError(
      () => mapCronRunSnapshotIpc({
        ...payload,
        runs: [...payload.runs].reverse(),
      }),
      { context: { context: 'cron run snapshot' } },
    );
    expectIpcMapperError(
      () => mapCronRunMutationResultIpc({
        ...createMutationResultPayload(),
        action: 'handoff',
      }),
      { context: { context: 'cron run mutation result', field: 'action' } },
    );
    expectIpcMapperError(
      () => mapCronRunMutationResultIpc({
        ...createMutationResultPayload(),
        taskSnapshot: null,
      }),
      { context: { context: 'cron run mutation result taskSnapshot', field: 'payload' } },
    );
    expectIpcMapperError(
      () => mapCronRunMutationResultIpc({
        ...createMutationResultPayload(),
        history: {
          ...createSnapshotPayload(),
          runs: [createSnapshotPayload().runs[0], createSnapshotPayload().runs[0]],
        },
      }),
      { context: { context: 'cron run snapshot' } },
    );
  });

  it('rejects accessor-backed nested records without invoking the getter', () => {
    let accessed = false;
    const payload: Record<string, unknown> = { ...createSnapshotPayload() };
    Object.defineProperty(payload, 'capabilities', {
      enumerable: true,
      get() {
        accessed = true;
        return {};
      },
    });

    expectIpcMapperError(
      () => mapCronRunSnapshotIpc(payload),
      { context: { context: 'cron run snapshot', field: 'capabilities' } },
    );
    expect(accessed).toBe(false);
  });
});
