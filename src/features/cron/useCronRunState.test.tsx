import { act, render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { CronRunService } from '../../contracts/CronRunService';
import { createCronRunFixture } from '../../mocks/fixtures/cronRunFixtures';
import { createCronTaskTargetInput, type CronTaskSnapshot } from '../../domain/cronTask';
import { MockCronTaskStore } from '../../mocks/MockCronTaskStore';
import { ScenarioRuntime } from '../../mocks/scenarioRuntime';
import { MockCronRunService } from '../../services/MockCronRunService';
import type { CronRunState } from '../../shared/cronRunState';
import { useCronRunState } from './useCronRunState';

describe('useCronRunState', () => {
  it('loads only while active and retains history behind privacy-safe refresh errors', async () => {
    const runtime = immediateRuntime();
    const service = new MockCronRunService(runtime);
    const box = stateBox();
    const view = render(<Harness service={service} active={false} box={box} />);
    expect(box.current?.snapshot).toBeNull();

    view.rerender(<Harness service={service} active box={box} />);
    await waitFor(() => expect(box.current?.snapshot?.runs).toHaveLength(3));
    runtime.injectError('cronRun.load', new Error('private script and Prompt'));
    await act(async () => expect(await box.current?.refresh()).toBe(false));

    expect(box.current?.loadError).toBe('Cron 运行历史暂时无法读取');
    expect(box.current?.showingRetainedData).toBe(true);
    expect(box.current?.snapshot?.runs).toHaveLength(3);
    expect(JSON.stringify(box.current)).not.toContain('private script and Prompt');
  });

  it('runs a finite task, reconciles the task snapshot, and filters current history', async () => {
    const runtime = immediateRuntime();
    const store = new MockCronTaskStore(runtime);
    const onTaskSnapshot = vi.fn<(snapshot: CronTaskSnapshot) => void>();
    const box = stateBox();
    render(<Harness
      service={new MockCronRunService(runtime, store)}
      active
      box={box}
      onTaskSnapshot={onTaskSnapshot}
    />);
    await waitFor(() => expect(box.current?.snapshot).not.toBeNull());
    const task = store.read().tasks.find((candidate) => candidate.id === 'cron-workspace-check');
    if (!task) throw new Error('Expected Bash task');

    await act(async () => expect(await box.current?.runTask(task, 1)).toBe(true));

    expect(box.current?.snapshot?.runs[0]).toMatchObject({ taskId: task.id, status: 'succeeded' });
    expect(onTaskSnapshot).toHaveBeenCalledWith(expect.objectContaining({
      tasks: expect.arrayContaining([
        expect.objectContaining({ id: task.id, revision: 2, remainingRuns: 5 }),
      ]),
    }));
    act(() => box.current?.setStatusFilter('failed'));
    await waitFor(() => expect(box.current?.statusFilter).toBe('failed'));
    await waitFor(() => expect(box.current?.loading).toBe(false));
    expect(box.current?.snapshot?.runs.every((run) => run.status === 'failed')).toBe(true);
  });

  it('retries a failed run only against the current enabled task revision', async () => {
    const runtime = immediateRuntime();
    const store = new MockCronTaskStore(runtime);
    const disabled = store.read().tasks.find((candidate) => candidate.id === 'cron-http-summary');
    if (!disabled) throw new Error('Expected HTTP task');
    const enabledResult = store.completeEnablement(
      store.beginEnablement(createCronTaskTargetInput('enable', disabled, 1), 'enable-http-hook-test'),
      '2026-07-18T00:00:00.000Z',
      new Date(runtime.now()),
    );
    const enabled = enabledResult.snapshot.tasks.find((candidate) => candidate.id === disabled.id);
    if (!enabled) throw new Error('Expected enabled HTTP task');
    const box = stateBox();
    render(<Harness service={new MockCronRunService(runtime, store)} active box={box} />);
    await waitFor(() => expect(box.current?.snapshot).not.toBeNull());
    const failed = box.current?.snapshot?.runs.find((run) => run.id === 'cron-run-http-1');
    if (!failed) throw new Error('Expected failed HTTP run');

    await act(async () => expect(await box.current?.retryRun(failed, enabled, 1)).toBe(true));

    expect(box.current?.snapshot?.runs[0]).toMatchObject({
      taskId: enabled.id,
      trigger: 'retry',
      retryOf: failed.id,
      status: 'failed',
    });
    expect(box.current?.feedback).toBe('模拟运行已记录失败结果');
    const stale = { ...enabled, revision: enabled.revision - 1 };
    await act(async () => expect(await box.current?.retryRun(failed, stale, 1)).toBe(false));
    expect(box.current?.operations[failed.id]?.error).toBe('Cron 运行操作未被接受，请刷新后重试');
  });

  it('publishes a Prompt receipt and clears it when the handoff scope changes', async () => {
    const runtime = immediateRuntime();
    const box = stateBox();
    const service = new MockCronRunService(runtime);
    const view = render(<Harness
      service={service}
      active
      workspacePath="/mock/workspace"
      conversationId="conversation-architecture"
      box={box}
    />);
    await waitFor(() => expect(box.current?.snapshot).not.toBeNull());
    const prompt = box.current?.snapshot?.runs.find((run) => run.id === 'cron-run-prompt-1');
    if (!prompt) throw new Error('Expected Prompt run');

    await act(async () => expect(await box.current?.handoffRun(prompt)).toBe(true));
    expect(box.current?.handoffReceipt).toMatchObject({
      run: { id: prompt.id },
      conversationId: 'conversation-architecture',
    });

    view.rerender(<Harness
      service={service}
      active
      workspacePath="/mock/workspace"
      conversationId="conversation-pipeline"
      box={box}
    />);
    await waitFor(() => expect(box.current?.handoffReceipt).toBeNull());
    expect(box.current?.operations).toEqual({});
  });

  it('clears incompatible history immediately when the run service is replaced', async () => {
    const runtime = immediateRuntime();
    const first = new MockCronRunService(runtime);
    const replacement = deferredLoadService();
    const box = stateBox();
    const view = render(<Harness service={first} active box={box} />);
    await waitFor(() => expect(box.current?.snapshot?.runs).toHaveLength(3));

    view.rerender(<Harness service={replacement.service} active box={box} />);
    await waitFor(() => expect(box.current?.snapshot).toBeNull());
    replacement.resolve({ ...createCronRunFixture(), runs: [] });
    await waitFor(() => expect(box.current?.snapshot?.runs).toHaveLength(0));
  });
});

interface StateBox { current: CronRunState | null }

function stateBox(): StateBox { return { current: null }; }

function Harness({
  service,
  active,
  workspacePath = '/mock/workspace',
  conversationId = null,
  onTaskSnapshot = () => {},
  box,
}: {
  service: CronRunService;
  active: boolean;
  workspacePath?: string | null;
  conversationId?: string | null;
  onTaskSnapshot?: (snapshot: CronTaskSnapshot) => void;
  box: StateBox;
}) {
  box.current = useCronRunState(
    service,
    active,
    workspacePath,
    conversationId,
    onTaskSnapshot,
  );
  return <span>{box.current.snapshot?.runs.length ?? 'none'}</span>;
}

function immediateRuntime(): ScenarioRuntime {
  const runtime = new ScenarioRuntime();
  vi.spyOn(runtime, 'delay').mockResolvedValue();
  return runtime;
}

function deferredLoadService(): {
  service: CronRunService;
  resolve(snapshot: ReturnType<typeof createCronRunFixture>): void;
} {
  let resolve!: (snapshot: ReturnType<typeof createCronRunFixture>) => void;
  const service: CronRunService = {
    load: vi.fn().mockImplementation(() => new Promise((next) => { resolve = next; })),
    run: vi.fn(),
    retry: vi.fn(),
    handoff: vi.fn(),
    reset: vi.fn(),
  };
  return { service, resolve: (snapshot) => resolve(snapshot) };
}
