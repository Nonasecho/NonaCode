import { MEMORY_ID_MAX_LENGTH, MEMORY_MATCH_EXCERPT_MAX_LENGTH, MEMORY_SLUG_MAX_LENGTH, MEMORY_WORKSPACE_PATH_MAX_LENGTH } from './constraints';
import { type MemoryAcceptInput, type MemoryBrowseInput, type MemoryConfidence, type MemoryDeleteInput, type MemoryMutationInput, type MemoryRelation, type MemoryRelationDraft, type MemoryScopeFilter, type MemorySummary, type MemoryTypeFilter, type RetriableMemoryMutationInput } from './types';

/**
 * The leaf layer: the private guards and canonicalizers the validators are built from.
 *
 * Part of the split of the former 1 036-line `domain/memory.ts`. The modules are banded by the
 * dependency order of the original declarations; no symbol changed name or kind.
 */
export function resolveMemoryConfidence(
  confidence: MemoryConfidence,
  sourceQuote: string | null,
): { confidence: MemoryConfidence; confidenceAutoDowngraded: boolean } {
  if (confidence === 'high') {
    if (sourceQuote !== null && sourceQuote.length >= 5) {
      return { confidence, confidenceAutoDowngraded: false };
    }
    return {
      confidence: sourceQuote === null ? 'low' : 'medium',
      confidenceAutoDowngraded: true,
    };
  }
  if (confidence === 'medium' && sourceQuote === null) {
    return { confidence: 'low', confidenceAutoDowngraded: true };
  }
  return { confidence, confidenceAutoDowngraded: false };
}

export function normalizeMemoryQuery(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US');
}

export function memoryIsVisibleInWorkspace(memory: MemorySummary, workspacePath: string): boolean {
  return memory.scope === 'global' || memory.workspacePath === workspacePath;
}

export function memoryMatchesFilters(
  memory: MemorySummary,
  scopeFilter: MemoryScopeFilter,
  typeFilter: MemoryTypeFilter,
): boolean {
  return (scopeFilter === 'all' || memory.scope === scopeFilter)
    && (typeFilter === 'all' || memory.type === typeFilter);
}

export function memoryCursorFromOffset(
  offset: number,
  total: number,
  catalogRevision: number,
): string | null {
  return offset < total ? `${catalogRevision}:${offset}` : null;
}

export function cloneMemorySummary(memory: MemorySummary): MemorySummary {
  return {
    id: memory.id,
    revision: memory.revision,
    slug: memory.slug,
    scope: memory.scope,
    workspacePath: memory.workspacePath,
    type: memory.type,
    description: memory.description,
    confidence: memory.confidence,
    confidenceAutoDowngraded: memory.confidenceAutoDowngraded,
    reviewStatus: memory.reviewStatus,
    sourceQuote: memory.sourceQuote,
    createdAt: memory.createdAt,
    updatedAt: memory.updatedAt,
    relationCounts: { ...memory.relationCounts },
  };
}

export function cloneMemoryRelation(relation: MemoryRelation): MemoryRelation {
  return { ...relation };
}

export function cloneMemoryBrowseInput(input: MemoryBrowseInput): MemoryBrowseInput {
  return { ...input };
}

export function cloneMemoryRelationDraft(relation: MemoryRelationDraft): MemoryRelationDraft {
  return {
    kind: relation.kind,
    targetSlug: relation.targetSlug,
  };
}

export function cloneMemoryDeleteInput(input: MemoryDeleteInput): MemoryDeleteInput {
  return { ...input };
}

export function cloneMemoryAcceptInput(input: MemoryAcceptInput): MemoryAcceptInput {
  return { ...input };
}

export function cloneRetriableMemoryMutationInput(
  input: MemoryMutationInput,
): RetriableMemoryMutationInput | null {
  return input.action === 'delete' || input.action === 'accept' ? { ...input } : null;
}

export function matchingExcerpt(value: string, normalizedQuery: string): string | null {
  const normalizedValue = value.toLocaleLowerCase('en-US');
  const matchIndex = normalizedValue.indexOf(normalizedQuery);
  if (matchIndex < 0) return null;
  const leadingRoom = Math.floor((MEMORY_MATCH_EXCERPT_MAX_LENGTH - normalizedQuery.length) / 2);
  const start = Math.max(0, matchIndex - leadingRoom);
  const end = Math.min(value.length, start + MEMORY_MATCH_EXCERPT_MAX_LENGTH);
  return `${start > 0 ? '...' : ''}${value.slice(start, end)}${end < value.length ? '...' : ''}`;
}

export function memoryCursorValidationError(value: unknown): string | null {
  return value === null || (typeof value === 'string' && /^[1-9]\d*:(?:0|[1-9]\d*)$/.test(value))
    ? null
    : 'Memory cursor must be an opaque revision and offset token';
}

export function memoryIdValidationError(value: unknown, label: string): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MEMORY_ID_MAX_LENGTH
    && value === value.trim()
    && /^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/.test(value)
    ? null
    : `${label} is invalid`;
}

export function memorySlugValidationError(value: unknown): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MEMORY_SLUG_MAX_LENGTH
    && value === value.trim()
    && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
    ? null
    : 'Memory slug is invalid';
}

export function workspacePathValidationError(value: unknown): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MEMORY_WORKSPACE_PATH_MAX_LENGTH
    && value === value.trim()
    ? null
    : 'Memory workspace path is invalid';
}

export function canonicalTextValidationError(value: unknown, maximumLength: number, label: string): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= maximumLength
    && value === value.trim()
    ? null
    : `${label} is required, trimmed, and bounded`;
}

export function timestampValidationError(value: unknown, label: string): string | null {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
    ? null
    : `${label} is invalid`;
}

export function enumValidationError<T extends readonly string[]>(
  value: unknown,
  values: T,
  label: string,
): string | null {
  return typeof value === 'string' && values.includes(value as T[number])
    ? null
    : `${label} is invalid`;
}

export function nonNegativeIntegerValidationError(value: unknown, label: string): string | null {
  return Number.isInteger(value) && (value as number) >= 0 ? null : `${label} must be non-negative`;
}

export function positiveIntegerValidationError(value: unknown, label: string): string | null {
  return Number.isInteger(value) && (value as number) > 0 ? null : `${label} must be positive`;
}

export function normalizeNullableText(value: string | null): string | null {
  if (value === null) return null;
  const normalized = value.trim();
  return normalized || null;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function assertNever(value: never): never {
  throw new Error(`Unhandled Memory value: ${String(value)}`);
}
