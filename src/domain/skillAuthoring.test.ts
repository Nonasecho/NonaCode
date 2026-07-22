import { describe, expect, it } from 'vitest';
import { createSkillLibraryFixture } from '../mocks/fixtures/skillLibraryFixtures';
import {
  createSkillLibraryCreateInput,
  createSkillLibraryDeleteInput,
  createSkillLibraryPackageInput,
  createSkillLibraryValidationInput,
  createSkillPackageArtifact,
  deriveSkillValidationReport,
  mergeSkillLibraryCreateResult,
  mergeSkillLibraryDeleteResult,
  mergeSkillLibraryValidationResult,
  skillPackageArtifactValidationError,
  skillValidationReportValidationError,
} from './skillAuthoring';

describe('Skill authoring domain', () => {
  it('constructs and detaches bounded operation inputs', () => {
    const tags = ['review', 'evidence'];
    const create = createSkillLibraryCreateInput({
      expectedCatalogRevision: 1,
      id: 'review-guide',
      name: 'Review Guide',
      description: 'Reviews a focused change against current project contracts.',
      version: '1.0.0',
      tags,
      markdown: '# Review Guide\n\nReview current evidence and report only actionable findings.',
    });
    tags[0] = 'changed';
    expect(create.tags).toEqual(['review', 'evidence']);
    expect(createSkillLibraryValidationInput('review-guide', 1)).toMatchObject({ action: 'validate' });
    expect(createSkillLibraryPackageInput('review-guide', 1, 1)).toMatchObject({ action: 'package' });
    expect(createSkillLibraryDeleteInput('review-guide', 1, 1)).toMatchObject({ action: 'delete' });
    const { action: _action, ...createFields } = create;
    expect(() => createSkillLibraryCreateInput({ ...createFields, id: 'bad id' }))
      .toThrow('Skill ID');
    expect(() => createSkillLibraryCreateInput({ ...createFields, version: 'latest' }))
      .toThrow('semantic version');
  });

  it('validates report status and simulated package artifact invariants', () => {
    expect(skillValidationReportValidationError({
      skillId: 'review-guide',
      skillRevision: 2,
      status: 'warning',
      checkedAt: '2026-07-18T00:00:01.000Z',
      diagnostics: [{ severity: 'warning', code: 'fixture-warning', message: 'Optional reference is absent.' }],
    })).toBeNull();
    expect(skillValidationReportValidationError({
      skillId: 'review-guide',
      skillRevision: 2,
      status: 'invalid',
      checkedAt: '2026-07-18T00:00:01.000Z',
      diagnostics: [{ severity: 'warning', code: 'fixture-warning', message: 'Only a warning.' }],
    })).toContain('error diagnostic');
    expect(skillPackageArtifactValidationError({
      artifactId: 'skill-package-1',
      skillId: 'review-guide',
      skillRevision: 2,
      previewRevision: 2,
      name: 'review-guide-1.0.0.skill-package',
      format: 'mock-skill-package',
      entryCount: 1,
      byteCount: 128,
      checksum: 'mock:review-guide:2:128',
      createdAt: '2026-07-18T00:00:02.000Z',
    })).toBeNull();
  });

  it('derives active validation from Markdown rather than stored health', () => {
    const fixture = createSkillLibraryFixture();
    const warningSkill = fixture.snapshot.skills.find((skill) => skill.id === 'release-notes')!;
    const warningPreview = fixture.previews.find((preview) => preview.skillId === warningSkill.id)!;
    warningSkill.health = 'ready';
    warningSkill.healthDetail = null;
    const warning = deriveSkillValidationReport(warningSkill, warningPreview, '2026-07-18T00:00:01.000Z');
    expect(warning.status).toBe('warning');
    expect(warning.diagnostics[0]?.code).toBe('fixture-warning');

    const invalidSkill = fixture.snapshot.skills.find((skill) => skill.id === 'legacy-audit')!;
    const invalidPreview = fixture.previews.find((preview) => preview.skillId === invalidSkill.id)!;
    const invalid = deriveSkillValidationReport(invalidSkill, invalidPreview, '2026-07-18T00:00:01.000Z');
    expect(invalid.status).toBe('invalid');
    expect(invalid.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'missing-heading',
      'missing-instructions',
    ]);
  });

  it('builds a bounded deterministic in-memory package artifact', () => {
    const fixture = createSkillLibraryFixture();
    const skill = fixture.snapshot.skills.find((candidate) => candidate.id === 'workspace-map')!;
    const preview = fixture.previews.find((candidate) => candidate.skillId === skill.id)!;
    const artifact = createSkillPackageArtifact(
      skill,
      preview,
      'skill-package-1',
      '2026-07-18T00:00:02.000Z',
    );
    expect(artifact).toMatchObject({
      skillId: 'workspace-map',
      skillRevision: 1,
      previewRevision: 1,
      format: 'mock-skill-package',
      entryCount: 2,
    });
    expect(artifact.byteCount).toBeGreaterThan(preview.markdown!.length);
    expect(artifact.checksum).toContain('mock:workspace-map:1:1:');
  });

  it('merges create, validation, and delete results without mutating the prior snapshot', () => {
    const original = createSkillLibraryFixture().snapshot;
    const now = '2026-07-18T00:00:01.000Z';
    const skill = {
      id: 'review-guide',
      revision: 1,
      sortOrder: 80,
      name: 'Review Guide',
      description: 'Reviews a focused change against current project contracts.',
      version: '1.0.0',
      source: 'local' as const,
      enablementPolicy: 'user-controlled' as const,
      enabled: false,
      health: 'ready' as const,
      healthDetail: null,
      tags: ['review', 'evidence'],
      installedAt: now,
      updatedAt: now,
      checkedAt: now,
    };
    const preview = {
      skillId: skill.id,
      skillRevision: 1,
      name: skill.name,
      description: skill.description,
      version: skill.version,
      markdown: '# Review Guide\n\nReview current evidence and report only actionable findings.',
    };
    const created = mergeSkillLibraryCreateResult(original, {
      catalogRevision: 2,
      skill,
      preview,
    });
    expect(created.skills.at(-1)).toEqual(skill);
    expect(original.skills).toHaveLength(7);

    const validatedSkill = {
      ...skill,
      revision: 2,
      health: 'needs-attention' as const,
      healthDetail: 'Optional reference is absent.',
      updatedAt: '2026-07-18T00:00:02.000Z',
      checkedAt: '2026-07-18T00:00:02.000Z',
    };
    const validated = mergeSkillLibraryValidationResult(created, {
      catalogRevision: 2,
      skill: validatedSkill,
      preview: { ...preview, skillRevision: 2 },
      report: {
        skillId: skill.id,
        skillRevision: 2,
        status: 'warning',
        checkedAt: validatedSkill.checkedAt,
        diagnostics: [{ severity: 'warning', code: 'fixture-warning', message: 'Optional reference is absent.' }],
      },
    });
    expect(validated.skills.at(-1)).toMatchObject({ revision: 2, health: 'needs-attention' });

    const deleted = mergeSkillLibraryDeleteResult(validated, {
      catalogRevision: 3,
      removedSkillId: skill.id,
      removedSkillRevision: 2,
    });
    expect(deleted.skills.some((candidate) => candidate.id === skill.id)).toBe(false);
    expect(validated.skills.some((candidate) => candidate.id === skill.id)).toBe(true);
  });
});
