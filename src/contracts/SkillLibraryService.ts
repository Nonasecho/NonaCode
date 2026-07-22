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
import type {
  SkillLibraryCreateInput,
  SkillLibraryCreateResult,
  SkillLibraryDeleteInput,
  SkillLibraryDeleteResult,
  SkillLibraryPackageInput,
  SkillLibraryValidationInput,
  SkillLibraryValidationResult,
  SkillPackageArtifact,
} from '../domain/skillAuthoring';

export interface SkillLibraryService {
  getCapabilities(): SkillLibraryCapabilities;
  load(): Promise<SkillLibrarySnapshot>;
  setEnablement(input: SkillLibraryEnablementInput): Promise<SkillLibraryEnablementResult>;
  loadPreview(input: SkillLibraryPreviewInput): Promise<SkillLibraryPreview>;
  importSkill(input: SkillLibraryImportInput): Promise<SkillLibraryImportResult>;
  createSkill(input: SkillLibraryCreateInput): Promise<SkillLibraryCreateResult>;
  validateSkill(input: SkillLibraryValidationInput): Promise<SkillLibraryValidationResult>;
  packageSkill(input: SkillLibraryPackageInput): Promise<SkillPackageArtifact>;
  deleteSkill(input: SkillLibraryDeleteInput): Promise<SkillLibraryDeleteResult>;
}
