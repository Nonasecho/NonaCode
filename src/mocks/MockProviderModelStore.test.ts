import { describe, expect, it } from 'vitest';
import { MockProviderModelStore } from './MockProviderModelStore';
import { ScenarioRuntime } from './scenarioRuntime';
import { createEmptyProviderModelSettingsFixture } from './fixtures/providerModelSettingsFixtures';

function createStore() {
  const runtime = new ScenarioRuntime();
  return { runtime, store: new MockProviderModelStore(runtime) };
}

describe('MockProviderModelStore', () => {
  it('projects enabled models and the canonical default as detached values', () => {
    const { store } = createStore();
    const first = store.getComposerCatalog();
    first.models[0].label = 'Changed';

    expect(first.defaultModelId).toBe('claude-sonnet');
    expect(first.models.map((model) => model.id)).toEqual([
      'claude-sonnet',
      'gpt-5-codex',
      'gemini-pro',
      'local-code',
    ]);
    expect(store.getComposerCatalog().models[0].label).toBe('Claude Sonnet');
  });

  it('accepts an empty seed and still rejects an explicit default with no Model', () => {
    const runtime = new ScenarioRuntime();
    const store = new MockProviderModelStore(runtime, createEmptyProviderModelSettingsFixture());

    expect(store.read().providers).toEqual([]);
    expect(store.getComposerCatalog()).toEqual({ models: [], defaultModelId: '' });
    expect(() => store.mutate({
      action: 'set-default-model',
      expectedRevision: 1,
      modelId: 'missing-model',
    })).toThrow('Default Model must be enabled');

    // Adding a Provider from empty works, and its first enabled Model becomes the default.
    store.mutate({
      action: 'create-provider',
      expectedRevision: 1,
      provider: {
        id: 'custom',
        displayName: 'Custom',
        baseUrl: 'https://api.custom.test',
        enabled: true,
      },
    });
    store.mutate({
      action: 'upsert-model',
      expectedRevision: 2,
      providerId: 'custom',
      model: { id: 'custom-model', label: 'Custom Model', description: '', enabled: true, protocol: 'openai-completions' },
    });
    expect(store.read().defaultModelId).toBe('custom-model');
  });

  it('captures a detached revision and reset generation token', () => {
    const { store } = createStore();
    const captured = store.captureVersionedSnapshot();
    captured.snapshot.providers[0].displayName = 'Changed outside the store';
    expect(store.read().providers[0].displayName).toBe('Anthropic');
    expect(() => store.assertVersionedSnapshotCurrent(captured)).not.toThrow();

    store.mutate({
      action: 'update-provider',
      expectedRevision: 1,
      providerId: 'google',
      displayName: 'Google AI',
      baseUrl: 'https://generativelanguage.googleapis.com',
      enabled: true,
    });
    expect(() => store.assertVersionedSnapshotCurrent(captured)).toThrow('changed during the operation');

    const beforeReset = store.captureVersionedSnapshot();
    store.reset();
    expect(store.read().revision).toBe(beforeReset.revision - 1);
    expect(() => store.assertVersionedSnapshotCurrent(beforeReset)).toThrow('changed during the operation');
  });

  it('mutates providers and models atomically with deterministic default fallback', () => {
    const { store } = createStore();
    const disabled = store.mutate({
      action: 'upsert-model',
      expectedRevision: 1,
      providerId: 'anthropic',
      model: { id: 'claude-sonnet', label: 'Claude Sonnet', description: 'Balanced reasoning and implementation', contextWindow: 200_000, maxTokens: 8_192, enabled: false, protocol: 'anthropic-messages' },
    });
    expect(disabled.revision).toBe(2);
    expect(disabled.defaultModelId).toBe('gpt-5-codex');

    const created = store.mutate({
      action: 'create-provider',
      expectedRevision: 2,
      provider: {
        id: 'team-gateway',
        displayName: 'Team Gateway',
        baseUrl: 'https://gateway.example.test/v1',
        enabled: true,
      },
    });
    expect(created.providers.at(-1)?.kind).toBe('custom');

    const withModel = store.mutate({
      action: 'upsert-model',
      expectedRevision: 3,
      providerId: 'team-gateway',
      model: {
        id: 'team-code',
        label: 'Team Code',
        description: 'Team coding model',
        enabled: true,
        protocol: 'openai-completions',
      },
    });
    expect(withModel.providers.at(-1)?.models[0].providerId).toBe('team-gateway');

    const selected = store.mutate({
      action: 'set-default-model',
      expectedRevision: 4,
      modelId: 'team-code',
    });
    expect(selected.defaultModelId).toBe('team-code');

    expect(() => store.mutate({
      action: 'remove-provider',
      expectedRevision: 5,
      providerId: 'anthropic',
    })).toThrow('Built-in Providers cannot be removed');
    expect(store.read()).toEqual(selected);
  });

  it('preserves credentials within an origin and clears them when the origin changes', () => {
    const { store } = createStore();
    const sameOrigin = store.mutate({
      action: 'update-provider',
      expectedRevision: 1,
      providerId: 'anthropic',
      displayName: 'Anthropic Proxy Path',
      baseUrl: 'https://api.anthropic.com/compatible/v1',
      enabled: true,
    });
    expect(sameOrigin.providers[0].credential.status).toBe('configured');

    const changedOrigin = store.mutate({
      action: 'update-provider',
      expectedRevision: sameOrigin.revision,
      providerId: 'anthropic',
      displayName: 'Untrusted Anthropic Proxy',
      baseUrl: 'https://untrusted.example.test/v1',
      enabled: true,
    });
    expect(changedOrigin.providers[0].credential).toEqual({
      status: 'missing',
      source: null,
      updatedAt: null,
    });
  });

  it('rejects stale mutations without partial writes and allows draining the catalog', () => {
    const { store } = createStore();
    expect(() => store.mutate({
      action: 'update-provider',
      expectedRevision: 99,
      providerId: 'anthropic',
      displayName: 'Changed',
      baseUrl: 'https://api.anthropic.com',
    })).toThrow('revision is stale');
    expect(store.read().revision).toBe(1);

    // Providers no longer carry an enabled/disabled toggle, so the catalog
    // drains to empty by disabling every Model directly.
    let revision = 1;
    for (const [providerId, modelId] of [['anthropic', 'claude-sonnet'], ['openai', 'gpt-5-codex']] as const) {
      const model = store.read().providers
        .find((provider) => provider.id === providerId)!
        .models.find((candidate) => candidate.id === modelId)!;
      store.mutate({
        action: 'upsert-model',
        expectedRevision: revision,
        providerId,
        model: { ...model, enabled: false },
      });
      revision += 1;
    }
    // Disabling the last enabled Model is now legitimate: the catalog drains
    // to empty and the default Model falls back to '' instead of throwing.
    const localCode = store.read().providers
      .find((provider) => provider.id === 'local-gateway')!
      .models.find((candidate) => candidate.id === 'local-code')!;
    store.mutate({
      action: 'upsert-model',
      expectedRevision: revision,
      providerId: 'local-gateway',
      model: { ...localCode, enabled: false },
    });
    revision += 1;
    const gemini = store.read().providers
      .find((provider) => provider.id === 'google')!
      .models.find((candidate) => candidate.id === 'gemini-pro')!;
    store.mutate({
      action: 'upsert-model',
      expectedRevision: revision,
      providerId: 'google',
      model: { ...gemini, enabled: false },
    });
    revision += 1;
    expect(store.read().revision).toBe(revision);
    expect(store.read().defaultModelId).toBe('');
    expect(store.getComposerCatalog()).toEqual({ models: [], defaultModelId: '' });
  });

  it('stores credential status only and clears it without retaining the secret', () => {
    const { store } = createStore();
    const secret = 'credential-value-that-must-not-leak';
    const configured = store.mutate({
      action: 'set-credential',
      expectedRevision: 1,
      providerId: 'google',
      secret,
    });

    expect(configured.providers.find((provider) => provider.id === 'google')?.credential).toEqual({
      status: 'configured',
      source: 'mock-entry',
      updatedAt: '2026-07-18T00:00:00.000Z',
    });
    expect(JSON.stringify(configured)).not.toContain(secret);
    expect(JSON.stringify(store)).not.toContain(secret);

    const cleared = store.mutate({
      action: 'clear-credential',
      expectedRevision: 2,
      providerId: 'google',
    });
    expect(cleared.providers.find((provider) => provider.id === 'google')?.credential).toEqual({
      status: 'missing',
      source: null,
      updatedAt: null,
    });
  });

  it('previews and atomically applies a redacted non-destructive import', () => {
    const { store } = createStore();
    const secret = 'imported-credential-that-must-not-leak';
    const sourceText = JSON.stringify({
      version: 1,
      defaultModelId: 'team-model',
      providers: [
        {
          id: 'team-provider',
          kind: 'custom',
          displayName: 'Team Provider',
          baseUrl: 'https://team.example.test/v1',
          enabled: true,
          credential: secret,
          models: [
            { id: 'team-model', label: 'Team Model', description: 'Imported model', enabled: true, protocol: 'openai-completions' },
          ],
        },
      ],
    });

    const preview = store.previewImport(sourceText);
    expect(preview).toMatchObject({
      baseRevision: 1,
      canApply: true,
      hasChanges: true,
      counts: { providersCreated: 1, modelsCreated: 1, credentialChanges: 1 },
    });
    expect(JSON.stringify(preview)).not.toContain(secret);
    expect(JSON.stringify(store)).not.toContain(secret);

    const applied = store.applyImport({ previewId: preview.id, expectedRevision: 1 });
    expect(applied.snapshot.revision).toBe(2);
    expect(applied.snapshot.defaultModelId).toBe('team-model');
    expect(applied.snapshot.providers.some((provider) => provider.id === 'anthropic')).toBe(true);
    expect(applied.snapshot.providers.find((provider) => provider.id === 'team-provider')?.credential).toEqual({
      status: 'configured',
      source: 'mock-import',
      updatedAt: '2026-07-18T00:00:00.000Z',
    });
    expect(JSON.stringify(applied)).not.toContain(secret);
  });

  it('materializes catalog-suggested protocols and rejects unresolvable imports', () => {
    const { store } = createStore();
    // Known model without an explicit protocol: the catalog resolves it via
    // the global consensus (custom provider id is not in the catalog).
    const materialized = store.previewImport(JSON.stringify({
      version: 1,
      providers: [
        {
          id: 'relay-provider',
          kind: 'custom',
          displayName: 'Relay',
          baseUrl: 'https://relay.example.test/v1',
          models: [
            { id: 'claude-sonnet-4-5', label: 'Sonnet via relay', description: '', enabled: true },
          ],
        },
      ],
    }));
    expect(materialized.canApply).toBe(true);
    const applied = store.applyImport({ previewId: materialized.id, expectedRevision: 1 });
    const sonnet = applied.snapshot.providers
      .find((provider) => provider.id === 'relay-provider')
      ?.models.find((model) => model.id === 'claude-sonnet-4-5');
    expect(sonnet?.protocol).toBe('anthropic-messages');

    // Unknown model without a protocol: blocking conflict with full context.
    const unresolved = store.previewImport(JSON.stringify({
      version: 1,
      providers: [
        {
          id: 'relay-provider',
          kind: 'custom',
          displayName: 'Relay',
          baseUrl: 'https://relay.example.test/v1',
          models: [
            { id: 'mystery-model', label: 'Mystery', description: '', enabled: true },
          ],
        },
      ],
    }));
    expect(unresolved.canApply).toBe(false);
    expect(unresolved.conflicts[0]).toMatchObject({
      code: 'model-protocol-unresolved',
      providerId: 'relay-provider',
      modelId: 'mystery-model',
    });

    // An invalid model protocol rejects the document outright.
    expect(() => store.previewImport(JSON.stringify({
      version: 1,
      providers: [
        {
          id: 'relay-provider',
          kind: 'custom',
          displayName: 'Relay',
          baseUrl: 'https://relay.example.test/v1',
          models: [
            { id: 'bad-model', label: 'Bad', description: '', enabled: true, protocol: 'azure-openai-responses' },
          ],
        },
      ],
    }))).toThrow('Imported Model protocol is invalid');

    // A Provider-level protocol field is a removed concept and is rejected.
    expect(() => store.previewImport(JSON.stringify({
      version: 1,
      providers: [
        {
          id: 'relay-provider',
          kind: 'custom',
          displayName: 'Relay',
          baseUrl: 'https://relay.example.test/v1',
          protocol: 'openai-completions',
          models: [],
        },
      ],
    }))).toThrow('protocol has been removed');
  });

  it('returns blocking conflicts, rejects duplicates, and invalidates stale previews', () => {
    const { store } = createStore();
    const conflict = store.previewImport(JSON.stringify({
      version: 1,
      providers: [{
        id: 'anthropic',
        kind: 'custom',
        displayName: 'Conflict',
        baseUrl: 'https://conflict.example.test',
        enabled: true,
        models: [],
      }],
    }));
    expect(conflict.canApply).toBe(false);
    expect(conflict.conflicts[0].code).toBe('provider-kind-conflict');
    expect(() => store.applyImport({ previewId: conflict.id, expectedRevision: 1 })).toThrow('blocking conflicts');

    expect(() => store.previewImport(JSON.stringify({
      version: 1,
      providers: [
        { id: 'dup', kind: 'custom', displayName: 'One', baseUrl: 'https://one.test', enabled: true, models: [] },
        { id: 'dup', kind: 'custom', displayName: 'Two', baseUrl: 'https://two.test', enabled: true, models: [] },
      ],
    }))).toThrow('Duplicate imported Provider ID');

    const valid = store.previewImport(JSON.stringify({ version: 1, providers: [] }));
    store.mutate({
      action: 'update-provider',
      expectedRevision: 1,
      providerId: 'google',
      displayName: 'Google AI',
      baseUrl: 'https://generativelanguage.googleapis.com',
      enabled: true,
    });
    expect(() => store.applyImport({ previewId: valid.id, expectedRevision: 2 })).toThrow('missing or stale');
  });

  it('preserves revision for equivalent imports and isolates reset and instances', () => {
    const runtime = new ScenarioRuntime();
    const first = new MockProviderModelStore(runtime);
    const second = new MockProviderModelStore(runtime);
    const anthropic = first.read().providers[0];
    const preview = first.previewImport(JSON.stringify({
      version: 1,
      defaultModelId: 'claude-sonnet',
      providers: [{
        id: anthropic.id,
        kind: anthropic.kind,
        displayName: anthropic.displayName,
        baseUrl: anthropic.baseUrl,
        models: anthropic.models.map(({ id, label, description, contextWindow, maxTokens, temperature, topP, enabled, protocol }) => ({
          id,
          label,
          description,
          contextWindow,
          maxTokens,
          // Unconfigured sampling serializes as null in snapshots, but import
          // documents must OMIT the key (explicit null is rejected).
          temperature: temperature ?? undefined,
          topP: topP ?? undefined,
          enabled,
          protocol,
        })),
      }],
    }));
    expect(preview.hasChanges).toBe(false);
    expect(first.applyImport({ previewId: preview.id, expectedRevision: 1 }).snapshot.revision).toBe(1);

    first.mutate({
      action: 'update-provider',
      expectedRevision: 1,
      providerId: 'google',
      displayName: 'Google AI',
      baseUrl: 'https://generativelanguage.googleapis.com',
      enabled: true,
    });
    expect(second.read().providers.find((provider) => provider.id === 'google')?.displayName).toBe('Google');
    first.reset();
    expect(first.read().revision).toBe(1);
    expect(first.read().providers.find((provider) => provider.id === 'google')?.displayName).toBe('Google');
  });
});
