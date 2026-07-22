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
import type {
  SkillLibraryCreateInput,
  SkillLibraryCreateResult,
  SkillLibraryDeleteInput,
  SkillLibraryDeleteResult,
  SkillLibraryPackageInput,
  SkillLibraryValidationInput,
  SkillLibraryValidationResult,
  SkillPackageArtifact,
  SkillValidationReport,
} from '../domain/skillAuthoring';
import {
  SKILL_LIBRARY_MAX_SKILLS,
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
  skillLibraryItemValidationError,
  skillLibraryPreviewInputValidationError,
  skillLibraryPreviewValidationError,
  skillLibrarySnapshotValidationError,
} from '../domain/skillLibrary';
import {
  cloneSkillLibraryCreateInput,
  cloneSkillLibraryCreateResult,
  cloneSkillLibraryDeleteInput,
  cloneSkillLibraryDeleteResult,
  cloneSkillLibraryPackageInput,
  cloneSkillLibraryValidationInput,
  cloneSkillLibraryValidationResult,
  cloneSkillPackageArtifact,
  cloneSkillValidationReport,
  createSkillPackageArtifact,
  deriveSkillValidationReport,
  healthForValidationStatus,
  skillLibraryCreateInputValidationError,
  skillLibraryCreateResultValidationError,
  skillLibraryDeleteInputValidationError,
  skillLibraryDeleteResultValidationError,
  skillLibraryPackageInputValidationError,
  skillLibraryValidationInputValidationError,
  skillLibraryValidationResultValidationError,
} from '../domain/skillAuthoring';
import { AppError } from '../shared/types';
import {
  createSkillLibraryFixture,
  type SkillLibraryFixture,
  type SkillLibraryImportCandidate,
} from './fixtures/skillLibraryFixtures';

type SkillLibraryFixtureFactory = () => SkillLibraryFixture;

export interface SkillLibraryStoreCapture {
  snapshot: SkillLibrarySnapshot;
  catalogRevision: number;
  generation: number;
}

export interface SkillLibraryCreateTransaction extends SkillLibraryCreateInput {
  operationId: string;
  generation: number;
}

export interface SkillLibraryValidationTransaction extends SkillLibraryValidationInput {
  operationId: string;
  generation: number;
}

export interface SkillLibraryPackageTransaction extends SkillLibraryPackageInput {
  operationId: string;
  generation: number;
  capture: SkillLibraryStoreCapture;
}

export interface SkillLibraryDeleteTransaction extends SkillLibraryDeleteInput {
  operationId: string;
  generation: number;
}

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

export interface SkillLibraryRegistryCandidate {
  name: string;
  description: string;
  version: string;
  tags: string[];
  markdown: string | null;
}

export type SkillLibraryRegistryMutationAction = 'install' | 'update' | 'replace';

export interface SkillLibraryRegistryMutationRequest {
  action: SkillLibraryRegistryMutationAction;
  expectedCatalogRevision: number;
  skillId: string | null;
  expectedSkillRevision: number | null;
  generatedSkillId: string | null;
  candidate: SkillLibraryRegistryCandidate;
}

export interface SkillLibraryRegistryTransaction extends SkillLibraryRegistryMutationRequest {
  operationId: string;
  generation: number;
}

export interface SkillLibraryRegistryMutationResult {
  action: SkillLibraryRegistryMutationAction;
  catalogRevision: number;
  skill: SkillLibraryItem;
  preview: SkillLibraryPreview;
}

export function createSkillLibraryRegistryMutationRequest(
  action: SkillLibraryRegistryMutationAction,
  expectedCatalogRevision: number,
  skillId: string | null,
  expectedSkillRevision: number | null,
  generatedSkillId: string | null,
  candidate: SkillLibraryRegistryCandidate,
): SkillLibraryRegistryMutationRequest {
  return {
    action,
    expectedCatalogRevision,
    skillId,
    expectedSkillRevision,
    generatedSkillId,
    candidate: cloneRegistryCandidate(candidate),
  };
}

export class MockSkillLibraryStore {
  private snapshot: SkillLibrarySnapshot;
  private previews = new Map<string, SkillLibraryPreview>();
  private candidates: SkillLibraryImportCandidate[] = [];
  private generation = 0;
  private readonly activeEnablement = new Map<string, SkillLibraryEnablementTransaction>();
  private activeImport: SkillLibraryImportTransaction | null = null;
  private readonly activeRegistryTargets = new Map<string, SkillLibraryRegistryTransaction>();
  private activeRegistryInstall: SkillLibraryRegistryTransaction | null = null;
  private activeCreate: SkillLibraryCreateTransaction | null = null;
  private readonly activeValidations = new Map<string, SkillLibraryValidationTransaction>();
  private activeDelete: SkillLibraryDeleteTransaction | null = null;
  private readonly validationReports = new Map<string, SkillValidationReport>();
  private readonly packageArtifacts = new Map<string, SkillPackageArtifact>();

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

  captureVersionedSnapshot(): SkillLibraryStoreCapture {
    return {
      snapshot: this.read(),
      catalogRevision: this.snapshot.catalogRevision,
      generation: this.generation,
    };
  }

  assertVersionedSnapshotCurrent(capture: SkillLibraryStoreCapture): void {
    if (
      capture.generation !== this.generation
      || capture.catalogRevision !== this.snapshot.catalogRevision
      || capture.snapshot.catalogRevision !== capture.catalogRevision
    ) {
      throw new AppError('VALIDATION_ERROR', 'Skill library catalog changed during the operation');
    }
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

  readValidationReport(skillId: string): SkillValidationReport | null {
    const report = this.validationReports.get(skillId);
    return report ? cloneSkillValidationReport(report) : null;
  }

  readPackageArtifact(skillId: string): SkillPackageArtifact | null {
    const artifact = this.packageArtifacts.get(skillId);
    return artifact ? cloneSkillPackageArtifact(artifact) : null;
  }

  beginEnablement(
    input: SkillLibraryEnablementInput,
    operationId: string,
  ): SkillLibraryEnablementTransaction {
    const error = skillLibraryEnablementInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.assertOperationId(operationId);
    if (this.hasTargetOperation(input.skillId)) {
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
    if (this.hasMembershipOperation()) {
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

  beginCreate(input: SkillLibraryCreateInput, operationId: string): SkillLibraryCreateTransaction {
    const error = skillLibraryCreateInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.assertOperationId(operationId);
    if (this.hasMembershipOperation()) {
      throw new AppError('VALIDATION_ERROR', 'Another Skill membership operation is already in progress');
    }
    if (this.snapshot.catalogRevision !== input.expectedCatalogRevision) {
      throw new AppError('VALIDATION_ERROR', 'Skill library catalog revision is stale');
    }
    if (this.snapshot.skills.length >= SKILL_LIBRARY_MAX_SKILLS) {
      throw new AppError('VALIDATION_ERROR', 'Skill library has reached its maximum size');
    }
    if (this.snapshot.skills.some((skill) => (
      skill.id === input.id
      || normalizeSkillLibraryQuery(skill.name) === normalizeSkillLibraryQuery(input.name)
    ))) {
      throw new AppError('VALIDATION_ERROR', 'The authored Skill already exists in the library');
    }
    const transaction: SkillLibraryCreateTransaction = {
      ...cloneSkillLibraryCreateInput(input),
      operationId,
      generation: this.generation,
    };
    this.activeCreate = cloneCreateTransaction(transaction);
    return cloneCreateTransaction(transaction);
  }

  completeCreate(
    transaction: SkillLibraryCreateTransaction,
    timestamp: string,
  ): SkillLibraryCreateResult {
    this.assertCurrentCreate(transaction);
    const next = cloneSkillLibrarySnapshot(this.snapshot);
    if (next.skills.some((skill) => (
      skill.id === transaction.id
      || normalizeSkillLibraryQuery(skill.name) === normalizeSkillLibraryQuery(transaction.name)
    ))) {
      throw new AppError('VALIDATION_ERROR', 'The authored Skill already exists in the library');
    }
    const skill: SkillLibraryItem = {
      id: transaction.id,
      revision: 1,
      sortOrder: (next.skills.at(-1)?.sortOrder ?? 0) + 10,
      name: transaction.name,
      description: transaction.description,
      version: transaction.version,
      source: 'local',
      enablementPolicy: 'user-controlled',
      enabled: false,
      health: 'ready',
      healthDetail: null,
      tags: [...transaction.tags],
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
      markdown: transaction.markdown,
    };
    const previewError = skillLibraryPreviewValidationError(preview);
    if (previewError) throw new AppError('VALIDATION_ERROR', previewError);
    const result: SkillLibraryCreateResult = {
      catalogRevision: next.catalogRevision,
      skill: cloneSkillLibraryItem(skill),
      preview: cloneSkillLibraryPreview(preview),
    };
    const resultError = skillLibraryCreateResultValidationError(result);
    if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
    this.snapshot = next;
    this.previews.set(skill.id, cloneSkillLibraryPreview(preview));
    this.validationReports.delete(skill.id);
    this.packageArtifacts.delete(skill.id);
    this.activeCreate = null;
    return cloneSkillLibraryCreateResult(result);
  }

  rollbackCreate(transaction: SkillLibraryCreateTransaction): void {
    if (transaction.generation !== this.generation) return;
    if (this.createMatches(transaction)) this.activeCreate = null;
  }

  beginValidation(
    input: SkillLibraryValidationInput,
    operationId: string,
  ): SkillLibraryValidationTransaction {
    const error = skillLibraryValidationInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.assertOperationId(operationId);
    if (this.hasTargetOperation(input.skillId)) {
      throw new AppError('VALIDATION_ERROR', 'Another operation for this Skill is already in progress');
    }
    const skill = this.snapshot.skills.find((candidate) => candidate.id === input.skillId);
    if (!skill) throw new AppError('NOT_FOUND', 'Skill validation target was not found');
    if (skill.revision !== input.expectedSkillRevision) {
      throw new AppError('VALIDATION_ERROR', 'Skill revision is stale');
    }
    const preview = this.previews.get(skill.id);
    if (!preview) throw new AppError('NOT_FOUND', 'Skill validation preview is unavailable');
    if (preview.skillRevision !== skill.revision) {
      throw new AppError('VALIDATION_ERROR', 'Skill validation preview is stale');
    }
    const transaction: SkillLibraryValidationTransaction = {
      ...cloneSkillLibraryValidationInput(input),
      operationId,
      generation: this.generation,
    };
    this.activeValidations.set(input.skillId, cloneValidationTransaction(transaction));
    return cloneValidationTransaction(transaction);
  }

  completeValidation(
    transaction: SkillLibraryValidationTransaction,
    timestamp: string,
  ): SkillLibraryValidationResult {
    this.assertCurrentValidation(transaction);
    const next = cloneSkillLibrarySnapshot(this.snapshot);
    const target = next.skills.find((skill) => skill.id === transaction.skillId);
    if (!target) throw new AppError('NOT_FOUND', 'Skill validation target was not found');
    const currentPreview = this.previews.get(target.id);
    if (!currentPreview) throw new AppError('NOT_FOUND', 'Skill validation preview is unavailable');
    if (currentPreview.skillRevision !== target.revision) {
      throw new AppError('VALIDATION_ERROR', 'Skill validation preview is stale');
    }
    const projectedSkill: SkillLibraryItem = {
      ...target,
      revision: target.revision + 1,
      updatedAt: timestamp,
      checkedAt: timestamp,
    };
    const projectedPreview: SkillLibraryPreview = {
      ...currentPreview,
      skillRevision: projectedSkill.revision,
    };
    const report = deriveSkillValidationReport(projectedSkill, projectedPreview, timestamp);
    if (target.enablementPolicy === 'always-on' && report.status !== 'valid') {
      throw new AppError('VALIDATION_ERROR', 'Always-on Skill validation must remain valid');
    }
    projectedSkill.health = healthForValidationStatus(report.status);
    projectedSkill.healthDetail = report.status === 'valid'
      ? null
      : report.diagnostics[0]?.message ?? 'Skill validation requires attention';
    if (report.status === 'invalid' && projectedSkill.enablementPolicy === 'user-controlled') {
      projectedSkill.enabled = false;
    }
    const itemError = skillLibraryItemValidationError(projectedSkill);
    if (itemError) throw new AppError('VALIDATION_ERROR', itemError);
    next.skills = next.skills.map((skill) => skill.id === projectedSkill.id ? projectedSkill : skill);
    const result: SkillLibraryValidationResult = {
      catalogRevision: next.catalogRevision,
      skill: cloneSkillLibraryItem(projectedSkill),
      preview: cloneSkillLibraryPreview(projectedPreview),
      report: cloneSkillValidationReport(report),
    };
    const resultError = skillLibraryValidationResultValidationError(result);
    if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
    this.assertValidSnapshot(next);
    this.snapshot = next;
    this.previews.set(projectedSkill.id, cloneSkillLibraryPreview(projectedPreview));
    this.validationReports.set(projectedSkill.id, cloneSkillValidationReport(report));
    this.packageArtifacts.delete(projectedSkill.id);
    this.activeValidations.delete(projectedSkill.id);
    return cloneSkillLibraryValidationResult(result);
  }

  rollbackValidation(transaction: SkillLibraryValidationTransaction): void {
    if (transaction.generation !== this.generation) return;
    if (this.validationMatches(transaction)) this.activeValidations.delete(transaction.skillId);
  }

  beginPackage(
    input: SkillLibraryPackageInput,
    operationId: string,
  ): SkillLibraryPackageTransaction {
    const error = skillLibraryPackageInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.assertOperationId(operationId);
    const capture = this.captureVersionedSnapshot();
    const skill = capture.snapshot.skills.find((candidate) => candidate.id === input.skillId);
    if (!skill) throw new AppError('NOT_FOUND', 'Skill package target was not found');
    if (skill.revision !== input.expectedSkillRevision) {
      throw new AppError('VALIDATION_ERROR', 'Skill package revision is stale');
    }
    const preview = this.previews.get(skill.id);
    if (!preview) throw new AppError('NOT_FOUND', 'Skill package preview is unavailable');
    if (preview.skillRevision !== input.expectedPreviewRevision || preview.skillRevision !== skill.revision) {
      throw new AppError('VALIDATION_ERROR', 'Skill package preview is stale');
    }
    this.assertPackageEligible(skill, preview);
    return {
      ...cloneSkillLibraryPackageInput(input),
      operationId,
      generation: this.generation,
      capture: cloneStoreCapture(capture),
    };
  }

  completePackage(
    transaction: SkillLibraryPackageTransaction,
    artifactId: string,
    createdAt: string,
  ): SkillPackageArtifact {
    this.assertGeneration(transaction.generation);
    this.assertVersionedSnapshotCurrent(transaction.capture);
    const skill = this.snapshot.skills.find((candidate) => candidate.id === transaction.skillId);
    if (!skill) throw new AppError('NOT_FOUND', 'Skill package target was not found');
    if (skill.revision !== transaction.expectedSkillRevision) {
      throw new AppError('VALIDATION_ERROR', 'Skill package revision is stale');
    }
    const preview = this.previews.get(skill.id);
    if (!preview || preview.skillRevision !== transaction.expectedPreviewRevision) {
      throw new AppError('VALIDATION_ERROR', 'Skill package preview is stale');
    }
    this.assertPackageEligible(skill, preview);
    const artifact = createSkillPackageArtifact(skill, preview, artifactId, createdAt);
    this.packageArtifacts.set(skill.id, cloneSkillPackageArtifact(artifact));
    return cloneSkillPackageArtifact(artifact);
  }

  rollbackPackage(_transaction: SkillLibraryPackageTransaction): void {
    // Packaging has no canonical mutation or lock to roll back.
  }

  beginDelete(input: SkillLibraryDeleteInput, operationId: string): SkillLibraryDeleteTransaction {
    const error = skillLibraryDeleteInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.assertOperationId(operationId);
    if (this.hasMembershipOperation()) {
      throw new AppError('VALIDATION_ERROR', 'Another Skill membership operation is already in progress');
    }
    if (this.hasTargetOperation(input.skillId)) {
      throw new AppError('VALIDATION_ERROR', 'Another operation for this Skill is already in progress');
    }
    if (this.snapshot.catalogRevision !== input.expectedCatalogRevision) {
      throw new AppError('VALIDATION_ERROR', 'Skill library catalog revision is stale');
    }
    const skill = this.snapshot.skills.find((candidate) => candidate.id === input.skillId);
    if (!skill) throw new AppError('NOT_FOUND', 'Skill delete target was not found');
    if (skill.revision !== input.expectedSkillRevision) {
      throw new AppError('VALIDATION_ERROR', 'Skill revision is stale');
    }
    if (skill.enablementPolicy === 'always-on' || skill.source === 'builtin') {
      throw new AppError('VALIDATION_ERROR', 'Protected Skill cannot be deleted');
    }
    if (!this.previews.has(skill.id)) throw new AppError('NOT_FOUND', 'Skill delete preview is unavailable');
    const transaction: SkillLibraryDeleteTransaction = {
      ...cloneSkillLibraryDeleteInput(input),
      operationId,
      generation: this.generation,
    };
    this.activeDelete = cloneDeleteTransaction(transaction);
    return cloneDeleteTransaction(transaction);
  }

  completeDelete(transaction: SkillLibraryDeleteTransaction): SkillLibraryDeleteResult {
    this.assertCurrentDelete(transaction);
    const next = cloneSkillLibrarySnapshot(this.snapshot);
    const skill = next.skills.find((candidate) => candidate.id === transaction.skillId);
    if (!skill) throw new AppError('NOT_FOUND', 'Skill delete target was not found');
    if (skill.enablementPolicy === 'always-on' || skill.source === 'builtin') {
      throw new AppError('VALIDATION_ERROR', 'Protected Skill cannot be deleted');
    }
    next.skills = next.skills.filter((candidate) => candidate.id !== skill.id);
    next.catalogRevision += 1;
    this.assertValidSnapshot(next);
    const result: SkillLibraryDeleteResult = {
      catalogRevision: next.catalogRevision,
      removedSkillId: skill.id,
      removedSkillRevision: skill.revision,
    };
    const resultError = skillLibraryDeleteResultValidationError(result);
    if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
    this.snapshot = next;
    this.previews.delete(skill.id);
    this.validationReports.delete(skill.id);
    this.packageArtifacts.delete(skill.id);
    this.activeDelete = null;
    return cloneSkillLibraryDeleteResult(result);
  }

  rollbackDelete(transaction: SkillLibraryDeleteTransaction): void {
    if (transaction.generation !== this.generation) return;
    if (this.deleteMatches(transaction)) this.activeDelete = null;
  }

  beginRegistryMutation(
    request: SkillLibraryRegistryMutationRequest,
    operationId: string,
  ): SkillLibraryRegistryTransaction {
    this.assertRegistryRequest(request);
    this.assertOperationId(operationId);
    if (this.snapshot.catalogRevision !== request.expectedCatalogRevision) {
      throw new AppError('VALIDATION_ERROR', 'Skill library catalog revision is stale');
    }
    const transaction: SkillLibraryRegistryTransaction = {
      ...request,
      candidate: cloneRegistryCandidate(request.candidate),
      operationId,
      generation: this.generation,
    };

    if (request.action === 'install') {
      if (this.hasMembershipOperation()) {
        throw new AppError('VALIDATION_ERROR', 'Another Skill membership operation is already in progress');
      }
      if (!request.generatedSkillId) {
        throw new AppError('VALIDATION_ERROR', 'ClawHub install requires a generated Skill ID');
      }
      this.assertOperationId(request.generatedSkillId);
      if (this.snapshot.skills.some((skill) => (
        skill.id === request.generatedSkillId
        || normalizeSkillLibraryQuery(skill.name) === normalizeSkillLibraryQuery(request.candidate.name)
      ))) {
        throw new AppError('VALIDATION_ERROR', 'The ClawHub Skill is already in the library');
      }
      this.activeRegistryInstall = cloneRegistryTransaction(transaction);
      return cloneRegistryTransaction(transaction);
    }

    const skillId = request.skillId as string;
    if (this.hasTargetOperation(skillId)) {
      throw new AppError('VALIDATION_ERROR', 'Another operation for this Skill is already in progress');
    }
    const skill = this.snapshot.skills.find((candidate) => candidate.id === skillId);
    if (!skill) throw new AppError('NOT_FOUND', 'ClawHub Skill target was not found');
    if (skill.revision !== request.expectedSkillRevision) {
      throw new AppError('VALIDATION_ERROR', 'Skill revision is stale');
    }
    if (skill.enablementPolicy === 'always-on' && request.action === 'replace') {
      throw new AppError('VALIDATION_ERROR', 'Always-on Skill cannot be replaced');
    }
    if (normalizeSkillLibraryQuery(skill.name) !== normalizeSkillLibraryQuery(request.candidate.name)) {
      throw new AppError('VALIDATION_ERROR', 'ClawHub candidate does not match the installed Skill name');
    }
    if (request.action === 'update' && skill.source !== 'clawhub') {
      throw new AppError('VALIDATION_ERROR', 'Only a ClawHub Skill can be updated from ClawHub');
    }
    if (request.action === 'replace' && skill.source === 'clawhub') {
      throw new AppError('VALIDATION_ERROR', 'Existing ClawHub Skill must use update instead of replacement');
    }
    this.activeRegistryTargets.set(skillId, cloneRegistryTransaction(transaction));
    return cloneRegistryTransaction(transaction);
  }

  completeRegistryMutation(
    transaction: SkillLibraryRegistryTransaction,
    timestamp: string,
  ): SkillLibraryRegistryMutationResult {
    this.assertCurrentRegistryTransaction(transaction);
    const next = cloneSkillLibrarySnapshot(this.snapshot);
    let skill: SkillLibraryItem;

    if (transaction.action === 'install') {
      skill = {
        id: transaction.generatedSkillId as string,
        revision: 1,
        sortOrder: (next.skills.at(-1)?.sortOrder ?? 0) + 10,
        name: transaction.candidate.name,
        description: transaction.candidate.description,
        version: transaction.candidate.version,
        source: 'clawhub',
        enablementPolicy: 'user-controlled',
        enabled: false,
        health: 'ready',
        healthDetail: null,
        tags: [...transaction.candidate.tags],
        installedAt: timestamp,
        updatedAt: timestamp,
        checkedAt: timestamp,
      };
      next.catalogRevision += 1;
      next.skills.push(skill);
    } else {
      const target = next.skills.find((candidate) => candidate.id === transaction.skillId);
      if (!target) throw new AppError('NOT_FOUND', 'ClawHub Skill target was not found');
      target.revision += 1;
      target.name = transaction.candidate.name;
      target.description = transaction.candidate.description;
      target.version = transaction.candidate.version;
      target.source = 'clawhub';
      target.health = 'ready';
      target.healthDetail = null;
      target.tags = [...transaction.candidate.tags];
      target.updatedAt = timestamp;
      target.checkedAt = timestamp;
      if (transaction.action === 'replace') {
        target.enablementPolicy = 'user-controlled';
        target.enabled = false;
        target.installedAt = timestamp;
      }
      skill = target;
    }

    this.assertValidSnapshot(next);
    const preview: SkillLibraryPreview = {
      skillId: skill.id,
      skillRevision: skill.revision,
      name: skill.name,
      description: skill.description,
      version: skill.version,
      markdown: transaction.candidate.markdown,
    };
    const previewError = skillLibraryPreviewValidationError(preview);
    if (previewError) throw new AppError('VALIDATION_ERROR', previewError);
    const result: SkillLibraryRegistryMutationResult = {
      action: transaction.action,
      catalogRevision: next.catalogRevision,
      skill: cloneSkillLibraryItem(skill),
      preview: cloneSkillLibraryPreview(preview),
    };

    this.snapshot = next;
    this.previews.set(skill.id, cloneSkillLibraryPreview(preview));
    if (transaction.action === 'install') this.activeRegistryInstall = null;
    else this.activeRegistryTargets.delete(skill.id);
    return cloneRegistryResult(result);
  }

  rollbackRegistryMutation(transaction: SkillLibraryRegistryTransaction): void {
    if (transaction.generation !== this.generation) return;
    if (transaction.action === 'install') {
      if (this.registryTransactionMatches(this.activeRegistryInstall, transaction)) {
        this.activeRegistryInstall = null;
      }
      return;
    }
    const current = transaction.skillId
      ? this.activeRegistryTargets.get(transaction.skillId)
      : null;
    if (this.registryTransactionMatches(current, transaction) && transaction.skillId) {
      this.activeRegistryTargets.delete(transaction.skillId);
    }
  }

  reset(): void {
    this.generation += 1;
    this.activeEnablement.clear();
    this.activeImport = null;
    this.activeRegistryTargets.clear();
    this.activeRegistryInstall = null;
    this.activeCreate = null;
    this.activeValidations.clear();
    this.activeDelete = null;
    this.validationReports.clear();
    this.packageArtifacts.clear();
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

  private assertCurrentCreate(transaction: SkillLibraryCreateTransaction): void {
    this.assertGeneration(transaction.generation);
    if (!this.createMatches(transaction)) {
      throw new AppError('VALIDATION_ERROR', 'Skill create transaction is stale');
    }
    if (this.snapshot.catalogRevision !== transaction.expectedCatalogRevision) {
      throw new AppError('VALIDATION_ERROR', 'Skill library changed during authoring');
    }
  }

  private assertCurrentValidation(transaction: SkillLibraryValidationTransaction): void {
    this.assertGeneration(transaction.generation);
    if (!this.validationMatches(transaction)) {
      throw new AppError('VALIDATION_ERROR', 'Skill validation transaction is stale');
    }
    const skill = this.snapshot.skills.find((candidate) => candidate.id === transaction.skillId);
    if (!skill || skill.revision !== transaction.expectedSkillRevision) {
      throw new AppError('VALIDATION_ERROR', 'Skill changed during validation');
    }
  }

  private assertCurrentDelete(transaction: SkillLibraryDeleteTransaction): void {
    this.assertGeneration(transaction.generation);
    if (!this.deleteMatches(transaction)) {
      throw new AppError('VALIDATION_ERROR', 'Skill delete transaction is stale');
    }
    if (this.snapshot.catalogRevision !== transaction.expectedCatalogRevision) {
      throw new AppError('VALIDATION_ERROR', 'Skill library changed during deletion');
    }
    const skill = this.snapshot.skills.find((candidate) => candidate.id === transaction.skillId);
    if (!skill || skill.revision !== transaction.expectedSkillRevision) {
      throw new AppError('VALIDATION_ERROR', 'Skill changed during deletion');
    }
    if (!this.previews.has(skill.id)) {
      throw new AppError('NOT_FOUND', 'Skill delete preview is unavailable');
    }
  }

  private assertCurrentRegistryTransaction(transaction: SkillLibraryRegistryTransaction): void {
    this.assertGeneration(transaction.generation);
    const current = transaction.action === 'install'
      ? this.activeRegistryInstall
      : transaction.skillId
        ? this.activeRegistryTargets.get(transaction.skillId)
        : null;
    if (!this.registryTransactionMatches(current, transaction)) {
      throw new AppError('VALIDATION_ERROR', 'ClawHub Skill transaction is stale');
    }
    if (transaction.action === 'install') {
      if (this.snapshot.catalogRevision !== transaction.expectedCatalogRevision) {
        throw new AppError('VALIDATION_ERROR', 'Skill library changed during ClawHub install');
      }
      if (this.snapshot.skills.some((skill) => (
        skill.id === transaction.generatedSkillId
        || normalizeSkillLibraryQuery(skill.name) === normalizeSkillLibraryQuery(transaction.candidate.name)
      ))) {
        throw new AppError('VALIDATION_ERROR', 'The ClawHub Skill is already in the library');
      }
      return;
    }
    const skill = this.snapshot.skills.find((candidate) => candidate.id === transaction.skillId);
    if (!skill || skill.revision !== transaction.expectedSkillRevision) {
      throw new AppError('VALIDATION_ERROR', 'Skill changed during ClawHub mutation');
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

  private createMatches(transaction: SkillLibraryCreateTransaction): boolean {
    return Boolean(this.activeCreate)
      && this.activeCreate?.operationId === transaction.operationId
      && this.activeCreate.generation === transaction.generation
      && this.activeCreate.expectedCatalogRevision === transaction.expectedCatalogRevision
      && this.activeCreate.id === transaction.id
      && this.activeCreate.name === transaction.name
      && this.activeCreate.description === transaction.description
      && this.activeCreate.version === transaction.version
      && this.activeCreate.markdown === transaction.markdown
      && this.activeCreate.tags.length === transaction.tags.length
      && this.activeCreate.tags.every((tag, index) => tag === transaction.tags[index]);
  }

  private validationMatches(transaction: SkillLibraryValidationTransaction): boolean {
    const current = this.activeValidations.get(transaction.skillId);
    return current?.operationId === transaction.operationId
      && current.generation === transaction.generation
      && current.action === transaction.action
      && current.expectedSkillRevision === transaction.expectedSkillRevision;
  }

  private deleteMatches(transaction: SkillLibraryDeleteTransaction): boolean {
    return Boolean(this.activeDelete)
      && this.activeDelete?.operationId === transaction.operationId
      && this.activeDelete.generation === transaction.generation
      && this.activeDelete.action === transaction.action
      && this.activeDelete.skillId === transaction.skillId
      && this.activeDelete.expectedCatalogRevision === transaction.expectedCatalogRevision
      && this.activeDelete.expectedSkillRevision === transaction.expectedSkillRevision;
  }

  private hasMembershipOperation(): boolean {
    return Boolean(this.activeImport || this.activeRegistryInstall || this.activeCreate || this.activeDelete);
  }

  private hasTargetOperation(skillId: string): boolean {
    return this.activeEnablement.has(skillId)
      || this.activeRegistryTargets.has(skillId)
      || this.activeValidations.has(skillId)
      || this.activeDelete?.skillId === skillId;
  }

  private assertPackageEligible(skill: SkillLibraryItem, preview: SkillLibraryPreview): void {
    if (skill.enablementPolicy === 'always-on' || skill.source === 'builtin') {
      throw new AppError('VALIDATION_ERROR', 'Protected Skill cannot be packaged');
    }
    if (skill.health !== 'ready') {
      throw new AppError('VALIDATION_ERROR', 'Only a valid Skill can be packaged');
    }
    if (preview.markdown === null) {
      throw new AppError('NOT_FOUND', 'Skill package preview is unavailable');
    }
  }

  private registryTransactionMatches(
    current: SkillLibraryRegistryTransaction | null | undefined,
    transaction: SkillLibraryRegistryTransaction,
  ): boolean {
    return current?.operationId === transaction.operationId
      && current.generation === transaction.generation
      && current.action === transaction.action
      && current.expectedCatalogRevision === transaction.expectedCatalogRevision
      && current.skillId === transaction.skillId
      && current.expectedSkillRevision === transaction.expectedSkillRevision
      && current.generatedSkillId === transaction.generatedSkillId
      && skillLibraryRegistryCandidatesEqual(current.candidate, transaction.candidate);
  }

  private assertRegistryRequest(request: SkillLibraryRegistryMutationRequest): void {
    if (!['install', 'update', 'replace'].includes(request.action)) {
      throw new AppError('VALIDATION_ERROR', 'ClawHub Skill mutation action is invalid');
    }
    if (!Number.isInteger(request.expectedCatalogRevision) || request.expectedCatalogRevision <= 0) {
      throw new AppError('VALIDATION_ERROR', 'Expected Skill catalog revision must be positive');
    }
    const targetShapeValid = request.action === 'install'
      ? request.skillId === null
        && request.expectedSkillRevision === null
        && request.generatedSkillId !== null
      : request.skillId !== null
        && request.expectedSkillRevision !== null
        && Number.isInteger(request.expectedSkillRevision)
        && request.expectedSkillRevision > 0
        && request.generatedSkillId === null;
    if (!targetShapeValid) {
      throw new AppError('VALIDATION_ERROR', 'ClawHub Skill mutation target is invalid');
    }
    if (request.skillId) this.assertOperationId(request.skillId);
    this.assertRegistryCandidate(request.candidate);
  }

  private assertRegistryCandidate(candidate: SkillLibraryRegistryCandidate): void {
    const sample: SkillLibraryItem = {
      id: 'clawhub-candidate',
      revision: 1,
      sortOrder: 1,
      name: candidate.name,
      description: candidate.description,
      version: candidate.version,
      source: 'clawhub',
      enablementPolicy: 'user-controlled',
      enabled: false,
      health: 'ready',
      healthDetail: null,
      tags: [...candidate.tags],
      installedAt: '2026-07-18T00:00:00.000Z',
      updatedAt: '2026-07-18T00:00:00.000Z',
      checkedAt: '2026-07-18T00:00:00.000Z',
    };
    const itemError = skillLibraryItemValidationError(sample);
    if (itemError) throw new AppError('VALIDATION_ERROR', itemError);
    const previewError = skillLibraryPreviewValidationError({
      skillId: sample.id,
      skillRevision: 1,
      name: sample.name,
      description: sample.description,
      version: sample.version,
      markdown: candidate.markdown,
    });
    if (previewError) throw new AppError('VALIDATION_ERROR', previewError);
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

function cloneRegistryCandidate(candidate: SkillLibraryRegistryCandidate): SkillLibraryRegistryCandidate {
  return { ...candidate, tags: [...candidate.tags] };
}

function cloneStoreCapture(capture: SkillLibraryStoreCapture): SkillLibraryStoreCapture {
  return {
    snapshot: cloneSkillLibrarySnapshot(capture.snapshot),
    catalogRevision: capture.catalogRevision,
    generation: capture.generation,
  };
}

function cloneCreateTransaction(
  transaction: SkillLibraryCreateTransaction,
): SkillLibraryCreateTransaction {
  return {
    ...cloneSkillLibraryCreateInput(transaction),
    operationId: transaction.operationId,
    generation: transaction.generation,
  };
}

function cloneValidationTransaction(
  transaction: SkillLibraryValidationTransaction,
): SkillLibraryValidationTransaction {
  return {
    ...cloneSkillLibraryValidationInput(transaction),
    operationId: transaction.operationId,
    generation: transaction.generation,
  };
}

function cloneDeleteTransaction(
  transaction: SkillLibraryDeleteTransaction,
): SkillLibraryDeleteTransaction {
  return {
    ...cloneSkillLibraryDeleteInput(transaction),
    operationId: transaction.operationId,
    generation: transaction.generation,
  };
}

function cloneRegistryTransaction(
  transaction: SkillLibraryRegistryTransaction,
): SkillLibraryRegistryTransaction {
  return { ...transaction, candidate: cloneRegistryCandidate(transaction.candidate) };
}

function cloneRegistryResult(
  result: SkillLibraryRegistryMutationResult,
): SkillLibraryRegistryMutationResult {
  return {
    action: result.action,
    catalogRevision: result.catalogRevision,
    skill: cloneSkillLibraryItem(result.skill),
    preview: cloneSkillLibraryPreview(result.preview),
  };
}

export function skillLibraryRegistryCandidatesEqual(
  left: SkillLibraryRegistryCandidate,
  right: SkillLibraryRegistryCandidate,
): boolean {
  return left.name === right.name
    && left.description === right.description
    && left.version === right.version
    && left.markdown === right.markdown
    && left.tags.length === right.tags.length
    && left.tags.every((tag, index) => tag === right.tags[index]);
}
