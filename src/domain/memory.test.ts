import { describe, expect, it } from 'vitest';
import {
  MEMORY_MATCH_EXCERPT_MAX_LENGTH,
  MEMORY_QUERY_MIN_LENGTH,
  MEMORY_SOURCE_QUOTE_MAX_LENGTH,
  cloneMemoryBrowsePage,
  cloneMemoryDetail,
  cloneMemoryEditableDraft,
  cloneMemoryMutationResult,
  createMemoryAcceptInput,
  createMemoryBrowseInput,
  createMemoryCreateInput,
  createMemoryDeleteInput,
  createMemoryMatch,
  createMemoryReadInput,
  createMemoryUpdateInput,
  memoryBrowseInputValidationError,
  memoryBrowsePageValidationError,
  memoryCursorFromOffset,
  memoryCursorOffset,
  memoryDetailValidationError,
  memoryIsVisibleInWorkspace,
  memoryMatchesFilters,
  memoryMutationInputValidationError,
  memoryMutationResultValidationError,
  mergeMemoryBrowsePages,
  memoryRelationKindLabel,
  memoryScopeLabel,
  memoryTypeLabel,
  resolveMemoryConfidence,
  type MemoryBrowsePage,
  type MemoryCreateDraft,
  type MemoryDetail,
} from './memory';

const WORKSPACE = '/mock/workspace';

function createDetail(overrides: Partial<MemoryDetail> = {}): MemoryDetail {
  return {
    id: 'memory:project-boundary',
    slug: 'project-boundary',
    scope: 'project',
    workspacePath: WORKSPACE,
    type: 'project',
    description: 'Keep Memory browsing behind a typed frontend service.',
    confidence: 'high',
    confidenceAutoDowngraded: false,
    sourceQuote: 'The view consumes domain values rather than storage rows.',
    createdAt: '2026-07-20T08:00:00.000Z',
    updatedAt: '2026-07-21T09:00:00.000Z',
    relationCounts: { supersedes: 1, conflictsWith: 0 },
    body: 'The Memory browser must remain read-only and replaceable. Long details stay detached.',
    reasoning: 'This keeps the future backend adapter independent from React.',
    aliases: ['memory api', 'typed browser'],
    relations: [{
      kind: 'supersedes',
      targetId: 'memory:old-boundary',
      targetSlug: 'old-boundary',
      targetDescription: 'The earlier untyped browser draft.',
      availability: 'available',
    }],
    ...overrides,
    revision: overrides.revision ?? 1,
    reviewStatus: overrides.reviewStatus ?? 'reviewed',
  };
}

describe('memory domain', () => {
  it('normalizes and validates browse/read inputs', () => {
    expect(createMemoryBrowseInput(WORKSPACE, '  Typed   Browser  ', 'project', 'reference', '3:20', 10)).toEqual({
      workspacePath: WORKSPACE,
      query: 'typed browser',
      scopeFilter: 'project',
      typeFilter: 'reference',
      cursor: '3:20',
      limit: 10,
    });
    expect(createMemoryReadInput(WORKSPACE, 'memory:project-boundary')).toEqual({
      workspacePath: WORKSPACE,
      memoryId: 'memory:project-boundary',
    });
    expect(() => createMemoryBrowseInput(WORKSPACE, '', 'all', 'all', '-1')).toThrow(/cursor/i);
    expect(() => createMemoryReadInput(' ', 'memory:project-boundary')).toThrow(/workspace/i);
  });

  it('rejects Memory queries shorter than MEMORY_QUERY_MIN_LENGTH', () => {
    // Empty query is the "browse all" sentinel and must pass validation.
    expect(memoryBrowseInputValidationError({
      workspacePath: WORKSPACE,
      query: '',
      scopeFilter: 'all',
      typeFilter: 'all',
      cursor: null,
      limit: 20,
    })).toBeNull();

    // Non-empty queries below the trigram minimum (3 codepoints) must reject
    // with the exact message the Rust backend returns.
    for (const query of ['a', 'ab', '连']) {
      expect(memoryBrowseInputValidationError({
        workspacePath: WORKSPACE,
        query,
        scopeFilter: 'all',
        typeFilter: 'all',
        cursor: null,
        limit: 20,
      })).toBe('Memory query must be at least 3 characters');
      expect(() => createMemoryBrowseInput(WORKSPACE, query)).toThrow(
        /Memory query must be at least 3 characters/,
      );
    }

    // Boundary: exactly MEMORY_QUERY_MIN_LENGTH codepoints passes through.
    expect(MEMORY_QUERY_MIN_LENGTH).toBe(3);
    expect(memoryBrowseInputValidationError({
      workspacePath: WORKSPACE,
      query: 'abc',
      scopeFilter: 'all',
      typeFilter: 'all',
      cursor: null,
      limit: 20,
    })).toBeNull();
    expect(memoryBrowseInputValidationError({
      workspacePath: WORKSPACE,
      query: '连接池',
      scopeFilter: 'all',
      typeFilter: 'all',
      cursor: null,
      limit: 20,
    })).toBeNull();
  });

  it('matches every approved field and returns one typed bounded excerpt', () => {
    const detail = createDetail();
    expect(createMemoryMatch(detail, 'project-boundary')).toEqual({
      field: 'slug',
      excerpt: 'project-boundary',
    });
    expect(createMemoryMatch(detail, 'typed frontend service')).toEqual({
      field: 'description',
      excerpt: detail.description,
    });
    expect(createMemoryMatch(detail, 'typed browser')).toEqual({
      field: 'alias',
      excerpt: 'typed browser',
    });
    expect(createMemoryMatch(detail, 'replaceable')).toEqual({
      field: 'body',
      excerpt: detail.body,
    });
    expect(createMemoryMatch(detail, 'the view consumes')).toEqual({
      field: 'source-quote',
      excerpt: detail.sourceQuote,
    });

    const longBody = `${'leading context '.repeat(20)}bounded marker${' trailing context'.repeat(20)}`;
    const bounded = createMemoryMatch(createDetail({ body: longBody }), 'bounded marker');
    expect(bounded).toMatchObject({ field: 'body' });
    expect(bounded!.excerpt.length).toBeLessThanOrEqual(MEMORY_MATCH_EXCERPT_MAX_LENGTH + 6);
    expect(bounded!.excerpt).toMatch(/^\.\.\..*\.\.\.$/);
    expect(createMemoryMatch(detail, 'absent')).toBeNull();
    expect(createMemoryMatch(detail, '')).toBeNull();
  });

  it('validates relation counts and workspace ownership', () => {
    expect(memoryDetailValidationError(createDetail())).toBeNull();
    expect(memoryDetailValidationError(createDetail({
      relationCounts: { supersedes: 0, conflictsWith: 0 },
    }))).toMatch(/relation counts/i);
    expect(memoryDetailValidationError(createDetail({
      scope: 'global',
      workspacePath: WORKSPACE,
    }))).toMatch(/global memory/i);
  });

  it('keeps scopes and filter intersections explicit', () => {
    const project = createDetail();
    const global = createDetail({
      id: 'memory:global-preference',
      slug: 'global-preference',
      scope: 'global',
      workspacePath: null,
      type: 'user',
    });
    expect(memoryIsVisibleInWorkspace(project, WORKSPACE)).toBe(true);
    expect(memoryIsVisibleInWorkspace(project, '/another/workspace')).toBe(false);
    expect(memoryIsVisibleInWorkspace(global, '/another/workspace')).toBe(true);
    expect(memoryMatchesFilters(project, 'project', 'project')).toBe(true);
    expect(memoryMatchesFilters(project, 'global', 'project')).toBe(false);
  });

  it('validates and deeply clones browse pages', () => {
    const detail = createDetail();
    const page: MemoryBrowsePage = {
      catalogRevision: 1,
      workspacePath: WORKSPACE,
      normalizedQuery: 'typed browser',
      scopeFilter: 'all',
      typeFilter: 'all',
      items: [{
        memory: detail,
        match: createMemoryMatch(detail, 'typed browser'),
      }],
      total: 2,
      nextCursor: '1:1',
    };
    expect(memoryBrowsePageValidationError(page)).toBeNull();
    const clone = cloneMemoryBrowsePage(page);
    clone.items[0].memory.relationCounts.supersedes = 9;
    clone.items[0].match!.excerpt = 'changed';
    expect(page.items[0].memory.relationCounts.supersedes).toBe(1);
    expect(page.items[0].match!.excerpt).toBe('typed browser');
  });

  it('rejects malformed page correspondence metadata', () => {
    const detail = createDetail();
    expect(memoryBrowsePageValidationError({
      catalogRevision: 1,
      workspacePath: WORKSPACE,
      normalizedQuery: '',
      scopeFilter: 'all',
      typeFilter: 'all',
      items: [{ memory: detail, match: { field: 'body', excerpt: 'unexpected' } }],
      total: 1,
      nextCursor: null,
    })).toMatch(/unfiltered/i);
    expect(memoryBrowsePageValidationError({
      catalogRevision: 1,
      workspacePath: '/another/workspace',
      normalizedQuery: '',
      scopeFilter: 'all',
      typeFilter: 'all',
      items: [{ memory: detail, match: null }],
      total: 1,
      nextCursor: null,
    })).toMatch(/outside/i);
  });

  it('merges only non-overlapping pages from the same browse intent', () => {
    const firstMemory = createDetail();
    const secondMemory = createDetail({
      id: 'memory:second-page',
      slug: 'second-page',
      relationCounts: { supersedes: 0, conflictsWith: 0 },
      relations: [],
    });
    const first: MemoryBrowsePage = {
      catalogRevision: 1,
      workspacePath: WORKSPACE,
      normalizedQuery: '',
      scopeFilter: 'all',
      typeFilter: 'all',
      items: [{ memory: firstMemory, match: null }],
      total: 2,
      nextCursor: '1:1',
    };
    const second: MemoryBrowsePage = {
      ...first,
      items: [{ memory: secondMemory, match: null }],
      nextCursor: null,
    };
    expect(mergeMemoryBrowsePages(first, second).items.map((item) => item.memory.id)).toEqual([
      firstMemory.id,
      secondMemory.id,
    ]);
    expect(() => mergeMemoryBrowsePages(first, first)).toThrow(/duplicate/i);
    expect(() => mergeMemoryBrowsePages(first, { ...second, typeFilter: 'project' })).toThrow(/intent/i);
  });

  it('returns detached detail collections and stable presentation labels', () => {
    const detail = createDetail();
    const clone = cloneMemoryDetail(detail);
    const editableDraft = cloneMemoryEditableDraft(detail);
    clone.aliases.push('new alias');
    clone.relations[0].targetDescription = 'changed';
    editableDraft.aliases.push('editable alias');
    editableDraft.relations[0].targetSlug = 'editable-target';
    expect(detail.aliases).toEqual(['memory api', 'typed browser']);
    expect(detail.relations[0].targetDescription).toBe('The earlier untyped browser draft.');
    expect(editableDraft).not.toHaveProperty('id');
    expect(editableDraft).not.toHaveProperty('slug');
    expect(editableDraft.relations[0]).not.toHaveProperty('targetId');
    expect(editableDraft.relations[0]).not.toHaveProperty('availability');
    expect(detail.aliases).not.toContain('editable alias');
    expect(detail.relations[0].targetSlug).toBe('old-boundary');
    expect(memoryScopeLabel('project')).toBe('当前项目');
    expect(memoryTypeLabel('reference')).toBe('参考资料');
    expect(memoryRelationKindLabel('conflicts-with')).toBe('冲突');
  });

  it('treats cursors as opaque validated offsets', () => {
    expect(memoryCursorOffset(null)).toBe(0);
    expect(memoryCursorOffset('3:20')).toBe(20);
    expect(memoryCursorOffset('3:20', 3)).toBe(20);
    expect(() => memoryCursorOffset('3:20', 4)).toThrow(/stale/i);
    expect(memoryCursorFromOffset(20, 21, 3)).toBe('3:20');
    expect(memoryCursorFromOffset(21, 21, 3)).toBeNull();
  });

  it('normalizes and validates typed mutation inputs without exposing daily create', () => {
    const draft: MemoryCreateDraft = {
      slug: '  New-Memory  ',
      scope: 'project',
      type: 'reference',
      description: '  A typed mutation draft.  ',
      body: '  Canonical body.  ',
      confidence: 'high',
      sourceQuote: '  Exact source quote.  ',
      reasoning: '  Stable reasoning.  ',
      aliases: ['  Typed Draft  ', 'mutation'],
      relations: [{ kind: 'conflicts-with', targetSlug: '  Old-Memory  ' }],
    };
    expect(createMemoryCreateInput(WORKSPACE, 3, draft)).toEqual({
      action: 'create',
      workspacePath: WORKSPACE,
      expectedCatalogRevision: 3,
      draft: {
        slug: 'new-memory',
        scope: 'project',
        type: 'reference',
        description: 'A typed mutation draft.',
        body: 'Canonical body.',
        confidence: 'high',
        sourceQuote: 'Exact source quote.',
        reasoning: 'Stable reasoning.',
        aliases: ['Typed Draft', 'mutation'],
        relations: [{ kind: 'conflicts-with', targetSlug: 'old-memory' }],
      },
    });
    expect(createMemoryUpdateInput(WORKSPACE, 'memory:project-boundary', 2, {
      ...draft,
      relations: [],
    })).toMatchObject({ action: 'update', expectedMemoryRevision: 2 });
    expect(createMemoryDeleteInput(WORKSPACE, 'memory:project-boundary', 3, 2))
      .toMatchObject({ action: 'delete', expectedCatalogRevision: 3, expectedMemoryRevision: 2 });
    expect(createMemoryAcceptInput(WORKSPACE, 'memory:project-boundary', 2))
      .toMatchObject({ action: 'accept', expectedMemoryRevision: 2 });

    expect(() => createMemoryCreateInput(WORKSPACE, 1, {
      ...draft,
      type: 'daily' as never,
    })).toThrow(/writable type/i);
    expect(() => createMemoryCreateInput(WORKSPACE, 1, {
      ...draft,
      slug: 'same-memory',
      relations: [{ kind: 'conflicts-with', targetSlug: 'same-memory' }],
    })).toThrow(/itself/i);
    expect(() => createMemoryCreateInput(WORKSPACE, 1, {
      ...draft,
      sourceQuote: 'x'.repeat(MEMORY_SOURCE_QUOTE_MAX_LENGTH + 1),
    })).toThrow(/source quote/i);
    expect(() => createMemoryCreateInput(WORKSPACE, 1, {
      ...draft,
      relations: [
        { kind: 'conflicts-with', targetSlug: 'old-memory' },
        { kind: 'conflicts-with', targetSlug: 'old-memory' },
      ],
    })).toThrow(/duplicate/i);
    expect(memoryMutationInputValidationError({
      ...createMemoryAcceptInput(WORKSPACE, 'memory:project-boundary', 2),
      expectedMemoryRevision: 0,
    })).toMatch(/positive/i);
  });

  it('canonicalizes confidence evidence and deeply validates mutation results', () => {
    expect(resolveMemoryConfidence('high', 'quoted evidence')).toEqual({
      confidence: 'high', confidenceAutoDowngraded: false,
    });
    expect(resolveMemoryConfidence('high', 'tiny')).toEqual({
      confidence: 'medium', confidenceAutoDowngraded: true,
    });
    expect(resolveMemoryConfidence('high', null)).toEqual({
      confidence: 'low', confidenceAutoDowngraded: true,
    });
    expect(resolveMemoryConfidence('medium', null)).toEqual({
      confidence: 'low', confidenceAutoDowngraded: true,
    });

    const result = {
      action: 'update' as const,
      catalogRevision: 2,
      memory: createDetail({ revision: 2, reviewStatus: 'unreviewed' }),
    };
    expect(memoryMutationResultValidationError(result)).toBeNull();
    const detached = cloneMemoryMutationResult(result);
    if (detached.action !== 'update') throw new Error('Expected update result');
    detached.memory.aliases.push('detached');
    expect(result.memory.aliases).not.toContain('detached');
    expect(memoryMutationResultValidationError({ ...result, catalogRevision: 0 })).toMatch(/positive/i);
    expect(memoryDetailValidationError(createDetail({ revision: 0 }))).toMatch(/revision/i);
  });
});
