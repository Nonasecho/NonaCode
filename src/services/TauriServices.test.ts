import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TauriHealthService } from './TauriHealthService';
import { TauriPipelineService } from './TauriPipelineService';
import { TauriWorkspaceService } from './TauriWorkspaceService';
import { pipelineLifecycleMutationInput, pipelineLifecycleScopeInput } from '../domain/pipeline';
import {
  createHealthPayload,
  createPipelineDetailPayload,
  createPipelineSummaryPayload,
  createWorkspacePayload,
} from '../test/tauriPayloadFixtures';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

describe('Tauri service transport boundaries', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('maps health responses before exposing them to the application', async () => {
    invokeMock.mockResolvedValueOnce(createHealthPayload());

    await expect(new TauriHealthService().check()).resolves.toMatchObject({
      dataDir: 'C:/data',
      memoryEntryCount: 5,
    });
    expect(invokeMock).toHaveBeenCalledWith('health_check');
  });

  it('maps workspace responses and preserves command arguments', async () => {
    const workspacePayload = createWorkspacePayload();
    invokeMock.mockResolvedValueOnce(workspacePayload);

    await expect(new TauriWorkspaceService().add('D:/code/NonaCode')).resolves.toEqual(workspacePayload);
    expect(invokeMock).toHaveBeenCalledWith('add_workspace_project', { path: 'D:/code/NonaCode' });
  });

  it('maps pipeline query responses into domain summaries', async () => {
    expect(new TauriPipelineService().capabilities).toEqual({
      source: 'tauri-ledger',
      execution: 'unavailable',
      detail: 'ledger',
      lifecycleMutations: 'unavailable',
    });
    invokeMock.mockResolvedValueOnce([createPipelineSummaryPayload()]);

    await expect(new TauriPipelineService().queryActive('D:/code/NonaCode')).resolves.toEqual([
      expect.objectContaining({ pipelineId: 'pipeline-1', taskSummary: 'Map contracts' }),
    ]);
    expect(invokeMock).toHaveBeenCalledWith('query_active_pipelines', { cwd: 'D:/code/NonaCode' });
  });

  it('maps pipeline detail responses through the transport boundary', async () => {
    invokeMock.mockResolvedValueOnce(createPipelineDetailPayload());

    await expect(new TauriPipelineService().queryDetail('pipeline-1')).resolves.toMatchObject({
      pipeline: { pipelineId: 'pipeline-1', pipelineStatus: 'running' },
      entries: [{ stageId: 'intake', outcome: 'running' }],
    });
    expect(invokeMock).toHaveBeenCalledWith('query_pipeline_detail', { pipelineId: 'pipeline-1' });
  });

  it('rejects lifecycle reads and mutations without invoking a Tauri command', async () => {
    const service = new TauriPipelineService();
    await expect(service.queryLifecycle(pipelineLifecycleScopeInput('D:/code/NonaCode', 'pipeline-1')))
      .rejects.toMatchObject({ code: 'UNSUPPORTED_OPERATION' });
    await expect(service.mutateLifecycle(pipelineLifecycleMutationInput(
      'D:/code/NonaCode',
      'pipeline-1',
      1,
      'complete-stage',
    ))).rejects.toMatchObject({ code: 'UNSUPPORTED_OPERATION' });
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('runs the registered ledger create workflow in order', async () => {
    const pipelinePayload = createPipelineSummaryPayload();
    invokeMock
      .mockResolvedValueOnce('pipeline-1')
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce([pipelinePayload]);

    await expect(new TauriPipelineService().create({
      cwd: 'D:/code/NonaCode',
      taskSummary: 'Map contracts',
    })).resolves.toMatchObject({ pipelineId: 'pipeline-1', pipelineStatus: 'running' });
    expect(invokeMock.mock.calls).toEqual([
      ['create_pipeline', {
        expectedWorkspacePath: 'D:/code/NonaCode',
        taskSummary: 'Map contracts',
        stagesSnapshotJson: null,
      }],
      ['start_pipeline', { pipelineId: 'pipeline-1' }],
      ['append_stage_entry', {
        pipelineId: 'pipeline-1',
        stageId: 'intake',
        subagentRunId: null,
        providerId: null,
        model: null,
      }],
      ['query_active_pipelines', { cwd: 'D:/code/NonaCode' }],
    ]);
  });

  it.each([
    ['create_pipeline', [new Error('create failed')]],
    ['start_pipeline', ['pipeline-1', new Error('start failed')]],
    ['append_stage_entry', ['pipeline-1', undefined, new Error('append failed')]],
  ])('normalizes %s workflow failures and stops subsequent commands', async (command, outcomes) => {
    if (command === 'create_pipeline') {
      invokeMock.mockRejectedValueOnce(outcomes[0]);
    } else if (command === 'start_pipeline') {
      invokeMock.mockResolvedValueOnce(outcomes[0]).mockRejectedValueOnce(outcomes[1]);
    } else {
      invokeMock
        .mockResolvedValueOnce(outcomes[0])
        .mockResolvedValueOnce(outcomes[1])
        .mockRejectedValueOnce(outcomes[2]);
    }

    await expect(new TauriPipelineService().create({
      cwd: 'D:/code/NonaCode',
      taskSummary: 'Map contracts',
    })).rejects.toMatchObject({ code: 'IPC_ERROR' });
    const expectedCommands = command === 'create_pipeline'
      ? ['create_pipeline']
      : command === 'start_pipeline'
        ? ['create_pipeline', 'start_pipeline']
        : ['create_pipeline', 'start_pipeline', 'append_stage_entry'];
    expect(invokeMock.mock.calls.map(([name]) => name)).toEqual(expectedCommands);
  });

  it('does not call an unregistered request_new_pipeline command', async () => {
    const pipelinePayload = createPipelineSummaryPayload();
    invokeMock
      .mockResolvedValueOnce('pipeline-1')
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce([pipelinePayload]);

    await new TauriPipelineService().create({
      cwd: 'D:/code/NonaCode',
      taskSummary: 'Map contracts',
    });
    expect(invokeMock.mock.calls.some(([name]) => name === 'request_new_pipeline')).toBe(false);
  });

  it('normalizes mapper failures as stable IPC errors', async () => {
    const workspacePayload = createWorkspacePayload();
    invokeMock.mockResolvedValueOnce({ ...workspacePayload, projects: [{ ...workspacePayload.projects[0], kind: 'bad' }] });

    await expect(new TauriWorkspaceService().list()).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('keeps legacy string rejections compatible', async () => {
    invokeMock.mockRejectedValueOnce('legacy health failure');

    await expect(new TauriHealthService().check()).rejects.toMatchObject({
      code: 'IPC_ERROR',
      message: 'legacy health failure',
    });
  });

  it('preserves structured permission errors from workspace commands', async () => {
    invokeMock.mockRejectedValueOnce({
      code: 'PERMISSION_DENIED',
      message: 'Command was denied by the operating system',
      context: { operation: 'add_workspace_project' },
    });

    await expect(new TauriWorkspaceService().add('D:/restricted')).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
      message: 'Command was denied by the operating system',
      context: { operation: 'add_workspace_project' },
    });
    expect(invokeMock).toHaveBeenCalledWith('add_workspace_project', { path: 'D:/restricted' });
  });

  it('preserves structured not-found errors from pipeline queries', async () => {
    invokeMock.mockRejectedValueOnce({
      code: 'NOT_FOUND',
      message: 'Requested resource was not found',
      context: { operation: 'query_pipeline_detail', resource: 'pipeline' },
    });

    await expect(new TauriPipelineService().queryDetail('missing-pipeline')).rejects.toMatchObject({
      code: 'NOT_FOUND',
      message: 'Requested resource was not found',
      context: { operation: 'query_pipeline_detail', resource: 'pipeline' },
    });
  });

  it('preserves structured conflicts and short-circuits the create workflow', async () => {
    invokeMock
      .mockResolvedValueOnce('pipeline-1')
      .mockRejectedValueOnce({
        code: 'CONFLICT',
        message: 'Command conflicts with current application state',
        context: { operation: 'start_pipeline', resource: 'pipeline' },
      });

    await expect(new TauriPipelineService().create({
      cwd: 'D:/code/NonaCode',
      taskSummary: 'Map contracts',
    })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'Command conflicts with current application state',
      context: { operation: 'start_pipeline', resource: 'pipeline' },
    });
    expect(invokeMock.mock.calls.map(([name]) => name)).toEqual([
      'create_pipeline',
      'start_pipeline',
    ]);
  });
});
