import { describe, expect, it, vi } from 'vitest';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { MockProviderModelStore } from '../mocks/MockProviderModelStore';
import { MockStageWorkflowStore } from '../mocks/MockStageWorkflowStore';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { MockStageWorkflowService } from './MockStageWorkflowService';

function createService(runtime: ScenarioRuntimeLike = new ScenarioRuntime()) {
  const providerStore = new MockProviderModelStore(runtime);
  const store = new MockStageWorkflowStore(providerStore);
  const service = new MockStageWorkflowService(runtime, store, providerStore);
  return { providerStore, store, service };
}

describe('MockStageWorkflowService', () => {
  it('uses content-free deterministic operation keys and detached inputs/results', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const { service } = createService(runtime);
    const first = await service.loadWorkflow({ workspacePath: '/workspace' });
    first.stages[0].label = 'Changed';
    first.stages[0].skillIds.push('changed');
    first.stages[0].availableSkills[0].name = 'Changed';
    const reloaded = await service.loadWorkflow({ workspacePath: '/workspace' });
    expect(reloaded.stages[0].label).toBe('Design');
    expect(reloaded.stages[0].skillIds).toEqual([]);
    expect(reloaded.stages[0].availableSkills[0].name).not.toBe('Changed');

    const authoredLabel = 'Sensitive release label';
    await service.mutateWorkflow({
      action: 'create-stage',
      workspacePath: '/workspace',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
      stage: {
        id: 'release',
        enabled: true,
        required: false,
        label: authoredLabel,
        description: 'Sensitive release description',
        preferredModelId: 'claude-sonnet',
        skillIds: [],
      },
    });
    await service.restoreDefaults({
      workspacePath: '/workspace',
      expectedRevision: 2,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
    });
    expect(runtime.getEvents()).toEqual([
      'stageWorkflow.load',
      'stageWorkflow.load',
      'stageWorkflow.create-stage',
      'stageWorkflow.restore-defaults',
    ]);
    expect(JSON.stringify(runtime.getEvents())).not.toContain('/workspace');
    expect(JSON.stringify(runtime.getEvents())).not.toContain(authoredLabel);
    expect(runtime.delay).toHaveBeenCalledWith(45);
    expect(runtime.delay).toHaveBeenCalledWith(70);
  });

  it('clones authored mutation input before asynchronous delay', async () => {
    const runtime = new DeferredRuntime();
    const { service } = createService(runtime);
    const input = {
      action: 'create-stage',
      workspacePath: '/workspace',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
      stage: {
        id: 'release',
        enabled: true,
        required: false,
        label: 'Original label',
        description: '',
        preferredModelId: 'claude-sonnet',
        skillIds: [] as string[],
      },
    } as const;
    const pending = service.mutateWorkflow(input);
    (input.stage as { label: string }).label = 'Changed after call';
    runtime.resolveDelay();
    const snapshot = await pending;
    expect(snapshot.stages.find((stage) => stage.id === 'release')?.label).toBe('Original label');
  });

  it('keeps state unchanged when runtime work fails without echoing authored content', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const { service, store } = createService(runtime);
    runtime.injectError('stageWorkflow.update-stage', new Error('save failed'));
    const authored = 'Do not include this label';
    await expect(service.mutateWorkflow({
      action: 'update-stage',
      workspacePath: '/workspace',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
      stageId: 'design',
      label: authored,
      description: '',
      preferredModelId: 'claude-sonnet',
      skillIds: [],
    })).rejects.toThrow('save failed');
    expect(store.read('/workspace')).toMatchObject({ revision: 1 });
    expect(JSON.stringify(runtime.getEvents())).not.toContain(authored);
  });

  it('rejects delayed reads and mutations after Stage reset', async () => {
    const readRuntime = new DeferredRuntime();
    const readFixture = createService(readRuntime);
    const pendingRead = readFixture.service.loadWorkflow({ workspacePath: '/workspace' });
    readFixture.service.reset();
    readRuntime.resolveDelay();
    await expect(pendingRead).rejects.toThrow('Stage workflow changed during the operation');

    const mutationRuntime = new DeferredRuntime();
    const mutationFixture = createService(mutationRuntime);
    const pendingMutation = mutationFixture.service.mutateWorkflow({
      action: 'remove-stage',
      workspacePath: '/workspace',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
      stageId: 'audit',
    });
    mutationFixture.service.reset();
    mutationRuntime.resolveDelay();
    await expect(pendingMutation).rejects.toThrow('Stage workflow changed during the operation');
    mutationRuntime.useImmediateDelay();
    expect((await mutationFixture.service.loadWorkflow({ workspacePath: '/workspace' })).stages).toHaveLength(4);
  });

  it('rejects delayed work after Provider mutation or same-revision reset', async () => {
    const mutationRuntime = new DeferredRuntime();
    const changed = createService(mutationRuntime);
    const pendingMutation = changed.service.mutateWorkflow({
      action: 'remove-stage',
      workspacePath: '/workspace',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
      stageId: 'audit',
    });
    changed.providerStore.mutate({
      action: 'update-provider',
      expectedRevision: 1,
      providerId: 'google',
      displayName: 'Google AI',
      baseUrl: 'https://generativelanguage.googleapis.com',
      protocol: 'openai-completions',
    });
    mutationRuntime.resolveDelay();
    await expect(pendingMutation).rejects.toThrow('Provider Model catalog changed');
    expect(changed.store.read('/workspace').revision).toBe(1);

    const resetRuntime = new DeferredRuntime();
    const reset = createService(resetRuntime);
    const pendingRead = reset.service.loadWorkflow({ workspacePath: '/workspace' });
    reset.providerStore.reset();
    resetRuntime.resolveDelay();
    await expect(pendingRead).rejects.toThrow('Provider Model catalog changed');
  });

  it('rejects delayed work after a same-revision Skill catalog reset', async () => {
    const runtime = new DeferredRuntime();
    const fixture = createService(runtime);
    const snapshot = fixture.store.read('/workspace');
    const pendingMutation = fixture.service.mutateWorkflow({
      action: 'remove-stage',
      workspacePath: '/workspace',
      expectedRevision: snapshot.revision,
      expectedModelCatalogRevision: snapshot.modelCatalogRevision,
      expectedSkillCatalogRevision: snapshot.skillCatalogRevision,
      stageId: 'audit',
    });
    fixture.store.getSkillLibraryStore().reset();
    runtime.resolveDelay();
    await expect(pendingMutation).rejects.toThrow('Skill library catalog changed');
    expect(fixture.store.read('/workspace').revision).toBe(snapshot.revision);
  });

  it('keeps separate Stage services isolated while sharing one current Provider catalog', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const providerStore = new MockProviderModelStore(runtime);
    const first = new MockStageWorkflowService(
      runtime,
      new MockStageWorkflowStore(providerStore),
      providerStore,
    );
    const second = new MockStageWorkflowService(
      runtime,
      new MockStageWorkflowStore(providerStore),
      providerStore,
    );
    await first.mutateWorkflow({
      action: 'remove-stage',
      workspacePath: '/workspace',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
      stageId: 'audit',
    });
    expect((await first.loadWorkflow({ workspacePath: '/workspace' })).stages).toHaveLength(3);
    expect((await second.loadWorkflow({ workspacePath: '/workspace' })).stages).toHaveLength(4);

    const geminiModel = providerStore.read().providers
      .find((provider) => provider.id === 'google')
      ?.models.find((model) => model.id === 'gemini-pro');
    providerStore.mutate({
      action: 'upsert-model',
      expectedRevision: 1,
      providerId: 'google',
      model: { ...geminiModel!, enabled: false },
    });
    for (const service of [first, second]) {
      expect((await service.loadWorkflow({ workspacePath: '/workspace' })).stages.find(
        (stage) => stage.id === 'research',
      )?.modelBindingStatus).toBe('fallback');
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
