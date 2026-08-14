import { describe, expect, it } from 'vitest';
import { AppError } from '../../../shared/types';
import {
  mapBackgroundJobSnapshotIpc,
  mapTerminalSnapshotIpc,
} from './terminalJobsMapper';

function terminalSnapshotPayload(): unknown {
  return {
    workspacePath: '/mock/workspace',
    revision: 1,
    capabilities: {
      adapter: 'tauri',
      execution: 'simulated',
      persistence: 'config',
      hostExecution: 'disabled',
      scope: 'workspace',
    },
    sessions: [
      {
        id: 'terminal-fixture-main',
        label: 'Terminal 1',
        status: 'running',
        columns: 100,
        rows: 28,
        createdAt: '2026-07-17T23:55:00.000Z',
        updatedAt: '2026-07-17T23:58:00.000Z',
        exitedAt: null,
        exitCode: null,
        lines: [
          {
            sequence: 1,
            kind: 'system',
            text: 'Mock terminal session restored from session memory.',
            timestamp: '2026-07-17T23:55:00.000Z',
          },
          {
            sequence: 2,
            kind: 'stdout',
            text: 'No shell or host process is attached.',
            timestamp: '2026-07-17T23:58:00.000Z',
          },
        ],
      },
      {
        id: 'terminal-fixture-build',
        label: 'Terminal 2',
        status: 'exited',
        columns: 120,
        rows: 32,
        createdAt: '2026-07-17T23:40:00.000Z',
        updatedAt: '2026-07-17T23:45:00.000Z',
        exitedAt: '2026-07-17T23:45:00.000Z',
        exitCode: 0,
        lines: [
          {
            sequence: 1,
            kind: 'system',
            text: 'Mock terminal session created; no host process was started.',
            timestamp: '2026-07-17T23:40:00.000Z',
          },
        ],
      },
    ],
  };
}

function jobsSnapshotPayload(): unknown {
  return {
    workspacePath: '/mock/workspace',
    revision: 1,
    capabilities: {
      adapter: 'tauri',
      execution: 'simulated',
      persistence: 'config',
      hostExecution: 'disabled',
      scope: 'workspace',
    },
    jobs: [
      {
        id: 'job-fixture-running',
        command: 'pnpm test --run',
        status: 'running',
        createdAt: '2026-07-17T23:50:00.000Z',
        updatedAt: '2026-07-17T23:50:00.000Z',
        finishedAt: null,
        exitCode: null,
        logs: [
          {
            sequence: 1,
            kind: 'system',
            text: 'Simulated Background Job started in session memory.',
            timestamp: '2026-07-17T23:50:00.000Z',
          },
        ],
      },
      {
        id: 'job-fixture-success',
        command: 'pnpm check:hardcoding',
        status: 'succeeded',
        createdAt: '2026-07-17T23:30:00.000Z',
        updatedAt: '2026-07-17T23:31:00.000Z',
        finishedAt: '2026-07-17T23:31:00.000Z',
        exitCode: 0,
        logs: [
          {
            sequence: 1,
            kind: 'system',
            text: 'Simulated Background Job completed successfully.',
            timestamp: '2026-07-17T23:31:00.000Z',
          },
        ],
      },
    ],
  };
}

describe('terminalJobsMapper', () => {
  it('maps a valid Terminal snapshot to detached domain data', () => {
    const payload = terminalSnapshotPayload();
    const mapped = mapTerminalSnapshotIpc(payload);

    expect(mapped).toEqual({
      workspacePath: '/mock/workspace',
      revision: 1,
      capabilities: {
        adapter: 'tauri',
        execution: 'simulated',
        persistence: 'config',
        hostExecution: 'disabled',
        scope: 'workspace',
      },
      sessions: [
        expect.objectContaining({ id: 'terminal-fixture-main', status: 'running' }),
        expect.objectContaining({ id: 'terminal-fixture-build', status: 'exited', exitCode: 0 }),
      ],
    });
    expect(mapped).not.toBe(payload);
    expect(mapped.sessions[0]).not.toBe(((payload as Record<string, unknown>).sessions as unknown[])[0]);
  });

  it('maps a valid Background Job snapshot to detached domain data', () => {
    const payload = jobsSnapshotPayload();
    const mapped = mapBackgroundJobSnapshotIpc(payload);

    expect(mapped).toMatchObject({
      workspacePath: '/mock/workspace',
      revision: 1,
      capabilities: { adapter: 'tauri', persistence: 'config', hostExecution: 'disabled' },
      jobs: [
        expect.objectContaining({ id: 'job-fixture-running', status: 'running' }),
        expect.objectContaining({ id: 'job-fixture-success', status: 'succeeded', exitCode: 0 }),
      ],
    });
    expect(mapped).not.toBe(payload);
  });

  it('rejects missing or wrong scalar fields', () => {
    const { sessions, ...missingSessions } = terminalSnapshotPayload() as Record<string, unknown>;
    expect(() => mapTerminalSnapshotIpc(missingSessions)).toThrowError(AppError);

    const badRevision = { ...(terminalSnapshotPayload() as Record<string, unknown>), revision: 'one' };
    expect(() => mapTerminalSnapshotIpc(badRevision)).toThrowError(AppError);

    const badWorkspace = { ...(terminalSnapshotPayload() as Record<string, unknown>), workspacePath: 42 };
    expect(() => mapTerminalSnapshotIpc(badWorkspace)).toThrowError(AppError);
  });

  it('rejects invalid enums and statuses', () => {
    const payload = terminalSnapshotPayload() as {
      capabilities: Record<string, unknown>;
      sessions: Array<Record<string, unknown>>;
    };
    const badStatus = {
      ...payload,
      sessions: [{ ...payload.sessions[0], status: 'crashed' }],
    };
    expect(() => mapTerminalSnapshotIpc(badStatus)).toThrowError(AppError);

    const badCapabilities = {
      ...payload,
      capabilities: { ...payload.capabilities, adapter: 'wasm' },
    };
    expect(() => mapTerminalSnapshotIpc(badCapabilities)).toThrowError(AppError);
  });

  it('rejects wrong nullability and array shape', () => {
    const payload = terminalSnapshotPayload() as {
      sessions: Array<Record<string, unknown>>;
    };
    const runningWithExit = {
      ...payload,
      sessions: [{ ...payload.sessions[0], exitedAt: '2026-07-17T23:59:00.000Z' }],
    };
    expect(() => mapTerminalSnapshotIpc(runningWithExit)).toThrowError(AppError);

    const nonArray = { ...(terminalSnapshotPayload() as Record<string, unknown>), sessions: {} };
    expect(() => mapTerminalSnapshotIpc(nonArray)).toThrowError(AppError);
  });

  it('rejects invalid nested fields', () => {
    const payload = terminalSnapshotPayload() as {
      sessions: Array<{ lines: Array<Record<string, unknown>> }>;
    };
    const badLine = {
      ...payload,
      sessions: [
        {
          ...payload.sessions[0],
          lines: [{ ...payload.sessions[0].lines[0], kind: 'debug' }],
        },
      ],
    };
    expect(() => mapTerminalSnapshotIpc(badLine)).toThrowError(AppError);

    const badSequence = {
      ...payload,
      sessions: [
        {
          ...payload.sessions[0],
          lines: [{ ...payload.sessions[0].lines[0], sequence: 9 }],
        },
      ],
    };
    expect(() => mapTerminalSnapshotIpc(badSequence)).toThrowError(AppError);
  });

  it('rejects invalid Background Job exit consistency', () => {
    const payload = jobsSnapshotPayload() as {
      jobs: Array<Record<string, unknown>>;
    };
    const succeededWithFailure = {
      ...payload,
      jobs: [{ ...payload.jobs[1], exitCode: 1 }],
    };
    expect(() => mapBackgroundJobSnapshotIpc(succeededWithFailure)).toThrowError(AppError);

    const runningWithExit = {
      ...payload,
      jobs: [{ ...payload.jobs[0], finishedAt: '2026-07-17T23:51:00.000Z' }],
    };
    expect(() => mapBackgroundJobSnapshotIpc(runningWithExit)).toThrowError(AppError);
  });
});
