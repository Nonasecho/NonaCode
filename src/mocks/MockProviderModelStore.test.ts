import { describe, expect, it } from 'vitest';
import { MockProviderModelStore } from './MockProviderModelStore';
import { ScenarioRuntime } from './scenarioRuntime';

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
    ]);
    expect(store.getComposerCatalog().models[0].label).toBe('Claude Sonnet');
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
      action: 'update-provider',
      expectedRevision: 1,
      providerId: 'anthropic',
      displayName: 'Anthropic',
      baseUrl: 'https://api.anthropic.com',
      enabled: false,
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

  it('rejects stale and last-enabled-model mutations without partial writes', () => {
    const { store } = createStore();
    expect(() => store.mutate({
      action: 'update-provider',
      expectedRevision: 99,
      providerId: 'anthropic',
      displayName: 'Changed',
      baseUrl: 'https://api.anthropic.com',
      enabled: true,
    })).toThrow('revision is stale');
    expect(store.read().revision).toBe(1);

    let revision = 1;
    for (const providerId of ['anthropic', 'openai']) {
      const current = store.read().providers.find((provider) => provider.id === providerId)!;
      store.mutate({
        action: 'update-provider',
        expectedRevision: revision,
        providerId,
        displayName: current.displayName,
        baseUrl: current.baseUrl,
        enabled: false,
      });
      revision += 1;
    }
    const google = store.read().providers.find((provider) => provider.id === 'google')!;
    expect(() => store.mutate({
      action: 'update-provider',
      expectedRevision: revision,
      providerId: 'google',
      displayName: google.displayName,
      baseUrl: google.baseUrl,
      enabled: false,
    })).toThrow('at least one enabled Model');
    expect(store.read().providers.find((provider) => provider.id === 'google')?.enabled).toBe(true);
    expect(store.read().revision).toBe(revision);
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
            { id: 'team-model', label: 'Team Model', description: 'Imported model', enabled: true },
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
    expect(applied.revision).toBe(2);
    expect(applied.defaultModelId).toBe('team-model');
    expect(applied.providers.some((provider) => provider.id === 'anthropic')).toBe(true);
    expect(applied.providers.find((provider) => provider.id === 'team-provider')?.credential).toEqual({
      status: 'configured',
      source: 'mock-import',
      updatedAt: '2026-07-18T00:00:00.000Z',
    });
    expect(JSON.stringify(applied)).not.toContain(secret);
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
        enabled: anthropic.enabled,
        models: anthropic.models.map(({ id, label, description, contextWindow, maxTokens, enabled }) => ({
          id,
          label,
          description,
          contextWindow,
          maxTokens,
          enabled,
        })),
      }],
    }));
    expect(preview.hasChanges).toBe(false);
    expect(first.applyImport({ previewId: preview.id, expectedRevision: 1 }).revision).toBe(1);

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
