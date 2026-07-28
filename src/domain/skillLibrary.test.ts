import { describe, expect, it } from 'vitest';
import { createSkillLibraryFixture } from '../mocks/fixtures/skillLibraryFixtures';
import {
  SKILL_LIBRARY_CAPABILITY_FIELDS,
  SKILL_LIBRARY_SUPPORTED_CAPABILITIES,
  cloneSkillLibrarySnapshot,
  createSkillLibraryEnablementInput,
  createSkillLibraryImportInput,
  createSkillLibraryPreviewInput,
  mergeSkillLibraryEnablementResult,
  mergeSkillLibraryImportResult,
  skillLibraryAdapterLabel,
  skillLibraryCapabilities,
  skillLibraryCapabilitiesMatch,
  skillLibraryEmptyDescription,
  skillLibraryEnablementLabel,
  skillLibraryHealthLabel,
  skillLibraryItemMatchesFilters,
  skillLibraryPersistenceLabel,
  skillLibraryPreviewValidationError,
  skillLibraryScopeDescription,
  skillLibrarySnapshotValidationError,
  skillLibrarySourceLabel,
  skillLibrarySurfaceCapabilities,
  skillLibraryTauriCapabilities,
  type SkillLibraryItem,
} from './skillLibrary';

describe('Skill library domain', () => {
  it('constructs bounded operation inputs and rejects malformed values', () => {
    expect(createSkillLibraryEnablementInput('enable', 'release-notes', 1)).toEqual({
      action: 'enable',
      skillId: 'release-notes',
      expectedSkillRevision: 1,
    });
    expect(createSkillLibraryPreviewInput('planning-compass', 1)).toEqual({
      skillId: 'planning-compass',
      expectedSkillRevision: 1,
    });
    expect(createSkillLibraryImportInput('C:/private/dependency-notes', 1)).toEqual({
      action: 'import',
      expectedCatalogRevision: 1,
      sourcePath: 'C:/private/dependency-notes',
    });
    expect(() => createSkillLibraryEnablementInput('enable', 'bad id', 1)).toThrow('Skill ID');
    expect(() => createSkillLibraryPreviewInput('planning-compass', 0)).toThrow('revision');
    expect(() => createSkillLibraryImportInput(' path ', 1)).toThrow('source');
  });

  it('validates complete ordered snapshots and preview bounds', () => {
    const fixture = createSkillLibraryFixture();
    expect(skillLibrarySnapshotValidationError(fixture.snapshot)).toBeNull();
    expect(skillLibrarySnapshotValidationError({
      ...fixture.snapshot,
      skills: [...fixture.snapshot.skills, { ...fixture.snapshot.skills[0], sortOrder: 100 }],
    })).toContain('Duplicate Skill ID');
    expect(skillLibrarySnapshotValidationError({
      ...fixture.snapshot,
      skills: fixture.snapshot.skills.map((skill, index) => index === 1
        ? { ...skill, sortOrder: fixture.snapshot.skills[0].sortOrder }
        : skill),
    })).toContain('order');
    expect(skillLibrarySnapshotValidationError({
      ...fixture.snapshot,
      skills: fixture.snapshot.skills.map((skill, index) => index === 0
        ? { ...skill, enabled: false }
        : skill),
    })).toContain('Always-on');
    expect(skillLibraryPreviewValidationError({
      ...fixture.previews[0],
      markdown: 'x'.repeat(24_001),
    })).toContain('Markdown');
  });

  it('filters only typed searchable fields and renders exhaustive labels', () => {
    const fixture = createSkillLibraryFixture();
    const release = fixture.snapshot.skills.find((skill) => skill.id === 'release-notes');
    if (!release) throw new Error('Expected release fixture');
    expect(skillLibraryItemMatchesFilters(release, 'SUMMARY', 'local', 'disabled', 'needs-attention')).toBe(true);
    expect(skillLibraryItemMatchesFilters(release, '0.9.2', 'all', 'all', 'all')).toBe(true);
    expect(skillLibraryItemMatchesFilters(release, 'planning', 'all', 'all', 'all')).toBe(false);
    expect(skillLibrarySourceLabel('builtin')).toBe('内置');
    expect(skillLibrarySourceLabel('local')).toBe('本地');
    expect(skillLibrarySourceLabel('imported')).toBe('已导入');
    expect(skillLibraryHealthLabel('ready')).toBe('可用');
    expect(skillLibraryHealthLabel('needs-attention')).toBe('需要关注');
    expect(skillLibraryHealthLabel('invalid')).toBe('无效');
    expect(skillLibraryEnablementLabel(fixture.snapshot.skills[0])).toBe('始终启用');
  });

  it('returns detached clones and atomically merges matching results', () => {
    const original = createSkillLibraryFixture().snapshot;
    const clone = cloneSkillLibrarySnapshot(original);
    expect(clone).toEqual(original);
    expect(clone).not.toBe(original);
    expect(clone.skills[0]).not.toBe(original.skills[0]);
    clone.skills[0].tags[0] = 'changed';
    expect(original.skills[0].tags[0]).toBe('planning');

    const release = original.skills.find((skill) => skill.id === 'release-notes');
    if (!release) throw new Error('Expected release fixture');
    const enabled = mergeSkillLibraryEnablementResult(original, {
      action: 'enable',
      catalogRevision: original.catalogRevision,
      skill: { ...release, tags: [...release.tags], enabled: true, revision: 2 },
    });
    expect(enabled.skills.find((skill) => skill.id === release.id)).toMatchObject({ enabled: true, revision: 2 });
    expect(original.skills.find((skill) => skill.id === release.id)).toMatchObject({ enabled: false, revision: 1 });
    expect(() => mergeSkillLibraryEnablementResult(original, {
      action: 'enable',
      catalogRevision: original.catalogRevision,
      skill: { ...release, tags: [...release.tags], name: 'Changed Metadata', enabled: true, revision: 2 },
    })).toThrow('immutable metadata');
    expect(() => mergeSkillLibraryEnablementResult(original, {
      action: 'enable',
      catalogRevision: original.catalogRevision,
      skill: { ...release, tags: [...release.tags], enabled: true, revision: 3 },
    })).toThrow('transition');

    const imported: SkillLibraryItem = {
      id: 'skill-42',
      revision: 1,
      sortOrder: 80,
      name: 'Dependency Notes',
      description: 'Collects dependency decisions and compatibility evidence for a focused implementation task.',
      version: '1.0.0',
      source: 'imported',
      enablementPolicy: 'user-controlled',
      enabled: false,
      health: 'ready',
      healthDetail: null,
      tags: ['dependencies', 'compatibility', 'evidence'],
      installedAt: '2026-07-18T00:00:00.000Z',
      updatedAt: '2026-07-18T00:00:00.000Z',
      checkedAt: '2026-07-18T00:00:00.000Z',
    };
    const afterImport = mergeSkillLibraryImportResult(original, {
      catalogRevision: 2,
      skill: imported,
    });
    expect(afterImport.catalogRevision).toBe(2);
    expect(afterImport.skills.at(-1)).toEqual(imported);
    expect(() => mergeSkillLibraryImportResult(original, { catalogRevision: 3, skill: imported }))
      .toThrow('revision');
  });

  it('accepts both supported capability combinations in one snapshot validator', () => {
    const fixture = createSkillLibraryFixture();
    expect(skillLibrarySnapshotValidationError(fixture.snapshot)).toBeNull();
    expect(skillLibrarySnapshotValidationError({
      ...fixture.snapshot,
      capabilities: { ...skillLibraryTauriCapabilities },
    })).toBeNull();
    expect(SKILL_LIBRARY_SUPPORTED_CAPABILITIES).toEqual([
      skillLibraryCapabilities,
      skillLibraryTauriCapabilities,
    ]);
    expect(skillLibraryCapabilitiesMatch({ ...skillLibraryCapabilities }))
      .toEqual(skillLibraryCapabilities);
    expect(skillLibraryCapabilitiesMatch({ ...skillLibraryTauriCapabilities }))
      .toEqual(skillLibraryTauriCapabilities);
  });

  it('rejects every single-field deviation from a supported capability combination', () => {
    const fixture = createSkillLibraryFixture();
    for (const field of SKILL_LIBRARY_CAPABILITY_FIELDS) {
      const mixed = { ...skillLibraryTauriCapabilities, [field]: skillLibraryCapabilities[field] };
      if (mixed[field] === skillLibraryTauriCapabilities[field]) continue;
      expect(skillLibraryCapabilitiesMatch(mixed)).toBeNull();
      expect(skillLibrarySnapshotValidationError({ ...fixture.snapshot, capabilities: mixed }))
        .toContain('capabilities');
    }
    const { scope: _scope, ...partial } = skillLibraryTauriCapabilities;
    expect(skillLibraryCapabilitiesMatch(partial)).toBeNull();
    expect(skillLibraryCapabilitiesMatch(null)).toBeNull();
    expect(skillLibraryCapabilitiesMatch([skillLibraryTauriCapabilities])).toBeNull();
  });

  it('projects capability-driven surfaces and labels per supported combination', () => {
    expect(skillLibrarySurfaceCapabilities(skillLibraryCapabilities)).toEqual({
      preview: true,
      import: true,
      authoring: true,
      validation: true,
      packaging: true,
      stageBinding: true,
      persistedEnablement: false,
    });
    expect(skillLibrarySurfaceCapabilities(skillLibraryTauriCapabilities)).toEqual({
      preview: false,
      import: false,
      authoring: false,
      validation: false,
      packaging: false,
      stageBinding: false,
      persistedEnablement: true,
    });
    expect(skillLibrarySurfaceCapabilities(null)).toEqual({
      preview: false,
      import: false,
      authoring: false,
      validation: false,
      packaging: false,
      stageBinding: false,
      persistedEnablement: false,
    });

    expect(skillLibraryAdapterLabel(skillLibraryCapabilities)).toBe('Mock');
    expect(skillLibraryAdapterLabel(skillLibraryTauriCapabilities)).not.toBe('Mock');
    expect(skillLibraryPersistenceLabel(skillLibraryCapabilities)).toBe('会话内');
    expect(skillLibraryPersistenceLabel(skillLibraryTauriCapabilities)).not.toBe('会话内');
    expect(skillLibraryScopeDescription(skillLibraryCapabilities))
      .not.toBe(skillLibraryScopeDescription(skillLibraryTauriCapabilities));
    expect(skillLibraryEmptyDescription(skillLibraryCapabilities)).toContain('Mock');
    expect(skillLibraryEmptyDescription(skillLibraryTauriCapabilities)).not.toContain('Mock');
  });
});
