import type {
  ClawHubBrowseInput,
  ClawHubBrowseResult,
  ClawHubCatalogState,
  ClawHubConflictResolution,
  ClawHubDetail,
  ClawHubDetailContent,
  ClawHubDetailInput,
  ClawHubEntryProjection,
  ClawHubMutationInput,
  ClawHubMutationResult,
} from '../domain/clawHub';
import {
  clawHubBrowseInputValidationError,
  clawHubBrowseResultValidationError,
  clawHubCapabilities,
  clawHubCatalogStateValidationError,
  clawHubDetailInputValidationError,
  clawHubDetailValidationError,
  clawHubEntryMatchesQuery,
  clawHubMutationInputValidationError,
  clawHubMutationResultValidationError,
  cloneClawHubBrowseResult,
  cloneClawHubCatalogState,
  cloneClawHubDetail,
  cloneClawHubDetailContent,
  cloneClawHubEntryProjection,
  cloneClawHubMutationInput,
  cloneClawHubMutationResult,
  compareClawHubVersions,
  normalizeClawHubQuery,
  projectClawHubEntry,
  sortClawHubEntries,
} from '../domain/clawHub';
import { AppError } from '../shared/types';
import {
  MockSkillLibraryStore,
  skillLibraryRegistryCandidatesEqual,
  type SkillLibraryRegistryCandidate,
  type SkillLibraryRegistryMutationAction,
  type SkillLibraryRegistryMutationResult,
} from './MockSkillLibraryStore';
import {
  createClawHubFixture,
  type ClawHubFixture,
} from './fixtures/clawHubFixtures';

type ClawHubFixtureFactory = () => ClawHubFixture;

export interface ClawHubMutationTransaction {
  operationId: string;
  generation: number;
  input: ClawHubMutationInput;
  registryAction: SkillLibraryRegistryMutationAction | null;
  blockedResolution: ClawHubConflictResolution | null;
  candidate: SkillLibraryRegistryCandidate;
}

export class MockClawHubStore {
  private catalog: ClawHubCatalogState;
  private details = new Map<string, ClawHubDetailContent>();
  private generation = 0;
  private readonly activeMutations = new Map<string, ClawHubMutationTransaction>();

  constructor(
    private readonly skillLibrary: MockSkillLibraryStore,
    private readonly fixtureFactory: ClawHubFixtureFactory = createClawHubFixture,
  ) {
    const loaded = this.loadFixture();
    this.catalog = loaded.catalog;
    this.details = loaded.details;
  }

  getGeneration(): number {
    return this.generation;
  }

  assertGeneration(expected: number): void {
    if (expected !== this.generation) {
      throw new AppError('VALIDATION_ERROR', 'ClawHub state changed during the operation');
    }
  }

  readCatalog(): ClawHubCatalogState {
    return cloneClawHubCatalogState(this.catalog);
  }

  browse(input: ClawHubBrowseInput): ClawHubBrowseResult {
    const inputError = clawHubBrowseInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const library = this.skillLibrary.read();
    const normalizedQuery = normalizeClawHubQuery(input.query);
    const entries = sortClawHubEntries(
      this.catalog.entries
        .filter((entry) => clawHubEntryMatchesQuery(entry, normalizedQuery))
        .map((entry) => projectClawHubEntry(entry, library)),
      input.sort,
      normalizedQuery,
    );
    const result: ClawHubBrowseResult = {
      catalogRevision: this.catalog.revision,
      libraryCatalogRevision: library.catalogRevision,
      capabilities: { ...clawHubCapabilities },
      normalizedQuery,
      sort: input.sort,
      entries: entries.map(cloneClawHubEntryProjection),
      total: entries.length,
      hasMore: false,
      nextCursor: null,
    };
    const error = clawHubBrowseResultValidationError(result);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneClawHubBrowseResult(result);
  }

  loadDetail(input: ClawHubDetailInput): ClawHubDetail {
    const inputError = clawHubDetailInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    if (input.expectedCatalogRevision !== this.catalog.revision) {
      throw new AppError('VALIDATION_ERROR', 'ClawHub catalog revision is stale');
    }
    const entry = this.catalog.entries.find((candidate) => candidate.id === input.entryId);
    if (!entry) throw new AppError('NOT_FOUND', 'ClawHub entry was not found');
    const content = this.details.get(entry.id);
    if (!content) throw new AppError('NOT_FOUND', 'ClawHub detail is unavailable');
    const library = this.skillLibrary.read();
    const detail: ClawHubDetail = {
      catalogRevision: this.catalog.revision,
      libraryCatalogRevision: library.catalogRevision,
      entry: projectClawHubEntry(entry, library),
      description: content.description,
      markdown: content.markdown,
    };
    const error = clawHubDetailValidationError(detail);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneClawHubDetail(detail);
  }

  beginMutation(input: ClawHubMutationInput, operationId: string): ClawHubMutationTransaction {
    const inputError = clawHubMutationInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertOperationId(operationId);
    if (this.activeMutations.has(input.entryId)) {
      throw new AppError('VALIDATION_ERROR', 'Another operation for this ClawHub entry is already in progress');
    }
    if (input.expectedCatalogRevision !== this.catalog.revision) {
      throw new AppError('VALIDATION_ERROR', 'ClawHub catalog revision is stale');
    }
    const entry = this.catalog.entries.find((candidate) => candidate.id === input.entryId);
    if (!entry) throw new AppError('NOT_FOUND', 'ClawHub entry was not found');
    if (!entry.versions.includes(input.targetVersion)) {
      throw new AppError('NOT_FOUND', 'ClawHub target version is unavailable');
    }
    const content = this.details.get(entry.id);
    if (!content) throw new AppError('NOT_FOUND', 'ClawHub detail is unavailable');
    const library = this.skillLibrary.read();
    if (library.catalogRevision !== input.expectedLibraryCatalogRevision) {
      throw new AppError('VALIDATION_ERROR', 'Skill library catalog revision is stale');
    }
    const projection = projectClawHubEntry(entry, library);
    this.assertExpectedInstalledTarget(projection, input);
    const plan = this.resolveMutationPlan(projection, input);
    const transaction: ClawHubMutationTransaction = {
      operationId,
      generation: this.generation,
      input: cloneClawHubMutationInput(input),
      registryAction: plan.registryAction,
      blockedResolution: plan.blockedResolution,
      candidate: {
        name: entry.name,
        description: entry.summary,
        version: input.targetVersion,
        tags: [...entry.tags],
        markdown: content.markdown,
      },
    };
    this.activeMutations.set(input.entryId, cloneTransaction(transaction));
    return cloneTransaction(transaction);
  }

  assertMutationCurrent(transaction: ClawHubMutationTransaction): void {
    this.assertGeneration(transaction.generation);
    const current = this.activeMutations.get(transaction.input.entryId);
    if (!transactionsEqual(current, transaction)) {
      throw new AppError('VALIDATION_ERROR', 'ClawHub mutation transaction is stale');
    }
    if (this.catalog.revision !== transaction.input.expectedCatalogRevision) {
      throw new AppError('VALIDATION_ERROR', 'ClawHub catalog changed during mutation');
    }
    const entry = this.catalog.entries.find((candidate) => candidate.id === transaction.input.entryId);
    if (!entry) throw new AppError('NOT_FOUND', 'ClawHub entry was not found');
    const library = this.skillLibrary.read();
    if ((transaction.registryAction === 'install' || transaction.registryAction === null)
      && library.catalogRevision !== transaction.input.expectedLibraryCatalogRevision) {
      throw new AppError('VALIDATION_ERROR', 'Skill library changed during ClawHub mutation');
    }
    this.assertExpectedInstalledTarget(projectClawHubEntry(entry, library), transaction.input);
  }

  completeBlockedMutation(transaction: ClawHubMutationTransaction): ClawHubMutationResult {
    this.assertMutationCurrent(transaction);
    if (!transaction.blockedResolution || transaction.registryAction !== null) {
      throw new AppError('VALIDATION_ERROR', 'ClawHub mutation is not a blocked operation');
    }
    const entry = this.catalog.entries.find((candidate) => candidate.id === transaction.input.entryId);
    if (!entry) throw new AppError('NOT_FOUND', 'ClawHub entry was not found');
    const library = this.skillLibrary.read();
    const result: ClawHubMutationResult = {
      action: transaction.input.action,
      outcome: 'blocked',
      conflictPolicy: transaction.input.conflictPolicy,
      conflictResolution: transaction.blockedResolution,
      targetVersion: transaction.input.targetVersion,
      catalogRevision: this.catalog.revision,
      libraryCatalogRevision: library.catalogRevision,
      entry: projectClawHubEntry(entry, library),
      skill: null,
      preview: null,
    };
    this.assertValidMutationResult(result);
    this.activeMutations.delete(transaction.input.entryId);
    return cloneClawHubMutationResult(result);
  }

  completeMutation(
    transaction: ClawHubMutationTransaction,
    registryResult: SkillLibraryRegistryMutationResult,
  ): ClawHubMutationResult {
    this.assertGeneration(transaction.generation);
    const current = this.activeMutations.get(transaction.input.entryId);
    if (!transactionsEqual(current, transaction)
      || transaction.registryAction === null
      || registryResult.action !== transaction.registryAction) {
      throw new AppError('VALIDATION_ERROR', 'ClawHub mutation completion is stale');
    }
    const entry = this.catalog.entries.find((candidate) => candidate.id === transaction.input.entryId);
    if (!entry) throw new AppError('NOT_FOUND', 'ClawHub entry was not found');
    const library = this.skillLibrary.read();
    const projection = projectClawHubEntry(entry, library);
    if (registryResult.catalogRevision !== library.catalogRevision
      || registryResult.skill.id !== projection.installedSkillId
      || registryResult.skill.revision !== projection.installedSkillRevision
      || registryResult.skill.version !== transaction.input.targetVersion) {
      throw new AppError('VALIDATION_ERROR', 'ClawHub canonical Skill result is inconsistent');
    }
    const outcome = transaction.registryAction === 'install'
      ? 'installed'
      : transaction.registryAction === 'update'
        ? 'updated'
        : 'replaced';
    const conflictResolution: ClawHubConflictResolution = transaction.registryAction !== 'replace'
      ? 'none'
      : transaction.input.conflictPolicy === 'backup'
        ? 'backup-recorded'
        : 'overwrite-confirmed';
    const result: ClawHubMutationResult = {
      action: transaction.input.action,
      outcome,
      conflictPolicy: transaction.input.conflictPolicy,
      conflictResolution,
      targetVersion: transaction.input.targetVersion,
      catalogRevision: this.catalog.revision,
      libraryCatalogRevision: library.catalogRevision,
      entry: projection,
      skill: registryResult.skill,
      preview: registryResult.preview,
    };
    this.assertValidMutationResult(result);
    this.activeMutations.delete(transaction.input.entryId);
    return cloneClawHubMutationResult(result);
  }

  rollbackMutation(transaction: ClawHubMutationTransaction): void {
    if (transaction.generation !== this.generation) return;
    const current = this.activeMutations.get(transaction.input.entryId);
    if (transactionsEqual(current, transaction)) this.activeMutations.delete(transaction.input.entryId);
  }

  reset(): void {
    this.generation += 1;
    this.activeMutations.clear();
    const loaded = this.loadFixture();
    this.catalog = loaded.catalog;
    this.details = loaded.details;
  }

  private resolveMutationPlan(
    projection: ClawHubEntryProjection,
    input: ClawHubMutationInput,
  ): {
    registryAction: SkillLibraryRegistryMutationAction | null;
    blockedResolution: ClawHubConflictResolution | null;
  } {
    if (projection.installStatus === 'protected-conflict') {
      if (input.action !== 'install') {
        throw new AppError('VALIDATION_ERROR', 'Protected conflict must use the install conflict flow');
      }
      return { registryAction: null, blockedResolution: 'protected-blocked' };
    }
    if (projection.installStatus === 'conflict') {
      if (input.action !== 'install') {
        throw new AppError('VALIDATION_ERROR', 'ClawHub conflict must use the install conflict flow');
      }
      return input.conflictPolicy === 'fail'
        ? { registryAction: null, blockedResolution: 'conflict-blocked' }
        : { registryAction: 'replace', blockedResolution: null };
    }
    if (projection.installStatus === 'not-installed') {
      if (input.action !== 'install') {
        throw new AppError('VALIDATION_ERROR', 'Uninstalled ClawHub entry requires install');
      }
      return { registryAction: 'install', blockedResolution: null };
    }
    if (input.action !== 'update' || !projection.installedVersion) {
      throw new AppError('VALIDATION_ERROR', 'Installed ClawHub entry requires update');
    }
    if (compareClawHubVersions(input.targetVersion, projection.installedVersion) <= 0) {
      throw new AppError('VALIDATION_ERROR', 'ClawHub update target must be newer than the installed version');
    }
    return { registryAction: 'update', blockedResolution: null };
  }

  private assertExpectedInstalledTarget(
    projection: ClawHubEntryProjection,
    input: ClawHubMutationInput,
  ): void {
    if (projection.installedSkillId !== input.expectedInstalledSkillId
      || projection.installedSkillRevision !== input.expectedInstalledSkillRevision) {
      throw new AppError('VALIDATION_ERROR', 'Installed Skill target changed before the ClawHub operation');
    }
  }

  private loadFixture(): {
    catalog: ClawHubCatalogState;
    details: Map<string, ClawHubDetailContent>;
  } {
    const loaded = this.fixtureFactory();
    const catalogError = clawHubCatalogStateValidationError(loaded.catalog);
    if (catalogError) throw new Error(catalogError);
    const details = new Map<string, ClawHubDetailContent>();
    for (const detail of loaded.details) {
      if (details.has(detail.entryId)) throw new Error(`Duplicate ClawHub detail: ${detail.entryId}`);
      details.set(detail.entryId, cloneClawHubDetailContent(detail));
    }
    if (details.size !== loaded.catalog.entries.length
      || loaded.catalog.entries.some((entry) => !details.has(entry.id))) {
      throw new Error('Every ClawHub catalog entry requires detached detail content');
    }
    return { catalog: cloneClawHubCatalogState(loaded.catalog), details };
  }

  private assertOperationId(operationId: string): void {
    if (!/^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/.test(operationId)) {
      throw new AppError('VALIDATION_ERROR', 'ClawHub operation ID is invalid');
    }
  }

  private assertValidMutationResult(result: ClawHubMutationResult): void {
    const error = clawHubMutationResultValidationError(result);
    if (error) throw new AppError('VALIDATION_ERROR', error);
  }
}

function cloneTransaction(transaction: ClawHubMutationTransaction): ClawHubMutationTransaction {
  return {
    ...transaction,
    input: cloneClawHubMutationInput(transaction.input),
    candidate: { ...transaction.candidate, tags: [...transaction.candidate.tags] },
  };
}

function transactionsEqual(
  left: ClawHubMutationTransaction | null | undefined,
  right: ClawHubMutationTransaction,
): boolean {
  return left?.operationId === right.operationId
    && left.generation === right.generation
    && left.registryAction === right.registryAction
    && left.blockedResolution === right.blockedResolution
    && mutationInputsEqual(left.input, right.input)
    && skillLibraryRegistryCandidatesEqual(left.candidate, right.candidate);
}

function mutationInputsEqual(left: ClawHubMutationInput, right: ClawHubMutationInput): boolean {
  return left.action === right.action
    && left.entryId === right.entryId
    && left.targetVersion === right.targetVersion
    && left.conflictPolicy === right.conflictPolicy
    && left.expectedCatalogRevision === right.expectedCatalogRevision
    && left.expectedLibraryCatalogRevision === right.expectedLibraryCatalogRevision
    && left.expectedInstalledSkillId === right.expectedInstalledSkillId
    && left.expectedInstalledSkillRevision === right.expectedInstalledSkillRevision;
}
