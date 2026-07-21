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
import {
  cloneSkillLibraryEnablementInput,
  cloneSkillLibraryImportInput,
  cloneSkillLibraryPreviewInput,
  skillLibraryCapabilities,
  skillLibraryEnablementInputValidationError,
  skillLibraryImportInputValidationError,
  skillLibraryPreviewInputValidationError,
} from '../domain/skillLibrary';
import { MockSkillLibraryStore } from '../mocks/MockSkillLibraryStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

export class MockSkillLibraryService implements SkillLibraryService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockSkillLibraryStore = new MockSkillLibraryStore(),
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
