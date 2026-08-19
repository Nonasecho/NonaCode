import { describe, expect, it } from 'vitest';
import {
  cloneProviderModelImportPreview,
  cloneProviderModelSettingsSnapshot,
  cloneRetriableProviderModelMutation,
  providerCredentialStatusLabel,
  providerKindLabel,
  providerModelImportPreviewValidationError,
  providerModelMutationValidationError,
  providerModelSettingsSnapshotValidationError,
} from './providerModelSettings';
import { formatModelCapacity, parseModelCapacity } from './providerModelSettingsForm';
import { createProviderModelSettingsFixture } from '../mocks/fixtures/providerModelSettingsFixtures';

describe('providerModelSettings domain', () => {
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
    disabledDefault.providers[0].enabled = false;
    expect(providerModelSettingsSnapshotValidationError(disabledDefault)).toContain('default Model');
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
      model: { id: 'model-new', label: 'New model', description: '', enabled: true },
    });
    expect(retry).toEqual({
      action: 'upsert-model',
      expectedRevision: 1,
      providerId: 'anthropic',
      model: { id: 'model-new', label: 'New model', description: '', enabled: true },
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
    };

    expect(providerModelImportPreviewValidationError(preview)).toBeNull();
    const clone = cloneProviderModelImportPreview(preview);
    clone.counts.providersCreated = 9;
    clone.warnings[0].message = 'Changed';
    expect(preview.counts.providersCreated).toBe(1);
    expect(preview.warnings[0].message).toBe('Existing entries remain.');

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
});
