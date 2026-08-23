import { describe, expect, it, vi } from 'vitest';
import { MockAgentSettingsStore } from '../mocks/MockAgentSettingsStore';
import { MockProviderModelStore } from '../mocks/MockProviderModelStore';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { MockAgentSettingsService } from './MockAgentSettingsService';

describe('MockAgentSettingsService', () => {
  it('uses deterministic operation keys and returns detached state', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const service = new MockAgentSettingsService(runtime);

    const first = await service.loadCatalog();
    first.templates[0].displayName = 'Changed';
    expect((await service.loadCatalog()).templates[0].displayName).toBe('Nona Orchestrator');
    await service.mutateCatalog({
      action: 'remove-route',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-review',
    });
    expect(runtime.getEvents()).toEqual([
      'agentCatalog.load',
      'agentCatalog.load',
      'agentCatalog.remove-route',
    ]);
    expect(runtime.delay).toHaveBeenCalledWith(45);
    expect(runtime.delay).toHaveBeenCalledWith(70);
  });

  it('creates deterministic non-executing receipts without logging authored content', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const service = new MockAgentSettingsService(runtime);
    const taskSummary = 'Sensitive project handoff summary';

    const receipt = await service.testDelegation({
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-research',
      taskSummary,
    });
    expect(receipt).toMatchObject({
      id: 'delegation-receipt-1',
      createdAt: '2026-07-18T00:00:00.000Z',
      executionOccurred: false,
      taskSummary,
    });
    expect(runtime.getEvents()).toEqual(['delegation.test']);
    expect(JSON.stringify(runtime.getEvents())).not.toContain(taskSummary);
  });

  it('keeps canonical state unchanged when runtime operations fail', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const providerStore = new MockProviderModelStore(runtime);
    const store = new MockAgentSettingsStore(providerStore);
    const service = new MockAgentSettingsService(runtime, store);
    runtime.injectError('agentCatalog.remove-route', new Error('save failed'));

    await expect(service.mutateCatalog({
      action: 'remove-route',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-review',
    })).rejects.toThrow('save failed');
    expect(store.read().revision).toBe(1);
    expect(store.read().routes).toHaveLength(3);

    const taskSummary = 'Do not place this in errors';
    runtime.injectError('delegation.test', new Error('delegation unavailable'));
    await expect(service.testDelegation({
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-research',
      taskSummary,
    })).rejects.toThrow('delegation unavailable');
    expect(JSON.stringify(runtime.getEvents())).not.toContain(taskSummary);
    try {
      await service.testDelegation({
        expectedRevision: 1,
        expectedModelCatalogRevision: 1,
        routeId: 'route-research',
        taskSummary,
      });
    } catch (error) {
      expect(String(error)).not.toContain(taskSummary);
    }
  });

  it('rejects a delayed result after reset and restores fixtures', async () => {
    const runtime = new DeferredRuntime();
    const service = new MockAgentSettingsService(runtime);
    const pending = service.loadCatalog();
    service.reset();
    runtime.resolveDelay();

    await expect(pending).rejects.toThrow('changed during the operation');
    runtime.useImmediateDelay();
    expect((await service.loadCatalog()).revision).toBe(1);
  });

  it('rejects delayed mutation and delegation work after reset', async () => {
    const mutationRuntime = new DeferredRuntime();
    const mutationService = new MockAgentSettingsService(mutationRuntime);
    const pendingMutation = mutationService.mutateCatalog({
      action: 'remove-route',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-review',
    });
    mutationService.reset();
    mutationRuntime.resolveDelay();
    await expect(pendingMutation).rejects.toThrow('changed during the operation');
    mutationRuntime.useImmediateDelay();
    expect((await mutationService.loadCatalog()).routes).toHaveLength(3);

    const delegationRuntime = new DeferredRuntime();
    const delegationService = new MockAgentSettingsService(delegationRuntime);
    const pendingDelegation = delegationService.testDelegation({
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-research',
      taskSummary: 'This delayed delegation must not complete.',
    });
    delegationService.reset();
    delegationRuntime.resolveDelay();
    await expect(pendingDelegation).rejects.toThrow('changed during the operation');
  });

  it('keeps service stores isolated while projecting one shared Provider catalog', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const providerStore = new MockProviderModelStore(runtime);
    const first = new MockAgentSettingsService(
      runtime,
      new MockAgentSettingsStore(providerStore),
    );
    const second = new MockAgentSettingsService(
      runtime,
      new MockAgentSettingsStore(providerStore),
    );

    await first.mutateCatalog({
      action: 'remove-route',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-review',
    });
    expect((await first.loadCatalog()).routes).toHaveLength(2);
    expect((await second.loadCatalog()).routes).toHaveLength(3);

    const gptModel = providerStore.read().providers
      .find((provider) => provider.id === 'openai')
      ?.models.find((model) => model.id === 'gpt-5-codex');
    providerStore.mutate({
      action: 'upsert-model',
      expectedRevision: 1,
      providerId: 'openai',
      model: { ...gptModel!, enabled: false },
    });
    for (const service of [first, second]) {
      expect((await service.loadCatalog()).templates.find(
        (template) => template.id === 'implementation-specialist',
      )).toMatchObject({
        preferredModelId: 'gpt-5-codex',
        modelBindingStatus: 'fallback',
      });
    }
  });
});

class DeferredRuntime implements ScenarioRuntimeLike {
  private resolver: (() => void) | null = null;
  private immediate = false;
  private events: string[] = [];

  now(): number { return new Date('2026-07-18T00:00:00.000Z').getTime(); }
  isoNow(): string { return '2026-07-18T00:00:00.000Z'; }
  nextId(prefix: string): string { return `${prefix}-1`; }
  delay(): Promise<void> {
    if (this.immediate) return Promise.resolve();
    return new Promise((resolve) => { this.resolver = resolve; });
  }
  reset(): void {}
  step(): void {}
  injectError(): void {}
  clearError(): void {}
  maybeThrow(): void {}
  logEvent(event: string): void { this.events.push(event); }
  getEvents(): readonly string[] { return [...this.events]; }
  resolveDelay(): void { this.resolver?.(); this.resolver = null; }
  useImmediateDelay(): void { this.immediate = true; }
}
