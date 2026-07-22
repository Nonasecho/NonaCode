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
import type {
  SkillLibraryCreateInput,
  SkillLibraryCreateResult,
  SkillLibraryDeleteInput,
  SkillLibraryDeleteResult,
  SkillLibraryPackageInput,
  SkillLibraryValidationInput,
  SkillLibraryValidationResult,
  SkillPackageArtifact,
} from '../../domain/skillAuthoring';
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
import {
  cloneSkillLibraryCreateInput,
  cloneSkillLibraryCreateResult,
  cloneSkillLibraryDeleteInput,
  cloneSkillLibraryDeleteResult,
  cloneSkillLibraryPackageInput,
  cloneSkillLibraryValidationInput,
  cloneSkillLibraryValidationResult,
  cloneSkillPackageArtifact,
  skillLibraryCreateInputValidationError,
  skillLibraryCreateResultCorrespondenceError,
  skillLibraryDeleteInputValidationError,
  skillLibraryDeleteResultCorrespondenceError,
  skillLibraryPackageInputValidationError,
  skillPackageArtifactCorrespondenceError,
  skillLibraryValidationInputValidationError,
  skillLibraryValidationResultCorrespondenceError,
} from '../../domain/skillAuthoring';
import { AppError } from '../../shared/types';

export class SkillLibraryController {
  private loadEpoch = 0;
  private previewEpoch = 0;
  private membershipEpoch = 0;
  private createEpoch = 0;
  private deleteEpoch = 0;
  private readonly enablementEpochs = new Map<string, number>();
  private readonly validationEpochs = new Map<string, number>();
  private readonly packageEpochs = new Map<string, number>();

  constructor(private readonly service: SkillLibraryService) {}

  cancelReads(): void {
    this.loadEpoch += 1;
    this.previewEpoch += 1;
  }

  cancelAll(): void {
    this.cancelReads();
    this.membershipEpoch += 1;
    this.createEpoch += 1;
    this.deleteEpoch += 1;
    for (const [skillId, epoch] of this.enablementEpochs) {
      this.enablementEpochs.set(skillId, epoch + 1);
    }
    for (const [skillId, epoch] of this.validationEpochs) {
      this.validationEpochs.set(skillId, epoch + 1);
    }
    for (const [skillId, epoch] of this.packageEpochs) {
      this.packageEpochs.set(skillId, epoch + 1);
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

  async createSkill(input: SkillLibraryCreateInput): Promise<SkillLibraryCreateResult | null> {
    const error = skillLibraryCreateInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = cloneSkillLibraryCreateInput(input);
    const epoch = ++this.createEpoch;
    this.loadEpoch += 1;
    try {
      const result = await this.service.createSkill(detached);
      if (epoch !== this.createEpoch) return null;
      validateCreateResult(result, detached);
      return cloneSkillLibraryCreateResult(result);
    } catch (cause) {
      if (epoch !== this.createEpoch) return null;
      throw cause;
    }
  }

  async validateSkill(input: SkillLibraryValidationInput): Promise<SkillLibraryValidationResult | null> {
    const error = skillLibraryValidationInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = cloneSkillLibraryValidationInput(input);
    const epoch = this.nextEpoch(this.validationEpochs, input.skillId);
    this.loadEpoch += 1;
    try {
      const result = await this.service.validateSkill(detached);
      if (epoch !== this.validationEpochs.get(input.skillId)) return null;
      validateValidationResult(result, detached);
      return cloneSkillLibraryValidationResult(result);
    } catch (cause) {
      if (epoch !== this.validationEpochs.get(input.skillId)) return null;
      throw cause;
    }
  }

  async packageSkill(input: SkillLibraryPackageInput): Promise<SkillPackageArtifact | null> {
    const error = skillLibraryPackageInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = cloneSkillLibraryPackageInput(input);
    const epoch = this.nextEpoch(this.packageEpochs, input.skillId);
    try {
      const artifact = await this.service.packageSkill(detached);
      if (epoch !== this.packageEpochs.get(input.skillId)) return null;
      validatePackageArtifact(artifact, detached);
      return cloneSkillPackageArtifact(artifact);
    } catch (cause) {
      if (epoch !== this.packageEpochs.get(input.skillId)) return null;
      throw cause;
    }
  }

  async deleteSkill(input: SkillLibraryDeleteInput): Promise<SkillLibraryDeleteResult | null> {
    const error = skillLibraryDeleteInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = cloneSkillLibraryDeleteInput(input);
    const epoch = ++this.deleteEpoch;
    this.loadEpoch += 1;
    try {
      const result = await this.service.deleteSkill(detached);
      if (epoch !== this.deleteEpoch) return null;
      validateDeleteResult(result, detached);
      return cloneSkillLibraryDeleteResult(result);
    } catch (cause) {
      if (epoch !== this.deleteEpoch) return null;
      throw cause;
    }
  }

  private nextEnablementEpoch(skillId: string): number {
    return this.nextEpoch(this.enablementEpochs, skillId);
  }

  private nextEpoch(epochs: Map<string, number>, key: string): number {
    const next = (epochs.get(key) ?? 0) + 1;
    epochs.set(key, next);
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

function validateCreateResult(result: SkillLibraryCreateResult, input: SkillLibraryCreateInput): void {
  const error = skillLibraryCreateResultCorrespondenceError(input, result);
  if (error) throw new AppError('IPC_ERROR', error);
}

function validateValidationResult(
  result: SkillLibraryValidationResult,
  input: SkillLibraryValidationInput,
): void {
  const error = skillLibraryValidationResultCorrespondenceError(input, result);
  if (error) throw new AppError('IPC_ERROR', error);
}

function validatePackageArtifact(
  artifact: SkillPackageArtifact,
  input: SkillLibraryPackageInput,
): void {
  const error = skillPackageArtifactCorrespondenceError(input, artifact);
  if (error) throw new AppError('IPC_ERROR', error);
}

function validateDeleteResult(result: SkillLibraryDeleteResult, input: SkillLibraryDeleteInput): void {
  const error = skillLibraryDeleteResultCorrespondenceError(input, result);
  if (error) throw new AppError('IPC_ERROR', error);
}
