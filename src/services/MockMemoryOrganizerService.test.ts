import { describe, expect, it, vi } from 'vitest';
import { createMemoryBrowseInput, createMemoryReadInput } from '../domain/memory';
import {
  createMemoryOrganizerApplyInput,
  createMemoryOrganizerHistoryInput,
  createMemoryOrganizerRunInput,
  createMemoryOrganizerSettingsUpdateInput,
} from '../domain/memoryOrganizer';
import { MockMemoryStore } from '../mocks/MockMemoryStore';
import { MockProviderModelStore } from '../mocks/MockProviderModelStore';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { MockMemoryBrowserService } from './MockMemoryBrowserService';
import { MockMemoryOrganizerService } from './MockMemoryOrganizerService';

const WORKSPACE = '/mock/workspace';

describe('MockMemoryOrganizerService', () => {
  it('lists detached enabled Models from the live Provider catalog', async () => {
    const runtime = immediateRuntime();
    const store = new MockMemoryStore();
    const providers = new MockProviderModelStore(runtime);
    const service = new MockMemoryOrganizerService(runtime, store, providers);
    const first = await service.listModels();
    expect(first.some((model) => model.providerId === 'anthropic')).toBe(true);
    first[0].label = 'Changed';
    expect((await service.listModels()).some((model) => model.label === 'Changed')).toBe(false);

    const anthropic = providers.read().providers.find((provider) => provider.id === 'anthropic')!;
    const claudeSonnet = anthropic.models.find((model) => model.id === 'claude-sonnet')!;
    providers.mutate({
      action: 'upsert-model',
      expectedRevision: providers.read().revision,
      providerId: anthropic.id,
      model: { ...claudeSonnet, enabled: false },
    });
    expect((await service.listModels()).some((model) => model.providerId === anthropic.id)).toBe(false);
  });

  it('reads detached settings, quota, history, and reports operation names only', async () => {
    const runtime = immediateRuntime();
    const store = new MockMemoryStore();
    const service = new MockMemoryOrganizerService(runtime, store, new MockProviderModelStore(runtime));
    const settings = await service.readSettings();
    const quota = await service.readQuota({ workspacePath: WORKSPACE });
    const history = await service.listHistory(createMemoryOrganizerHistoryInput('all'));
    const run = await service.readRun({ runId: history.runs[0].id });
    settings.model!.label = 'Changed';
    quota.rows[0].used = 99;
    history.runs[0].model.label = 'Changed';
    run.reviewNotes.push('Changed');
    expect((await service.readSettings()).model!.label).toBe('Claude Sonnet');
    expect((await service.readQuota({ workspacePath: WORKSPACE })).rows[0].used).toBe(2);
    expect((await service.readRun({ runId: run.id })).reviewNotes).not.toContain('Changed');
    expect(runtime.getEvents()).toEqual([
      'memory.organizer.settings.read',
      'memory.organizer.quota.read',
      'memory.organizer.history.list',
      'memory.organizer.run.read',
      'memory.organizer.settings.read',
      'memory.organizer.quota.read',
      'memory.organizer.run.read',
    ]);
    expect(JSON.stringify(runtime.getEvents())).not.toContain(run.id);
  });

  it('updates settings against the live provider catalog and clones authored input', async () => {
    const runtime = new DeferredRuntime();
    const store = new MockMemoryStore();
    const providers = new MockProviderModelStore(runtime);
    const service = new MockMemoryOrganizerService(runtime, store, providers);
    const settings = store.readOrganizerSettings();
    const input = createMemoryOrganizerSettingsUpdateInput(settings, {
      ...settings,
      frequency: 'daily',
      weekday: null,
      localTime: '08:00',
    });
    const pending = service.updateSettings(input);
    input.draft.localTime = '19:00';
    input.draft.model!.label = 'Changed after submit';
    runtime.resolveNext();
    await expect(pending).resolves.toMatchObject({
      localTime: '08:00',
      model: { label: 'Claude Sonnet' },
      revision: settings.revision + 1,
    });

    const current = store.readOrganizerSettings();
    await expect(service.updateSettings(createMemoryOrganizerSettingsUpdateInput(current, {
      ...current,
      model: { id: 'disabled-model', providerId: 'anthropic', label: 'Disabled' },
    }))).rejects.toThrow(/model is unavailable/i);
    expect(store.readOrganizerSettings()).toEqual(current);
  });

  it('runs and explicitly applies a deterministic report through shared canonical state', async () => {
    const runtime = immediateRuntime();
    const store = new MockMemoryStore();
    const service = new MockMemoryOrganizerService(runtime, store, new MockProviderModelStore(runtime));
    const browser = new MockMemoryBrowserService(runtime, store);
    const before = await browser.browse(createMemoryBrowseInput(WORKSPACE));
    const settings = await service.readSettings();
    const run = await service.runNow(createMemoryOrganizerRunInput(settings, WORKSPACE));
    expect(run.status).toBe('completed');
    expect((await browser.browse(createMemoryBrowseInput(WORKSPACE))).total).toBe(before.total);
    const selected = run.decisions.filter((decision) => decision.defaultSelected);
    const applied = await service.apply(createMemoryOrganizerApplyInput(
      run,
      selected.map((decision) => decision.id),
      [],
    ));
    expect(applied.appliedDecisionIds).toEqual(selected.map((decision) => decision.id));
    await expect(browser.read(createMemoryReadInput(WORKSPACE, 'memory:untyped-memory-draft')))
      .rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await service.readQuota({ workspacePath: WORKSPACE })).catalogRevision)
      .toBe(applied.catalogRevision);
  });

  it('rolls back injected apply failures and accepts explicit resubmission', async () => {
    const runtime = immediateRuntime();
    const store = new MockMemoryStore();
    const service = new MockMemoryOrganizerService(runtime, store, new MockProviderModelStore(runtime));
    const run = await service.runNow(createMemoryOrganizerRunInput(
      await service.readSettings(),
      WORKSPACE,
    ));
    const decision = run.decisions.find((candidate) => candidate.action === 'mark-review')!;
    const input = createMemoryOrganizerApplyInput(run, [decision.id], []);
    runtime.injectError('memory.organizer.apply', new Error('simulated apply failure'));
    await expect(service.apply(input)).rejects.toThrow('simulated apply failure');
    expect(store.read(createMemoryReadInput(WORKSPACE, decision.sources[0].id)).reviewStatus).toBe('reviewed');
    expect(store.readOrganizerRun({ runId: run.id }).revision).toBe(run.revision);
    runtime.clearError('memory.organizer.apply');
    await expect(service.apply(input)).resolves.toMatchObject({
      appliedDecisionIds: [decision.id],
    });
  });

  it('rejects delayed commits after Memory reset and releases transaction locks', async () => {
    const runtime = new DeferredRuntime();
    const store = new MockMemoryStore();
    const service = new MockMemoryOrganizerService(runtime, store, new MockProviderModelStore(runtime));
    const pending = service.runNow(createMemoryOrganizerRunInput(store.readOrganizerSettings(), WORKSPACE));
    service.reset();
    runtime.resolveNext();
    await expect(pending).rejects.toThrow(/changed during the operation/i);
    expect(store.listOrganizerHistory(createMemoryOrganizerHistoryInput()).runs).toHaveLength(2);
    expect(store.readAll()).toHaveLength(11);
    expect(() => store.beginOrganizerRun(
      createMemoryOrganizerRunInput(store.readOrganizerSettings(), WORKSPACE),
      'organizer-run-operation:after-reset',
      'organizer-run:after-reset',
      '2026-07-23T12:00:00.000Z',
    )).not.toThrow();
  });

  it('rejects delayed settings commit when provider state changes', async () => {
    const runtime = new DeferredRuntime();
    const store = new MockMemoryStore();
    const providers = new MockProviderModelStore(runtime);
    const service = new MockMemoryOrganizerService(runtime, store, providers);
    const settings = store.readOrganizerSettings();
    const input = createMemoryOrganizerSettingsUpdateInput(settings, {
      ...settings,
      mode: 'aggressive',
    });
    const pending = service.updateSettings(input);
    providers.reset();
    runtime.resolveNext();
    await expect(pending).rejects.toThrow(/catalog changed/i);
    expect(store.readOrganizerSettings()).toEqual(settings);
    expect(() => store.beginOrganizerSettingsUpdate(input, 'organizer-settings:after-provider-reset'))
      .not.toThrow();
  });

  it('clears history and canonical Memory through separate typed operations', async () => {
    const runtime = immediateRuntime();
    const store = new MockMemoryStore();
    const service = new MockMemoryOrganizerService(runtime, store, new MockProviderModelStore(runtime));
    const history = await service.listHistory(createMemoryOrganizerHistoryInput());
    const clearedHistory = await service.clearHistory({ expectedHistoryRevision: history.revision });
    expect(clearedHistory.removedRunIds).toHaveLength(2);
    expect((await service.listHistory(createMemoryOrganizerHistoryInput())).runs).toEqual([]);
    const catalogRevision = store.getCatalogRevision();
    const clearedMemory = await service.clearMemory({ expectedCatalogRevision: catalogRevision });
    expect(clearedMemory).toMatchObject({ catalogRevision: catalogRevision + 1, deletedCount: 11 });
    expect(store.readAll()).toEqual([]);
    expect(store.readOrganizerSettings().revision).toBeGreaterThan(0);
  });
});

function immediateRuntime(): ScenarioRuntime {
  const runtime = new ScenarioRuntime({ epoch: new Date('2026-07-23T00:00:00.000Z').getTime() });
  vi.spyOn(runtime, 'delay').mockResolvedValue();
  return runtime;
}

class DeferredRuntime implements ScenarioRuntimeLike {
  private readonly resolvers: Array<() => void> = [];
  private readonly events: string[] = [];
  private id = 0;

  now(): number { return new Date('2026-07-23T00:00:00.000Z').getTime(); }
  isoNow(): string { return '2026-07-23T00:00:00.000Z'; }
  nextId(prefix: string): string { this.id += 1; return `${prefix}-${this.id}`; }
  delay(): Promise<void> { return new Promise((resolve) => this.resolvers.push(resolve)); }
  reset(): void {}
  step(): void {}
  injectError(): void {}
  clearError(): void {}
  maybeThrow(): void {}
  logEvent(event: string): void { this.events.push(event); }
  getEvents(): readonly string[] { return [...this.events]; }
  resolveNext(): void { this.resolvers.shift()?.(); }
}
