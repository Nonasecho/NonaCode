import { describe, expect, it, vi } from 'vitest';
import type { MemoryOrganizerService } from '../../contracts/MemoryOrganizerService';
import {
  createMemoryOrganizerHistoryInput,
  createMemoryOrganizerRunInput,
  createMemoryOrganizerSettingsUpdateInput,
} from '../../domain/memoryOrganizer';
import { MockMemoryStore } from '../../mocks/MockMemoryStore';
import { MockProviderModelStore } from '../../mocks/MockProviderModelStore';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../../mocks/scenarioRuntime';
import { MockMemoryOrganizerService } from '../../services/MockMemoryOrganizerService';
import { MemoryOrganizerController } from './MemoryOrganizerController';

const WORKSPACE = '/mock/workspace';

describe('MemoryOrganizerController', () => {
  it('validates and clones concurrent read projections', async () => {
    const runtime = immediateRuntime();
    const service = new MockMemoryOrganizerService(
      runtime,
      new MockMemoryStore(),
      new MockProviderModelStore(runtime),
    );
    const controller = new MemoryOrganizerController(service);
    controller.setActiveWorkspacePath(WORKSPACE);
    const [settings, quota, history] = await Promise.all([
      controller.readSettings(),
      controller.readQuota({ workspacePath: WORKSPACE }),
      controller.listHistory(createMemoryOrganizerHistoryInput()),
    ]);
    expect(settings).not.toBeNull();
    expect(quota).not.toBeNull();
    expect(history?.runs).toHaveLength(2);
    settings!.model!.label = 'Changed';
    quota!.rows[0].used = 99;
    expect((await controller.readSettings())!.model!.label).toBe('Claude Sonnet');
    expect((await controller.readQuota({ workspacePath: WORKSPACE }))!.rows[0].used).toBe(2);
  });

  it('checks settings and run request/result correspondence', async () => {
    const runtime = immediateRuntime();
    const store = new MockMemoryStore();
    const controller = new MemoryOrganizerController(new MockMemoryOrganizerService(
      runtime,
      store,
      new MockProviderModelStore(runtime),
    ));
    controller.setActiveWorkspacePath(WORKSPACE);
    const settings = (await controller.readSettings())!;
    const updated = await controller.updateSettings(createMemoryOrganizerSettingsUpdateInput(settings, {
      ...settings,
      mode: 'aggressive',
    }));
    expect(updated).toMatchObject({ revision: settings.revision + 1, mode: 'aggressive' });
    const run = await controller.runNow(createMemoryOrganizerRunInput(updated!, WORKSPACE));
    expect(run).toMatchObject({ trigger: 'manual', workspacePath: WORKSPACE, status: 'completed' });
  });

  it('suppresses delayed successes and failures after workspace cancellation', async () => {
    const runtime = new DeferredRuntime();
    const store = new MockMemoryStore();
    const controller = new MemoryOrganizerController(new MockMemoryOrganizerService(
      runtime,
      store,
      new MockProviderModelStore(runtime),
    ));
    controller.setActiveWorkspacePath(WORKSPACE);
    const pending = controller.runNow(createMemoryOrganizerRunInput(store.readOrganizerSettings(), WORKSPACE));
    controller.setActiveWorkspacePath('/another/workspace');
    runtime.resolveNext();
    await expect(pending).resolves.toBeNull();
    expect(store.listOrganizerHistory(createMemoryOrganizerHistoryInput()).runs[0])
      .toMatchObject({ trigger: 'manual', status: 'completed' });

    controller.setActiveWorkspacePath(WORKSPACE);
    const failed = controller.readQuota({ workspacePath: WORKSPACE });
    controller.cancelAll();
    runtime.rejectNext(new Error('late quota failure'));
    await expect(failed).resolves.toBeNull();
  });

  it('rejects malformed adapter correspondence as an IPC error', async () => {
    const runtime = immediateRuntime();
    const delegate = new MockMemoryOrganizerService(
      runtime,
      new MockMemoryStore(),
      new MockProviderModelStore(runtime),
    );
    const malformed: MemoryOrganizerService = {
      ...delegate,
      listModels: () => delegate.listModels(),
      readSettings: () => delegate.readSettings(),
      updateSettings: (input) => delegate.updateSettings(input),
      readQuota: (input) => delegate.readQuota(input),
      listHistory: async () => ({
        ...(await delegate.listHistory(createMemoryOrganizerHistoryInput('all'))),
        statusFilter: 'all',
      }),
      readRun: (input) => delegate.readRun(input),
      runNow: (input) => delegate.runNow(input),
      apply: (input) => delegate.apply(input),
      clearHistory: (input) => delegate.clearHistory(input),
      clearMemory: (input) => delegate.clearMemory(input),
    };
    const controller = new MemoryOrganizerController(malformed);
    await expect(controller.listHistory(createMemoryOrganizerHistoryInput('completed')))
      .rejects.toMatchObject({ code: 'IPC_ERROR' });
  });
});

function immediateRuntime(): ScenarioRuntime {
  const runtime = new ScenarioRuntime({ epoch: new Date('2026-07-23T00:00:00.000Z').getTime() });
  vi.spyOn(runtime, 'delay').mockResolvedValue();
  return runtime;
}

class DeferredRuntime implements ScenarioRuntimeLike {
  private readonly deferred: Array<{
    resolve: () => void;
    reject: (cause: unknown) => void;
  }> = [];
  private id = 0;

  now(): number { return new Date('2026-07-23T00:00:00.000Z').getTime(); }
  isoNow(): string { return '2026-07-23T00:00:00.000Z'; }
  nextId(prefix: string): string { this.id += 1; return `${prefix}-${this.id}`; }
  delay(): Promise<void> {
    return new Promise((resolve, reject) => this.deferred.push({ resolve, reject }));
  }
  reset(): void {}
  step(): void {}
  injectError(): void {}
  clearError(): void {}
  maybeThrow(): void {}
  logEvent(): void {}
  getEvents(): readonly string[] { return []; }
  resolveNext(): void { this.deferred.shift()?.resolve(); }
  rejectNext(cause: unknown): void { this.deferred.shift()?.reject(cause); }
}
