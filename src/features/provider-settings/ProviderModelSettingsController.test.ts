import { describe, expect, it, vi } from 'vitest';
import type { ProviderModelSettingsService } from '../../contracts/ProviderModelSettingsService';
import type {
  ProviderModelDiscoveryResult,
  ProviderModelImportPreview,
  ProviderModelSettingsSnapshot,
} from '../../domain/providerModelSettings';
import { createProviderModelSettingsFixture } from '../../mocks/fixtures/providerModelSettingsFixtures';
import { ProviderModelSettingsController } from './ProviderModelSettingsController';

describe('ProviderModelSettingsController', () => {
  it('validates and detaches current snapshots', async () => {
    const snapshot = createProviderModelSettingsFixture();
    const service = serviceStub({ loadSettings: vi.fn().mockResolvedValue(snapshot) });
    const controller = new ProviderModelSettingsController(service);

    const result = await controller.refresh();
    result!.providers[0].displayName = 'Changed';
    expect(snapshot.providers[0].displayName).toBe('Anthropic');

    service.loadSettings = vi.fn().mockResolvedValue({ ...snapshot, defaultModelId: 'missing' });
    await expect(controller.refresh()).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('drops replaced read success and failure independently from mutations', async () => {
    const first = deferred<ProviderModelSettingsSnapshot>();
    const second = deferred<ProviderModelSettingsSnapshot>();
    const service = serviceStub({
      loadSettings: vi.fn()
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise),
    });
    const controller = new ProviderModelSettingsController(service);

    const oldRequest = controller.refresh();
    const currentRequest = controller.refresh();
    second.resolve(createProviderModelSettingsFixture());
    await expect(currentRequest).resolves.toMatchObject({ revision: 1 });
    first.reject(new Error('late read failure'));
    await expect(oldRequest).resolves.toBeNull();

    const mutation = await controller.mutate({
      action: 'update-provider',
      expectedRevision: 1,
      providerId: 'google',
      displayName: 'Google',
      baseUrl: 'https://generativelanguage.googleapis.com',
      enabled: true,
    });
    expect(mutation).toMatchObject({ revision: 1 });
  });

  it('rejects invalid inputs and malformed mutation revisions', async () => {
    const service = serviceStub();
    const controller = new ProviderModelSettingsController(service);

    await expect(controller.mutate({
      action: 'remove-provider',
      expectedRevision: 0,
      providerId: 'google',
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(service.mutateSettings).not.toHaveBeenCalled();

    service.mutateSettings = vi.fn().mockResolvedValue({
      ...createProviderModelSettingsFixture(),
      revision: 9,
    });
    await expect(controller.mutate({
      action: 'clear-credential',
      expectedRevision: 1,
      providerId: 'google',
    })).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('validates discovery input, detaches results, and drops stale completions', async () => {
    const first = deferred<ProviderModelDiscoveryResult>();
    const second = deferred<ProviderModelDiscoveryResult>();
    const service = serviceStub({
      discoverModels: vi.fn()
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise),
    });
    const controller = new ProviderModelSettingsController(service);

    await expect(controller.discoverModels({ providerId: '', baseUrl: 'https://example.test' }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(service.discoverModels).toHaveBeenCalledTimes(0);

    const stale = controller.discoverModels({
      providerId: 'anthropic',
      baseUrl: 'https://api.anthropic.com',
      credential: 'temporary-secret',
    });
    const current = controller.discoverModels({
      providerId: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
    });
    second.resolve({ models: [{ id: 'new-model', label: 'New model', contextWindow: 128_000, maxTokens: 8_192, protocolSuggestion: null }] });
    const result = await current;
    expect(result).toEqual({
      models: [{ id: 'new-model', label: 'New model', contextWindow: 128_000, maxTokens: 8_192, protocolSuggestion: null }],
    });
    result!.models[0].id = 'mutated';
    first.resolve({ models: [{ id: 'stale-model', label: null, protocolSuggestion: null }] });
    await expect(stale).resolves.toBeNull();
    expect(service.discoverModels).toHaveBeenNthCalledWith(1, {
      providerId: 'anthropic',
      baseUrl: 'https://api.anthropic.com',
      credential: 'temporary-secret',
    });
    expect(service.discoverModels).toHaveBeenNthCalledWith(2, {
      providerId: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
    });
  });

  it('validates previews, drops replacements, and invalidates apply work', async () => {
    const first = deferred<ProviderModelImportPreview>();
    const second = deferred<ProviderModelImportPreview>();
    const service = serviceStub({
      previewImport: vi.fn()
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise),
    });
    const controller = new ProviderModelSettingsController(service);
    const oldRequest = controller.previewImport({ sourceText: '{}' }, 1);
    const currentRequest = controller.previewImport({ sourceText: '{}' }, 1);
    second.resolve(previewFixture());
    await expect(currentRequest).resolves.toMatchObject({ id: 'preview-1' });
    first.resolve(previewFixture('preview-old'));
    await expect(oldRequest).resolves.toBeNull();

    service.previewImport = vi.fn().mockResolvedValue({ ...previewFixture(), baseRevision: 2 });
    await expect(controller.previewImport({ sourceText: '{}' }, 1)).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('keeps preview work for no-op mutations and invalidates it after a revision change', async () => {
    const retainedPreview = deferred<ProviderModelImportPreview>();
    const stalePreview = deferred<ProviderModelImportPreview>();
    const snapshot = createProviderModelSettingsFixture();
    const service = serviceStub({
      previewImport: vi.fn()
        .mockReturnValueOnce(retainedPreview.promise)
        .mockReturnValueOnce(stalePreview.promise),
      mutateSettings: vi.fn()
        .mockResolvedValueOnce(snapshot)
        .mockResolvedValueOnce({ ...snapshot, revision: 2 }),
    });
    const controller = new ProviderModelSettingsController(service);
    const mutation = {
      action: 'update-provider' as const,
      expectedRevision: 1,
      providerId: 'anthropic',
      displayName: 'Anthropic',
      baseUrl: 'https://api.anthropic.com' as const,
      enabled: true,
    };

    const retained = controller.previewImport({ sourceText: '{}' }, 1);
    await expect(controller.mutate(mutation)).resolves.toMatchObject({ revision: 1 });
    retainedPreview.resolve(previewFixture('preview-retained'));
    await expect(retained).resolves.toMatchObject({ id: 'preview-retained' });

    const stale = controller.previewImport({ sourceText: '{}' }, 1);
    await expect(controller.mutate({ ...mutation, displayName: 'Anthropic Updated' }))
      .resolves.toMatchObject({ revision: 2 });
    stalePreview.resolve(previewFixture('preview-stale'));
    await expect(stale).resolves.toBeNull();
  });

  it('drops stale apply completion after cancellation and accepts no-op revisions', async () => {
    const pending = deferred<{ snapshot: ProviderModelSettingsSnapshot; clearedRoles: [] }>();
    const service = serviceStub({ applyImport: vi.fn().mockReturnValue(pending.promise) });
    const controller = new ProviderModelSettingsController(service);
    const apply = controller.applyImport({ previewId: 'preview-1', expectedRevision: 1 });
    controller.cancelAll();
    pending.resolve({ snapshot: createProviderModelSettingsFixture(), clearedRoles: [] });
    await expect(apply).resolves.toBeNull();

    service.applyImport = vi.fn().mockResolvedValue({
      snapshot: createProviderModelSettingsFixture(),
      clearedRoles: [],
    });
    await expect(controller.applyImport({ previewId: 'preview-1', expectedRevision: 1 }))
      .resolves.toMatchObject({ snapshot: { revision: 1 }, clearedRoles: [] });
  });

  it('does not retain credential input after a service failure', async () => {
    const secret = 'credential-value-that-must-not-leak';
    const service = serviceStub({ mutateSettings: vi.fn().mockRejectedValue(new Error('save failed')) });
    const controller = new ProviderModelSettingsController(service);

    await expect(controller.mutate({
      action: 'set-credential',
      expectedRevision: 1,
      providerId: 'google',
      secret,
    })).rejects.toThrow('save failed');
    expect(JSON.stringify(controller)).not.toContain(secret);
  });
});

function serviceStub(
  overrides: Partial<ProviderModelSettingsService> = {},
): ProviderModelSettingsService {
  return {
    loadSettings: vi.fn().mockResolvedValue(createProviderModelSettingsFixture()),
    mutateSettings: vi.fn().mockResolvedValue(createProviderModelSettingsFixture()),
    previewImport: vi.fn().mockResolvedValue(previewFixture()),
    applyImport: vi.fn().mockResolvedValue({
      snapshot: createProviderModelSettingsFixture(),
      clearedRoles: [],
    }),
    ...overrides,
  };
}

function previewFixture(id = 'preview-1'): ProviderModelImportPreview {
  return {
    id,
    baseRevision: 1,
    canApply: true,
    hasChanges: false,
    counts: {
      providersCreated: 0,
      providersUpdated: 0,
      modelsCreated: 0,
      modelsUpdated: 0,
      unchanged: 0,
      credentialChanges: 0,
    },
    conflicts: [],
    warnings: [],
    clearedRoles: [],
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolveValue, rejectValue) => {
    resolve = resolveValue;
    reject = rejectValue;
  });
  return { promise, resolve, reject };
}
