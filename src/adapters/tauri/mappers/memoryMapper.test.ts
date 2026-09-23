import { describe, expect, it } from 'vitest';
import {
  MEMORY_PAGE_LIMIT_MAX,
  normalizeMemoryQuery,
  type MemoryDetail,
} from '../../../domain/memory';
import { createMemoryFixtures } from '../../../mocks/fixtures/memoryFixtures';
import { AppError } from '../../../shared/types';
import {
  mapMemoryAcceptResultIpc,
  mapMemoryBrowsePageIpc,
  mapMemoryCreateResultIpc,
  mapMemoryDeleteResultIpc,
  mapMemoryDetailIpc,
  mapMemoryUpdateResultIpc,
} from './memoryMapper';

const WORKSPACE_PATH = '/mock/workspace';
const SEARCH_QUERY = normalizeMemoryQuery('Index Rebuild');
const EMPTY_QUERY = normalizeMemoryQuery('');

function globalMemories(): MemoryDetail[] {
  return createMemoryFixtures().filter((memory) => memory.scope === 'global');
}

function relatedMemory(): MemoryDetail {
  const memory = globalMemories().find((candidate) => candidate.relations.length > 0);
  if (!memory) throw new Error('the Memory fixture must include a memory with relations');
  return memory;
}

// The Rust browse row serializes its optional match metadata as `matchField`
// (`MemoryBrowseItemRow` in services/memory/store.rs) while the domain calls the
// mapped field `match`. Both names appear below on purpose: `matchField` in every
// wire payload, `match` in every assertion about the mapped value.
// A page is either a search result — a non-empty normalized query, and every row
// carrying match metadata — or an unfiltered listing, where no row may carry any.
// The domain rejects both mixes, so the builders below keep the two shapes apart.
function browsePagePayload(
  overrides: Partial<Record<string, unknown>> = {},
): Record<string, unknown> {
  const [first, second] = globalMemories();
  return {
    catalogRevision: 4,
    workspacePath: WORKSPACE_PATH,
    normalizedQuery: SEARCH_QUERY,
    scopeFilter: 'all',
    typeFilter: 'all',
    items: [
      { memory: first, matchField: { field: 'slug', excerpt: '...rebuildable index...' } },
      { memory: second, matchField: { field: 'source-quote', excerpt: 'Index damage or loss' } },
    ],
    total: 2,
    nextCursor: null,
    ...overrides,
  };
}

function unfilteredPagePayload(
  overrides: Partial<Record<string, unknown>> = {},
): Record<string, unknown> {
  const [first, second] = globalMemories();
  return {
    ...browsePagePayload(),
    normalizedQuery: EMPTY_QUERY,
    items: [
      { memory: first, matchField: null },
      { memory: second, matchField: null },
    ],
    ...overrides,
  };
}

describe('mapMemoryBrowsePageIpc', () => {
  it('maps a valid search page into detached domain data', () => {
    const payload = browsePagePayload();
    const page = mapMemoryBrowsePageIpc(payload);

    expect(page).toMatchObject({
      catalogRevision: 4,
      workspacePath: WORKSPACE_PATH,
      normalizedQuery: SEARCH_QUERY,
      scopeFilter: 'all',
      typeFilter: 'all',
      total: 2,
      nextCursor: null,
    });
    expect(page.items).toHaveLength(2);
    expect(page.items[0].match).toEqual({ field: 'slug', excerpt: '...rebuildable index...' });
    expect(page.items[1].match).toEqual({ field: 'source-quote', excerpt: 'Index damage or loss' });
    expect(page.items[0].memory).toMatchObject({
      id: 'memory:response-style-preference',
      scope: 'global',
      type: 'user',
      confidence: 'high',
      reviewStatus: 'reviewed',
      relationCounts: { supersedes: 0, conflictsWith: 0 },
    });
    expect(page).not.toBe(payload);
    expect(page.items).not.toBe(payload.items);
    expect(page.items[0]).not.toBe((payload.items as unknown[])[0]);
  });

  it('reads the match metadata from matchField, so a row using the domain name loses it', () => {
    const [first] = globalMemories();

    // `match` is the mapped name, not the wire name: a row that sends it looks like
    // a search hit with no metadata, which the domain refuses on a search page.
    expect(() => mapMemoryBrowsePageIpc(browsePagePayload({
      items: [{ memory: first, match: { field: 'slug', excerpt: 'x' } }],
      total: 1,
    }))).toThrow(/Invalid memory browse page payload/);

    // A row with neither key is the same thing.
    expect(() => mapMemoryBrowsePageIpc(browsePagePayload({
      items: [{ memory: first }],
      total: 1,
    }))).toThrow(/Invalid memory browse page payload/);

    // On an unfiltered listing neither spelling produces a match either.
    const listing = mapMemoryBrowsePageIpc(unfilteredPagePayload({
      items: [{ memory: first, match: { field: 'slug', excerpt: 'x' } }],
      total: 1,
    }));
    expect(listing.items[0].match).toBeNull();
  });
  it('maps an unfiltered listing whose rows carry no match metadata', () => {
    const page = mapMemoryBrowsePageIpc(unfilteredPagePayload());

    expect(page.normalizedQuery).toBe('');
    expect(page.items.map((item) => item.match)).toEqual([null, null]);
  });

  it('maps a cursor, a null workspace scope and the relation counts of a related row', () => {
    const related = relatedMemory();
    const page = mapMemoryBrowsePageIpc(browsePagePayload({
      items: [{ memory: related, matchField: { field: 'alias', excerpt: 'scope before mutation' } }],
      total: 1,
      nextCursor: '4:2',
    }));

    expect(page.nextCursor).toBe('4:2');
    expect(page.items[0].memory.relationCounts).toEqual({ supersedes: 0, conflictsWith: 1 });
    expect(page.items[0].memory.workspacePath).toBeNull();
    expect(page.items[0].match?.field).toBe('alias');
  });

  it('rejects payloads that are not records or carry malformed scalars', () => {
    expect(() => mapMemoryBrowsePageIpc(null)).toThrow(AppError);
    expect(() => mapMemoryBrowsePageIpc([])).toThrow(AppError);
    expect(() => mapMemoryBrowsePageIpc(browsePagePayload({ catalogRevision: '4' }))).toThrow(AppError);
    expect(() => mapMemoryBrowsePageIpc(browsePagePayload({ total: '2' }))).toThrow(AppError);
    expect(() => mapMemoryBrowsePageIpc(browsePagePayload({ nextCursor: 2 }))).toThrow(AppError);
    expect(() => mapMemoryBrowsePageIpc(browsePagePayload({ workspacePath: null }))).toThrow(AppError);
    expect(() => mapMemoryBrowsePageIpc(browsePagePayload({ items: null }))).toThrow(AppError);
  });

  it('rejects enum drift in the filters and in the match field', () => {
    expect(() => mapMemoryBrowsePageIpc(browsePagePayload({ scopeFilter: 'workspace' }))).toThrow(AppError);
    expect(() => mapMemoryBrowsePageIpc(browsePagePayload({ typeFilter: 'note' }))).toThrow(AppError);
    expect(() => mapMemoryBrowsePageIpc(browsePagePayload({
      items: [{ memory: globalMemories()[0], matchField: { field: 'title', excerpt: 'x' } }],
      total: 1,
    }))).toThrow(AppError);    expect(() => mapMemoryBrowsePageIpc(browsePagePayload({
      items: [{ memory: globalMemories()[0], matchField: 'slug' }],
      total: 1,
    }))).toThrow(AppError);
  });

  it('rejects rows whose required fields or nested counts are missing', () => {
    const withRow = (memory: unknown) => unfilteredPagePayload({
      items: [{ memory, matchField: null }],
      total: 1,
    });

    const missingConfidence = { ...globalMemories()[0] } as Record<string, unknown>;
    delete missingConfidence.confidence;
    expect(() => mapMemoryBrowsePageIpc(withRow(missingConfidence))).toThrow(AppError);

    expect(() => mapMemoryBrowsePageIpc(withRow({
      ...globalMemories()[0],
      relationCounts: undefined,
    }))).toThrow(AppError);

    expect(() => mapMemoryBrowsePageIpc(withRow({
      ...globalMemories()[0],
      relationCounts: { supersedes: 0 },
    }))).toThrow(AppError);

    expect(() => mapMemoryBrowsePageIpc(withRow({
      ...globalMemories()[0],
      reviewStatus: 'pending',
    }))).toThrow(AppError);
  });

  it('rejects the two mixed search shapes the domain forbids', () => {
    // A search result row without match metadata.
    expect(() => mapMemoryBrowsePageIpc(browsePagePayload({
      items: [{ memory: globalMemories()[0], matchField: null }],
      total: 1,
    }))).toThrow(/Invalid memory browse page payload/);

    // Match metadata on an unfiltered listing.
    expect(() => mapMemoryBrowsePageIpc(unfilteredPagePayload({
      items: [{ memory: globalMemories()[0], matchField: { field: 'slug', excerpt: 'x' } }],
      total: 1,
    }))).toThrow(/Invalid memory browse page payload/);
  });

  it('rejects payloads that violate the remaining browse page invariants', () => {
    // A query that is not in the canonical normalized form is not a result page.
    expect(() => mapMemoryBrowsePageIpc(browsePagePayload({ normalizedQuery: '  Index   Rebuild ' })))
      .toThrow(/Invalid memory browse page payload/);

    // The reported total can never be smaller than the page it describes.
    expect(() => mapMemoryBrowsePageIpc(browsePagePayload({ total: 1 })))
      .toThrow(/Invalid memory browse page payload/);

    expect(() => mapMemoryBrowsePageIpc(browsePagePayload({ nextCursor: 'not a cursor' })))
      .toThrow(/Invalid memory browse page payload/);

    // The same Memory twice in one page.
    const repeated = globalMemories()[0];
    expect(() => mapMemoryBrowsePageIpc(browsePagePayload({
      items: [
        { memory: repeated, matchField: { field: 'slug', excerpt: 'x' } },
        { memory: repeated, matchField: { field: 'slug', excerpt: 'x' } },
      ],
      total: 2,
    }))).toThrow(/Invalid memory browse page payload/);

    const oversized = Array.from({ length: MEMORY_PAGE_LIMIT_MAX + 1 }, (_, index) => ({
      memory: { ...repeated, id: `memory:bulk-${index}`, slug: `bulk-${index}` },
      match: { field: 'slug', excerpt: 'x' },
    }));
    expect(() => mapMemoryBrowsePageIpc(browsePagePayload({ items: oversized, total: oversized.length })))
      .toThrow(/Invalid memory browse page payload/);
  });
});

describe('mapMemoryDetailIpc', () => {
  it('maps nullable and nested fields into detached domain data', () => {
    const source = relatedMemory();
    const detail = mapMemoryDetailIpc(source);

    expect(detail).toMatchObject({
      id: source.id,
      slug: source.slug,
      reviewStatus: source.reviewStatus,
      reasoning: source.reasoning,
    });
    expect(detail.aliases).toEqual(source.aliases);
    expect(detail.aliases).not.toBe(source.aliases);
    expect(detail.relations).toEqual(source.relations);
    expect(detail.relations[0]).not.toBe(source.relations[0]);
  });

  it('accepts null reasoning and a null workspace scope', () => {
    const withNullReasoning = globalMemories().find((memory) => memory.reasoning === null);
    const detail = mapMemoryDetailIpc(withNullReasoning);

    expect(detail.reasoning).toBeNull();
    expect(detail.workspacePath).toBeNull();
  });

  it('rejects a non-string alias and a relation with an unknown kind', () => {
    const source = relatedMemory();

    expect(() => mapMemoryDetailIpc({ ...source, aliases: [1] })).toThrow(AppError);
    expect(() => mapMemoryDetailIpc({ ...source, aliases: 'alias' })).toThrow(AppError);
    expect(() => mapMemoryDetailIpc({
      ...source,
      relations: [{ ...source.relations[0], kind: 'blocks' }],
    })).toThrow(AppError);
    expect(() => mapMemoryDetailIpc({
      ...source,
      relations: [{ ...source.relations[0], availability: 'unknown' }],
    })).toThrow(AppError);
    expect(() => mapMemoryDetailIpc({ ...source, relationCounts: 'many' })).toThrow(AppError);
  });
});

describe('memory mutation result mappers', () => {
  const detail = globalMemories()[0];

  it('maps each mutation result and keeps the domain payload detached', () => {
    const create = mapMemoryCreateResultIpc({ action: 'create', catalogRevision: 5, memory: detail });
    expect(create.action).toBe('create');
    expect(create.catalogRevision).toBe(5);
    expect(create.memory.id).toBe(detail.id);
    expect(create.memory).not.toBe(detail);

    expect(mapMemoryUpdateResultIpc({ action: 'update', catalogRevision: 6, memory: detail }).action)
      .toBe('update');
    expect(mapMemoryAcceptResultIpc({ action: 'accept', catalogRevision: 7, memory: detail }).action)
      .toBe('accept');

    const deleted = mapMemoryDeleteResultIpc({
      action: 'delete',
      catalogRevision: 8,
      deletedMemoryId: 'memory:gone',
    });
    expect(deleted).toEqual({
      action: 'delete',
      catalogRevision: 8,
      deletedMemoryId: 'memory:gone',
    });
  });

  it('pins the action discriminator so one result cannot answer another command', () => {
    expect(() => mapMemoryCreateResultIpc({ action: 'update', catalogRevision: 5, memory: detail }))
      .toThrow(AppError);
    expect(() => mapMemoryUpdateResultIpc({ action: 'create', catalogRevision: 5, memory: detail }))
      .toThrow(AppError);
    expect(() => mapMemoryAcceptResultIpc({ action: 'delete', catalogRevision: 5, memory: detail }))
      .toThrow(AppError);
    expect(() => mapMemoryDeleteResultIpc({
      action: 'delete',
      catalogRevision: 8,
      deletedMemoryId: 1,
    })).toThrow(AppError);
  });

  it('rejects a nested memory that is not an object', () => {
    expect(() => mapMemoryCreateResultIpc({ action: 'create', catalogRevision: 5, memory: 'x' }))
      .toThrow(AppError);
    expect(() => mapMemoryCreateResultIpc({ action: 'create', catalogRevision: 5 }))
      .toThrow(AppError);
  });
});
