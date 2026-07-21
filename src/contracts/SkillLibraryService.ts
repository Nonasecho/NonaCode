import type {
  SkillLibraryCapabilities,
  SkillLibraryEnablementInput,
  SkillLibraryEnablementResult,
  SkillLibraryImportInput,
  SkillLibraryImportResult,
  SkillLibraryPreview,
  SkillLibraryPreviewInput,
  SkillLibrarySnapshot,
} from '../domain/skillLibrary';

export interface SkillLibraryService {
  getCapabilities(): SkillLibraryCapabilities;
  load(): Promise<SkillLibrarySnapshot>;
  setEnablement(input: SkillLibraryEnablementInput): Promise<SkillLibraryEnablementResult>;
  loadPreview(input: SkillLibraryPreviewInput): Promise<SkillLibraryPreview>;
  importSkill(input: SkillLibraryImportInput): Promise<SkillLibraryImportResult>;
}
