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
  skillLibraryItemValidationError,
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
    if (this.activeEnablement.has(input.skillId) || this.activeRegistryTargets.has(input.skillId)) {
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
    if (this.activeImport || this.activeRegistryInstall) {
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
      if (this.activeImport || this.activeRegistryInstall) {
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
    if (this.activeEnablement.has(skillId) || this.activeRegistryTargets.has(skillId)) {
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
