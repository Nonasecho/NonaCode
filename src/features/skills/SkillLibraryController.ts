import type { SkillLibraryService } from '../../contracts/SkillLibraryService';
import type {
  SkillLibraryEnablementInput,
  SkillLibraryEnablementResult,
  SkillLibraryImportInput,
  SkillLibraryImportResult,
  SkillLibraryPreview,
  SkillLibraryPreviewInput,
  SkillLibrarySnapshot,
} from '../../domain/skillLibrary';
import {
  cloneSkillLibraryEnablementInput,
  cloneSkillLibraryEnablementResult,
  cloneSkillLibraryImportInput,
  cloneSkillLibraryImportResult,
  cloneSkillLibraryPreview,
  cloneSkillLibraryPreviewInput,
  cloneSkillLibrarySnapshot,
  skillLibraryEnablementInputValidationError,
  skillLibraryEnablementResultValidationError,
  skillLibraryImportInputValidationError,
  skillLibraryImportResultValidationError,
  skillLibraryPreviewInputValidationError,
  skillLibraryPreviewValidationError,
  skillLibrarySnapshotValidationError,
} from '../../domain/skillLibrary';
import { AppError } from '../../shared/types';

export class SkillLibraryController {
  private loadEpoch = 0;
  private previewEpoch = 0;
  private membershipEpoch = 0;
  private readonly enablementEpochs = new Map<string, number>();

  constructor(private readonly service: SkillLibraryService) {}

  cancelReads(): void {
    this.loadEpoch += 1;
    this.previewEpoch += 1;
  }

  cancelAll(): void {
    this.cancelReads();
    this.membershipEpoch += 1;
    for (const [skillId, epoch] of this.enablementEpochs) {
      this.enablementEpochs.set(skillId, epoch + 1);
    }
  }

  async load(): Promise<SkillLibrarySnapshot | null> {
    const epoch = ++this.loadEpoch;
    try {
      const snapshot = await this.service.load();
      if (epoch !== this.loadEpoch) return null;
      const error = skillLibrarySnapshotValidationError(snapshot);
      if (error) throw new AppError('IPC_ERROR', error);
      return cloneSkillLibrarySnapshot(snapshot);
    } catch (cause) {
      if (epoch !== this.loadEpoch) return null;
      throw cause;
    }
  }

  async setEnablement(
    input: SkillLibraryEnablementInput,
  ): Promise<SkillLibraryEnablementResult | null> {
    const error = skillLibraryEnablementInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = cloneSkillLibraryEnablementInput(input);
    const epoch = this.nextEnablementEpoch(input.skillId);
    this.loadEpoch += 1;
    try {
      const result = await this.service.setEnablement(detached);
      if (epoch !== this.enablementEpochs.get(input.skillId)) return null;
      validateEnablementResult(result, detached);
      return cloneSkillLibraryEnablementResult(result);
    } catch (cause) {
      if (epoch !== this.enablementEpochs.get(input.skillId)) return null;
      throw cause;
    }
  }

  async loadPreview(input: SkillLibraryPreviewInput): Promise<SkillLibraryPreview | null> {
    const error = skillLibraryPreviewInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = cloneSkillLibraryPreviewInput(input);
    const epoch = ++this.previewEpoch;
    try {
      const preview = await this.service.loadPreview(detached);
      if (epoch !== this.previewEpoch) return null;
      validatePreview(preview, detached);
      return cloneSkillLibraryPreview(preview);
    } catch (cause) {
      if (epoch !== this.previewEpoch) return null;
      throw cause;
    }
  }

  async importSkill(input: SkillLibraryImportInput): Promise<SkillLibraryImportResult | null> {
    const error = skillLibraryImportInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = cloneSkillLibraryImportInput(input);
    const epoch = ++this.membershipEpoch;
    this.loadEpoch += 1;
    try {
      const result = await this.service.importSkill(detached);
      if (epoch !== this.membershipEpoch) return null;
      validateImportResult(result, detached);
      return cloneSkillLibraryImportResult(result);
    } catch (cause) {
      if (epoch !== this.membershipEpoch) return null;
      throw cause;
    }
  }

  private nextEnablementEpoch(skillId: string): number {
    const next = (this.enablementEpochs.get(skillId) ?? 0) + 1;
    this.enablementEpochs.set(skillId, next);
    return next;
  }
}

function validateEnablementResult(
  result: SkillLibraryEnablementResult,
  input: SkillLibraryEnablementInput,
): void {
  const error = skillLibraryEnablementResultValidationError(result);
  if (error) throw new AppError('IPC_ERROR', error);
  if (result.action !== input.action
    || result.skill.id !== input.skillId
    || result.skill.revision !== input.expectedSkillRevision + 1
    || result.skill.enabled !== (input.action === 'enable')) {
    throw new AppError('IPC_ERROR', 'Skill enablement result does not match the current request');
  }
}

function validatePreview(preview: SkillLibraryPreview, input: SkillLibraryPreviewInput): void {
  const error = skillLibraryPreviewValidationError(preview);
  if (error) throw new AppError('IPC_ERROR', error);
  if (preview.skillId !== input.skillId || preview.skillRevision !== input.expectedSkillRevision) {
    throw new AppError('IPC_ERROR', 'Skill preview does not match the current request');
  }
}

function validateImportResult(result: SkillLibraryImportResult, input: SkillLibraryImportInput): void {
  const error = skillLibraryImportResultValidationError(result);
  if (error) throw new AppError('IPC_ERROR', error);
  if (result.catalogRevision !== input.expectedCatalogRevision + 1
    || result.skill.revision !== 1
    || result.skill.source !== 'imported'
    || result.skill.enabled) {
    throw new AppError('IPC_ERROR', 'Skill import result does not match the current request');
  }
}
