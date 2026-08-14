import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { backgroundJobTauriCapabilities } from '../domain/terminalJobs';
import { TauriBackgroundJobService } from './TauriBackgroundJobService';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

function jobsPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    workspacePath: '/mock/workspace',
    revision: 2,
    capabilities: {
      adapter: 'tauri',
      execution: 'simulated',
      persistence: 'config',
      hostExecution: 'disabled',
      scope: 'workspace',
    },
    jobs: [
      {
        id: 'background-job-1',
        command: 'pnpm check',
        status: 'running',
        createdAt: '2026-08-16T09:30:00.000Z',
        updatedAt: '2026-08-16T09:30:00.000Z',
        finishedAt: null,
        exitCode: null,
        logs: [
          {
            sequence: 1,
            kind: 'system',
            text: 'Background Job started; no host process was started.',
            timestamp: '2026-08-16T09:30:00.000Z',
          },
        ],
      },
    ],
    ...overrides,
  };
}

describe('TauriBackgroundJobService', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('reports only the capabilities this route can execute', () => {
    const capabilities = new TauriBackgroundJobService().getCapabilities();

    expect(capabilities).toEqual(backgroundJobTauriCapabilities);
    expect(capabilities).not.toBe(backgroundJobTauriCapabilities);
    expect(capabilities).toMatchObject({
      adapter: 'tauri',
      execution: 'simulated',
      persistence: 'config',
      hostExecution: 'disabled',
      scope: 'workspace',
    });
  });

  it('invokes the exact Background Job commands with camelCase arguments', async () => {
    const service = new TauriBackgroundJobService();
    invokeMock
      .mockResolvedValueOnce(jobsPayload())
      .mockResolvedValueOnce(jobsPayload())
      .mockResolvedValueOnce(jobsPayload());

    await service.loadJobs({ workspacePath: '/mock/workspace' });
    await service.startJob({
      action: 'start-job',
      workspacePath: '/mock/workspace',
      expectedRevision: 1,
      command: 'pnpm check',
    });
    await service.stopJob({
      action: 'stop-job',
      workspacePath: '/mock/workspace',
      expectedRevision: 2,
      jobId: 'background-job-1',
    });

    expect(invokeMock.mock.calls).toEqual([
      ['background_job_load_jobs', { input: { workspacePath: '/mock/workspace' } }],
      ['background_job_start_job', { input: { action: 'start-job', workspacePath: '/mock/workspace', expectedRevision: 1, command: 'pnpm check' } }],
      ['background_job_stop_job', { input: { action: 'stop-job', workspacePath: '/mock/workspace', expectedRevision: 2, jobId: 'background-job-1' } }],
    ]);
  });

  it('returns mapper output rather than the raw wire object', async () => {
    const payload = jobsPayload();
    invokeMock.mockResolvedValueOnce(payload);

    const mapped = await new TauriBackgroundJobService().loadJobs({ workspacePath: '/mock/workspace' });

    expect(mapped).not.toBe(payload);
    expect(mapped.capabilities).not.toBe((payload as Record<string, unknown>).capabilities);
    expect(mapped.jobs[0]).not.toBe(((payload as Record<string, unknown>).jobs as unknown[])[0]);
  });

  it('closes the request DTOs against hostile extra fields including secrets', async () => {
    invokeMock.mockResolvedValueOnce(jobsPayload()).mockResolvedValueOnce(jobsPayload());

    const service = new TauriBackgroundJobService();
    await service.startJob({
      action: 'start-job',
      workspacePath: '/mock/workspace',
      expectedRevision: 1,
      command: 'pnpm check',
      secret: 'job-secret-must-not-cross-ipc',
    } as never);
    await service.stopJob({
      action: 'stop-job',
      workspacePath: '/mock/workspace',
      expectedRevision: 2,
      jobId: 'background-job-1',
      secret: 'stop-secret-must-not-cross-ipc',
    } as never);

    expect(invokeMock.mock.calls[0]).toEqual([
      'background_job_start_job',
      { input: { action: 'start-job', workspacePath: '/mock/workspace', expectedRevision: 1, command: 'pnpm check' } },
    ]);
    expect(invokeMock.mock.calls[1]).toEqual([
      'background_job_stop_job',
      { input: { action: 'stop-job', workspacePath: '/mock/workspace', expectedRevision: 2, jobId: 'background-job-1' } },
    ]);
    expect(JSON.stringify(invokeMock.mock.calls)).not.toContain('must-not-cross-ipc');
  });

  it('preserves the validated code but replaces backend text for structured failures', async () => {
    const privateText = 'private-job-command';
    invokeMock.mockRejectedValueOnce({
      code: 'VALIDATION_ERROR',
      message: `Background Job rejected authored command ${privateText}`,
      context: { field: 'command' },
    });

    const error = await new TauriBackgroundJobService().startJob({
      action: 'start-job',
      workspacePath: '/mock/workspace',
      expectedRevision: 1,
      command: 'pnpm check',
    }).catch((cause: unknown) => cause);

    expect(error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Background Job input is invalid',
    });
    expect(error).toHaveProperty('context', undefined);
    expect(String(error)).not.toContain(privateText);
  });

  it('normalizes legacy string, native, mapper, and hostile failures to IPC_ERROR', async () => {
    const privateText = 'private-job-failure';
    const service = new TauriBackgroundJobService();

    invokeMock.mockRejectedValueOnce(`legacy Background Job failure ${privateText}`);
    const legacyError = await service.loadJobs({ workspacePath: '/mock/workspace' }).catch((cause: unknown) => cause);
    expect(legacyError).toMatchObject({ code: 'IPC_ERROR', message: 'Background Job command failed' });
    expect(String(legacyError)).not.toContain(privateText);

    invokeMock.mockRejectedValueOnce(new Error(`native Background Job failure ${privateText}`));
    const nativeError = await service.loadJobs({ workspacePath: '/mock/workspace' }).catch((cause: unknown) => cause);
    expect(nativeError).toMatchObject({ code: 'IPC_ERROR', message: 'Background Job command failed' });
    expect(String(nativeError)).not.toContain(privateText);

    invokeMock.mockResolvedValueOnce({ ...jobsPayload(), revision: privateText });
    const mapperError = await service.loadJobs({ workspacePath: '/mock/workspace' }).catch((cause: unknown) => cause);
    expect(mapperError).toMatchObject({ code: 'IPC_ERROR', message: 'Background Job command failed' });
    expect(String(mapperError)).not.toContain(privateText);

    const hostile = new Proxy({}, {
      getPrototypeOf() {
        throw new Error(privateText);
      },
    });
    invokeMock.mockRejectedValueOnce(hostile);
    const hostileError = await service.loadJobs({ workspacePath: '/mock/workspace' }).catch((cause: unknown) => cause);
    expect(hostileError).toMatchObject({ code: 'IPC_ERROR', message: 'Background Job command failed' });
    expect(String(hostileError)).not.toContain(privateText);
  });
});
