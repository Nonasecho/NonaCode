import { AppError } from '../../shared/types';
import { MEMORY_MATCH_EXCERPT_MAX_LENGTH, MEMORY_PAGE_LIMIT_MAX, MEMORY_QUERY_MAX_LENGTH, MEMORY_QUERY_MIN_LENGTH } from './constraints';
import { assertNever, canonicalTextValidationError, cloneMemoryRelation, cloneMemoryRelationDraft, cloneMemorySummary, enumValidationError, isRecord, matchingExcerpt, memoryCursorValidationError, memoryIdValidationError, memorySlugValidationError, nonNegativeIntegerValidationError, normalizeMemoryQuery, normalizeNullableText, positiveIntegerValidationError, workspacePathValidationError } from './primitives';
import { MEMORY_MATCH_FIELDS, MEMORY_RELATION_KINDS, MEMORY_SCOPE_FILTERS, MEMORY_TYPE_FILTERS, type MemoryBrowseItem, type MemoryDetail, type MemoryEditableDraft, type MemoryMatch, type MemoryMatchField, type MemoryRelationKind, type MemoryScope, type MemoryType } from './types';

/**
 * The model helpers: input factories, draft normalizers, labels and predicates, the clone functions and page merging.
 *
 * Part of the split of the former 1 036-line `domain/memory.ts`. The modules are banded by the
 * dependency order of the original declarations; no symbol changed name or kind.
 */
export function normalizeMemoryEditableDraft(draft: MemoryEditableDraft): MemoryEditableDraft {
  return {
    description: draft.description.trim(),
    body: draft.body.trim(),
    confidence: draft.confidence,
    sourceQuote: normalizeNullableText(draft.sourceQuote),
    reasoning: normalizeNullableText(draft.reasoning),
    aliases: draft.aliases.map((alias) => alias.trim()).filter(Boolean),
    relations: draft.relations.map((relation) => ({
      kind: relation.kind,
      targetSlug: relation.targetSlug.trim().toLocaleLowerCase('en-US'),
    })),
  };
}

export function memoryScopeLabel(scope: MemoryScope): string {
  switch (scope) {
    case 'global': return '全局';
    case 'project': return '当前项目';
    default: return assertNever(scope);
  }
}

export function memoryTypeLabel(type: MemoryType): string {
  switch (type) {
    case 'user': return '用户偏好';
    case 'feedback': return '反馈';
    case 'project': return '项目';
    case 'reference': return '参考资料';
    case 'daily': return '每日记录';
    default: return assertNever(type);
  }
}

export function memoryRelationKindLabel(kind: MemoryRelationKind): string {
  switch (kind) {
    case 'supersedes': return '取代';
    case 'conflicts-with': return '冲突';
    default: return assertNever(kind);
  }
}

export function createMemoryMatch(memory: MemoryDetail, normalizedQuery: string): MemoryMatch | null {
  if (!normalizedQuery) return null;
  // Field iteration order MUST stay aligned with Rust `MATCH_FIELDS` and the
  // domain `MEMORY_MATCH_FIELDS` constant — Mock/Rust parity tests pin this.
  // Per memory.ts:24 the order is slug → description → body → alias → source-quote.
  const candidates: Array<{ field: MemoryMatchField; value: string | null }> = [
    { field: 'slug', value: memory.slug },
    { field: 'description', value: memory.description },
    { field: 'body', value: memory.body },
    ...memory.aliases.map((value) => ({ field: 'alias' as const, value })),
    { field: 'source-quote', value: memory.sourceQuote },
  ];
  for (const candidate of candidates) {
    if (candidate.value === null) continue;
    const excerpt = matchingExcerpt(candidate.value, normalizedQuery);
    if (excerpt !== null) return { field: candidate.field, excerpt };
  }
  return null;
}

export function cloneMemoryDetail(memory: MemoryDetail): MemoryDetail {
  return {
    ...cloneMemorySummary(memory),
    body: memory.body,
    reasoning: memory.reasoning,
    aliases: [...memory.aliases],
    relations: memory.relations.map(cloneMemoryRelation),
  };
}

export function cloneMemoryBrowseItem(item: MemoryBrowseItem): MemoryBrowseItem {
  return {
    memory: cloneMemorySummary(item.memory),
    match: item.match ? { ...item.match } : null,
  };
}

export function cloneMemoryEditableDraft(draft: MemoryEditableDraft): MemoryEditableDraft {
  return {
    description: draft.description,
    body: draft.body,
    confidence: draft.confidence,
    sourceQuote: draft.sourceQuote,
    reasoning: draft.reasoning,
    aliases: [...draft.aliases],
    relations: draft.relations.map(cloneMemoryRelationDraft),
  };
}

export function memoryBrowseInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory browse input must be an object';
  const workspaceError = workspacePathValidationError(value.workspacePath);
  if (workspaceError) return workspaceError;
  if (typeof value.query !== 'string'
    || value.query.length > MEMORY_QUERY_MAX_LENGTH
    || value.query !== normalizeMemoryQuery(value.query)) {
    return 'Memory query must be normalized and bounded';
  }
  if (value.query.length > 0 && [...value.query].length < MEMORY_QUERY_MIN_LENGTH) {
    return 'Memory query must be at least 3 characters';
  }
  const scopeError = enumValidationError(value.scopeFilter, MEMORY_SCOPE_FILTERS, 'Memory scope filter');
  if (scopeError) return scopeError;
  const typeError = enumValidationError(value.typeFilter, MEMORY_TYPE_FILTERS, 'Memory type filter');
  if (typeError) return typeError;
  const cursorError = memoryCursorValidationError(value.cursor);
  if (cursorError) return cursorError;
  return Number.isInteger(value.limit) && (value.limit as number) >= 1 && (value.limit as number) <= MEMORY_PAGE_LIMIT_MAX
    ? null
    : `Memory page limit must be between 1 and ${MEMORY_PAGE_LIMIT_MAX}`;
}

export function memoryReadInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory read input must be an object';
  return workspacePathValidationError(value.workspacePath)
    ?? memoryIdValidationError(value.memoryId, 'Memory ID');
}

export function memoryDeleteInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory delete input must be an object';
  if (value.action !== 'delete') return 'Memory delete action is invalid';
  return workspacePathValidationError(value.workspacePath)
    ?? memoryIdValidationError(value.memoryId, 'Memory ID')
    ?? positiveIntegerValidationError(value.expectedCatalogRevision, 'Memory expected catalog revision')
    ?? positiveIntegerValidationError(value.expectedMemoryRevision, 'Memory expected revision');
}

export function memoryAcceptInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory accept input must be an object';
  if (value.action !== 'accept') return 'Memory accept action is invalid';
  return workspacePathValidationError(value.workspacePath)
    ?? memoryIdValidationError(value.memoryId, 'Memory ID')
    ?? positiveIntegerValidationError(value.expectedMemoryRevision, 'Memory expected revision');
}

export function memoryRelationDraftValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory relation draft must be an object';
  return enumValidationError(value.kind, MEMORY_RELATION_KINDS, 'Memory relation kind')
    ?? memorySlugValidationError(value.targetSlug);
}

export function memoryMatchValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory match must be an object';
  return enumValidationError(value.field, MEMORY_MATCH_FIELDS, 'Memory match field')
    ?? canonicalTextValidationError(value.excerpt, MEMORY_MATCH_EXCERPT_MAX_LENGTH + 6, 'Memory match excerpt');
}

export function memoryRelationCountsValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory relation counts must be an object';
  return nonNegativeIntegerValidationError(value.supersedes, 'Memory supersedes count')
    ?? nonNegativeIntegerValidationError(value.conflictsWith, 'Memory conflict count');
}

export function canonicalStringArrayValidationError(
  value: unknown,
  maximumItems: number,
  maximumLength: number,
  label: string,
): string | null {
  if (!Array.isArray(value) || value.length > maximumItems) return `${label} list must be bounded`;
  const normalized = new Set<string>();
  for (const item of value) {
    const error = canonicalTextValidationError(item, maximumLength, label);
    if (error) return error;
    const key = normalizeMemoryQuery(item as string);
    if (normalized.has(key)) return `Duplicate ${label}: ${String(item)}`;
    normalized.add(key);
  }
  return null;
}

export function nullableMemoryIdValidationError(value: unknown, label: string): string | null {
  return value === null ? null : memoryIdValidationError(value, label);
}

export function nullableCanonicalTextValidationError(
  value: unknown,
  maximumLength: number,
  label: string,
): string | null {
  return value === null ? null : canonicalTextValidationError(value, maximumLength, label);
}

export function parseMemoryCursor(cursor: string): { catalogRevision: number; offset: number } {
  const error = memoryCursorValidationError(cursor);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  const separator = cursor.indexOf(':');
  return {
    catalogRevision: Number.parseInt(cursor.slice(0, separator), 10),
    offset: Number.parseInt(cursor.slice(separator + 1), 10),
  };
}
