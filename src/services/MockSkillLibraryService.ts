import type { SkillLibraryService } from '../contracts/SkillLibraryService';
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
import {
  cloneSkillLibraryEnablementInput,
  cloneSkillLibraryImportInput,
  cloneSkillLibraryPreviewInput,
  skillLibraryCapabilities,
  skillLibraryEnablementInputValidationError,
  skillLibraryImportInputValidationError,
  skillLibraryPreviewInputValidationError,
} from '../domain/skillLibrary';
import {
  cloneSkillLibraryCreateInput,
  cloneSkillLibraryDeleteInput,
  cloneSkillLibraryPackageInput,
  cloneSkillLibraryValidationInput,
  skillLibraryCreateInputValidationError,
  skillLibraryDeleteInputValidationError,
  skillLibraryPackageInputValidationError,
  skillLibraryValidationInputValidationError,
} from '../domain/skillAuthoring';
import { MockSkillLibraryStore } from '../mocks/MockSkillLibraryStore';
import type { StageSkillBindingInspector } from '../mocks/MockStageWorkflowStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

export class MockSkillLibraryService implements SkillLibraryService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockSkillLibraryStore = new MockSkillLibraryStore(),
    private readonly bindingInspector: StageSkillBindingInspector | null = null,
  ) {}

  getCapabilities(): SkillLibraryCapabilities {
    return { ...skillLibraryCapabilities };
  }

  async load(): Promise<SkillLibrarySnapshot> {
    const generation = this.store.getGeneration();
    await this.prepare('skillLibrary.load', 45);
    this.store.assertGeneration(generation);
    return this.store.read();
  }

  async setEnablement(input: SkillLibraryEnablementInput): Promise<SkillLibraryEnablementResult> {
    const error = skillLibraryEnablementInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = cloneSkillLibraryEnablementInput(input);
    const operation = detached.action === 'enable' ? 'skillLibrary.enable' : 'skillLibrary.disable';
    this.runtime.logEvent(operation);
    const transaction = this.store.beginEnablement(
      detached,
      this.runtime.nextId('skill-enablement'),
    );
    try {
      this.runtime.maybeThrow(operation);
      await this.runtime.delay(70);
      this.store.assertGeneration(transaction.generation);
      return this.store.completeEnablement(transaction, this.runtime.isoNow());
    } catch (cause) {
      this.store.rollbackEnablement(transaction);
      throw cause;
    }
  }

  async loadPreview(input: SkillLibraryPreviewInput): Promise<SkillLibraryPreview> {
    const error = skillLibraryPreviewInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = cloneSkillLibraryPreviewInput(input);
    const generation = this.store.getGeneration();
    await this.prepare('skillLibrary.preview', 55);
    this.store.assertGeneration(generation);
    return this.store.readPreview(detached);
  }

  async importSkill(input: SkillLibraryImportInput): Promise<SkillLibraryImportResult> {
    const error = skillLibraryImportInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = cloneSkillLibraryImportInput(input);
    this.runtime.logEvent('skillLibrary.import');
    const transaction = this.store.beginImport(
      detached,
      this.runtime.nextId('skill-import'),
      this.runtime.nextId('skill'),
    );
    try {
      this.runtime.maybeThrow('skillLibrary.import');
      await this.runtime.delay(90);
      this.store.assertGeneration(transaction.generation);
      return this.store.completeImport(transaction, this.runtime.isoNow());
    } catch (cause) {
      this.store.rollbackImport(transaction);
      throw privateImportError(cause);
    }
  }

  async createSkill(input: SkillLibraryCreateInput): Promise<SkillLibraryCreateResult> {
    const error = skillLibraryCreateInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = cloneSkillLibraryCreateInput(input);
    this.runtime.logEvent('skillLibrary.create');
    const transaction = this.store.beginCreate(detached, this.runtime.nextId('skill-create'));
    try {
      this.runtime.maybeThrow('skillLibrary.create');
      await this.runtime.delay(90);
      this.store.assertGeneration(transaction.generation);
      return this.store.completeCreate(transaction, this.runtime.isoNow());
    } catch (cause) {
      this.store.rollbackCreate(transaction);
      throw cause;
    }
  }

  async validateSkill(input: SkillLibraryValidationInput): Promise<SkillLibraryValidationResult> {
    const error = skillLibraryValidationInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = cloneSkillLibraryValidationInput(input);
    this.runtime.logEvent('skillLibrary.validate');
    const transaction = this.store.beginValidation(detached, this.runtime.nextId('skill-validation'));
    try {
      this.runtime.maybeThrow('skillLibrary.validate');
      await this.runtime.delay(80);
      this.store.assertGeneration(transaction.generation);
      return this.store.completeValidation(transaction, this.runtime.isoNow());
    } catch (cause) {
      this.store.rollbackValidation(transaction);
      throw cause;
    }
  }

  async packageSkill(input: SkillLibraryPackageInput): Promise<SkillPackageArtifact> {
    const error = skillLibraryPackageInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = cloneSkillLibraryPackageInput(input);
    this.runtime.logEvent('skillLibrary.package');
    const transaction = this.store.beginPackage(detached, this.runtime.nextId('skill-package'));
    try {
      this.runtime.maybeThrow('skillLibrary.package');
      await this.runtime.delay(65);
      this.store.assertGeneration(transaction.generation);
      return this.store.completePackage(
        transaction,
        this.runtime.nextId('skill-artifact'),
        this.runtime.isoNow(),
      );
    } catch (cause) {
      this.store.rollbackPackage(transaction);
      throw cause;
    }
  }

  async deleteSkill(input: SkillLibraryDeleteInput): Promise<SkillLibraryDeleteResult> {
    const error = skillLibraryDeleteInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = cloneSkillLibraryDeleteInput(input);
    this.runtime.logEvent('skillLibrary.delete');
    const bindingCapture = this.bindingInspector?.captureSkillBindings(detached.skillId) ?? null;
    if (bindingCapture && bindingCapture.references.length > 0) {
      throw new AppError('VALIDATION_ERROR', formatBindingReferences(bindingCapture.references));
    }
    const transaction = this.store.beginDelete(detached, this.runtime.nextId('skill-delete'));
    try {
      this.runtime.maybeThrow('skillLibrary.delete');
      await this.runtime.delay(90);
      this.store.assertGeneration(transaction.generation);
      if (bindingCapture) this.bindingInspector?.assertSkillBindingCaptureCurrent(bindingCapture);
      return this.store.completeDelete(transaction);
    } catch (cause) {
      this.store.rollbackDelete(transaction);
      throw cause;
    }
  }

  reset(): void {
    this.store.reset();
  }

  private async prepare(operation: string, delayMs: number): Promise<void> {
    this.runtime.logEvent(operation);
    this.runtime.maybeThrow(operation);
    await this.runtime.delay(delayMs);
  }
}

function privateImportError(cause: unknown): AppError {
  const code = cause instanceof AppError ? cause.code : 'UNKNOWN_ERROR';
  return new AppError(code, 'Skill import did not complete');
}

function formatBindingReferences(
  references: Array<{ workspacePath: string; stageId: string; stageLabel: string }>,
): string {
  const records = references.map((reference) => (
    `${reference.workspacePath} / ${reference.stageId} (${reference.stageLabel})`
  ));
  return `Skill is bound to Stage records: ${records.join(', ')}`;
}
