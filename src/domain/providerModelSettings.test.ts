import { describe, expect, it } from 'vitest';
import type { ProviderModelImportPreview } from './providerModelSettings';
import {
  CONFIGURABLE_MODEL_ROLE_KEYS,
  MODEL_ROLE_GROUPS,
  MODEL_ROLE_KEYS,
  cloneProviderModelImportPreview,
  cloneProviderModelSettingsSnapshot,
  cloneRetriableProviderModelMutation,
  providerCredentialStatusLabel,
  providerKindLabel,
  providerModelImportPreviewValidationError,
  providerModelMutationValidationError,
  providerModelSettingsSnapshotValidationError,
  projectProviderModelComposerCatalog,
  MAX_PROVIDER_ID_LENGTH,
} from './providerModelSettings';
import { deriveProviderId, formatModelCapacity, formatModelSampling, parseModelCapacity, parseModelSampling } from './providerModelSettingsForm';
import {
  createEmptyProviderModelSettingsFixture,
  createProviderModelSettingsFixture,
} from '../mocks/fixtures/providerModelSettingsFixtures';

describe('providerModelSettings domain', () => {
  it('keeps the routing role catalog aligned with the canonical role keys', () => {
    const configurableRoleKeys: readonly string[] = CONFIGURABLE_MODEL_ROLE_KEYS;
    expect(CONFIGURABLE_MODEL_ROLE_KEYS.every((role) => MODEL_ROLE_KEYS.includes(role))).toBe(true);
    // `search` stays on the default model and must never become user-routable.
    expect(MODEL_ROLE_KEYS.filter((role) => !configurableRoleKeys.includes(role))).toEqual(['search']);
    for (const roles of Object.values(MODEL_ROLE_GROUPS)) {
      expect(roles.every((role) => configurableRoleKeys.includes(role))).toBe(true);
    }
  });

  it('validates and deeply clones the canonical fixture', () => {
    const fixture = createProviderModelSettingsFixture();

    expect(providerModelSettingsSnapshotValidationError(fixture)).toBeNull();
    const clone = cloneProviderModelSettingsSnapshot(fixture);
    clone.providers[0].displayName = 'Changed';
    clone.providers[0].credential.status = 'missing';
    clone.providers[0].models[0].label = 'Changed model';

    expect(fixture.providers[0].displayName).toBe('Anthropic');
    expect(fixture.providers[0].credential.status).toBe('configured');
    expect(fixture.providers[0].models[0].label).toBe('Claude Sonnet');
  });

  it('rejects duplicate identities, wrong ownership, and a disabled default', () => {
    const duplicate = createProviderModelSettingsFixture();
    duplicate.providers[1].id = duplicate.providers[0].id;
    expect(providerModelSettingsSnapshotValidationError(duplicate)).toContain('Provider IDs');

    const wrongOwner = createProviderModelSettingsFixture();
    wrongOwner.providers[0].models[0].providerId = 'openai';
    expect(providerModelSettingsSnapshotValidationError(wrongOwner)).toContain('owner');

    const disabledDefault = createProviderModelSettingsFixture();
    disabledDefault.providers[0].models[0].enabled = false;
    expect(providerModelSettingsSnapshotValidationError(disabledDefault)).toContain('default Model');
  });

  it('accepts an empty configuration and projects an empty composer catalog', () => {
    const empty = createEmptyProviderModelSettingsFixture();

    expect(providerModelSettingsSnapshotValidationError(empty)).toBeNull();
    expect(projectProviderModelComposerCatalog(empty)).toEqual({ models: [], defaultModelId: '' });

    // A non-empty default must still resolve to an enabled Model.
    expect(providerModelSettingsSnapshotValidationError({ ...empty, defaultModelId: 'ghost-model' }))
      .toContain('default Model');
  });

  it('falls back to the first available Model when the default no longer resolves', () => {
    const stale = createProviderModelSettingsFixture();
    stale.defaultModelId = 'claude-opus'; // disabled model

    expect(projectProviderModelComposerCatalog(stale).defaultModelId).toBe('claude-sonnet');
  });

  it('validates mutations without echoing credential values and excludes credential retries', () => {
    const secret = 'credential-value-that-must-not-leak';
    const credentialInput = {
      action: 'set-credential' as const,
      expectedRevision: 1,
      providerId: 'anthropic',
      secret,
    };

    expect(providerModelMutationValidationError(credentialInput)).toBeNull();
    expect(cloneRetriableProviderModelMutation(credentialInput)).toBeNull();
    expect(providerModelMutationValidationError({ ...credentialInput, secret: 'short' })).not.toContain(secret);

    const retry = cloneRetriableProviderModelMutation({
      action: 'upsert-model',
      expectedRevision: 1,
      providerId: 'anthropic',
      model: { id: 'model-new', label: 'New model', description: '', enabled: true, protocol: 'openai-completions' },
    });
    expect(retry).toEqual({
      action: 'upsert-model',
      expectedRevision: 1,
      providerId: 'anthropic',
      model: { id: 'model-new', label: 'New model', description: '', enabled: true, protocol: 'openai-completions' },
    });
  });

  it('validates and detaches import previews', () => {
    const preview = {
      id: 'preview-1',
      baseRevision: 1,
      canApply: true,
      hasChanges: true,
      counts: {
        providersCreated: 1,
        providersUpdated: 0,
        modelsCreated: 1,
        modelsUpdated: 0,
        unchanged: 0,
        credentialChanges: 1,
      },
      conflicts: [],
      warnings: [{ code: 'retained', message: 'Existing entries remain.', providerId: null, modelId: null }],
      clearedRoles: ['review'] as ProviderModelImportPreview['clearedRoles'],
    };

    expect(providerModelImportPreviewValidationError(preview)).toBeNull();
    const clone = cloneProviderModelImportPreview(preview);
    clone.counts.providersCreated = 9;
    clone.warnings[0].message = 'Changed';
    clone.clearedRoles[0] = 'execute';
    expect(preview.counts.providersCreated).toBe(1);
    expect(preview.warnings[0].message).toBe('Existing entries remain.');
    expect(preview.clearedRoles[0]).toBe('review');

    expect(providerModelImportPreviewValidationError({
      ...preview,
      canApply: true,
      conflicts: [{ code: 'blocked', message: 'Blocked.', providerId: 'openai', modelId: null }],
    })).toContain('cannot be applied');
  });

  it('provides typed presentation labels', () => {
    expect(providerCredentialStatusLabel('missing')).toBe('未配置');
    expect(providerCredentialStatusLabel('configured')).toBe('已配置');
    expect(providerCredentialStatusLabel('needs-attention')).toBe('需要处理');
    expect(providerKindLabel('built-in')).toBe('内置 Provider');
    expect(providerKindLabel('custom')).toBe('自定义 Provider');
  });

  it('parses and formats human model capacities', () => {
    expect(parseModelCapacity('128K')).toBe(128_000);
    expect(parseModelCapacity('1.5M')).toBe(1_500_000);
    expect(parseModelCapacity('8192')).toBe(8_192);
    expect(parseModelCapacity('')).toBeNull();
    expect(parseModelCapacity('12GB')).toBeNaN();
    expect(formatModelCapacity(1_000_000)).toBe('1M');
    expect(formatModelCapacity(128_000)).toBe('128K');
  });

  it('parses decimal sampling text and validates sampling bounds', () => {
    expect(parseModelSampling('0.7')).toBe(0.7);
    expect(parseModelSampling(' 1 ')).toBe(1);
    expect(parseModelSampling('')).toBeNull();
    expect(parseModelSampling('abc')).toBeNaN();
    expect(parseModelSampling('-0.5')).toBeNaN();
    expect(formatModelSampling(0.7)).toBe('0.7');
    expect(formatModelSampling(null)).toBe('');

    const upsert = (model: Record<string, unknown>) => providerModelMutationValidationError({
      action: 'upsert-model',
      expectedRevision: 1,
      providerId: 'anthropic',
      model: {
        id: 'model-new',
        label: 'New model',
        description: '',
        enabled: true,
        protocol: 'openai-completions',
        ...model,
      },
    } as Parameters<typeof providerModelMutationValidationError>[0]);

    // Omitted = never send; valid decimals in range pass.
    expect(upsert({})).toBeNull();
    expect(upsert({ temperature: 0.7, topP: 0.95 })).toBeNull();
    expect(upsert({ temperature: 2, topP: 1 })).toBeNull();
    // Zero and out-of-range are rejected, mirroring the Rust validator.
    expect(upsert({ temperature: 0 })).toContain('sampling');
    expect(upsert({ temperature: 2.1 })).toContain('sampling');
    expect(upsert({ topP: 0 })).toContain('sampling');
    expect(upsert({ topP: 1.01 })).toContain('sampling');
  });

  it('derives a legal, unique Provider id from a display name', () => {
    expect(deriveProviderId('Acme Gateway')).toBe('acme-gateway');
    expect(deriveProviderId('  OpenAI  ')).toBe('openai');
    expect(deriveProviderId('GPT-4 / Azure')).toBe('gpt-4-azure');
    // A name with nothing usable in it still has to yield a legal id.
    expect(deriveProviderId('智谱 AI')).toBe('ai');
    expect(deriveProviderId('!!!')).toBe('provider');
    // Ids address stored credentials, so a collision must not rebind them.
    expect(deriveProviderId('Acme Gateway', ['acme-gateway'])).toBe('acme-gateway-2');
    expect(deriveProviderId('Acme Gateway', ['acme-gateway', 'acme-gateway-2'])).toBe('acme-gateway-3');
    for (const name of ['Acme Gateway', '智谱 AI', '!!!', 'a'.repeat(200)]) {
      const id = deriveProviderId(name);
      expect(id).toMatch(/^[a-z0-9][a-z0-9._-]*$/);
      expect(id.length).toBeLessThanOrEqual(MAX_PROVIDER_ID_LENGTH);
    }
    expect(deriveProviderId('a'.repeat(200), ['a'.repeat(MAX_PROVIDER_ID_LENGTH)]).length)
      .toBeLessThanOrEqual(MAX_PROVIDER_ID_LENGTH);
  });
});
