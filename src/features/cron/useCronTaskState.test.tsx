import { act, render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { ConfirmPort } from '../../contracts/PlatformPort';
import type { CronTaskService } from '../../contracts/CronTaskService';
import {
  createCronTaskCreateInput,
  type CronTaskDraft,
} from '../../domain/cronTask';
import { MockCronTaskStore } from '../../mocks/MockCronTaskStore';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../../mocks/scenarioRuntime';
import { MockCronTaskService } from '../../services/MockCronTaskService';
import type { CronTaskState } from '../../shared/cronTaskState';
import { useCronTaskState } from './useCronTaskState';

describe('useCronTaskState', () => {
  it('loads only while active and retains data behind content-free refresh errors', async () => {
    const runtime = immediateRuntime();
    const service = new MockCronTaskService(runtime);
    const box = stateBox();
    const view = render(<Harness service={service} confirmPort={confirmPort()} active={false} box={box} />);
    expect(box.current?.snapshot).toBeNull();
    view.rerender(<Harness service={service} confirmPort={confirmPort()} active box={box} />);
    await waitFor(() => expect(box.current?.snapshot?.tasks).toHaveLength(3));

    runtime.injectError('cronTask.load', new Error('private-script-and-url'));
    await act(async () => expect(await box.current?.refresh()).toBe(false));
    expect(box.current?.loadError).toBe('Cron 任务目录暂时无法读取');
    expect(box.current?.showingRetainedData).toBe(true);
    expect(JSON.stringify(box.current)).not.toContain('private-script-and-url');
    expect(box.current?.snapshot?.tasks).toHaveLength(3);
  });

  it('creates and updates all authored data while keeping failed drafts out of retry state', async () => {
    const runtime = immediateRuntime();
    const box = stateBox();
    render(<Harness service={new MockCronTaskService(runtime)} confirmPort={confirmPort()} active box={box} />);
    await waitFor(() => expect(box.current?.snapshot).not.toBeNull());
    const draft = promptDraft('Created prompt', 'private-created-prompt');
    await act(async () => expect(await box.current?.createTask(draft, false)).toBe(true));
    const createdId = box.current?.selectedTaskId;
    expect(createdId).toMatch(/^cron-task-/);
    expect(box.current?.snapshot?.tasks.find((task) => task.id === createdId)?.action).toMatchObject({
      kind: 'prompt',
      prompt: 'private-created-prompt',
    });

    runtime.injectError('cronTask.update', new Error('private-updated-prompt'));
    await act(async () => expect(await box.current?.updateTask(
      createdId!,
      promptDraft('Updated prompt', 'private-updated-prompt'),
    )).toBe(false));
    expect(box.current?.targetOperations[createdId!]).toMatchObject({
      failedAction: 'update',
      retryAvailable: false,
      error: 'Cron 任务服务暂时不可用，请重试',
    });
    expect(JSON.stringify(box.current)).not.toContain('private-updated-prompt');
  });

  it('retries content-free enablement failures against corresponding revisions', async () => {
    const runtime = immediateRuntime();
    const box = stateBox();
    render(<Harness service={new MockCronTaskService(runtime)} confirmPort={confirmPort()} active box={box} />);
    await waitFor(() => expect(box.current?.snapshot).not.toBeNull());
    runtime.injectError('cronTask.enable', new Error('private-header-value'));
    await act(async () => expect(await box.current?.setTaskEnabled('cron-http-summary', true)).toBe(false));
    expect(box.current?.targetOperations['cron-http-summary']).toMatchObject({
      failedAction: 'enable',
      retryAvailable: true,
      error: 'Cron 任务服务暂时不可用，请重试',
    });
    expect(JSON.stringify(box.current)).not.toContain('private-header-value');

    runtime.clearError('cronTask.enable');
    await act(async () => expect(await box.current?.retryTaskOperation('cron-http-summary')).toBe(true));
    expect(box.current?.snapshot?.tasks.find((task) => task.id === 'cron-http-summary'))
      .toMatchObject({ revision: 2, enabled: true });
  });

  it('removes a retry when a refreshed catalog no longer matches its revisions', async () => {
    const runtime = immediateRuntime();
    const service = new MockCronTaskService(runtime);
    const box = stateBox();
    render(<Harness service={service} confirmPort={confirmPort()} active box={box} />);
    await waitFor(() => expect(box.current?.snapshot).not.toBeNull());

    runtime.injectError('cronTask.enable', new Error('private retry payload'));
    await act(async () => expect(await box.current?.setTaskEnabled('cron-http-summary', true)).toBe(false));
    expect(box.current?.targetOperations['cron-http-summary']?.retryAvailable).toBe(true);

    runtime.clearError('cronTask.enable');
    const current = box.current!.snapshot!;
    await service.create(createCronTaskCreateInput(
      current.catalogRevision,
      promptDraft('External catalog change', 'private external prompt'),
      false,
    ));
    await act(async () => expect(await box.current?.refresh()).toBe(true));

    expect(box.current?.targetOperations['cron-http-summary']).toBeUndefined();
    await act(async () => expect(await box.current?.retryTaskOperation('cron-http-summary')).toBe(false));
  });

  it('cancels deletion without service work and abandons confirmation after selection changes', async () => {
    const runtime = immediateRuntime();
    const service = new MockCronTaskService(runtime);
    const deleteSpy = vi.spyOn(service, 'delete');
    let resolveConfirmation!: (value: boolean) => void;
    const confirm = vi.fn()
      .mockResolvedValueOnce(false)
      .mockImplementationOnce(() => new Promise<boolean>((resolve) => { resolveConfirmation = resolve; }));
    const box = stateBox();
    render(<Harness service={service} confirmPort={{ confirm }} active box={box} />);
    await waitFor(() => expect(box.current?.snapshot).not.toBeNull());
    await act(async () => expect(await box.current?.deleteTask('cron-workspace-check')).toBe(false));
    expect(deleteSpy).not.toHaveBeenCalled();

    let pending!: Promise<boolean>;
    act(() => { pending = box.current!.deleteTask('cron-workspace-check'); });
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
    act(() => box.current?.selectTask('cron-http-summary'));
    await act(async () => {
      resolveConfirmation(true);
      expect(await pending).toBe(false);
    });
    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it('deletes only after current confirmation and preserves a valid selection', async () => {
    const runtime = immediateRuntime();
    const service = new MockCronTaskService(runtime);
    const box = stateBox();
    render(<Harness service={service} confirmPort={confirmPort(true)} active box={box} />);
    await waitFor(() => expect(box.current?.snapshot).not.toBeNull());
    await act(async () => expect(await box.current?.deleteTask('cron-workspace-check')).toBe(true));
    expect(box.current?.snapshot?.tasks.some((task) => task.id === 'cron-workspace-check')).toBe(false);
    expect(box.current?.selectedTaskId).not.toBe('cron-workspace-check');
  });

  it('suppresses navigation completions while preserving accepted canonical state for reload', async () => {
    const runtime = new DeferredRuntime();
    const service = new MockCronTaskService(runtime);
    const box = stateBox();
    const view = render(<Harness service={service} confirmPort={confirmPort()} active box={box} />);
    await resolveNext(runtime);
    await waitFor(() => expect(box.current?.snapshot).not.toBeNull());
    let pending!: Promise<boolean>;
    act(() => { pending = box.current!.setTaskEnabled('cron-http-summary', true); });
    await waitFor(() => expect(runtime.pendingCount()).toBe(1));
    view.rerender(<Harness service={service} confirmPort={confirmPort()} active={false} box={box} />);
    await act(async () => {
      runtime.resolveNext();
      expect(await pending).toBe(false);
    });
    view.rerender(<Harness service={service} confirmPort={confirmPort()} active box={box} />);
    await resolveNext(runtime);
    await waitFor(() => expect(box.current?.snapshot?.tasks.find((task) => task.id === 'cron-http-summary'))
      .toMatchObject({ revision: 2, enabled: true }));
  });

  it('clears incompatible projection and advances draft reset on service replacement', async () => {
    const firstRuntime = immediateRuntime();
    const first = new MockCronTaskService(firstRuntime);
    const secondRuntime = immediateRuntime();
    const second = new MockCronTaskService(secondRuntime, new MockCronTaskStore(secondRuntime, () => ({
      catalogRevision: 1,
      capabilities: {
        adapter: 'mock-scenario',
        persistence: 'session-only',
        scheduler: 'simulated',
        mutations: 'simulated',
        hostExecution: 'disabled',
        networkAccess: 'disabled',
        modelExecution: 'disabled',
        logs: 'simulated',
        results: 'simulated',
        promptHandoff: 'simulated',
      },
      tasks: [],
    })));
    const box = stateBox();
    const view = render(<Harness service={first} confirmPort={confirmPort()} active box={box} />);
    await waitFor(() => expect(box.current?.snapshot?.tasks).toHaveLength(3));
    expect(box.current?.draftResetVersion).toBe(0);
    view.rerender(<Harness service={second} confirmPort={confirmPort()} active box={box} />);
    await waitFor(() => expect(box.current?.snapshot?.tasks).toHaveLength(0));
    expect(box.current?.selectedTaskId).toBeNull();
    expect(box.current?.draftResetVersion).toBe(1);
  });
});

interface StateBox { current: CronTaskState | null }

function stateBox(): StateBox { return { current: null }; }

function Harness({ service, confirmPort: confirmation, active, box }: {
  service: CronTaskService;
  confirmPort: ConfirmPort;
  active: boolean;
  box: StateBox;
}) {
  box.current = useCronTaskState(service, confirmation, active);
  return <span data-testid="cron-count">{box.current.snapshot?.tasks.length ?? 'none'}</span>;
}

function confirmPort(result = true): ConfirmPort {
  return { confirm: vi.fn().mockResolvedValue(result) };
}

function promptDraft(name: string, prompt: string): CronTaskDraft {
  return {
    name,
    description: null,
    cronExpression: '20 * * * *',
    remainingRuns: null,
    action: { kind: 'prompt', prompt, workingDirectory: null },
  };
}

function immediateRuntime(): ScenarioRuntime {
  const runtime = new ScenarioRuntime();
  vi.spyOn(runtime, 'delay').mockResolvedValue();
  return runtime;
}

async function resolveNext(runtime: DeferredRuntime): Promise<void> {
  await waitFor(() => expect(runtime.pendingCount()).toBeGreaterThan(0));
  await act(async () => runtime.resolveNext());
}

class DeferredRuntime implements ScenarioRuntimeLike {
  private readonly resolvers: Array<() => void> = [];
  private readonly events: string[] = [];
  private id = 0;

  now(): number { return new Date('2026-07-18T00:00:00.000Z').getTime(); }
  isoNow(): string { return '2026-07-18T00:00:00.000Z'; }
  nextId(prefix: string): string { this.id += 1; return `${prefix}-${this.id}`; }
  delay(): Promise<void> { return new Promise((resolve) => this.resolvers.push(resolve)); }
  reset(): void {}
  step(): void {}
  injectError(): void {}
  clearError(): void {}
  maybeThrow(): void {}
  logEvent(event: string): void { this.events.push(event); }
  getEvents(): readonly string[] { return [...this.events]; }
  pendingCount(): number { return this.resolvers.length; }
  resolveNext(): void { this.resolvers.shift()?.(); }
}
