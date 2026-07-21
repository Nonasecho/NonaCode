import { describe, expect, it } from 'vitest';
import {
  skillLibraryPreviewValidationError,
  skillLibrarySnapshotValidationError,
} from '../../domain/skillLibrary';
import { createSkillLibraryFixture } from './skillLibraryFixtures';

describe('Skill library fixtures', () => {
  it('returns valid, original, detached coverage data without local paths', () => {
    const first = createSkillLibraryFixture();
    const second = createSkillLibraryFixture();
    expect(skillLibrarySnapshotValidationError(first.snapshot)).toBeNull();
    first.previews.forEach((preview) => expect(skillLibraryPreviewValidationError(preview)).toBeNull());
    expect(new Set(first.snapshot.skills.map((skill) => skill.source))).toEqual(
      new Set(['builtin', 'local', 'imported', 'clawhub']),
    );
    expect(new Set(first.snapshot.skills.map((skill) => skill.health))).toEqual(
      new Set(['ready', 'needs-attention', 'invalid']),
    );
    expect(first.snapshot.skills.some((skill) => skill.enablementPolicy === 'always-on')).toBe(true);
    expect(first.snapshot.skills.some((skill) => !skill.enabled)).toBe(true);
    expect(first.previews.some((preview) => preview.markdown === null)).toBe(true);
    expect(first.previews.some((preview) => (preview.markdown?.length ?? 0) > 400)).toBe(true);
    expect(first.importCandidates).toHaveLength(2);
    expect(first).not.toBe(second);
    expect(first.snapshot.skills[0]).not.toBe(second.snapshot.skills[0]);
    first.snapshot.skills[0].name = 'Changed';
    first.previews[0].markdown = 'Changed';
    first.importCandidates[0].tags[0] = 'changed';
    expect(second.snapshot.skills[0].name).toBe('Planning Compass');
    expect(second.previews[0].markdown).toContain('# Planning Compass');
    expect(second.importCandidates[0].tags[0]).toBe('dependencies');
    expect(JSON.stringify(second)).not.toMatch(/[A-Z]:\\|\/Users\/|\/home\//);
  });
});

