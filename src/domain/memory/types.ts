/**
 * The memory vocabulary: the mode/status unions, the field shapes they build and the constants those unions derive from.
 *
 * Part of the split of the former 1 036-line `domain/memory.ts`. The modules are banded by the
 * dependency order of the original declarations; no symbol changed name or kind.
 */
export const MEMORY_SCOPES = ['global', 'project'] as const;

export type MemoryScope = (typeof MEMORY_SCOPES)[number];

export const MEMORY_TYPES = ['user', 'feedback', 'project', 'reference', 'daily'] as const;

export type MemoryType = (typeof MEMORY_TYPES)[number];

export const MEMORY_WRITABLE_TYPES = ['user', 'feedback', 'project', 'reference'] as const;

export type MemoryWritableType = (typeof MEMORY_WRITABLE_TYPES)[number];

export const MEMORY_CONFIDENCE_LEVELS = ['low', 'medium', 'high'] as const;

export type MemoryConfidence = (typeof MEMORY_CONFIDENCE_LEVELS)[number];

export const MEMORY_REVIEW_STATUSES = ['reviewed', 'unreviewed'] as const;

export type MemoryReviewStatus = (typeof MEMORY_REVIEW_STATUSES)[number];

export const MEMORY_RELATION_KINDS = ['supersedes', 'conflicts-with'] as const;

export type MemoryRelationKind = (typeof MEMORY_RELATION_KINDS)[number];

export const MEMORY_RELATION_AVAILABILITY = ['available', 'missing'] as const;

export type MemoryRelationAvailability = (typeof MEMORY_RELATION_AVAILABILITY)[number];

export const MEMORY_MATCH_FIELDS = ['slug', 'description', 'body', 'alias', 'source-quote'] as const;

export type MemoryMatchField = (typeof MEMORY_MATCH_FIELDS)[number];

export const MEMORY_SCOPE_FILTERS = ['all', ...MEMORY_SCOPES] as const;

export type MemoryScopeFilter = (typeof MEMORY_SCOPE_FILTERS)[number];

export const MEMORY_TYPE_FILTERS = ['all', ...MEMORY_TYPES] as const;

export type MemoryTypeFilter = (typeof MEMORY_TYPE_FILTERS)[number];

export interface MemoryFilterOption<T extends string> {
  value: T;
}

export const MEMORY_SCOPE_FILTER_OPTIONS: readonly MemoryFilterOption<MemoryScopeFilter>[] = [
  { value: 'all' },
  { value: 'global' },
  { value: 'project' },
];

export const MEMORY_TYPE_FILTER_OPTIONS: readonly MemoryFilterOption<MemoryTypeFilter>[] = [
  { value: 'all' },
  { value: 'user' },
  { value: 'feedback' },
  { value: 'project' },
  { value: 'reference' },
  { value: 'daily' },
];

export const MEMORY_WRITABLE_TYPE_OPTIONS: readonly MemoryFilterOption<MemoryWritableType>[] = [
  { value: 'user' },
  { value: 'feedback' },
  { value: 'project' },
  { value: 'reference' },
];

export interface MemoryRelationCounts {
  supersedes: number;
  conflictsWith: number;
}

export interface MemorySummary {
  id: string;
  revision: number;
  slug: string;
  scope: MemoryScope;
  workspacePath: string | null;
  type: MemoryType;
  description: string;
  confidence: MemoryConfidence;
  confidenceAutoDowngraded: boolean;
  reviewStatus: MemoryReviewStatus;
  sourceQuote: string | null;
  createdAt: string;
  updatedAt: string;
  relationCounts: MemoryRelationCounts;
}

export interface MemoryRelation {
  kind: MemoryRelationKind;
  targetId: string | null;
  targetSlug: string;
  targetDescription: string | null;
  availability: MemoryRelationAvailability;
}

export interface MemoryDetail extends MemorySummary {
  body: string;
  reasoning: string | null;
  aliases: string[];
  relations: MemoryRelation[];
}

export interface MemoryMatch {
  field: MemoryMatchField;
  excerpt: string;
}

export interface MemoryBrowseItem {
  memory: MemorySummary;
  match: MemoryMatch | null;
}

export interface MemoryBrowseInput {
  workspacePath: string;
  query: string;
  scopeFilter: MemoryScopeFilter;
  typeFilter: MemoryTypeFilter;
  cursor: string | null;
  limit: number;
}

export interface MemoryBrowsePage {
  catalogRevision: number;
  workspacePath: string;
  normalizedQuery: string;
  scopeFilter: MemoryScopeFilter;
  typeFilter: MemoryTypeFilter;
  items: MemoryBrowseItem[];
  total: number;
  nextCursor: string | null;
}

export interface MemoryReadInput {
  workspacePath: string;
  memoryId: string;
}

export interface MemoryRelationDraft {
  kind: MemoryRelationKind;
  targetSlug: string;
}

export interface MemoryEditableDraft {
  description: string;
  body: string;
  confidence: MemoryConfidence;
  sourceQuote: string | null;
  reasoning: string | null;
  aliases: string[];
  relations: MemoryRelationDraft[];
}

export interface MemoryCreateDraft extends MemoryEditableDraft {
  slug: string;
  scope: MemoryScope;
  type: MemoryWritableType;
}

export interface MemoryCreateInput {
  action: 'create';
  workspacePath: string;
  expectedCatalogRevision: number;
  draft: MemoryCreateDraft;
}

export interface MemoryUpdateInput {
  action: 'update';
  workspacePath: string;
  memoryId: string;
  expectedMemoryRevision: number;
  draft: MemoryEditableDraft;
}

export interface MemoryDeleteInput {
  action: 'delete';
  workspacePath: string;
  memoryId: string;
  expectedCatalogRevision: number;
  expectedMemoryRevision: number;
}

export interface MemoryAcceptInput {
  action: 'accept';
  workspacePath: string;
  memoryId: string;
  expectedMemoryRevision: number;
}

export type MemoryMutationInput =
  | MemoryCreateInput
  | MemoryUpdateInput
  | MemoryDeleteInput
  | MemoryAcceptInput;

export type RetriableMemoryMutationInput = MemoryDeleteInput | MemoryAcceptInput;

export type MemoryMutationAction = MemoryMutationInput['action'];

export interface MemoryCreateResult {
  action: 'create';
  catalogRevision: number;
  memory: MemoryDetail;
}

export interface MemoryUpdateResult {
  action: 'update';
  catalogRevision: number;
  memory: MemoryDetail;
}

export interface MemoryAcceptResult {
  action: 'accept';
  catalogRevision: number;
  memory: MemoryDetail;
}

export interface MemoryDeleteResult {
  action: 'delete';
  catalogRevision: number;
  deletedMemoryId: string;
}

export type MemoryMutationResult =
  | MemoryCreateResult
  | MemoryUpdateResult
  | MemoryAcceptResult
  | MemoryDeleteResult;
