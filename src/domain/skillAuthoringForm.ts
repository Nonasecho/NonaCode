import type { SkillLibraryCreateInput } from './skillAuthoring';

export interface SkillAuthoringFormDraft {
  id: string;
  name: string;
  description: string;
  version: string;
  tagsText: string;
  markdown: string;
}

export function createEmptySkillAuthoringFormDraft(): SkillAuthoringFormDraft {
  return {
    id: '',
    name: '',
    description: '',
    version: '1.0.0',
    tagsText: '',
    markdown: '# Skill name\n\nDescribe the bounded instructions for this Skill.',
  };
}

export function skillLibraryCreateDraftFromForm(
  draft: SkillAuthoringFormDraft,
): Omit<SkillLibraryCreateInput, 'action' | 'expectedCatalogRevision'> {
  return {
    id: draft.id,
    name: draft.name,
    description: draft.description,
    version: draft.version,
    tags: draft.tagsText.split(',').map((tag) => tag.trim()).filter(Boolean),
    markdown: draft.markdown,
  };
}
