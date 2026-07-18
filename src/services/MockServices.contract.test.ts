import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockHealthService } from './MockHealthService';
import { MockPipelineService } from './MockPipelineService';
import { MockWorkspaceService } from './MockWorkspaceService';

describe('Mock service domain contracts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-18T00:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('exposes camelCase health data without wire fields', async () => {
    const pending = new MockHealthService().check();
    await vi.runAllTimersAsync();
    const health = await pending;

    expect(health).toMatchObject({ dataDir: '/mock/data', memoryEntryCount: 0 });
    expect(health).not.toHaveProperty('data_dir');
    expect(health.memoryLimits).not.toHaveProperty('max_body_bytes');
  });

  it('exposes camelCase workspace and pipeline summaries', async () => {
    const workspacePending = new MockWorkspaceService().list();
    await vi.runAllTimersAsync();
    const workspace = await workspacePending;

    const pipelinePending = new MockPipelineService().create({
      cwd: workspace.activePath,
      taskSummary: 'Verify domain contract',
    });
    await vi.runAllTimersAsync();
    const pipeline = await pipelinePending;

    expect(workspace.projects[0]).toMatchObject({ lastOpenedAt: '2026-07-18T00:00:00.000Z' });
    expect(pipeline).toMatchObject({
      pipelineId: expect.stringMatching(/^mock-pipeline-\d+$/),
      taskSummary: 'Verify domain contract',
      pipelineStatus: 'intake',
      lastStageId: 'intake',
    });
    expect(pipeline).not.toHaveProperty('pipeline_id');
    expect(pipeline).not.toHaveProperty('stages_snapshot_json');
  });
});
