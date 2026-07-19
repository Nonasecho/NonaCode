import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TauriHealthService } from './TauriHealthService';
import { TauriPipelineService } from './TauriPipelineService';
import { TauriWorkspaceService } from './TauriWorkspaceService';
import { pipelineLifecycleMutationInput, pipelineLifecycleScopeInput } from '../domain/pipeline';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

const healthPayload = {
  app: 'NonaCode',
  data_dir: 'C:/data',
  chat_history_db: 'ok',
  config_db: 'ok',
  memory_index_db: 'ok',
  memory_root: 'C:/memory',
  memory_global_dir: 'C:/memory/global',
  memory_projects_dir: 'C:/memory/projects',
  ledger_db: 'ok',
  chat_history_user_version: 1,
  config_user_version: 2,
  memory_index_user_version: 3,
  chat_history_table_count: 4,
  memory_entry_count: 5,
  memory_limits: {
    max_body_bytes: 10,
    max_daily_body_bytes: 20,
    daily_near_limit_bytes: 18,
    max_scope_entries: 30,
    default_daily_retention_days: 40,
    recent_days_limit: 7,
  },
};

const workspacePayload = {
  projects: [
    {
      id: 'workspace-1',
      name: 'NonaCode',
      path: 'D:/code/NonaCode',
      kind: 'managed',
      status: 'available',
      lastOpenedAt: null,
    },
  ],
  activePath: 'D:/code/NonaCode',
};

const pipelinePayload = {
  pipeline_id: 'pipeline-1',
  cwd: 'D:/code/NonaCode',
  task_summary: 'Map contracts',
  pipeline_status: 'running',
  stages_snapshot_json: null,
  created_at: '2026-07-18T00:00:00.000Z',
  finished_at: null,
  last_stage_id: null,
  last_model: null,
  last_outcome: null,
  last_started_at: null,
  entry_count: 2,
};

const pipelineDetailPayload = {
  pipeline: {
    pipeline_id: 'pipeline-1',
    cwd: 'D:/code/NonaCode',
    task_summary: 'Map contracts',
    pipeline_status: 'running',
    stages_snapshot_json: null,
    created_at: '2026-07-18T00:00:00.000Z',
    finished_at: null,
  },
  entries: [
    {
      id: 1,
      pipeline_id: 'pipeline-1',
      stage_id: 'intake',
      subagent_run_id: null,
      provider_id: null,
      model: null,
      started_at: '2026-07-18T00:00:01.000Z',
      ended_at: null,
      outcome: 'running',
      summary: null,
      retry_count: 0,
    },
  ],
};

describe('Tauri service transport boundaries', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('maps health responses before exposing them to the application', async () => {
    invokeMock.mockResolvedValueOnce(healthPayload);

    await expect(new TauriHealthService().check()).resolves.toMatchObject({
      dataDir: 'C:/data',
      memoryEntryCount: 5,
    });
    expect(invokeMock).toHaveBeenCalledWith('health_check');
  });

  it('maps workspace responses and preserves command arguments', async () => {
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
    invokeMock.mockResolvedValueOnce([pipelinePayload]);

    await expect(new TauriPipelineService().queryActive('D:/code/NonaCode')).resolves.toEqual([
      expect.objectContaining({ pipelineId: 'pipeline-1', taskSummary: 'Map contracts' }),
    ]);
    expect(invokeMock).toHaveBeenCalledWith('query_active_pipelines', { cwd: 'D:/code/NonaCode' });
  });

  it('maps pipeline detail responses through the transport boundary', async () => {
    invokeMock.mockResolvedValueOnce(pipelineDetailPayload);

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
    invokeMock.mockResolvedValueOnce({ ...workspacePayload, projects: [{ ...workspacePayload.projects[0], kind: 'bad' }] });

    await expect(new TauriWorkspaceService().list()).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });
});
