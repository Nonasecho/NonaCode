import { AppError } from '../shared/types';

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

export const MEMORY_ID_MAX_LENGTH = 96;
export const MEMORY_SLUG_MAX_LENGTH = 120;
export const MEMORY_WORKSPACE_PATH_MAX_LENGTH = 512;
export const MEMORY_QUERY_MAX_LENGTH = 200;
/**
 * Trigram FTS5 tokenizer requires >=3 codepoints; the Rust backend rejects
 * shorter queries with a typed VALIDATION_ERROR. The Mock must produce the
 * same error so swapping services does not change observable behavior.
 */
export const MEMORY_QUERY_MIN_LENGTH = 3;
export const MEMORY_DESCRIPTION_MAX_LENGTH = 500;
export const MEMORY_BODY_MAX_LENGTH = 8_192;
export const MEMORY_SOURCE_QUOTE_MAX_LENGTH = 1_000;
export const MEMORY_REASONING_MAX_LENGTH = 2_000;
export const MEMORY_ALIAS_MAX_LENGTH = 120;
export const MEMORY_MAX_ALIASES = 12;
export const MEMORY_MAX_RELATIONS = 16;
export const MEMORY_MAX_ENTRIES = 500;
export const MEMORY_MATCH_EXCERPT_MAX_LENGTH = 180;
export const MEMORY_PAGE_LIMIT_MAX = 50;
export const MEMORY_PAGE_LIMIT_DEFAULT = 20;
export const MEMORY_INITIAL_CATALOG_REVISION = 1;

export interface MemoryFilterOption<T extends string> {
  value: T;
  label: string;
}

export const MEMORY_SCOPE_FILTER_OPTIONS: readonly MemoryFilterOption<MemoryScopeFilter>[] = [
  { value: 'all', label: '全部范围' },
  { value: 'global', label: '全局' },
  { value: 'project', label: '当前项目' },
];

export const MEMORY_TYPE_FILTER_OPTIONS: readonly MemoryFilterOption<MemoryTypeFilter>[] = [
  { value: 'all', label: '全部类型' },
  { value: 'user', label: '用户偏好' },
  { value: 'feedback', label: '反馈' },
  { value: 'project', label: '项目' },
  { value: 'reference', label: '参考资料' },
  { value: 'daily', label: '每日记录' },
];

export const MEMORY_WRITABLE_TYPE_OPTIONS: readonly MemoryFilterOption<MemoryWritableType>[] = [
  { value: 'user', label: '用户偏好' },
  { value: 'feedback', label: '反馈' },
  { value: 'project', label: '项目' },
  { value: 'reference', label: '参考资料' },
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

export function normalizeMemoryCreateDraft(draft: MemoryCreateDraft): MemoryCreateDraft {
  return {
    slug: draft.slug.trim().toLocaleLowerCase('en-US'),
    scope: draft.scope,
    type: draft.type,
    ...normalizeMemoryEditableDraft(draft),
  };
}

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

export function memoryConfidenceLabel(confidence: MemoryConfidence): string {
  switch (confidence) {
    case 'low': return '低';
    case 'medium': return '中';
    case 'high': return '高';
    default: return assertNever(confidence);
  }
}

export function memoryReviewStatusLabel(status: MemoryReviewStatus): string {
  switch (status) {
    case 'reviewed': return '已审核';
    case 'unreviewed': return '未审核';
    default: return assertNever(status);
  }
}

export function memoryRelationKindLabel(kind: MemoryRelationKind): string {
  switch (kind) {
    case 'supersedes': return '取代';
    case 'conflicts-with': return '冲突';
    default: return assertNever(kind);
  }
}

export function memoryMatchFieldLabel(field: MemoryMatchField): string {
  switch (field) {
    case 'slug': return '标识';
    case 'description': return '摘要';
    case 'body': return '正文';
    case 'alias': return '别名';
    case 'source-quote': return '来源';
    default: return assertNever(field);
  }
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

export function cloneMemoryBrowseInput(input: MemoryBrowseInput): MemoryBrowseInput {
  return { ...input };
}

export function cloneMemoryBrowsePage(page: MemoryBrowsePage): MemoryBrowsePage {
  return {
    ...page,
    items: page.items.map(cloneMemoryBrowseItem),
  };
}

export function cloneMemoryRelationDraft(relation: MemoryRelationDraft): MemoryRelationDraft {
  return {
    kind: relation.kind,
    targetSlug: relation.targetSlug,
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

export function cloneMemoryCreateDraft(draft: MemoryCreateDraft): MemoryCreateDraft {
  return { ...cloneMemoryEditableDraft(draft), slug: draft.slug, scope: draft.scope, type: draft.type };
}

export function cloneMemoryCreateInput(input: MemoryCreateInput): MemoryCreateInput {
  return { ...input, draft: cloneMemoryCreateDraft(input.draft) };
}

export function cloneMemoryUpdateInput(input: MemoryUpdateInput): MemoryUpdateInput {
  return { ...input, draft: cloneMemoryEditableDraft(input.draft) };
}

export function cloneMemoryDeleteInput(input: MemoryDeleteInput): MemoryDeleteInput {
  return { ...input };
}

export function cloneMemoryAcceptInput(input: MemoryAcceptInput): MemoryAcceptInput {
  return { ...input };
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

export function cloneRetriableMemoryMutationInput(
  input: MemoryMutationInput,
): RetriableMemoryMutationInput | null {
  return input.action === 'delete' || input.action === 'accept' ? { ...input } : null;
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

export function memoryRelationDraftValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory relation draft must be an object';
  return enumValidationError(value.kind, MEMORY_RELATION_KINDS, 'Memory relation kind')
    ?? memorySlugValidationError(value.targetSlug);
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

export function memoryMatchValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory match must be an object';
  return enumValidationError(value.field, MEMORY_MATCH_FIELDS, 'Memory match field')
    ?? canonicalTextValidationError(value.excerpt, MEMORY_MATCH_EXCERPT_MAX_LENGTH + 6, 'Memory match excerpt');
}

function matchingExcerpt(value: string, normalizedQuery: string): string | null {
  const normalizedValue = value.toLocaleLowerCase('en-US');
  const matchIndex = normalizedValue.indexOf(normalizedQuery);
  if (matchIndex < 0) return null;
  const leadingRoom = Math.floor((MEMORY_MATCH_EXCERPT_MAX_LENGTH - normalizedQuery.length) / 2);
  const start = Math.max(0, matchIndex - leadingRoom);
  const end = Math.min(value.length, start + MEMORY_MATCH_EXCERPT_MAX_LENGTH);
  return `${start > 0 ? '...' : ''}${value.slice(start, end)}${end < value.length ? '...' : ''}`;
}

function memoryRelationCountsValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Memory relation counts must be an object';
  return nonNegativeIntegerValidationError(value.supersedes, 'Memory supersedes count')
    ?? nonNegativeIntegerValidationError(value.conflictsWith, 'Memory conflict count');
}

function canonicalStringArrayValidationError(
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

function memoryCursorValidationError(value: unknown): string | null {
  return value === null || (typeof value === 'string' && /^[1-9]\d*:(?:0|[1-9]\d*)$/.test(value))
    ? null
    : 'Memory cursor must be an opaque revision and offset token';
}

function memoryIdValidationError(value: unknown, label: string): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MEMORY_ID_MAX_LENGTH
    && value === value.trim()
    && /^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/.test(value)
    ? null
    : `${label} is invalid`;
}

function nullableMemoryIdValidationError(value: unknown, label: string): string | null {
  return value === null ? null : memoryIdValidationError(value, label);
}

function memorySlugValidationError(value: unknown): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MEMORY_SLUG_MAX_LENGTH
    && value === value.trim()
    && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
    ? null
    : 'Memory slug is invalid';
}

function workspacePathValidationError(value: unknown): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MEMORY_WORKSPACE_PATH_MAX_LENGTH
    && value === value.trim()
    ? null
    : 'Memory workspace path is invalid';
}

function canonicalTextValidationError(value: unknown, maximumLength: number, label: string): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= maximumLength
    && value === value.trim()
    ? null
    : `${label} is required, trimmed, and bounded`;
}

function nullableCanonicalTextValidationError(
  value: unknown,
  maximumLength: number,
  label: string,
): string | null {
  return value === null ? null : canonicalTextValidationError(value, maximumLength, label);
}

function timestampValidationError(value: unknown, label: string): string | null {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
    ? null
    : `${label} is invalid`;
}

function enumValidationError<T extends readonly string[]>(
  value: unknown,
  values: T,
  label: string,
): string | null {
  return typeof value === 'string' && values.includes(value as T[number])
    ? null
    : `${label} is invalid`;
}

function nonNegativeIntegerValidationError(value: unknown, label: string): string | null {
  return Number.isInteger(value) && (value as number) >= 0 ? null : `${label} must be non-negative`;
}

function positiveIntegerValidationError(value: unknown, label: string): string | null {
  return Number.isInteger(value) && (value as number) > 0 ? null : `${label} must be positive`;
}

function normalizeNullableText(value: string | null): string | null {
  if (value === null) return null;
  const normalized = value.trim();
  return normalized || null;
}

function parseMemoryCursor(cursor: string): { catalogRevision: number; offset: number } {
  const error = memoryCursorValidationError(cursor);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  const separator = cursor.indexOf(':');
  return {
    catalogRevision: Number.parseInt(cursor.slice(0, separator), 10),
    offset: Number.parseInt(cursor.slice(separator + 1), 10),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertNever(value: never): never {
  throw new Error(`Unhandled Memory value: ${String(value)}`);
}
