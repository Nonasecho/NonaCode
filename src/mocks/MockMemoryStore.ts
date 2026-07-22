import type {
  MemoryAcceptInput,
  MemoryAcceptResult,
  MemoryBrowseInput,
  MemoryBrowseItem,
  MemoryBrowsePage,
  MemoryCreateInput,
  MemoryCreateResult,
  MemoryDeleteInput,
  MemoryDeleteResult,
  MemoryDetail,
  MemoryMatchField,
  MemoryMutationResult,
  MemoryReadInput,
  MemoryRelation,
  MemoryRelationDraft,
  MemoryUpdateInput,
  MemoryUpdateResult,
} from '../domain/memory';
import {
  MEMORY_INITIAL_CATALOG_REVISION,
  MEMORY_MATCH_FIELDS,
  MEMORY_MAX_ENTRIES,
  cloneMemoryBrowsePage,
  cloneMemoryCreateInput,
  cloneMemoryDeleteInput,
  cloneMemoryDetail,
  cloneMemoryMutationResult,
  cloneMemorySummary,
  cloneMemoryUpdateInput,
  createMemoryMatch,
  memoryAcceptInputValidationError,
  memoryBrowseInputValidationError,
  memoryBrowsePageValidationError,
  memoryCreateInputValidationError,
  memoryCursorFromOffset,
  memoryCursorOffset,
  memoryDeleteInputValidationError,
  memoryDetailValidationError,
  memoryIsVisibleInWorkspace,
  memoryMatchesFilters,
  memoryMutationResultValidationError,
  memoryReadInputValidationError,
  memoryUpdateInputValidationError,
  resolveMemoryConfidence,
} from '../domain/memory';
import { AppError } from '../shared/types';
import { createMemoryFixtures } from './fixtures/memoryFixtures';

export type MemoryFixtureFactory = () => MemoryDetail[];

interface MemoryTransactionBase {
  kind: 'create' | 'update' | 'delete' | 'accept';
  operationId: string;
  generation: number;
}

export interface MemoryCreateTransaction extends MemoryTransactionBase {
  kind: 'create';
  input: MemoryCreateInput;
}

export interface MemoryUpdateTransaction extends MemoryTransactionBase {
  kind: 'update';
  input: MemoryUpdateInput;
  affectedRevisions: Array<{ memoryId: string; revision: number }>;
}

export interface MemoryDeleteTransaction extends MemoryTransactionBase {
  kind: 'delete';
  input: MemoryDeleteInput;
  affectedRevisions: Array<{ memoryId: string; revision: number }>;
}

export interface MemoryAcceptTransaction extends MemoryTransactionBase {
  kind: 'accept';
  input: MemoryAcceptInput;
}

export type MemoryStoreTransaction =
  | MemoryCreateTransaction
  | MemoryUpdateTransaction
  | MemoryDeleteTransaction
  | MemoryAcceptTransaction;

type MemoryMembershipTransaction = MemoryCreateTransaction | MemoryDeleteTransaction;
type MemoryTargetTransaction = MemoryUpdateTransaction | MemoryDeleteTransaction | MemoryAcceptTransaction;

interface RelationSourceIdentity {
  id: string | null;
  slug: string;
  scope: MemoryDetail['scope'];
  workspacePath: string | null;
}

export class MockMemoryStore {
  private memories: MemoryDetail[];
  private catalogRevision = MEMORY_INITIAL_CATALOG_REVISION;
  private generation = 0;
  private activeMembership: MemoryMembershipTransaction | null = null;
  private readonly activeTargets = new Map<string, MemoryTargetTransaction>();

  constructor(private readonly fixtureFactory: MemoryFixtureFactory = createMemoryFixtures) {
    this.memories = this.loadFixtures();
  }

  getGeneration(): number {
    return this.generation;
  }

  getCatalogRevision(): number {
    return this.catalogRevision;
  }

  assertGeneration(expected: number): void {
    if (expected !== this.generation) {
      throw new AppError('VALIDATION_ERROR', 'Memory state changed during the operation');
    }
  }

  readAll(): MemoryDetail[] {
    return this.memories.map(cloneMemoryDetail);
  }

  browse(input: MemoryBrowseInput): MemoryBrowsePage {
    const inputError = memoryBrowseInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const matches = this.memories
      .filter((memory) => memoryIsVisibleInWorkspace(memory, input.workspacePath))
      .filter((memory) => memoryMatchesFilters(memory, input.scopeFilter, input.typeFilter))
      .map((memory) => ({ memory, match: createMemoryMatch(memory, input.query) }))
      .filter((item) => !input.query || item.match !== null)
      .sort((left, right) => compareBrowseCandidates(left, right, Boolean(input.query)));
    const offset = memoryCursorOffset(input.cursor, this.catalogRevision);
    if (offset > matches.length) {
      throw new AppError('VALIDATION_ERROR', 'Memory cursor exceeds the filtered result count');
    }
    const pageItems = matches.slice(offset, offset + input.limit).map<MemoryBrowseItem>((item) => ({
      memory: cloneMemorySummary(item.memory),
      match: item.match ? { ...item.match } : null,
    }));
    const nextOffset = offset + pageItems.length;
    const page: MemoryBrowsePage = {
      catalogRevision: this.catalogRevision,
      workspacePath: input.workspacePath,
      normalizedQuery: input.query,
      scopeFilter: input.scopeFilter,
      typeFilter: input.typeFilter,
      items: pageItems,
      total: matches.length,
      nextCursor: memoryCursorFromOffset(nextOffset, matches.length, this.catalogRevision),
    };
    const pageError = memoryBrowsePageValidationError(page);
    if (pageError) throw new AppError('VALIDATION_ERROR', pageError);
    return cloneMemoryBrowsePage(page);
  }

  read(input: MemoryReadInput): MemoryDetail {
    const inputError = memoryReadInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    return cloneMemoryDetail(this.currentVisibleMemory(input.workspacePath, input.memoryId));
  }

  beginCreate(input: MemoryCreateInput, operationId: string): MemoryCreateTransaction {
    const error = memoryCreateInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.assertOperationId(operationId);
    this.assertMembershipAvailable();
    this.assertCatalogRevision(input.expectedCatalogRevision);
    if (this.memories.length >= MEMORY_MAX_ENTRIES) {
      throw new AppError('VALIDATION_ERROR', 'Memory catalog is full');
    }
    if (this.memories.some((memory) => memory.slug === input.draft.slug)) {
      throw new AppError('VALIDATION_ERROR', `Memory slug already exists: ${input.draft.slug}`);
    }
    this.materializeRelations(input.draft.relations, {
      id: null,
      slug: input.draft.slug,
      scope: input.draft.scope,
      workspacePath: input.draft.scope === 'project' ? input.workspacePath : null,
    }, null);
    const transaction: MemoryCreateTransaction = {
      kind: 'create',
      operationId,
      generation: this.generation,
      input: cloneMemoryCreateInput(input),
    };
    this.activeMembership = cloneTransaction(transaction) as MemoryCreateTransaction;
    return cloneTransaction(transaction) as MemoryCreateTransaction;
  }

  completeCreate(
    transaction: MemoryCreateTransaction,
    memoryId: string,
    timestamp: string,
  ): MemoryCreateResult {
    this.assertCurrentMembership(transaction);
    const input = transaction.input;
    this.assertCatalogRevision(input.expectedCatalogRevision);
    if (this.memories.length >= MEMORY_MAX_ENTRIES) {
      throw new AppError('VALIDATION_ERROR', 'Memory catalog is full');
    }
    if (this.memories.some((memory) => memory.id === memoryId)) {
      throw new AppError('VALIDATION_ERROR', `Memory ID already exists: ${memoryId}`);
    }
    if (this.memories.some((memory) => memory.slug === input.draft.slug)) {
      throw new AppError('VALIDATION_ERROR', `Memory slug already exists: ${input.draft.slug}`);
    }
    const committedAt = this.nextMutationTimestamp(timestamp);
    const confidence = resolveMemoryConfidence(input.draft.confidence, input.draft.sourceQuote);
    const relations = this.materializeRelations(input.draft.relations, {
      id: memoryId,
      slug: input.draft.slug,
      scope: input.draft.scope,
      workspacePath: input.draft.scope === 'project' ? input.workspacePath : null,
    }, null);
    const memory: MemoryDetail = {
      id: memoryId,
      revision: 1,
      slug: input.draft.slug,
      scope: input.draft.scope,
      workspacePath: input.draft.scope === 'project' ? input.workspacePath : null,
      type: input.draft.type,
      description: input.draft.description,
      confidence: confidence.confidence,
      confidenceAutoDowngraded: confidence.confidenceAutoDowngraded,
      reviewStatus: 'reviewed',
      sourceQuote: input.draft.sourceQuote,
      createdAt: committedAt,
      updatedAt: committedAt,
      relationCounts: relationCounts(relations),
      body: input.draft.body,
      reasoning: input.draft.reasoning,
      aliases: [...input.draft.aliases],
      relations,
    };
    const next = [...this.memories.map(cloneMemoryDetail), memory];
    this.assertValidState(next);
    this.memories = next;
    this.catalogRevision += 1;
    this.releaseTransaction(transaction);
    return this.validatedResult({
      action: 'create',
      catalogRevision: this.catalogRevision,
      memory,
    }) as MemoryCreateResult;
  }

  beginUpdate(input: MemoryUpdateInput, operationId: string): MemoryUpdateTransaction {
    const error = memoryUpdateInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.assertOperationId(operationId);
    const current = this.currentVisibleMemory(input.workspacePath, input.memoryId);
    this.assertMemoryRevision(current, input.expectedMemoryRevision);
    this.materializeRelations(input.draft.relations, current, current);
    const affected = [current];
    if (current.description !== input.draft.description) {
      affected.push(...this.inboundSources(current.id));
    }
    this.assertTargetsAvailable(affected.map((memory) => memory.id));
    const transaction: MemoryUpdateTransaction = {
      kind: 'update',
      operationId,
      generation: this.generation,
      input: cloneMemoryUpdateInput(input),
      affectedRevisions: affected.map((memory) => ({ memoryId: memory.id, revision: memory.revision })),
    };
    this.lockTargets(transaction, transaction.affectedRevisions.map((entry) => entry.memoryId));
    return cloneTransaction(transaction) as MemoryUpdateTransaction;
  }

  completeUpdate(transaction: MemoryUpdateTransaction, timestamp: string): MemoryUpdateResult {
    this.assertCurrentTargets(transaction, transaction.affectedRevisions.map((entry) => entry.memoryId));
    this.assertAffectedRevisions(transaction.affectedRevisions);
    const current = this.currentVisibleMemory(
      transaction.input.workspacePath,
      transaction.input.memoryId,
    );
    this.assertMemoryRevision(current, transaction.input.expectedMemoryRevision);
    const relations = this.materializeRelations(transaction.input.draft.relations, current, current);
    const committedAt = this.nextMutationTimestamp(timestamp);
    const confidence = resolveMemoryConfidence(
      transaction.input.draft.confidence,
      transaction.input.draft.sourceQuote,
    );
    const affectedSourceIds = new Set(
      transaction.affectedRevisions
        .map((entry) => entry.memoryId)
        .filter((memoryId) => memoryId !== current.id),
    );
    const next = this.memories.map((memory): MemoryDetail => {
      if (memory.id === current.id) {
        return {
          ...cloneMemoryDetail(memory),
          revision: memory.revision + 1,
          description: transaction.input.draft.description,
          confidence: confidence.confidence,
          confidenceAutoDowngraded: confidence.confidenceAutoDowngraded,
          sourceQuote: transaction.input.draft.sourceQuote,
          updatedAt: committedAt,
          relationCounts: relationCounts(relations),
          body: transaction.input.draft.body,
          reasoning: transaction.input.draft.reasoning,
          aliases: [...transaction.input.draft.aliases],
          relations,
        };
      }
      if (!affectedSourceIds.has(memory.id)) return cloneMemoryDetail(memory);
      return {
        ...cloneMemoryDetail(memory),
        revision: memory.revision + 1,
        updatedAt: committedAt,
        relations: memory.relations.map((relation) => relation.targetId === current.id
          ? { ...relation, targetDescription: transaction.input.draft.description }
          : { ...relation }),
      };
    });
    this.assertValidState(next);
    this.memories = next;
    this.releaseTransaction(transaction);
    const updated = this.memories.find((memory) => memory.id === current.id)!;
    return this.validatedResult({
      action: 'update',
      catalogRevision: this.catalogRevision,
      memory: updated,
    }) as MemoryUpdateResult;
  }

  beginDelete(input: MemoryDeleteInput, operationId: string): MemoryDeleteTransaction {
    const error = memoryDeleteInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.assertOperationId(operationId);
    this.assertMembershipAvailable();
    this.assertCatalogRevision(input.expectedCatalogRevision);
    const current = this.currentVisibleMemory(input.workspacePath, input.memoryId);
    this.assertMemoryRevision(current, input.expectedMemoryRevision);
    const affected = [current, ...this.inboundSources(current.id)];
    this.assertTargetsAvailable(affected.map((memory) => memory.id));
    const transaction: MemoryDeleteTransaction = {
      kind: 'delete',
      operationId,
      generation: this.generation,
      input: cloneMemoryDeleteInput(input),
      affectedRevisions: affected.map((memory) => ({ memoryId: memory.id, revision: memory.revision })),
    };
    const active = cloneTransaction(transaction) as MemoryDeleteTransaction;
    this.activeMembership = active;
    this.lockTargets(active, active.affectedRevisions.map((entry) => entry.memoryId));
    return cloneTransaction(transaction) as MemoryDeleteTransaction;
  }

  completeDelete(transaction: MemoryDeleteTransaction, timestamp: string): MemoryDeleteResult {
    this.assertCurrentMembership(transaction);
    this.assertCurrentTargets(transaction, transaction.affectedRevisions.map((entry) => entry.memoryId));
    this.assertCatalogRevision(transaction.input.expectedCatalogRevision);
    this.assertAffectedRevisions(transaction.affectedRevisions);
    const current = this.currentVisibleMemory(
      transaction.input.workspacePath,
      transaction.input.memoryId,
    );
    this.assertMemoryRevision(current, transaction.input.expectedMemoryRevision);
    const committedAt = this.nextMutationTimestamp(timestamp);
    const affectedSourceIds = new Set(
      transaction.affectedRevisions
        .map((entry) => entry.memoryId)
        .filter((memoryId) => memoryId !== current.id),
    );
    const next = this.memories
      .filter((memory) => memory.id !== current.id)
      .map((memory): MemoryDetail => {
        if (!affectedSourceIds.has(memory.id)) return cloneMemoryDetail(memory);
        return {
          ...cloneMemoryDetail(memory),
          revision: memory.revision + 1,
          updatedAt: committedAt,
          relations: memory.relations.map((relation) => relation.targetId === current.id
            ? { ...relation, targetId: null, availability: 'missing' }
            : { ...relation }),
        };
      });
    this.assertValidState(next);
    this.memories = next;
    this.catalogRevision += 1;
    this.releaseTransaction(transaction);
    return this.validatedResult({
      action: 'delete',
      catalogRevision: this.catalogRevision,
      deletedMemoryId: current.id,
    }) as MemoryDeleteResult;
  }

  beginAccept(input: MemoryAcceptInput, operationId: string): MemoryAcceptTransaction {
    const error = memoryAcceptInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.assertOperationId(operationId);
    const current = this.currentVisibleMemory(input.workspacePath, input.memoryId);
    this.assertMemoryRevision(current, input.expectedMemoryRevision);
    if (current.type === 'daily' || current.reviewStatus !== 'unreviewed') {
      throw new AppError('VALIDATION_ERROR', 'Only unreviewed ordinary Memory can be accepted');
    }
    this.assertTargetsAvailable([current.id]);
    const transaction: MemoryAcceptTransaction = {
      kind: 'accept',
      operationId,
      generation: this.generation,
      input: { ...input },
    };
    this.lockTargets(transaction, [current.id]);
    return cloneTransaction(transaction) as MemoryAcceptTransaction;
  }

  completeAccept(transaction: MemoryAcceptTransaction, timestamp: string): MemoryAcceptResult {
    this.assertCurrentTargets(transaction, [transaction.input.memoryId]);
    const current = this.currentVisibleMemory(
      transaction.input.workspacePath,
      transaction.input.memoryId,
    );
    this.assertMemoryRevision(current, transaction.input.expectedMemoryRevision);
    if (current.type === 'daily' || current.reviewStatus !== 'unreviewed') {
      throw new AppError('VALIDATION_ERROR', 'Only unreviewed ordinary Memory can be accepted');
    }
    const committedAt = this.nextMutationTimestamp(timestamp);
    const accepted: MemoryDetail = {
      ...cloneMemoryDetail(current),
      revision: current.revision + 1,
      reviewStatus: 'reviewed',
      updatedAt: committedAt,
    };
    const next = this.memories.map((memory) => memory.id === current.id
      ? accepted
      : cloneMemoryDetail(memory));
    this.assertValidState(next);
    this.memories = next;
    this.releaseTransaction(transaction);
    return this.validatedResult({
      action: 'accept',
      catalogRevision: this.catalogRevision,
      memory: accepted,
    }) as MemoryAcceptResult;
  }

  rollback(transaction: MemoryStoreTransaction): void {
    if (transaction.generation !== this.generation) return;
    this.releaseTransaction(transaction);
  }

  reset(): void {
    this.generation += 1;
    this.catalogRevision = MEMORY_INITIAL_CATALOG_REVISION;
    this.activeMembership = null;
    this.activeTargets.clear();
    this.memories = this.loadFixtures();
  }

  private loadFixtures(): MemoryDetail[] {
    const fixtures = this.fixtureFactory();
    const error = memoryStateValidationError(fixtures);
    if (error) throw new Error(error);
    return fixtures.map(cloneMemoryDetail);
  }

  private assertValidState(memories: MemoryDetail[]): void {
    const error = memoryStateValidationError(memories);
    if (error) throw new AppError('VALIDATION_ERROR', error);
  }

  private currentVisibleMemory(workspacePath: string, memoryId: string): MemoryDetail {
    const memory = this.memories.find((candidate) => (
      candidate.id === memoryId && memoryIsVisibleInWorkspace(candidate, workspacePath)
    ));
    if (!memory) throw new AppError('NOT_FOUND', 'Memory entry was not found in the active workspace');
    return memory;
  }

  private inboundSources(targetId: string): MemoryDetail[] {
    return this.memories.filter((memory) => memory.id !== targetId && memory.relations.some((relation) => (
      relation.availability === 'available' && relation.targetId === targetId
    )));
  }

  private materializeRelations(
    drafts: MemoryRelationDraft[],
    source: RelationSourceIdentity,
    existing: MemoryDetail | null,
  ): MemoryRelation[] {
    return drafts.map((draft) => {
      if (draft.targetSlug === source.slug) {
        throw new AppError('VALIDATION_ERROR', 'Memory cannot relate to itself');
      }
      const target = this.memories.find((memory) => memory.slug === draft.targetSlug);
      if (target) {
        if (target.id === source.id) {
          throw new AppError('VALIDATION_ERROR', 'Memory cannot relate to itself');
        }
        if (target.scope === 'project'
          && (source.scope === 'global' || source.workspacePath !== target.workspacePath)) {
          throw new AppError('VALIDATION_ERROR', 'Memory relation crosses workspace visibility');
        }
        return {
          kind: draft.kind,
          targetId: target.id,
          targetSlug: target.slug,
          targetDescription: target.description,
          availability: 'available',
        };
      }
      const missing = existing?.relations.find((relation) => (
        relation.kind === draft.kind
        && relation.targetSlug === draft.targetSlug
        && relation.availability === 'missing'
      ));
      if (missing) return { ...missing };
      throw new AppError('NOT_FOUND', `Memory relation target is unavailable: ${draft.targetSlug}`);
    });
  }

  private assertMembershipAvailable(): void {
    if (this.activeMembership) {
      throw new AppError('VALIDATION_ERROR', 'Another Memory membership operation is active');
    }
  }

  private assertTargetsAvailable(memoryIds: string[]): void {
    const duplicate = memoryIds.find((memoryId) => this.activeTargets.has(memoryId));
    if (duplicate) {
      throw new AppError('VALIDATION_ERROR', `Another Memory target operation is active: ${duplicate}`);
    }
  }

  private lockTargets(transaction: MemoryTargetTransaction, memoryIds: string[]): void {
    const active = cloneTransaction(transaction) as MemoryTargetTransaction;
    memoryIds.forEach((memoryId) => this.activeTargets.set(memoryId, active));
  }

  private assertCurrentMembership(transaction: MemoryMembershipTransaction): void {
    if (!this.activeMembership || !transactionsMatch(this.activeMembership, transaction)) {
      throw new AppError('VALIDATION_ERROR', 'Memory membership transaction is no longer current');
    }
    this.assertGeneration(transaction.generation);
  }

  private assertCurrentTargets(transaction: MemoryTargetTransaction, memoryIds: string[]): void {
    if (memoryIds.some((memoryId) => {
      const active = this.activeTargets.get(memoryId);
      return !active || !transactionsMatch(active, transaction);
    })) {
      throw new AppError('VALIDATION_ERROR', 'Memory target transaction is no longer current');
    }
    this.assertGeneration(transaction.generation);
  }

  private releaseTransaction(transaction: MemoryStoreTransaction): void {
    if (this.activeMembership && transactionsMatch(this.activeMembership, transaction)) {
      this.activeMembership = null;
    }
    for (const [memoryId, active] of this.activeTargets) {
      if (transactionsMatch(active, transaction)) this.activeTargets.delete(memoryId);
    }
  }

  private assertCatalogRevision(expected: number): void {
    if (this.catalogRevision !== expected) {
      throw new AppError('VALIDATION_ERROR', 'Memory catalog revision is stale');
    }
  }

  private assertMemoryRevision(memory: MemoryDetail, expected: number): void {
    if (memory.revision !== expected) {
      throw new AppError('VALIDATION_ERROR', `Memory revision is stale: ${memory.id}`);
    }
  }

  private assertAffectedRevisions(expected: Array<{ memoryId: string; revision: number }>): void {
    for (const entry of expected) {
      const current = this.memories.find((memory) => memory.id === entry.memoryId);
      if (!current || current.revision !== entry.revision) {
        throw new AppError('VALIDATION_ERROR', `Memory dependency revision is stale: ${entry.memoryId}`);
      }
    }
  }

  private assertOperationId(operationId: string): void {
    if (!/^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/.test(operationId)) {
      throw new AppError('VALIDATION_ERROR', 'Memory operation ID is invalid');
    }
  }

  private nextMutationTimestamp(requested: string): string {
    const requestedTime = Date.parse(requested);
    if (Number.isNaN(requestedTime)) {
      throw new AppError('VALIDATION_ERROR', 'Memory mutation timestamp is invalid');
    }
    const latest = this.memories.reduce(
      (maximum, memory) => Math.max(maximum, Date.parse(memory.updatedAt)),
      Number.NEGATIVE_INFINITY,
    );
    return new Date(Math.max(requestedTime, latest + 1)).toISOString();
  }

  private validatedResult(result: MemoryMutationResult): MemoryMutationResult {
    const error = memoryMutationResultValidationError(result);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneMemoryMutationResult(result);
  }
}

function relationCounts(relations: MemoryRelation[]): MemoryDetail['relationCounts'] {
  return {
    supersedes: relations.filter((relation) => relation.kind === 'supersedes').length,
    conflictsWith: relations.filter((relation) => relation.kind === 'conflicts-with').length,
  };
}

function memoryStateValidationError(value: unknown): string | null {
  if (!Array.isArray(value) || value.length > MEMORY_MAX_ENTRIES) {
    return 'Memory fixtures must be a bounded array';
  }
  const fixtures = value as MemoryDetail[];
  const ids = new Set<string>();
  const slugs = new Set<string>();
  for (const memory of fixtures) {
    const error = memoryDetailValidationError(memory);
    if (error) return error;
    if (ids.has(memory.id)) return `Duplicate Memory fixture ID: ${memory.id}`;
    if (slugs.has(memory.slug)) return `Duplicate Memory fixture slug: ${memory.slug}`;
    ids.add(memory.id);
    slugs.add(memory.slug);
  }
  for (const memory of fixtures) {
    for (const relation of memory.relations) {
      if (relation.availability !== 'available') continue;
      const target = fixtures.find((candidate) => candidate.id === relation.targetId);
      if (!target
        || target.id === memory.id
        || target.slug !== relation.targetSlug
        || target.description !== relation.targetDescription) {
        return `Memory relation target is inconsistent: ${memory.slug}:${relation.targetSlug}`;
      }
      if (target.scope === 'project'
        && (memory.scope === 'global' || memory.workspacePath !== target.workspacePath)) {
        return `Available Memory relation crosses workspace visibility: ${memory.slug}:${relation.targetSlug}`;
      }
    }
  }
  return null;
}

function cloneTransaction(transaction: MemoryStoreTransaction): MemoryStoreTransaction {
  switch (transaction.kind) {
    case 'create':
      return { ...transaction, input: cloneMemoryCreateInput(transaction.input) };
    case 'update':
      return {
        ...transaction,
        input: cloneMemoryUpdateInput(transaction.input),
        affectedRevisions: transaction.affectedRevisions.map((entry) => ({ ...entry })),
      };
    case 'delete':
      return {
        ...transaction,
        input: cloneMemoryDeleteInput(transaction.input),
        affectedRevisions: transaction.affectedRevisions.map((entry) => ({ ...entry })),
      };
    case 'accept':
      return { ...transaction, input: { ...transaction.input } };
    default:
      return assertNever(transaction);
  }
}

function transactionsMatch(left: MemoryStoreTransaction, right: MemoryStoreTransaction): boolean {
  return left.kind === right.kind
    && left.operationId === right.operationId
    && left.generation === right.generation;
}

function compareBrowseCandidates(
  left: { memory: MemoryDetail; match: { field: MemoryMatchField } | null },
  right: { memory: MemoryDetail; match: { field: MemoryMatchField } | null },
  searching: boolean,
): number {
  if (searching && left.match && right.match) {
    const fieldDifference = MEMORY_MATCH_FIELDS.indexOf(left.match.field)
      - MEMORY_MATCH_FIELDS.indexOf(right.match.field);
    if (fieldDifference !== 0) return fieldDifference;
  }
  const timeDifference = Date.parse(right.memory.updatedAt) - Date.parse(left.memory.updatedAt);
  return timeDifference || left.memory.slug.localeCompare(right.memory.slug, 'en-US');
}

function assertNever(value: never): never {
  throw new Error(`Unhandled Memory transaction: ${String(value)}`);
}
