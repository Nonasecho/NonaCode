import { describe, expect, it } from 'vitest';
import { createMemoryBrowseInput, createMemoryReadInput, type MemoryDetail } from '../domain/memory';
import { createEmptyMemoryFixtures, createMemoryFixtures } from './fixtures/memoryFixtures';
import { MockMemoryStore } from './MockMemoryStore';

const WORKSPACE = '/mock/workspace';

describe('MockMemoryStore', () => {
  it('combines globals with only the active workspace project entries', () => {
    const store = new MockMemoryStore();
    const page = store.browse(createMemoryBrowseInput(WORKSPACE));
    expect(page.total).toBe(9);
    expect(page.items.some((item) => item.memory.id === 'memory:response-style-preference')).toBe(true);
    expect(page.items.some((item) => item.memory.id === 'memory:windows-path-handling')).toBe(false);
    expect(page.items.every((item) => (
      item.memory.scope === 'global' || item.memory.workspacePath === WORKSPACE
    ))).toBe(true);
  });

  it('intersects filters, searches multilingual fields, and paginates stably', () => {
    const store = new MockMemoryStore();
    const filtered = store.browse(createMemoryBrowseInput(WORKSPACE, '', 'project', 'reference'));
    expect(filtered.items.map((item) => item.memory.slug)).toEqual([
      'chinese-search-notes',
      'production-search-parity',
    ]);
    const searched = store.browse(createMemoryBrowseInput(WORKSPACE, '检索边界'));
    expect(searched).toMatchObject({ total: 1, normalizedQuery: '检索边界' });
    expect(searched.items[0]).toMatchObject({
      memory: { slug: 'chinese-search-notes' },
      match: { field: 'alias', excerpt: '检索边界' },
    });
    const first = store.browse(createMemoryBrowseInput(WORKSPACE, '', 'all', 'all', null, 3));
    const second = store.browse(createMemoryBrowseInput(WORKSPACE, '', 'all', 'all', first.nextCursor, 3));
    expect(first.nextCursor).toBe('3');
    expect(new Set([...first.items, ...second.items].map((item) => item.memory.id)).size).toBe(6);
  });

  it('reads available and missing relation projections without leaking mutable state', () => {
    const store = new MockMemoryStore();
    const current = store.read(createMemoryReadInput(WORKSPACE, 'memory:mock-first-memory-browser'));
    expect(current.relations[0]).toMatchObject({
      kind: 'supersedes',
      targetId: 'memory:untyped-memory-draft',
      availability: 'available',
    });
    const global = store.read(createMemoryReadInput(WORKSPACE, 'memory:verify-boundaries-before-action'));
    expect(global.relations[0]).toMatchObject({
      kind: 'conflicts-with', targetId: null, availability: 'missing',
    });
    current.aliases.push('changed');
    current.relations[0].targetDescription = 'changed';
    expect(store.read(createMemoryReadInput(WORKSPACE, current.id)).aliases).not.toContain('changed');
    expect(store.read(createMemoryReadInput(WORKSPACE, current.id)).relations[0].targetDescription)
      .not.toBe('changed');
  });

  it('rejects cross-workspace reads and cursors beyond the filtered result', () => {
    const store = new MockMemoryStore();
    expect(() => store.read(createMemoryReadInput(
      WORKSPACE,
      'memory:windows-path-handling',
    ))).toThrow(/not found/i);
    expect(() => store.browse(createMemoryBrowseInput(WORKSPACE, '', 'project', 'daily', '1')))
      .toThrow(/cursor exceeds/i);
  });

  it('resets fixtures, advances generation, and supports an explicit empty store', () => {
    const store = new MockMemoryStore();
    const generation = store.getGeneration();
    const detached = store.readAll();
    detached.length = 0;
    expect(store.readAll()).toHaveLength(11);
    store.reset();
    expect(store.getGeneration()).toBe(generation + 1);
    expect(() => store.assertGeneration(generation)).toThrow(/changed/i);
    expect(new MockMemoryStore(createEmptyMemoryFixtures).browse(createMemoryBrowseInput(WORKSPACE)))
      .toMatchObject({ items: [], total: 0, nextCursor: null });
  });

  it('rejects inconsistent available relation targets at fixture load', () => {
    const broken = createMemoryFixtures();
    const source = broken.find((memory) => memory.id === 'memory:mock-first-memory-browser')!;
    source.relations[0].targetDescription = 'Wrong target';
    expect(() => new MockMemoryStore(() => broken as MemoryDetail[])).toThrow(/relation target/i);

    const crossWorkspace = createMemoryFixtures();
    const global = crossWorkspace.find((memory) => memory.id === 'memory:response-style-preference')!;
    const project = crossWorkspace.find((memory) => memory.id === 'memory:mock-first-memory-browser')!;
    global.relations = [{
      kind: 'supersedes',
      targetId: project.id,
      targetSlug: project.slug,
      targetDescription: project.description,
      availability: 'available',
    }];
    global.relationCounts = { supersedes: 1, conflictsWith: 0 };
    expect(() => new MockMemoryStore(() => crossWorkspace as MemoryDetail[]))
      .toThrow(/workspace visibility/i);
  });
});
