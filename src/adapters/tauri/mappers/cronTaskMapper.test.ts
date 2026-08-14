import { describe, expect, it } from 'vitest';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import {
  mapCronTaskMutationResultIpc,
  mapCronTaskSnapshotIpc,
} from './cronTaskMapper';

interface CronTaskPayloadTask {
  id: string;
  revision: number;
  enabled: boolean;
  name: string;
  description: string | null;
  cronExpression: string;
  remainingRuns: number | null;
  nextRunAt: string | null;
  createdAt: string;
  updatedAt: string;
  action: {
    kind: string;
    script?: string;
    workingDirectory?: string | null;
    method?: string;
    url?: string;
    headers?: Array<{ name: string; value: string }>;
    body?: string | null;
    prompt?: string;
  };
}

interface CronTaskSnapshotPayload {
  catalogRevision: number;
  capabilities: Record<string, unknown>;
  tasks: CronTaskPayloadTask[];
}

function createSnapshotPayload(): CronTaskSnapshotPayload {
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
        action: {
          kind: 'bash',
          script: 'pnpm test --run',
          workingDirectory: '/workspace/nona',
        },
      },
      {
        id: 'cron-http-summary',
        revision: 1,
        enabled: false,
        name: 'Fixture summary request',
        description: null,
        cronExpression: '15 9 * * MON-FRI',
        remainingRuns: null,
        nextRunAt: null,
        createdAt: '2026-07-17T09:00:00.000Z',
        updatedAt: '2026-07-17T09:00:00.000Z',
        action: {
          kind: 'http',
          method: 'POST',
          url: 'https://fixtures.invalid/api/summary',
          headers: [
            { name: 'Content-Type', value: 'application/json' },
            { name: 'X-Fixture-Token', value: 'fixture-private-value' },
          ],
          body: '{"scope":"workspace"}',
        },
      },
    ],
  };
}

function createMutationResultPayload(): Record<string, unknown> {
  return {
    action: 'disable',
    taskId: 'cron-workspace-check',
    snapshot: createSnapshotPayload(),
  };
}

describe('cronTaskMapper', () => {
  it('maps a valid snapshot into a deeply detached domain value', () => {
    const payload = createSnapshotPayload();
    const snapshot = mapCronTaskSnapshotIpc(payload);

    expect(snapshot).toEqual(payload);
    expect(snapshot).not.toBe(payload);
    expect(snapshot.capabilities).not.toBe(payload.capabilities);
    expect(snapshot.tasks).not.toBe(payload.tasks);
    expect(snapshot.tasks[0]).not.toBe(payload.tasks[0]);
    expect(snapshot.tasks[0].action).not.toBe(payload.tasks[0].action);
    expect((snapshot.tasks[1].action as { headers: Array<{ name: string; value: string }> }).headers[0])
      .not.toBe(payload.tasks[1].action.headers![0]);
  });

  it('maps a valid mutation result into a detached domain value', () => {
    const payload = createMutationResultPayload();
    const result = mapCronTaskMutationResultIpc(payload);

    expect(result).toEqual(payload);
    expect(result).not.toBe(payload);
    expect(result.snapshot).not.toBe(payload.snapshot);
  });

  it.each([
    ['catalogRevision', '1'],
    ['capabilities', null],
    ['tasks', {}],
  ])('rejects malformed snapshot field %s', (field, value) => {
    expectIpcMapperError(
      () => mapCronTaskSnapshotIpc({ ...createSnapshotPayload(), [field]: value }),
      { context: field === 'capabilities'
        ? { context: 'cron task snapshot capabilities', field: 'payload' }
        : { context: 'cron task snapshot', field } },
    );
  });

  it('rejects unsupported capability, action, and method enums', () => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapCronTaskSnapshotIpc({
        ...payload,
        capabilities: { ...payload.capabilities, adapter: 'mock' },
      }),
      { context: { field: 'adapter', value: 'mock' } },
    );
    expectIpcMapperError(
      () => mapCronTaskSnapshotIpc({
        ...payload,
        capabilities: { ...payload.capabilities, persistence: 'cloud' },
      }),
      { context: { field: 'persistence', value: 'cloud' } },
    );
    expectIpcMapperError(
      () => mapCronTaskSnapshotIpc({
        ...payload,
        tasks: [{ ...payload.tasks[0], action: { kind: 'powershell', script: 'x', workingDirectory: null } }],
      }),
      { context: { field: 'kind', value: 'powershell' } },
    );
    expectIpcMapperError(
      () => mapCronTaskSnapshotIpc({
        ...payload,
        tasks: [{
          ...payload.tasks[1],
          action: { ...payload.tasks[1].action, method: 'HEAD' },
        }],
      }),
      { context: { field: 'method', value: 'HEAD' } },
    );
  });

  it('rejects malformed nested tasks, actions, and headers', () => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapCronTaskSnapshotIpc({ ...payload, tasks: [null] }),
      { context: { context: 'cron task 0', field: 'payload' } },
    );
    expectIpcMapperError(
      () => mapCronTaskSnapshotIpc({
        ...payload,
        tasks: [{ ...payload.tasks[0], action: null }],
      }),
      { context: { context: 'cron task 0 action', field: 'payload' } },
    );
    expectIpcMapperError(
      () => mapCronTaskSnapshotIpc({
        ...payload,
        tasks: [{
          ...payload.tasks[0],
          action: { kind: 'bash', workingDirectory: null },
        }],
      }),
      { context: { context: 'cron task 0 action', field: 'script' } },
    );
    expectIpcMapperError(
      () => mapCronTaskSnapshotIpc({
        ...payload,
        tasks: [{
          ...payload.tasks[1],
          action: { ...payload.tasks[1].action, headers: [{ name: 'Content-Type', value: 5 }] },
        }],
      }),
      { context: { context: 'cron task 0 action header 0', field: 'value' } },
    );
    expectIpcMapperError(
      () => mapCronTaskSnapshotIpc({
        ...payload,
        tasks: [{
          ...payload.tasks[0],
          action: { kind: 'bash', script: 'echo hi', workingDirectory: 7 },
        }],
      }),
      { context: { context: 'cron task 0 action', field: 'workingDirectory' } },
    );
  });

  it('rejects aggregate invariants and mismatched mutation results', () => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapCronTaskSnapshotIpc({
        ...payload,
        tasks: [payload.tasks[0], payload.tasks[0]],
      }),
      { context: { context: 'cron task snapshot' } },
    );
    expectIpcMapperError(
      () => mapCronTaskSnapshotIpc({
        ...payload,
        tasks: [{
          ...payload.tasks[0],
          name: payload.tasks[1].name,
          id: 'other-id',
          nextRunAt: null,
        }],
      }),
      { context: { context: 'cron task snapshot' } },
    );
    expectIpcMapperError(
      () => mapCronTaskMutationResultIpc({
        ...createMutationResultPayload(),
        action: 'pause',
      }),
      { context: { context: 'cron task mutation result', field: 'action' } },
    );
    expectIpcMapperError(
      () => mapCronTaskMutationResultIpc({
        ...createMutationResultPayload(),
        taskId: 7,
      }),
      { context: { context: 'cron task mutation result', field: 'taskId' } },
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
      () => mapCronTaskSnapshotIpc(payload),
      { context: { context: 'cron task snapshot', field: 'capabilities' } },
    );
    expect(accessed).toBe(false);
  });
});
