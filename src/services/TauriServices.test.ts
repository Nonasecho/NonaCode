import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TauriHealthService } from './TauriHealthService';
import { TauriPipelineService } from './TauriPipelineService';
import { TauriWorkspaceService } from './TauriWorkspaceService';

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
    invokeMock.mockResolvedValueOnce([pipelinePayload]);

    await expect(new TauriPipelineService().queryActive('D:/code/NonaCode')).resolves.toEqual([
      expect.objectContaining({ pipelineId: 'pipeline-1', taskSummary: 'Map contracts' }),
    ]);
    expect(invokeMock).toHaveBeenCalledWith('query_active_pipelines', { cwd: 'D:/code/NonaCode' });
  });

  it('maps pipeline creation responses without changing the deferred command contract', async () => {
    invokeMock.mockResolvedValueOnce(pipelinePayload);

    await expect(new TauriPipelineService().create({
      cwd: 'D:/code/NonaCode',
      taskSummary: 'Map contracts',
    })).resolves.toMatchObject({ pipelineId: 'pipeline-1', pipelineStatus: 'running' });
    expect(invokeMock).toHaveBeenCalledWith('request_new_pipeline', {
      cwd: 'D:/code/NonaCode',
      taskSummary: 'Map contracts',
    });
  });

  it('normalizes mapper failures as stable IPC errors', async () => {
    invokeMock.mockResolvedValueOnce({ ...workspacePayload, projects: [{ ...workspacePayload.projects[0], kind: 'bad' }] });

    await expect(new TauriWorkspaceService().list()).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });
});
