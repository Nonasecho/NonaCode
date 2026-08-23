import { describe, expect, it } from 'vitest';
import { MockAgentSettingsStore } from './MockAgentSettingsStore';
import { MockProviderModelStore } from './MockProviderModelStore';
import { ScenarioRuntime } from './scenarioRuntime';

function createStores() {
  const runtime = new ScenarioRuntime();
  const providerStore = new MockProviderModelStore(runtime);
  const agentStore = new MockAgentSettingsStore(providerStore);
  return { runtime, providerStore, agentStore };
}

describe('MockAgentSettingsStore', () => {
  it('returns detached snapshots and atomically mutates templates', () => {
    const { agentStore } = createStores();
    const first = agentStore.read();
    first.templates[0].displayName = 'Changed';
    expect(agentStore.read().templates[0].displayName).toBe('Nona Orchestrator');

    const created = agentStore.mutate({
      action: 'create-template',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      template: {
        id: 'custom-orchestrator',
        kind: 'orchestrator',
        enabled: true,
        displayName: 'Custom Orchestrator',
        role: 'Coordinates a specialized workflow',
        description: '',
        instructions: 'Delegate only after the user explicitly requests it.',
        preferredModelId: 'claude-sonnet',
      },
    });
    expect(created.revision).toBe(2);
    expect(created.templates.at(-1)).toMatchObject({ id: 'custom-orchestrator', origin: 'custom' });
    const selected = agentStore.mutate({
      action: 'set-default-orchestrator',
      expectedRevision: 2,
      expectedModelCatalogRevision: 1,
      templateId: 'custom-orchestrator',
    });
    expect(selected.defaultOrchestratorId).toBe('custom-orchestrator');
    const disabled = agentStore.mutate({
      action: 'set-template-enabled',
      expectedRevision: 3,
      expectedModelCatalogRevision: 1,
      templateId: 'custom-orchestrator',
      enabled: false,
    });
    expect(disabled.defaultOrchestratorId).toBe('orchestrator-main');
  });

  it('protects built-ins, referenced templates, the last orchestrator, and stale revisions', () => {
    const { agentStore, providerStore } = createStores();
    expect(() => agentStore.mutate({
      action: 'remove-template',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      templateId: 'research-specialist',
    })).toThrow('Built-in');
    expect(() => agentStore.mutate({
      action: 'remove-template',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      templateId: 'release-notes-specialist',
    })).not.toThrow();
    expect(() => agentStore.mutate({
      action: 'set-template-enabled',
      expectedRevision: 2,
      expectedModelCatalogRevision: 1,
      templateId: 'orchestrator-main',
      enabled: false,
    })).toThrow('enabled orchestrator');
    expect(agentStore.read().revision).toBe(2);
    expect(() => agentStore.mutate({
      action: 'remove-route',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-research',
    })).toThrow('revision is stale');

    const geminiModel = providerStore.read().providers
      .find((provider) => provider.id === 'google')
      ?.models.find((model) => model.id === 'gemini-pro');
    providerStore.mutate({
      action: 'upsert-model',
      expectedRevision: 1,
      providerId: 'google',
      model: { ...geminiModel!, enabled: false },
    });
    expect(() => agentStore.mutate({
      action: 'remove-route',
      expectedRevision: 2,
      expectedModelCatalogRevision: 1,
      routeId: 'route-research',
    })).toThrow('Model catalog revision is stale');
  });

  it('rejects removal of a custom template while a route references it', () => {
    const { agentStore } = createStores();
    const routed = agentStore.mutate({
      action: 'create-route',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      route: {
        id: 'route-release-notes',
        label: 'Release notes handoff',
        enabled: true,
        sourceAgentId: 'orchestrator-main',
        targetAgentId: 'release-notes-specialist',
        triggerPolicy: 'confirm',
      },
    });

    expect(() => agentStore.mutate({
      action: 'remove-template',
      expectedRevision: routed.revision,
      expectedModelCatalogRevision: routed.modelCatalogRevision,
      templateId: 'release-notes-specialist',
    })).toThrow('Remove delegation routes');
    expect(agentStore.read()).toMatchObject({ revision: 2 });
    expect(agentStore.read().templates.some((template) => template.id === 'release-notes-specialist')).toBe(true);
  });

  it('manages route CRUD and rejects invalid or duplicate endpoint pairs', () => {
    const { agentStore } = createStores();
    expect(() => agentStore.mutate({
      action: 'create-route',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      route: {
        id: 'route-duplicate-pair',
        label: 'Duplicate pair',
        enabled: true,
        sourceAgentId: 'orchestrator-main',
        targetAgentId: 'research-specialist',
        triggerPolicy: 'explicit',
      },
    })).toThrow('pairs must be unique');
    expect(agentStore.read().revision).toBe(1);

    const removed = agentStore.mutate({
      action: 'remove-route',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-review',
    });
    expect(removed.routes.some((route) => route.id === 'route-review')).toBe(false);
    const updated = agentStore.mutate({
      action: 'update-route',
      expectedRevision: 2,
      expectedModelCatalogRevision: 1,
      routeId: 'route-research',
      label: 'Confirmed research',
      sourceAgentId: 'orchestrator-main',
      targetAgentId: 'research-specialist',
      triggerPolicy: 'explicit',
    });
    expect(updated.routes.find((route) => route.id === 'route-research')).toMatchObject({
      label: 'Confirmed research',
      triggerPolicy: 'explicit',
    });
  });

  it('projects Model fallback and restores the preserved preference', () => {
    const { providerStore, agentStore } = createStores();
    const gptModel = providerStore.read().providers
      .find((provider) => provider.id === 'openai')
      ?.models.find((model) => model.id === 'gpt-5-codex');
    providerStore.mutate({
      action: 'upsert-model',
      expectedRevision: 1,
      providerId: 'openai',
      model: { ...gptModel!, enabled: false },
    });
    let template = agentStore.read().templates.find((candidate) => candidate.id === 'implementation-specialist');
    expect(template).toMatchObject({
      preferredModelId: 'gpt-5-codex',
      effectiveModelId: 'claude-sonnet',
      modelBindingStatus: 'fallback',
    });
    providerStore.mutate({
      action: 'upsert-model',
      expectedRevision: 2,
      providerId: 'openai',
      model: { ...gptModel!, enabled: true },
    });
    template = agentStore.read().templates.find((candidate) => candidate.id === 'implementation-specialist');
    expect(template).toMatchObject({
      effectiveModelId: 'gpt-5-codex',
      modelBindingStatus: 'available',
    });
    expect(agentStore.read().revision).toBe(1);
  });

  it('returns a detached deterministic receipt without persisting a run', () => {
    const { agentStore } = createStores();
    const input = {
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-research',
      taskSummary: 'Inspect the Agent settings contract.',
    } as const;
    const receipt = agentStore.testDelegation(
      input,
      'delegation-receipt-1',
      '2026-07-18T00:00:00.000Z',
    );
    expect(receipt).toMatchObject({
      outcome: 'simulated',
      executionOccurred: false,
      effectiveTargetModel: { id: 'gemini-pro' },
    });
    receipt.target.displayName = 'Changed';
    expect(agentStore.testDelegation(
      input,
      'delegation-receipt-2',
      '2026-07-18T00:00:00.000Z',
    ).target.displayName).toBe('Research Specialist');
    expect(agentStore.read().revision).toBe(1);
    expect(() => agentStore.testDelegation(
      { ...input, routeId: 'route-review' },
      'delegation-receipt-3',
      '2026-07-18T00:00:00.000Z',
    )).toThrow('disabled');
  });

  it('captures detached versioned Agent identities without coupling to Provider changes', () => {
    const { agentStore, providerStore } = createStores();
    const capture = agentStore.captureIdentityCatalog();
    capture.agents[0].displayName = 'Changed outside the store';
    expect(agentStore.captureIdentityCatalog().agents[0].displayName).toBe('Nona Orchestrator');

    providerStore.mutate({
      action: 'update-provider',
      expectedRevision: 1,
      providerId: 'google',
      displayName: 'Google AI',
      baseUrl: 'https://generativelanguage.googleapis.com',
      protocol: 'openai-completions',
    });
    expect(() => agentStore.assertIdentityCatalogCurrent(capture)).not.toThrow();

    agentStore.mutate({
      action: 'update-template',
      expectedRevision: 1,
      expectedModelCatalogRevision: 2,
      templateId: 'research-specialist',
      displayName: 'Research Lead',
      role: 'Collects source-backed technical evidence',
      description: 'A read-only Mock specialist for focused investigation.',
      instructions: 'Return concise findings with precise source locations and separate facts from inferences.',
      preferredModelId: 'gemini-pro',
    });
    expect(() => agentStore.assertIdentityCatalogCurrent(capture)).toThrow('changed during the operation');
  });

  it('invalidates Agent identity captures across reset even when the revision repeats', () => {
    const { agentStore } = createStores();
    const capture = agentStore.captureIdentityCatalog();
    agentStore.reset();
    expect(agentStore.captureIdentityCatalog().revision).toBe(capture.revision);
    expect(() => agentStore.assertIdentityCatalogCurrent(capture)).toThrow('changed during the operation');
  });

  it('resets fixtures and keeps separate stores isolated', () => {
    const runtime = new ScenarioRuntime();
    const providerStore = new MockProviderModelStore(runtime);
    const first = new MockAgentSettingsStore(providerStore);
    const second = new MockAgentSettingsStore(providerStore);
    first.mutate({
      action: 'remove-route',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-review',
    });
    expect(second.read().routes).toHaveLength(3);
    first.reset();
    expect(first.read()).toMatchObject({ revision: 1, defaultOrchestratorId: 'orchestrator-main' });
    expect(first.read().routes).toHaveLength(3);
  });
});
