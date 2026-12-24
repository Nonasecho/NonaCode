import { describe, expect, it } from 'vitest';
import { createProviderModelSettingsFixture } from '../../../mocks/fixtures/providerModelSettingsFixtures';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import {
  mapProviderModelImportPreviewIpc,
  mapProviderModelSettingsSnapshotIpc,
} from './providerModelSettingsMapper';

describe('providerModelSettingsMapper', () => {
  it('maps a valid snapshot into a deeply detached domain value', () => {
    const payload = createProviderModelSettingsFixture();
    const snapshot = mapProviderModelSettingsSnapshotIpc(payload);

    expect(snapshot).toEqual(payload);
    expect(snapshot).not.toBe(payload);
    expect(snapshot.capabilities).not.toBe(payload.capabilities);
    expect(snapshot.modelRoles).not.toBe(payload.modelRoles);
    expect(snapshot.providers).not.toBe(payload.providers);
    expect(snapshot.providers[0]).not.toBe(payload.providers[0]);
    expect(snapshot.providers[0].credential).not.toBe(payload.providers[0].credential);
    expect(snapshot.providers[0].models[0]).not.toBe(payload.providers[0].models[0]);
  });

  it('maps model sampling fields verbatim, including the never-send nulls', () => {
    const payload = createProviderModelSettingsFixture();
    const snapshot = mapProviderModelSettingsSnapshotIpc(payload);

    // claude-sonnet carries configured values; claude-opus carries the
    // never-send nulls. Both must survive the IPC boundary unchanged.
    const sonnet = snapshot.providers[0].models[0];
    expect(sonnet.temperature).toBe(0.7);
    expect(sonnet.topP).toBe(0.95);
    const opus = snapshot.providers[0].models[1];
    expect(opus.temperature).toBeNull();
    expect(opus.topP).toBeNull();

    expectIpcMapperError(
      () => mapProviderModelSettingsSnapshotIpc({
        ...payload,
        providers: [{
          ...payload.providers[0],
          models: [{ ...payload.providers[0].models[0], temperature: 'warm' }],
        }],
      }),
      { context: { context: 'provider settings provider 0 model 0', field: 'temperature' } },
    );
  });

  it('maps valid import previews into detached domain values', () => {
    const payload = createImportPreviewPayload();
    const preview = mapProviderModelImportPreviewIpc(payload);

    expect(preview).toEqual(payload);
    expect(preview).not.toBe(payload);
    expect(preview.counts).not.toBe(payload.counts);
    expect(preview.conflicts).not.toBe(payload.conflicts);
    expect(preview.warnings[0]).not.toBe(payload.warnings[0]);
    expect(preview.clearedRoles).not.toBe(payload.clearedRoles);
  });

  it.each([
    ['revision', '1'],
    ['defaultModelId', null],
    ['providers', {}],
  ])('rejects malformed snapshot field %s', (field, value) => {
    expectIpcMapperError(
      () => mapProviderModelSettingsSnapshotIpc({
        ...createProviderModelSettingsFixture(),
        [field]: value,
      }),
      { context: { context: 'provider settings snapshot', field } },
    );
  });

  it('rejects unsupported capability, provider, and credential enums', () => {
    const fixture = createProviderModelSettingsFixture();
    expectIpcMapperError(
      () => mapProviderModelSettingsSnapshotIpc({
        ...fixture,
        capabilities: { ...fixture.capabilities, mutations: 'persistent' },
      }),
      { context: { field: 'mutations', value: 'persistent' } },
    );
    expectIpcMapperError(
      () => mapProviderModelSettingsSnapshotIpc({
        ...fixture,
        providers: [{ ...fixture.providers[0], kind: 'external' }],
      }),
      { context: { field: 'kind', value: 'external' } },
    );
    expectIpcMapperError(
      () => mapProviderModelSettingsSnapshotIpc({
        ...fixture,
        providers: [{
          ...fixture.providers[0],
          credential: { ...fixture.providers[0].credential, source: 'keychain' },
        }],
      }),
      { context: { field: 'source', value: 'keychain' } },
    );
  });

  it('rejects malformed nested providers, models, credentials, and aggregate invariants', () => {
    const fixture = createProviderModelSettingsFixture();
    expectIpcMapperError(
      () => mapProviderModelSettingsSnapshotIpc({ ...fixture, providers: [null] }),
      { context: { context: 'provider settings provider 0', field: 'payload' } },
    );
    expectIpcMapperError(
      () => mapProviderModelSettingsSnapshotIpc({
        ...fixture,
        providers: [{ ...fixture.providers[0], credential: null }],
      }),
      { context: { context: 'provider settings provider 0 credential', field: 'payload' } },
    );
    expectIpcMapperError(
      () => mapProviderModelSettingsSnapshotIpc({
        ...fixture,
        providers: [{ ...fixture.providers[0], models: [{ ...fixture.providers[0].models[0], enabled: 1 }] }],
      }),
      { context: { context: 'provider settings provider 0 model 0', field: 'enabled' } },
    );
    expectIpcMapperError(
      () => mapProviderModelSettingsSnapshotIpc({ ...fixture, defaultModelId: 'claude-opus' }),
      { context: { context: 'provider settings snapshot' } },
    );
  });

  it('rejects accessor-backed nested records without invoking the getter', () => {
    let accessed = false;
    const payload: Record<string, unknown> = { ...createProviderModelSettingsFixture() };
    Object.defineProperty(payload, 'capabilities', {
      enumerable: true,
      get() {
        accessed = true;
        return {};
      },
    });

    expectIpcMapperError(
      () => mapProviderModelSettingsSnapshotIpc(payload),
      { context: { context: 'provider settings snapshot', field: 'capabilities' } },
    );
    expect(accessed).toBe(false);
  });

  it('rejects malformed import counts, issues, and conflict flags', () => {
    const preview = createImportPreviewPayload();
    expectIpcMapperError(
      () => mapProviderModelImportPreviewIpc({
        ...preview,
        counts: { ...preview.counts, modelsCreated: -1 },
      }),
      { context: { context: 'provider import preview' } },
    );
    expectIpcMapperError(
      () => mapProviderModelImportPreviewIpc({ ...preview, warnings: [null] }),
      { context: { context: 'provider import warning 0', field: 'payload' } },
    );
    expectIpcMapperError(
      () => mapProviderModelImportPreviewIpc({
        ...preview,
        canApply: true,
        conflicts: [{
          code: 'conflict',
          message: 'Conflict',
          providerId: null,
          modelId: null,
        }],
      }),
      { context: { context: 'provider import preview' } },
    );
  });
});

function createImportPreviewPayload() {
  return {
    id: 'provider-import-1',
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
    warnings: [{
      code: 'non-destructive',
      message: 'Omitted entries remain unchanged.',
      providerId: null,
      modelId: null,
    }],
    clearedRoles: ['review'],
  };
}
