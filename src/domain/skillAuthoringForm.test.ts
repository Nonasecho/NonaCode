import { describe, expect, it } from 'vitest';
import {
  createEmptySkillAuthoringFormDraft,
  skillLibraryCreateDraftFromForm,
} from './skillAuthoringForm';

describe('skillAuthoringForm', () => {
  it('creates a stable empty form draft and converts comma-delimited tags', () => {
    const draft = createEmptySkillAuthoringFormDraft();
    expect(draft).toMatchObject({
      id: '',
      version: '1.0.0',
      tagsText: '',
    });
    expect(draft.markdown).toContain('# Skill name');

    const input = skillLibraryCreateDraftFromForm({
      ...draft,
      id: 'review-guide',
      name: 'Review Guide',
      description: 'Reviews current evidence against project contracts.',
      tagsText: ' review, evidence, ,',
      markdown: '# Review Guide\n\nReview current evidence and report actionable findings.',
    });
    expect(input).toEqual({
      id: 'review-guide',
      name: 'Review Guide',
      description: 'Reviews current evidence against project contracts.',
      version: '1.0.0',
      tags: ['review', 'evidence'],
      markdown: '# Review Guide\n\nReview current evidence and report actionable findings.',
    });
    input.tags.push('changed');
    expect(draft.tagsText).toBe('');
  });
});
