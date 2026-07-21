import type {
  SkillLibraryEnablementInput,
  SkillLibraryEnablementResult,
  SkillLibraryImportInput,
  SkillLibraryImportResult,
  SkillLibraryItem,
  SkillLibraryPreview,
  SkillLibraryPreviewInput,
  SkillLibrarySnapshot,
} from '../domain/skillLibrary';
import {
  cloneSkillLibraryEnablementResult,
  cloneSkillLibraryImportResult,
  cloneSkillLibraryItem,
  cloneSkillLibraryPreview,
  cloneSkillLibrarySnapshot,
  normalizeSkillLibraryQuery,
  skillLibraryEnablementInputValidationError,
  skillLibraryEnablementResultValidationError,
  skillLibraryImportInputValidationError,
  skillLibraryImportResultValidationError,
  skillLibraryPreviewInputValidationError,
  skillLibraryPreviewValidationError,
  skillLibrarySnapshotValidationError,
} from '../domain/skillLibrary';
import { AppError } from '../shared/types';
import {
  createSkillLibraryFixture,
  type SkillLibraryFixture,
  type SkillLibraryImportCandidate,
} from './fixtures/skillLibraryFixtures';

type SkillLibraryFixtureFactory = () => SkillLibraryFixture;

export interface SkillLibraryEnablementTransaction {
  operationId: string;
  generation: number;
  action: 'enable' | 'disable';
  skillId: string;
  expectedSkillRevision: number;
}

export interface SkillLibraryImportTransaction {
  operationId: string;
  generation: number;
  expectedCatalogRevision: number;
  candidateKey: string;
  generatedSkillId: string;
}

export class MockSkillLibraryStore {
  private snapshot: SkillLibrarySnapshot;
  private previews = new Map<string, SkillLibraryPreview>();
  private candidates: SkillLibraryImportCandidate[] = [];
  private generation = 0;
  private readonly activeEnablement = new Map<string, SkillLibraryEnablementTransaction>();
  private activeImport: SkillLibraryImportTransaction | null = null;

  constructor(private readonly fixtureFactory: SkillLibraryFixtureFactory = createSkillLibraryFixture) {
    const loaded = this.loadFixture();
    this.snapshot = loaded.snapshot;
    this.previews = loaded.previews;
    this.candidates = loaded.candidates;
  }

  getGeneration(): number {
    return this.generation;
  }

  assertGeneration(expected: number): void {
    if (expected !== this.generation) {
      throw new AppError('VALIDATION_ERROR', 'Skill library state changed during the operation');
    }
  }

  read(): SkillLibrarySnapshot {
    return cloneSkillLibrarySnapshot(this.snapshot);
  }

  readPreview(input: SkillLibraryPreviewInput): SkillLibraryPreview {
    const error = skillLibraryPreviewInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const skill = this.snapshot.skills.find((candidate) => candidate.id === input.skillId);
    if (!skill) throw new AppError('NOT_FOUND', 'Skill preview target was not found');
    if (skill.revision !== input.expectedSkillRevision) {
      throw new AppError('VALIDATION_ERROR', 'Skill preview revision is stale');
    }
    const preview = this.previews.get(skill.id);
    if (!preview) throw new AppError('NOT_FOUND', 'Skill preview is unavailable');
    if (preview.skillRevision !== skill.revision) {
      throw new AppError('VALIDATION_ERROR', 'Skill preview is stale');
    }
    return cloneSkillLibraryPreview(preview);
  }

  beginEnablement(
    input: SkillLibraryEnablementInput,
    operationId: string,
  ): SkillLibraryEnablementTransaction {
    const error = skillLibraryEnablementInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.assertOperationId(operationId);
    if (this.activeEnablement.has(input.skillId)) {
      throw new AppError('VALIDATION_ERROR', 'A Skill enablement operation is already in progress');
    }
    const skill = this.snapshot.skills.find((candidate) => candidate.id === input.skillId);
    if (!skill) throw new AppError('NOT_FOUND', 'Skill enablement target was not found');
    if (skill.revision !== input.expectedSkillRevision) {
      throw new AppError('VALIDATION_ERROR', 'Skill revision is stale');
    }
    if (skill.enablementPolicy === 'always-on') {
      throw new AppError('VALIDATION_ERROR', 'Always-on Skill enablement cannot be changed');
    }
    if (input.action === 'enable' && skill.health === 'invalid') {
      throw new AppError('VALIDATION_ERROR', 'Invalid Skill cannot be enabled');
    }
    if (skill.enabled === (input.action === 'enable')) {
      throw new AppError('VALIDATION_ERROR', 'Skill already has the requested enablement state');
    }
    const transaction: SkillLibraryEnablementTransaction = {
      operationId,
      generation: this.generation,
      action: input.action,
      skillId: input.skillId,
      expectedSkillRevision: input.expectedSkillRevision,
    };
    this.activeEnablement.set(input.skillId, { ...transaction });
    return { ...transaction };
  }

  completeEnablement(
    transaction: SkillLibraryEnablementTransaction,
    updatedAt: string,
  ): SkillLibraryEnablementResult {
    this.assertCurrentEnablement(transaction);
    const next = cloneSkillLibrarySnapshot(this.snapshot);
    const skill = next.skills.find((candidate) => candidate.id === transaction.skillId);
    if (!skill) throw new AppError('NOT_FOUND', 'Skill enablement target was not found');
    skill.enabled = transaction.action === 'enable';
    skill.revision += 1;
    skill.updatedAt = updatedAt;
    this.assertValidSnapshot(next);
    const result: SkillLibraryEnablementResult = {
      action: transaction.action,
      catalogRevision: next.catalogRevision,
      skill: cloneSkillLibraryItem(skill),
    };
    const resultError = skillLibraryEnablementResultValidationError(result);
    if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
    const preview = this.previews.get(skill.id);
    if (preview) this.previews.set(skill.id, { ...preview, skillRevision: skill.revision });
    this.snapshot = next;
    this.activeEnablement.delete(skill.id);
    return cloneSkillLibraryEnablementResult(result);
  }

  rollbackEnablement(transaction: SkillLibraryEnablementTransaction): void {
    if (transaction.generation !== this.generation) return;
    if (this.enablementMatches(transaction)) this.activeEnablement.delete(transaction.skillId);
  }

  beginImport(
    input: SkillLibraryImportInput,
    operationId: string,
    generatedSkillId: string,
  ): SkillLibraryImportTransaction {
    const error = skillLibraryImportInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.assertOperationId(operationId);
    this.assertOperationId(generatedSkillId);
    if (this.activeImport) {
      throw new AppError('VALIDATION_ERROR', 'Another Skill import is already in progress');
    }
    if (this.snapshot.catalogRevision !== input.expectedCatalogRevision) {
      throw new AppError('VALIDATION_ERROR', 'Skill library catalog revision is stale');
    }
    const candidate = this.selectCandidate(input.sourcePath);
    if (this.snapshot.skills.some((skill) => (
      normalizeSkillLibraryQuery(skill.name) === normalizeSkillLibraryQuery(candidate.name)
    ))) {
      throw new AppError('VALIDATION_ERROR', 'The selected Skill is already in the library');
    }
    const transaction: SkillLibraryImportTransaction = {
      operationId,
      generation: this.generation,
      expectedCatalogRevision: input.expectedCatalogRevision,
      candidateKey: candidate.key,
      generatedSkillId,
    };
    this.activeImport = { ...transaction };
    return { ...transaction };
  }

  completeImport(
    transaction: SkillLibraryImportTransaction,
    timestamp: string,
  ): SkillLibraryImportResult {
    this.assertCurrentImport(transaction);
    const candidate = this.candidates.find((item) => item.key === transaction.candidateKey);
    if (!candidate) throw new AppError('VALIDATION_ERROR', 'Skill import candidate is no longer available');
    const next = cloneSkillLibrarySnapshot(this.snapshot);
    if (next.skills.some((skill) => (
      skill.id === transaction.generatedSkillId
      || normalizeSkillLibraryQuery(skill.name) === normalizeSkillLibraryQuery(candidate.name)
    ))) {
      throw new AppError('VALIDATION_ERROR', 'The selected Skill is already in the library');
    }
    const skill: SkillLibraryItem = {
      id: transaction.generatedSkillId,
      revision: 1,
      sortOrder: (next.skills.at(-1)?.sortOrder ?? 0) + 10,
      name: candidate.name,
      description: candidate.description,
      version: candidate.version,
      source: 'imported',
      enablementPolicy: 'user-controlled',
      enabled: false,
      health: candidate.health,
      healthDetail: candidate.healthDetail,
      tags: [...candidate.tags],
      installedAt: timestamp,
      updatedAt: timestamp,
      checkedAt: timestamp,
    };
    next.catalogRevision += 1;
    next.skills.push(skill);
    this.assertValidSnapshot(next);
    const preview: SkillLibraryPreview = {
      skillId: skill.id,
      skillRevision: skill.revision,
      name: skill.name,
      description: skill.description,
      version: skill.version,
      markdown: candidate.markdown,
    };
    const previewError = skillLibraryPreviewValidationError(preview);
    if (previewError) throw new AppError('VALIDATION_ERROR', previewError);
    const result: SkillLibraryImportResult = {
      catalogRevision: next.catalogRevision,
      skill: cloneSkillLibraryItem(skill),
    };
    const resultError = skillLibraryImportResultValidationError(result);
    if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
    this.snapshot = next;
    this.previews.set(skill.id, cloneSkillLibraryPreview(preview));
    this.activeImport = null;
    return cloneSkillLibraryImportResult(result);
  }

  rollbackImport(transaction: SkillLibraryImportTransaction): void {
    if (transaction.generation !== this.generation) return;
    if (this.importMatches(transaction)) this.activeImport = null;
  }

  reset(): void {
    this.generation += 1;
    this.activeEnablement.clear();
    this.activeImport = null;
    const loaded = this.loadFixture();
    this.snapshot = loaded.snapshot;
    this.previews = loaded.previews;
    this.candidates = loaded.candidates;
  }

  private assertCurrentEnablement(transaction: SkillLibraryEnablementTransaction): void {
    this.assertGeneration(transaction.generation);
    if (!this.enablementMatches(transaction)) {
      throw new AppError('VALIDATION_ERROR', 'Skill enablement transaction is stale');
    }
    const skill = this.snapshot.skills.find((candidate) => candidate.id === transaction.skillId);
    if (!skill || skill.revision !== transaction.expectedSkillRevision) {
      throw new AppError('VALIDATION_ERROR', 'Skill changed during enablement');
    }
  }

  private assertCurrentImport(transaction: SkillLibraryImportTransaction): void {
    this.assertGeneration(transaction.generation);
    if (!this.importMatches(transaction)) {
      throw new AppError('VALIDATION_ERROR', 'Skill import transaction is stale');
    }
    if (this.snapshot.catalogRevision !== transaction.expectedCatalogRevision) {
      throw new AppError('VALIDATION_ERROR', 'Skill library changed during import');
    }
  }

  private enablementMatches(transaction: SkillLibraryEnablementTransaction): boolean {
    const current = this.activeEnablement.get(transaction.skillId);
    return current?.operationId === transaction.operationId
      && current.generation === transaction.generation
      && current.action === transaction.action
      && current.expectedSkillRevision === transaction.expectedSkillRevision;
  }

  private importMatches(transaction: SkillLibraryImportTransaction): boolean {
    return this.activeImport?.operationId === transaction.operationId
      && this.activeImport.generation === transaction.generation
      && this.activeImport.expectedCatalogRevision === transaction.expectedCatalogRevision
      && this.activeImport.candidateKey === transaction.candidateKey
      && this.activeImport.generatedSkillId === transaction.generatedSkillId;
  }

  private selectCandidate(sourcePath: string): SkillLibraryImportCandidate {
    if (this.candidates.length === 0) {
      throw new AppError('VALIDATION_ERROR', 'No deterministic Skill import candidate is available');
    }
    const leaf = sourcePath.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1)?.toLocaleLowerCase('en-US') ?? '';
    const candidate = this.candidates.find((item) => leaf.includes(item.key));
    if (!candidate) {
      throw new AppError('VALIDATION_ERROR', 'The selected directory is not a known Skill import candidate');
    }
    return candidate;
  }

  private loadFixture(): {
    snapshot: SkillLibrarySnapshot;
    previews: Map<string, SkillLibraryPreview>;
    candidates: SkillLibraryImportCandidate[];
  } {
    const loaded = this.fixtureFactory();
    const snapshotError = skillLibrarySnapshotValidationError(loaded.snapshot);
    if (snapshotError) throw new Error(snapshotError);
    const previews = new Map<string, SkillLibraryPreview>();
    for (const preview of loaded.previews) {
      const error = skillLibraryPreviewValidationError(preview);
      if (error) throw new Error(error);
      if (previews.has(preview.skillId)) throw new Error(`Duplicate Skill preview: ${preview.skillId}`);
      const skill = loaded.snapshot.skills.find((candidate) => candidate.id === preview.skillId);
      if (!skill
        || preview.skillRevision !== skill.revision
        || preview.name !== skill.name
        || preview.description !== skill.description
        || preview.version !== skill.version) {
        throw new Error(`Skill preview does not match its library item: ${preview.skillId}`);
      }
      previews.set(preview.skillId, cloneSkillLibraryPreview(preview));
    }
    if (previews.size !== loaded.snapshot.skills.length) {
      throw new Error('Every Skill library item requires a preview projection');
    }
    const candidateKeys = new Set<string>();
    for (const candidate of loaded.importCandidates) {
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(candidate.key) || candidateKeys.has(candidate.key)) {
        throw new Error('Skill import candidate key is invalid or duplicated');
      }
      candidateKeys.add(candidate.key);
    }
    return {
      snapshot: cloneSkillLibrarySnapshot(loaded.snapshot),
      previews,
      candidates: loaded.importCandidates.map((candidate) => ({ ...candidate, tags: [...candidate.tags] })),
    };
  }

  private assertOperationId(operationId: string): void {
    if (!/^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/.test(operationId)) {
      throw new AppError('VALIDATION_ERROR', 'Skill operation ID is invalid');
    }
  }

  private assertValidSnapshot(snapshot: SkillLibrarySnapshot): void {
    const error = skillLibrarySnapshotValidationError(snapshot);
    if (error) throw new AppError('VALIDATION_ERROR', error);
  }
}
