import { AppError } from '../../shared/types';
import { MEMORY_ALIAS_MAX_LENGTH, MEMORY_BODY_MAX_LENGTH, MEMORY_DESCRIPTION_MAX_LENGTH, MEMORY_MAX_ALIASES, MEMORY_MAX_RELATIONS, MEMORY_PAGE_LIMIT_DEFAULT, MEMORY_PAGE_LIMIT_MAX, MEMORY_QUERY_MAX_LENGTH, MEMORY_REASONING_MAX_LENGTH, MEMORY_SOURCE_QUOTE_MAX_LENGTH } from './constraints';
import { canonicalStringArrayValidationError, cloneMemoryBrowseItem, cloneMemoryDetail, cloneMemoryEditableDraft, memoryAcceptInputValidationError, memoryBrowseInputValidationError, memoryDeleteInputValidationError, memoryMatchValidationError, memoryReadInputValidationError, memoryRelationCountsValidationError, memoryRelationDraftValidationError, normalizeMemoryEditableDraft, nullableCanonicalTextValidationError, nullableMemoryIdValidationError, parseMemoryCursor } from './model';
import { assertNever, canonicalTextValidationError, cloneMemoryAcceptInput, cloneMemoryBrowseInput, cloneMemoryDeleteInput, enumValidationError, isRecord, memoryCursorValidationError, memoryIdValidationError, memoryIsVisibleInWorkspace, memorySlugValidationError, normalizeMemoryQuery, positiveIntegerValidationError, timestampValidationError, workspacePathValidationError } from './primitives';
import { MEMORY_CONFIDENCE_LEVELS, MEMORY_RELATION_AVAILABILITY, MEMORY_RELATION_KINDS, MEMORY_REVIEW_STATUSES, MEMORY_SCOPES, MEMORY_SCOPE_FILTERS, MEMORY_TYPES, MEMORY_TYPE_FILTERS, MEMORY_WRITABLE_TYPES, type MemoryAcceptInput, type MemoryBrowseInput, type MemoryBrowseItem, type MemoryBrowsePage, type MemoryCreateDraft, type MemoryCreateInput, type MemoryDeleteInput, type MemoryEditableDraft, type MemoryMutationInput, type MemoryMutationResult, type MemoryReadInput, type MemoryRelation, type MemoryRelationCounts, type MemoryRelationDraft, type MemoryScopeFilter, type MemoryTypeFilter, type MemoryUpdateInput } from './types';

/**
 * Validation: one validator per input, draft, result and snapshot shape.
 *
 * Part of the split of the former 1 036-line `domain/memory.ts`. The modules are banded by the
 * dependency order of the original declarations; no symbol changed name or kind.
 */
export function createMemoryBrowseInput(
  workspacePath: string,
  query: string = '',
  scopeFilter: MemoryScopeFilter = 'all',
  typeFilter: MemoryTypeFilter = 'all',
  cursor: string | null = null,
  limit: number = MEMORY_PAGE_LIMIT_DEFAULT,
): MemoryBrowseInput {
  const input: MemoryBrowseInput = {
    workspacePath,
    query: normalizeMemoryQuery(query),
    scopeFilter,
    typeFilter,
    cursor,
    limit,
  };
  const error = memoryBrowseInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return cloneMemoryBrowseInput(input);
}

export function createMemoryReadInput(workspacePath: string, memoryId: string): MemoryReadInput {
  const input: MemoryReadInput = { workspacePath, memoryId };
  const error = memoryReadInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return { ...input };
}

export function createMemoryCreateInput(
  workspacePath: string,
  expectedCatalogRevision: number,
  draft: MemoryCreateDraft,
): MemoryCreateInput {
  const input: MemoryCreateInput = {
    action: 'create',
    workspacePath,
    expectedCatalogRevision,
    draft: normalizeMemoryCreateDraft(draft),
  };
  const error = memoryMutationInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return cloneMemoryCreateInput(input);
}

export function createMemoryUpdateInput(
  workspacePath: string,
  memoryId: string,
  expectedMemoryRevision: number,
  draft: MemoryEditableDraft,
): MemoryUpdateInput {
  const input: MemoryUpdateInput = {
    action: 'update',
    workspacePath,
    memoryId,
    expectedMemoryRevision,
    draft: normalizeMemoryEditableDraft(draft),
  };
  const error = memoryMutationInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return cloneMemoryUpdateInput(input);
}

export function createMemoryDeleteInput(
  workspacePath: string,
  memoryId: string,
  expectedCatalogRevision: number,
  expectedMemoryRevision: number,
): MemoryDeleteInput {
  const input: MemoryDeleteInput = {
    action: 'delete',
    workspacePath,
    memoryId,
    expectedCatalogRevision,
    expectedMemoryRevision,
  };
  const error = memoryMutationInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return { ...input };
}

export function createMemoryAcceptInput(
  workspacePath: string,
  memoryId: string,
  expectedMemoryRevision: number,
): MemoryAcceptInput {
  const input: MemoryAcceptInput = {
    action: 'accept',
    workspacePath,
    memoryId,
    expectedMemoryRevision,
  };
  const error = memoryMutationInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return { ...input };
}

export function normalizeMemoryCreateDraft(draft: MemoryCreateDraft): MemoryCreateDraft {
  return {
    slug: draft.slug.trim().toLocaleLowerCase('en-US'),
    scope: draft.scope,
    type: draft.type,
    ...normalizeMemoryEditableDraft(draft),
  };
}

export function memoryCursorOffset(cursor: string | null, expectedCatalogRevision?: number): number {
  if (cursor === null) return 0;
  const parsed = parseMemoryCursor(cursor);
  if (expectedCatalogRevision !== undefined && parsed.catalogRevision !== expectedCatalogRevision) {
    throw new AppError('VALIDATION_ERROR', 'Memory cursor is stale for the current catalog revision');
  }
  return parsed.offset;
}

export function memoryCursorCatalogRevision(cursor: string): number {
  return parseMemoryCursor(cursor).catalogRevision;
}

export function cloneMemoryBrowsePage(page: MemoryBrowsePage): MemoryBrowsePage {
  return {
    ...page,
    items: page.items.map(cloneMemoryBrowseItem),
  };
}

export function cloneMemoryCreateDraft(draft: MemoryCreateDraft): MemoryCreateDraft {
  return { ...cloneMemoryEditableDraft(draft), slug: draft.slug, scope: draft.scope, type: draft.type };
}

export function cloneMemoryCreateInput(input: MemoryCreateInput): MemoryCreateInput {
  return { ...input, draft: cloneMemoryCreateDraft(input.draft) };
}

export function cloneMemoryUpdateInput(input: MemoryUpdateInput): MemoryUpdateInput {
  return { ...input, draft: cloneMemoryEditableDraft(input.draft) };
}

export function cloneMemoryMutationInput(input: MemoryMutationInput): MemoryMutationInput {
  switch (input.action) {
    case 'create': return cloneMemoryCreateInput(input);
    case 'update': return cloneMemoryUpdateInput(input);
    case 'delete': return cloneMemoryDeleteInput(input);
    case 'accept': return cloneMemoryAcceptInput(input);
    default: return assertNever(input);
  }
}

export function cloneMemoryMutationResult(result: MemoryMutationResult): MemoryMutationResult {
  switch (result.action) {
    case 'create': return { ...result, memory: cloneMemoryDetail(result.memory) };
    case 'update': return { ...result, memory: cloneMemoryDetail(result.memory) };
    case 'accept': return { ...result, memory: cloneMemoryDetail(result.memory) };
    case 'delete': return { ...result };
    default: return assertNever(result);
  }
}

export function mergeMemoryBrowsePages(
  current: MemoryBrowsePage,
  next: MemoryBrowsePage,
): MemoryBrowsePage {
  const currentError = memoryBrowsePageValidationError(current);
  if (currentError) throw new AppError('VALIDATION_ERROR', currentError);
  const nextError = memoryBrowsePageValidationError(next);
  if (nextError) throw new AppError('VALIDATION_ERROR', nextError);
  if (current.workspacePath !== next.workspacePath
    || current.normalizedQuery !== next.normalizedQuery
    || current.scopeFilter !== next.scopeFilter
    || current.typeFilter !== next.typeFilter
    || current.catalogRevision !== next.catalogRevision
    || current.total !== next.total) {
    throw new AppError('VALIDATION_ERROR', 'Memory pages do not share one browse intent');
  }
  const ids = new Set(current.items.map((item) => item.memory.id));
  if (next.items.some((item) => ids.has(item.memory.id))) {
    throw new AppError('VALIDATION_ERROR', 'Memory page contains duplicate prior results');
  }
  const merged: MemoryBrowsePage = {
    ...cloneMemoryBrowsePage(next),
    items: [
      ...current.items.map(cloneMemoryBrowseItem),
      ...next.items.map(cloneMemoryBrowseItem),
    ],
  };
  if (merged.items.length > merged.total) {
    throw new AppError('VALIDATION_ERROR', 'Memory page merge exceeds the result total');
  }
  const error = memoryBrowsePageValidationError(merged);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return merged;
}

export function memoryMutationInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory mutation input must be an object';
  switch (value.action) {
    case 'create': return memoryCreateInputValidationError(value);
    case 'update': return memoryUpdateInputValidationError(value);
    case 'delete': return memoryDeleteInputValidationError(value);
    case 'accept': return memoryAcceptInputValidationError(value);
    default: return 'Memory mutation action is invalid';
  }
}

export function memoryCreateInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory create input must be an object';
  if (value.action !== 'create') return 'Memory create action is invalid';
  return workspacePathValidationError(value.workspacePath)
    ?? positiveIntegerValidationError(value.expectedCatalogRevision, 'Memory expected catalog revision')
    ?? memoryCreateDraftValidationError(value.draft);
}

export function memoryUpdateInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory update input must be an object';
  if (value.action !== 'update') return 'Memory update action is invalid';
  return workspacePathValidationError(value.workspacePath)
    ?? memoryIdValidationError(value.memoryId, 'Memory ID')
    ?? positiveIntegerValidationError(value.expectedMemoryRevision, 'Memory expected revision')
    ?? memoryEditableDraftValidationError(value.draft);
}

export function memoryCreateDraftValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory create draft must be an object';
  const shapeError = memorySlugValidationError(value.slug)
    ?? enumValidationError(value.scope, MEMORY_SCOPES, 'Memory scope')
    ?? enumValidationError(value.type, MEMORY_WRITABLE_TYPES, 'Memory writable type')
    ?? memoryEditableDraftValidationError(value);
  if (shapeError) return shapeError;
  const slug = value.slug as string;
  const relations = value.relations as MemoryRelationDraft[];
  return relations.some((relation) => relation.targetSlug === slug)
    ? 'Memory cannot relate to itself'
    : null;
}

export function memoryEditableDraftValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory editable draft must be an object';
  const shapeError = canonicalTextValidationError(value.description, MEMORY_DESCRIPTION_MAX_LENGTH, 'Memory description')
    ?? canonicalTextValidationError(value.body, MEMORY_BODY_MAX_LENGTH, 'Memory body')
    ?? enumValidationError(value.confidence, MEMORY_CONFIDENCE_LEVELS, 'Memory confidence')
    ?? nullableCanonicalTextValidationError(value.sourceQuote, MEMORY_SOURCE_QUOTE_MAX_LENGTH, 'Memory source quote')
    ?? nullableCanonicalTextValidationError(value.reasoning, MEMORY_REASONING_MAX_LENGTH, 'Memory reasoning')
    ?? canonicalStringArrayValidationError(
      value.aliases,
      MEMORY_MAX_ALIASES,
      MEMORY_ALIAS_MAX_LENGTH,
      'Memory alias',
    );
  if (shapeError) return shapeError;
  if (!Array.isArray(value.relations) || value.relations.length > MEMORY_MAX_RELATIONS) {
    return 'Memory relation drafts must be a bounded array';
  }
  const keys = new Set<string>();
  for (const relation of value.relations) {
    const error = memoryRelationDraftValidationError(relation);
    if (error) return error;
    const typed = relation as MemoryRelationDraft;
    const key = `${typed.kind}:${typed.targetSlug}`;
    if (keys.has(key)) return `Duplicate Memory relation draft: ${key}`;
    keys.add(key);
  }
  return null;
}

export function memoryMutationResultValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory mutation result must be an object';
  const catalogError = positiveIntegerValidationError(value.catalogRevision, 'Memory result catalog revision');
  if (catalogError) return catalogError;
  switch (value.action) {
    case 'create':
    case 'update':
    case 'accept':
      return memoryDetailValidationError(value.memory);
    case 'delete':
      return memoryIdValidationError(value.deletedMemoryId, 'Deleted Memory ID');
    default:
      return 'Memory mutation result action is invalid';
  }
}

export function memorySummaryValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory summary must be an object';
  const shapeError = memoryIdValidationError(value.id, 'Memory ID')
    ?? positiveIntegerValidationError(value.revision, 'Memory revision')
    ?? memorySlugValidationError(value.slug)
    ?? enumValidationError(value.scope, MEMORY_SCOPES, 'Memory scope')
    ?? enumValidationError(value.type, MEMORY_TYPES, 'Memory type')
    ?? canonicalTextValidationError(value.description, MEMORY_DESCRIPTION_MAX_LENGTH, 'Memory description')
    ?? enumValidationError(value.confidence, MEMORY_CONFIDENCE_LEVELS, 'Memory confidence')
    ?? (typeof value.confidenceAutoDowngraded === 'boolean'
      ? null
      : 'Memory confidence downgrade flag must be boolean')
    ?? enumValidationError(value.reviewStatus, MEMORY_REVIEW_STATUSES, 'Memory review status')
    ?? nullableCanonicalTextValidationError(value.sourceQuote, MEMORY_SOURCE_QUOTE_MAX_LENGTH, 'Memory source quote')
    ?? timestampValidationError(value.createdAt, 'Memory createdAt')
    ?? timestampValidationError(value.updatedAt, 'Memory updatedAt')
    ?? memoryRelationCountsValidationError(value.relationCounts);
  if (shapeError) return shapeError;
  if (value.scope === 'global' && value.workspacePath !== null) {
    return 'Global Memory cannot own a workspace path';
  }
  if (value.scope === 'project') {
    const workspaceError = workspacePathValidationError(value.workspacePath);
    if (workspaceError) return 'Project Memory requires a valid workspace path';
  }
  return Date.parse(value.updatedAt as string) >= Date.parse(value.createdAt as string)
    ? null
    : 'Memory updatedAt cannot precede createdAt';
}

export function memoryRelationValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory relation must be an object';
  const shapeError = enumValidationError(value.kind, MEMORY_RELATION_KINDS, 'Memory relation kind')
    ?? nullableMemoryIdValidationError(value.targetId, 'Memory relation target ID')
    ?? memorySlugValidationError(value.targetSlug)
    ?? nullableCanonicalTextValidationError(
      value.targetDescription,
      MEMORY_DESCRIPTION_MAX_LENGTH,
      'Memory relation target description',
    )
    ?? enumValidationError(
      value.availability,
      MEMORY_RELATION_AVAILABILITY,
      'Memory relation availability',
    );
  if (shapeError) return shapeError;
  if (value.availability === 'available') {
    return value.targetId !== null && value.targetDescription !== null
      ? null
      : 'Available Memory relation requires target identity and description';
  }
  return value.targetId === null ? null : 'Missing Memory relation cannot expose a target ID';
}

export function memoryDetailValidationError(value: unknown): string | null {
  const summaryError = memorySummaryValidationError(value);
  if (summaryError) return summaryError;
  if (!isRecord(value)) return 'Memory detail must be an object';
  const shapeError = canonicalTextValidationError(value.body, MEMORY_BODY_MAX_LENGTH, 'Memory body')
    ?? nullableCanonicalTextValidationError(value.reasoning, MEMORY_REASONING_MAX_LENGTH, 'Memory reasoning')
    ?? canonicalStringArrayValidationError(
      value.aliases,
      MEMORY_MAX_ALIASES,
      MEMORY_ALIAS_MAX_LENGTH,
      'Memory alias',
    );
  if (shapeError) return shapeError;
  if (!Array.isArray(value.relations) || value.relations.length > MEMORY_MAX_RELATIONS) {
    return 'Memory relations must be a bounded array';
  }
  const relationKeys = new Set<string>();
  let supersedes = 0;
  let conflictsWith = 0;
  for (const relation of value.relations) {
    const error = memoryRelationValidationError(relation);
    if (error) return error;
    const typed = relation as MemoryRelation;
    const key = `${typed.kind}:${typed.targetSlug}`;
    if (relationKeys.has(key)) return `Duplicate Memory relation: ${key}`;
    relationKeys.add(key);
    if (typed.kind === 'supersedes') supersedes += 1;
    else conflictsWith += 1;
  }
  const counts = value.relationCounts as MemoryRelationCounts;
  return counts.supersedes === supersedes && counts.conflictsWith === conflictsWith
    ? null
    : 'Memory relation counts do not match detail relations';
}

export function memoryBrowsePageValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory browse page must be an object';
  const workspaceError = positiveIntegerValidationError(value.catalogRevision, 'Memory catalog revision')
    ?? workspacePathValidationError(value.workspacePath);
  if (workspaceError) return workspaceError;
  if (typeof value.normalizedQuery !== 'string'
    || value.normalizedQuery.length > MEMORY_QUERY_MAX_LENGTH
    || value.normalizedQuery !== normalizeMemoryQuery(value.normalizedQuery)) {
    return 'Memory result query must be normalized and bounded';
  }
  const scopeError = enumValidationError(value.scopeFilter, MEMORY_SCOPE_FILTERS, 'Memory result scope filter');
  if (scopeError) return scopeError;
  const typeError = enumValidationError(value.typeFilter, MEMORY_TYPE_FILTERS, 'Memory result type filter');
  if (typeError) return typeError;
  if (!Array.isArray(value.items) || value.items.length > MEMORY_PAGE_LIMIT_MAX) {
    return 'Memory browse items must be a bounded array';
  }
  if (!Number.isInteger(value.total) || (value.total as number) < value.items.length) {
    return 'Memory browse total is invalid';
  }
  const cursorError = memoryCursorValidationError(value.nextCursor);
  if (cursorError) return cursorError;
  const ids = new Set<string>();
  for (const item of value.items) {
    const error = memoryBrowseItemValidationError(item, value.normalizedQuery as string);
    if (error) return error;
    const typed = item as MemoryBrowseItem;
    if (!memoryIsVisibleInWorkspace(typed.memory, value.workspacePath as string)) {
      return 'Memory browse item is outside the result workspace';
    }
    if (ids.has(typed.memory.id)) return `Duplicate Memory browse item: ${typed.memory.id}`;
    ids.add(typed.memory.id);
  }
  return null;
}

export function memoryBrowseItemValidationError(value: unknown, normalizedQuery: string): string | null {
  if (!isRecord(value)) return 'Memory browse item must be an object';
  const memoryError = memorySummaryValidationError(value.memory);
  if (memoryError) return memoryError;
  if (value.match === null) {
    return normalizedQuery ? 'Search result requires Memory match metadata' : null;
  }
  if (!normalizedQuery) return 'Unfiltered Memory result cannot include match metadata';
  return memoryMatchValidationError(value.match);
}
