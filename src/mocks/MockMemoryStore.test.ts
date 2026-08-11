import { describe, expect, it } from 'vitest';
import {
  createMemoryAcceptInput,
  createMemoryBrowseInput,
  createMemoryCreateInput,
  createMemoryDeleteInput,
  createMemoryReadInput,
  createMemoryUpdateInput,
  type MemoryCreateDraft,
  type MemoryDetail,
  type MemoryEditableDraft,
} from '../domain/memory';
import { createEmptyMemoryFixtures, createMemoryFixtures } from './fixtures/memoryFixtures';
import { MockMemoryStore } from './MockMemoryStore';

const WORKSPACE = '/mock/workspace';
const POSIX_WORKSPACE = '/home/user/projects/posix-project';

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
    expect(first.nextCursor).toBe('1:3');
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
    expect(() => store.browse(createMemoryBrowseInput(WORKSPACE, '', 'project', 'daily', '1:1')))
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

  it('creates reviewed Memory atomically and invalidates stale membership cursors', () => {
    const store = new MockMemoryStore();
    const firstPage = store.browse(createMemoryBrowseInput(WORKSPACE, '', 'all', 'all', null, 3));
    const input = createMemoryCreateInput(WORKSPACE, firstPage.catalogRevision, createDraft({
      slug: 'new-typed-memory',
      confidence: 'high',
      sourceQuote: null,
      relations: [{ kind: 'conflicts-with', targetSlug: 'chinese-search-notes' }],
    }));
    const transaction = store.beginCreate(input, 'memory-create:test');
    const result = store.completeCreate(
      transaction,
      'memory:new-typed-memory',
      '2026-07-23T10:00:00.000Z',
    );

    expect(result).toMatchObject({
      action: 'create',
      catalogRevision: 2,
      memory: {
        id: 'memory:new-typed-memory',
        revision: 1,
        reviewStatus: 'reviewed',
        confidence: 'low',
        confidenceAutoDowngraded: true,
        relationCounts: { supersedes: 0, conflictsWith: 1 },
      },
    });
    expect(store.read(createMemoryReadInput(WORKSPACE, result.memory.id)).relations[0])
      .toMatchObject({ targetId: 'memory:chinese-search-notes', availability: 'available' });
    expect(() => store.browse(createMemoryBrowseInput(
      WORKSPACE,
      '',
      'all',
      'all',
      firstPage.nextCursor,
      3,
    ))).toThrow(/cursor is stale/i);
    expect(() => store.beginCreate(
      createMemoryCreateInput(WORKSPACE, 2, createDraft({ slug: 'new-typed-memory' })),
      'memory-create:duplicate',
    )).toThrow(/slug already exists/i);
  });

  it('creates every writable type in both legal scopes', () => {
    const store = new MockMemoryStore();
    const scopes = ['global', 'project'] as const;
    const types = ['user', 'feedback', 'project', 'reference'] as const;

    for (const scope of scopes) {
      for (const type of types) {
        const slug = `${scope}-${type}-created`;
        const input = createMemoryCreateInput(
          WORKSPACE,
          store.getCatalogRevision(),
          createDraft({ slug, scope, type }),
        );
        const transaction = store.beginCreate(input, `memory-create:${scope}:${type}`);
        const result = store.completeCreate(
          transaction,
          `memory:${slug}`,
          '2026-07-23T10:00:00.000Z',
        );
        expect(result.memory).toMatchObject({
          slug,
          scope,
          type,
          workspacePath: scope === 'project' ? WORKSPACE : null,
          reviewStatus: 'reviewed',
          revision: 1,
        });
      }
    }
  });

  it('updates mutable fields and keeps inbound relation descriptions revision-consistent', () => {
    const store = new MockMemoryStore();
    const target = store.read(createMemoryReadInput(WORKSPACE, 'memory:untyped-memory-draft'));
    const source = store.read(createMemoryReadInput(WORKSPACE, 'memory:mock-first-memory-browser'));
    const input = createMemoryUpdateInput(WORKSPACE, target.id, target.revision, editableDraft(target, {
      description: 'A typed historical draft with a corrected boundary.',
      body: 'Updated canonical body.',
      relations: [{ kind: 'conflicts-with', targetSlug: 'chinese-search-notes' }],
    }));
    const transaction = store.beginUpdate(input, 'memory-update:test');
    const result = store.completeUpdate(transaction, '2026-07-23T10:01:00.000Z');

    expect(result).toMatchObject({
      action: 'update',
      catalogRevision: 1,
      memory: {
        id: target.id,
        slug: target.slug,
        scope: target.scope,
        type: target.type,
        revision: target.revision + 1,
        body: 'Updated canonical body.',
        relationCounts: { supersedes: 0, conflictsWith: 1 },
      },
    });
    const updatedSource = store.read(createMemoryReadInput(WORKSPACE, source.id));
    expect(updatedSource.revision).toBe(source.revision + 1);
    expect(updatedSource.relations[0]).toMatchObject({
      targetId: target.id,
      targetDescription: 'A typed historical draft with a corrected boundary.',
    });
    expect(() => store.beginUpdate(input, 'memory-update:stale')).toThrow(/revision is stale/i);
  });

  it('accepts only unreviewed ordinary Memory and leaves catalog membership unchanged', () => {
    const store = new MockMemoryStore();
    const target = store.read(createMemoryReadInput(WORKSPACE, 'memory:untyped-memory-draft'));
    const input = createMemoryAcceptInput(WORKSPACE, target.id, target.revision);
    const transaction = store.beginAccept(input, 'memory-accept:test');
    const result = store.completeAccept(transaction, '2026-07-23T10:02:00.000Z');
    expect(result).toMatchObject({
      action: 'accept',
      catalogRevision: 1,
      memory: { id: target.id, revision: target.revision + 1, reviewStatus: 'reviewed' },
    });
    expect(() => store.beginAccept(
      createMemoryAcceptInput(WORKSPACE, target.id, target.revision + 1),
      'memory-accept:again',
    )).toThrow(/only unreviewed/i);
  });

  it('deletes atomically and preserves inbound relations as missing traces', () => {
    const store = new MockMemoryStore();
    const target = store.read(createMemoryReadInput(WORKSPACE, 'memory:untyped-memory-draft'));
    const source = store.read(createMemoryReadInput(WORKSPACE, 'memory:mock-first-memory-browser'));
    const input = createMemoryDeleteInput(
      WORKSPACE,
      target.id,
      store.getCatalogRevision(),
      target.revision,
    );
    const transaction = store.beginDelete(input, 'memory-delete:test');
    const result = store.completeDelete(transaction, '2026-07-23T10:03:00.000Z');

    expect(result).toEqual({ action: 'delete', catalogRevision: 2, deletedMemoryId: target.id });
    expect(() => store.read(createMemoryReadInput(WORKSPACE, target.id))).toThrow(/not found/i);
    const updatedSource = store.read(createMemoryReadInput(WORKSPACE, source.id));
    expect(updatedSource.revision).toBe(source.revision + 1);
    expect(updatedSource.relations[0]).toMatchObject({
      targetId: null,
      targetSlug: target.slug,
      targetDescription: target.description,
      availability: 'missing',
    });
  });

  it('locks every relation-affected target and reset invalidates delayed transactions', () => {
    const store = new MockMemoryStore();
    const target = store.read(createMemoryReadInput(WORKSPACE, 'memory:untyped-memory-draft'));
    const source = store.read(createMemoryReadInput(WORKSPACE, 'memory:mock-first-memory-browser'));
    const update = store.beginUpdate(createMemoryUpdateInput(
      WORKSPACE,
      target.id,
      target.revision,
      editableDraft(target, { description: 'Changed while locked.' }),
    ), 'memory-update:locked');
    expect(() => store.beginUpdate(createMemoryUpdateInput(
      WORKSPACE,
      source.id,
      source.revision,
      editableDraft(source, { body: 'Concurrent source update.' }),
    ), 'memory-update:inbound')).toThrow(/target operation is active/i);
    store.rollback(update);

    const accept = store.beginAccept(
      createMemoryAcceptInput(WORKSPACE, target.id, target.revision),
      'memory-accept:reset',
    );
    store.reset();
    expect(() => store.completeAccept(accept, '2026-07-23T10:04:00.000Z'))
      .toThrow(/no longer current|changed during/i);
    expect(store.read(createMemoryReadInput(WORKSPACE, target.id))).toMatchObject({
      revision: target.revision,
      reviewStatus: 'unreviewed',
    });
  });

  it('rejects stale catalog intents and serializes duplicate membership and target operations', () => {
    const store = new MockMemoryStore();
    const catalogRevision = store.getCatalogRevision();
    const target = store.read(createMemoryReadInput(WORKSPACE, 'memory:untyped-memory-draft'));
    const before = store.readAll();

    expect(() => store.beginCreate(createMemoryCreateInput(
      WORKSPACE,
      catalogRevision + 1,
      createDraft({ slug: 'stale-create' }),
    ), 'memory-create:stale')).toThrow(/catalog revision is stale/i);
    expect(() => store.beginDelete(createMemoryDeleteInput(
      WORKSPACE,
      target.id,
      catalogRevision + 1,
      target.revision,
    ), 'memory-delete:stale')).toThrow(/catalog revision is stale/i);
    expect(store.readAll()).toEqual(before);

    const create = store.beginCreate(createMemoryCreateInput(
      WORKSPACE,
      catalogRevision,
      createDraft({ slug: 'locked-create' }),
    ), 'memory-create:locked');
    expect(() => store.beginCreate(createMemoryCreateInput(
      WORKSPACE,
      catalogRevision,
      createDraft({ slug: 'concurrent-create' }),
    ), 'memory-create:concurrent')).toThrow(/membership operation is active/i);
    store.rollback(create);

    const accept = store.beginAccept(
      createMemoryAcceptInput(WORKSPACE, target.id, target.revision),
      'memory-accept:locked',
    );
    expect(() => store.beginAccept(
      createMemoryAcceptInput(WORKSPACE, target.id, target.revision),
      'memory-accept:concurrent',
    )).toThrow(/target operation is active/i);
    store.rollback(accept);
    expect(store.readAll()).toEqual(before);
  });

  it('repairs hidden-workspace inbound references without disclosing them in delete results', () => {
    const fixtures = createMemoryFixtures();
    const target = fixtures.find((memory) => memory.id === 'memory:response-style-preference')!;
    const hiddenSource = fixtures.find((memory) => memory.id === 'memory:posix-workspace-conventions')!;
    hiddenSource.relations.push({
      kind: 'conflicts-with',
      targetId: target.id,
      targetSlug: target.slug,
      targetDescription: target.description,
      availability: 'available',
    });
    hiddenSource.relationCounts.conflictsWith += 1;
    const store = new MockMemoryStore(() => fixtures);
    const transaction = store.beginDelete(createMemoryDeleteInput(
      WORKSPACE,
      target.id,
      store.getCatalogRevision(),
      target.revision,
    ), 'memory-delete:hidden');
    const result = store.completeDelete(transaction, '2026-07-23T10:05:00.000Z');

    expect(result).toEqual({ action: 'delete', catalogRevision: 2, deletedMemoryId: target.id });
    expect(JSON.stringify(result)).not.toContain(hiddenSource.id);
    expect(store.read(createMemoryReadInput(POSIX_WORKSPACE, hiddenSource.id)).relations[0])
      .toMatchObject({ targetId: null, targetSlug: target.slug, availability: 'missing' });
  });

  it('rejects missing, self, and cross-workspace relation targets before locking membership', () => {
    const store = new MockMemoryStore();
    expect(() => store.beginCreate(createMemoryCreateInput(
      WORKSPACE,
      store.getCatalogRevision(),
      createDraft({
        slug: 'global-cross-reference',
        scope: 'global',
        relations: [{ kind: 'conflicts-with', targetSlug: 'mock-first-memory-browser' }],
      }),
    ), 'memory-create:cross')).toThrow(/workspace visibility/i);
    expect(() => store.beginCreate(createMemoryCreateInput(
      WORKSPACE,
      store.getCatalogRevision(),
      createDraft({
        slug: 'missing-reference',
        relations: [{ kind: 'conflicts-with', targetSlug: 'does-not-exist' }],
      }),
    ), 'memory-create:missing')).toThrow(/unavailable/i);
    expect(store.getCatalogRevision()).toBe(1);
  });
});

function createDraft(overrides: Partial<MemoryCreateDraft> = {}): MemoryCreateDraft {
  return {
    slug: 'created-memory',
    scope: 'project',
    type: 'project',
    description: 'A deterministic created Memory entry.',
    body: 'Created through the typed Mock mutation boundary.',
    confidence: 'medium',
    sourceQuote: 'Typed mutation evidence.',
    reasoning: 'Used to exercise create behavior.',
    aliases: ['created memory'],
    relations: [],
    ...overrides,
  };
}

function editableDraft(
  memory: MemoryDetail,
  overrides: Partial<MemoryEditableDraft> = {},
): MemoryEditableDraft {
  return {
    description: memory.description,
    body: memory.body,
    confidence: memory.confidence,
    sourceQuote: memory.sourceQuote,
    reasoning: memory.reasoning,
    aliases: [...memory.aliases],
    relations: memory.relations.map((relation) => ({
      kind: relation.kind,
      targetSlug: relation.targetSlug,
    })),
    ...overrides,
  };
}

describe('MockMemoryStore Rust parity', () => {
  // Mirrors the Rust `browse_field_priority_*` tests in
  // src-tauri/src/services/memory/store.rs. Both implementations must agree on
  // MEMORY_MATCH_FIELDS ordering (slug → description → body → alias → source-quote),
  // excerpt boundaries, and stable tiebreakers. Update both sides together.
  it('ranks field-priority matches in the same order as the Rust store', () => {
    const store = new MockMemoryStore(createEmptyMemoryFixtures);

    const drafts: Array<{ slug: string; draft: MemoryCreateDraft }> = [
      {
        slug: 'kernel-slug-only',
        draft: createDraft({
          slug: 'kernel-slug-only',
          description: 'description without the term',
          body: 'body without the term',
          aliases: ['unrelated alias'],
          sourceQuote: 'unrelated quote',
        }),
      },
      {
        slug: 'fixture-description-only',
        draft: createDraft({
          slug: 'fixture-description-only',
          description: 'kernel description text',
          body: 'body without the term',
          aliases: ['unrelated alias'],
          sourceQuote: 'unrelated quote',
        }),
      },
      {
        slug: 'fixture-body-only',
        draft: createDraft({
          slug: 'fixture-body-only',
          description: 'description without the term',
          body: 'kernel body text',
          aliases: ['unrelated alias'],
          sourceQuote: 'unrelated quote',
        }),
      },
      {
        slug: 'fixture-alias-only',
        draft: createDraft({
          slug: 'fixture-alias-only',
          description: 'description without the term',
          body: 'body without the term',
          aliases: ['kernel alias'],
          sourceQuote: 'unrelated quote',
        }),
      },
      {
        slug: 'fixture-source-quote-only',
        draft: createDraft({
          slug: 'fixture-source-quote-only',
          description: 'description without the term',
          body: 'body without the term',
          aliases: ['unrelated alias'],
          sourceQuote: 'kernel source quote',
        }),
      },
    ];

    let catalogRevision = store.getCatalogRevision();
    let memoryCounter = 0;
    for (const { draft } of drafts) {
      const input = createMemoryCreateInput(WORKSPACE, catalogRevision, draft);
      const transaction = store.beginCreate(input, `memory-create:parity-${memoryCounter}`);
      memoryCounter += 1;
      store.completeCreate(
        transaction,
        `memory:parity-${memoryCounter}`,
        `2026-07-23T10:0${memoryCounter}:00.000Z`,
      );
      catalogRevision = store.getCatalogRevision();
    }

    const page = store.browse(createMemoryBrowseInput(WORKSPACE, 'kernel'));
    expect(page.total).toBe(5);
    expect(page.items.map((item) => item.memory.slug)).toEqual([
      'kernel-slug-only',
      'fixture-description-only',
      'fixture-body-only',
      'fixture-alias-only',
      'fixture-source-quote-only',
    ]);
    expect(page.items.map((item) => item.match?.field)).toEqual([
      'slug',
      'description',
      'body',
      'alias',
      'source-quote',
    ]);
  });
});
