import { describe, expect, it } from 'vitest';
import {
  skillLibraryCapabilities,
  skillLibraryTauriCapabilities,
} from '../../../domain/skillLibrary';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import {
  mapSkillLibraryEnablementResultIpc,
  mapSkillLibrarySnapshotIpc,
} from './skillLibraryMapper';

describe('skillLibraryMapper', () => {
  it('maps a valid catalog snapshot into a deeply detached domain value', () => {
    const payload = createSnapshotPayload();
    const snapshot = mapSkillLibrarySnapshotIpc(payload);

    expect(snapshot).toEqual(payload);
    expect(snapshot).not.toBe(payload);
    expect(snapshot.capabilities).not.toBe(payload.capabilities);
    expect(snapshot.skills).not.toBe(payload.skills);
    expect(snapshot.skills[0]).not.toBe(payload.skills[0]);
    expect(snapshot.skills[0].tags).not.toBe(payload.skills[0].tags);
  });

  it('maps a valid enablement result into a detached domain value', () => {
    const payload = createEnablementResultPayload();
    const result = mapSkillLibraryEnablementResultIpc(payload);

    expect(result).toEqual(payload);
    expect(result).not.toBe(payload);
    expect(result.skill).not.toBe(payload.skill);
    expect(result.skill.tags).not.toBe(payload.skill.tags);
  });

  it('accepts the Mock capability combination so both routes share one mapper', () => {
    const snapshot = mapSkillLibrarySnapshotIpc({
      ...createSnapshotPayload(),
      capabilities: { ...skillLibraryCapabilities },
    });

    expect(snapshot.capabilities).toEqual(skillLibraryCapabilities);
  });

  it.each([
    ['catalogRevision', '1'],
    ['catalogRevision', null],
    ['skills', {}],
    ['skills', null],
  ])('rejects malformed snapshot field %s', (field, value) => {
    expectIpcMapperError(
      () => mapSkillLibrarySnapshotIpc({ ...createSnapshotPayload(), [field]: value }),
      { context: { context: 'skill library snapshot', field } },
    );
  });

  it.each([[null], [[]], ['tauri']])('rejects a non-record capabilities payload %s', (value) => {
    expectIpcMapperError(
      () => mapSkillLibrarySnapshotIpc({ ...createSnapshotPayload(), capabilities: value }),
      { context: { context: 'skill library snapshot capabilities', field: 'payload' } },
    );
  });

  it.each([
    ['id', 7],
    ['revision', '2'],
    ['sortOrder', null],
    ['name', null],
    ['description', 12],
    ['version', null],
    ['enabled', 'true'],
    ['installedAt', null],
    ['updatedAt', 5],
    ['checkedAt', null],
  ])('rejects malformed skill field %s', (field, value) => {
    expectIpcMapperError(
      () => mapSkillLibrarySnapshotIpc(withFirstSkill({ [field]: value })),
      { context: { context: 'skill library item 0', field } },
    );
  });

  it.each([
    ['source', 'remote'],
    ['enablementPolicy', 'admin-controlled'],
    ['health', 'degraded'],
  ])('rejects unsupported skill enum %s', (field, value) => {
    expectIpcMapperError(
      () => mapSkillLibrarySnapshotIpc(withFirstSkill({ [field]: value })),
      { context: { context: 'skill library item 0', field, value } },
    );
  });

  it('rejects a mixed capability combination that no implementation provides', () => {
    expectIpcMapperError(
      () => mapSkillLibrarySnapshotIpc({
        ...createSnapshotPayload(),
        capabilities: { ...skillLibraryTauriCapabilities, authoring: 'simulated' },
      }),
      { context: { context: 'skill library capabilities', field: 'capabilities' } },
    );
  });

  it('does not echo backend-authored capability text into the rejection context', () => {
    const error = expectIpcMapperError(() => mapSkillLibrarySnapshotIpc({
      ...createSnapshotPayload(),
      capabilities: { ...skillLibraryTauriCapabilities, adapter: 'C:/private/skills' },
    }));

    expect(JSON.stringify(error.context)).not.toContain('private');
    expect(error.message).not.toContain('private');
  });

  it('rejects a capability record missing a required field', () => {
    const { scope: _scope, ...partial } = skillLibraryTauriCapabilities;
    expectIpcMapperError(
      () => mapSkillLibrarySnapshotIpc({ ...createSnapshotPayload(), capabilities: partial }),
      { context: { context: 'skill library capabilities', field: 'scope' } },
    );
  });

  it('accepts a null healthDetail but rejects a non-string one', () => {
    const snapshot = mapSkillLibrarySnapshotIpc(withFirstSkill({ health: 'ready', healthDetail: null }));
    expect(snapshot.skills[0].healthDetail).toBeNull();

    expectIpcMapperError(
      () => mapSkillLibrarySnapshotIpc(withFirstSkill({ healthDetail: 12 })),
      { context: { context: 'skill library item 0', field: 'healthDetail' } },
    );
  });

  it('rejects malformed tag arrays and non-string tag entries', () => {
    expectIpcMapperError(
      () => mapSkillLibrarySnapshotIpc(withFirstSkill({ tags: 'planning' })),
      { context: { context: 'skill library item 0', field: 'tags' } },
    );
    expectIpcMapperError(
      () => mapSkillLibrarySnapshotIpc(withFirstSkill({ tags: ['planning', 7] })),
      { context: { context: 'skill library item 0', field: 'tags[1]' } },
    );
  });

  it('rejects a non-record skill entry and a non-record snapshot payload', () => {
    expectIpcMapperError(
      () => mapSkillLibrarySnapshotIpc({ ...createSnapshotPayload(), skills: [null] }),
      { context: { context: 'skill library item 0', field: 'payload' } },
    );
    expectIpcMapperError(() => mapSkillLibrarySnapshotIpc([]), {
      context: { context: 'skill library snapshot', field: 'payload' },
    });
  });

  it('rejects domain invariants that survive field-level decoding', () => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapSkillLibrarySnapshotIpc({
        ...payload,
        skills: [payload.skills[0], { ...payload.skills[1], sortOrder: payload.skills[0].sortOrder }],
      }),
      { context: { context: 'skill library snapshot' }, message: 'Invalid skill library snapshot payload' },
    );
    expectIpcMapperError(() => mapSkillLibrarySnapshotIpc({ ...payload, catalogRevision: 0 }));
    expectIpcMapperError(
      () => mapSkillLibrarySnapshotIpc(withFirstSkill({ health: 'invalid', enabled: true })),
    );
    expectIpcMapperError(
      () => mapSkillLibrarySnapshotIpc(withFirstSkill({ health: 'ready', healthDetail: 'still set' })),
    );
  });

  it('rejects malformed enablement results', () => {
    const payload = createEnablementResultPayload();
    expectIpcMapperError(
      () => mapSkillLibraryEnablementResultIpc({ ...payload, action: 'toggle' }),
      { context: { context: 'skill library enablement result', field: 'action', value: 'toggle' } },
    );
    expectIpcMapperError(
      () => mapSkillLibraryEnablementResultIpc({ ...payload, catalogRevision: null }),
      { context: { context: 'skill library enablement result', field: 'catalogRevision' } },
    );
    expectIpcMapperError(
      () => mapSkillLibraryEnablementResultIpc({ ...payload, skill: null }),
      { context: { context: 'skill library enablement result skill', field: 'payload' } },
    );
    expectIpcMapperError(
      () => mapSkillLibraryEnablementResultIpc({
        ...payload,
        skill: { ...payload.skill, revision: 0 },
      }),
      { context: { context: 'skill library enablement result' } },
    );
  });
});

function createSnapshotPayload() {
  return {
    catalogRevision: 3,
    capabilities: { ...skillLibraryTauriCapabilities },
    skills: [
      {
        id: 'planning-compass',
        revision: 2,
        sortOrder: 1,
        name: 'Planning Compass',
        description: 'Guides scope framing before implementation starts.',
        version: '1.2.0',
        source: 'local',
        enablementPolicy: 'user-controlled',
        enabled: true,
        health: 'ready',
        healthDetail: null,
        tags: ['planning', 'scope'],
        installedAt: '2026-07-01T00:00:00.000Z',
        updatedAt: '2026-07-20T00:00:00.000Z',
        checkedAt: '2026-07-27T00:00:00.000Z',
      },
      {
        id: 'release-notes',
        revision: 1,
        sortOrder: 2,
        name: 'Release Notes',
        description: 'Summarises merged work into a release-ready changelog.',
        version: '0.9.2',
        source: 'local',
        enablementPolicy: 'user-controlled',
        enabled: false,
        health: 'needs-attention',
        healthDetail: 'A declared dependency is disabled.',
        tags: ['release'],
        installedAt: '2026-07-02T00:00:00.000Z',
        updatedAt: '2026-07-02T00:00:00.000Z',
        checkedAt: '2026-07-27T00:00:00.000Z',
      },
    ],
  };
}

function createEnablementResultPayload() {
  const payload = createSnapshotPayload();
  return {
    action: 'enable',
    catalogRevision: payload.catalogRevision,
    skill: { ...payload.skills[1], revision: 2, enabled: true, health: 'ready', healthDetail: null },
  };
}

function withFirstSkill(overrides: Record<string, unknown>) {
  const payload = createSnapshotPayload();
  return {
    ...payload,
    skills: [{ ...payload.skills[0], ...overrides }, payload.skills[1]],
  };
}
