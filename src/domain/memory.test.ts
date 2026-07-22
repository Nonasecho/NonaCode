import { describe, expect, it } from 'vitest';
import {
  MEMORY_MATCH_EXCERPT_MAX_LENGTH,
  cloneMemoryBrowsePage,
  cloneMemoryDetail,
  createMemoryBrowseInput,
  createMemoryMatch,
  createMemoryReadInput,
  memoryBrowsePageValidationError,
  memoryCursorFromOffset,
  memoryCursorOffset,
  memoryDetailValidationError,
  memoryIsVisibleInWorkspace,
  memoryMatchesFilters,
  mergeMemoryBrowsePages,
  memoryRelationKindLabel,
  memoryScopeLabel,
  memoryTypeLabel,
  type MemoryBrowsePage,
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
  };
}

describe('memory domain', () => {
  it('normalizes and validates browse/read inputs', () => {
    expect(createMemoryBrowseInput(WORKSPACE, '  Typed   Browser  ', 'project', 'reference', '20', 10)).toEqual({
      workspacePath: WORKSPACE,
      query: 'typed browser',
      scopeFilter: 'project',
      typeFilter: 'reference',
      cursor: '20',
      limit: 10,
    });
    expect(createMemoryReadInput(WORKSPACE, 'memory:project-boundary')).toEqual({
      workspacePath: WORKSPACE,
      memoryId: 'memory:project-boundary',
    });
    expect(() => createMemoryBrowseInput(WORKSPACE, '', 'all', 'all', '-1')).toThrow(/cursor/i);
    expect(() => createMemoryReadInput(' ', 'memory:project-boundary')).toThrow(/workspace/i);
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
      workspacePath: WORKSPACE,
      normalizedQuery: 'typed browser',
      scopeFilter: 'all',
      typeFilter: 'all',
      items: [{
        memory: detail,
        match: createMemoryMatch(detail, 'typed browser'),
      }],
      total: 2,
      nextCursor: '1',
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
      workspacePath: WORKSPACE,
      normalizedQuery: '',
      scopeFilter: 'all',
      typeFilter: 'all',
      items: [{ memory: detail, match: { field: 'body', excerpt: 'unexpected' } }],
      total: 1,
      nextCursor: null,
    })).toMatch(/unfiltered/i);
    expect(memoryBrowsePageValidationError({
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
      workspacePath: WORKSPACE,
      normalizedQuery: '',
      scopeFilter: 'all',
      typeFilter: 'all',
      items: [{ memory: firstMemory, match: null }],
      total: 2,
      nextCursor: '1',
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
    clone.aliases.push('new alias');
    clone.relations[0].targetDescription = 'changed';
    expect(detail.aliases).toEqual(['memory api', 'typed browser']);
    expect(detail.relations[0].targetDescription).toBe('The earlier untyped browser draft.');
    expect(memoryScopeLabel('project')).toBe('当前项目');
    expect(memoryTypeLabel('reference')).toBe('参考资料');
    expect(memoryRelationKindLabel('conflicts-with')).toBe('冲突');
  });

  it('treats cursors as opaque validated offsets', () => {
    expect(memoryCursorOffset(null)).toBe(0);
    expect(memoryCursorOffset('20')).toBe(20);
    expect(memoryCursorFromOffset(20, 21)).toBe('20');
    expect(memoryCursorFromOffset(21, 21)).toBeNull();
  });
});
