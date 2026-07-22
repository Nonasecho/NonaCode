import { describe, expect, it, vi } from 'vitest';
import {
  createMemoryAcceptInput,
  createMemoryBrowseInput,
  createMemoryCreateInput,
  createMemoryDeleteInput,
  createMemoryReadInput,
  createMemoryUpdateInput,
  type MemoryCreateDraft,
  type MemoryDetail,
} from '../domain/memory';
import { MockMemoryStore } from '../mocks/MockMemoryStore';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { MockMemoryBrowserService } from './MockMemoryBrowserService';
import { MockMemoryMutationService } from './MockMemoryMutationService';

const WORKSPACE = '/mock/workspace';

describe('MockMemoryMutationService', () => {
  it('shares canonical state with browse/read and logs operation names only', async () => {
    const runtime = immediateRuntime();
    const store = new MockMemoryStore();
    const browser = new MockMemoryBrowserService(runtime, store);
    const mutation = new MockMemoryMutationService(runtime, store);
    const page = await browser.browse(createMemoryBrowseInput(WORKSPACE));
    const created = await mutation.create(createMemoryCreateInput(
      WORKSPACE,
      page.catalogRevision,
      createDraft({ slug: 'service-created-memory' }),
    ));
    expect(await browser.read(createMemoryReadInput(WORKSPACE, created.memory.id)))
      .toMatchObject({ slug: 'service-created-memory', reviewStatus: 'reviewed' });

    const updated = await mutation.update(createMemoryUpdateInput(
      WORKSPACE,
      created.memory.id,
      created.memory.revision,
      editableDraft(created.memory, { body: 'Updated through the shared canonical store.' }),
    ));
    expect(updated.memory).toMatchObject({ revision: 2, body: 'Updated through the shared canonical store.' });

    const unreviewed = await browser.read(createMemoryReadInput(WORKSPACE, 'memory:untyped-memory-draft'));
    const accepted = await mutation.accept(createMemoryAcceptInput(
      WORKSPACE,
      unreviewed.id,
      unreviewed.revision,
    ));
    expect(accepted.memory.reviewStatus).toBe('reviewed');

    const deleted = await mutation.delete(createMemoryDeleteInput(
      WORKSPACE,
      created.memory.id,
      created.catalogRevision,
      updated.memory.revision,
    ));
    expect(deleted.deletedMemoryId).toBe(created.memory.id);
    await expect(browser.read(createMemoryReadInput(WORKSPACE, created.memory.id))).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(runtime.getEvents()).toEqual([
      'memory.browse',
      'memory.create',
      'memory.read',
      'memory.update',
      'memory.read',
      'memory.accept',
      'memory.delete',
      'memory.read',
    ]);
    expect(JSON.stringify(runtime.getEvents())).not.toContain('service-created-memory');
  });

  it('rolls back injected failures and supports explicit authored resubmission', async () => {
    const runtime = immediateRuntime();
    const store = new MockMemoryStore();
    const service = new MockMemoryMutationService(runtime, store);
    const input = createMemoryCreateInput(
      WORKSPACE,
      store.getCatalogRevision(),
      createDraft({ slug: 'retry-created-memory' }),
    );
    runtime.injectError('memory.create', new Error('simulated create failure'));
    await expect(service.create(input)).rejects.toThrow('simulated create failure');
    expect(store.getCatalogRevision()).toBe(1);
    expect(store.readAll().some((memory) => memory.slug === input.draft.slug)).toBe(false);

    runtime.clearError('memory.create');
    await expect(service.create(input)).resolves.toMatchObject({
      action: 'create', memory: { slug: 'retry-created-memory' },
    });
    expect(runtime.getEvents()).toEqual(['memory.create', 'memory.create']);
  });

  it('clones content-bearing input before the deterministic delay', async () => {
    const runtime = new DeferredRuntime();
    const store = new MockMemoryStore();
    const service = new MockMemoryMutationService(runtime, store);
    const input = createMemoryCreateInput(
      WORKSPACE,
      store.getCatalogRevision(),
      createDraft({ slug: 'detached-create' }),
    );
    const pending = service.create(input);
    input.draft.slug = 'mutated-after-submit';
    input.draft.aliases.push('mutated');
    runtime.resolveNext();
    await expect(pending).resolves.toMatchObject({
      memory: { slug: 'detached-create', aliases: ['created memory'] },
    });
  });

  it('rejects delayed completion after reset and releases every transaction lock', async () => {
    const runtime = new DeferredRuntime();
    const store = new MockMemoryStore();
    const service = new MockMemoryMutationService(runtime, store);
    const target = store.read(createMemoryReadInput(WORKSPACE, 'memory:untyped-memory-draft'));
    const pending = service.update(createMemoryUpdateInput(
      WORKSPACE,
      target.id,
      target.revision,
      editableDraft(target, { description: 'Must never commit after reset.' }),
    ));
    service.reset();
    runtime.resolveNext();
    await expect(pending).rejects.toThrow(/changed during the operation/i);
    expect(store.read(createMemoryReadInput(WORKSPACE, target.id))).toMatchObject({
      description: target.description,
      revision: target.revision,
    });
    expect(() => store.beginAccept(
      createMemoryAcceptInput(WORKSPACE, target.id, target.revision),
      'memory-accept:after-reset',
    )).not.toThrow();
  });
});

function createDraft(overrides: Partial<MemoryCreateDraft> = {}): MemoryCreateDraft {
  return {
    slug: 'created-memory',
    scope: 'project',
    type: 'project',
    description: 'A deterministic service-created Memory entry.',
    body: 'Created through the typed Mock mutation service.',
    confidence: 'high',
    sourceQuote: 'Typed service evidence.',
    reasoning: 'Used to verify service transactions.',
    aliases: ['created memory'],
    relations: [],
    ...overrides,
  };
}

function editableDraft(memory: MemoryDetail, overrides: Partial<MemoryDetail> = {}) {
  return {
    description: overrides.description ?? memory.description,
    body: overrides.body ?? memory.body,
    confidence: overrides.confidence ?? memory.confidence,
    sourceQuote: overrides.sourceQuote === undefined ? memory.sourceQuote : overrides.sourceQuote,
    reasoning: overrides.reasoning === undefined ? memory.reasoning : overrides.reasoning,
    aliases: overrides.aliases ?? [...memory.aliases],
    relations: memory.relations.map((relation) => ({
      kind: relation.kind,
      targetSlug: relation.targetSlug,
    })),
  };
}

function immediateRuntime(): ScenarioRuntime {
  const runtime = new ScenarioRuntime({ epoch: new Date('2026-07-23T00:00:00.000Z').getTime() });
  vi.spyOn(runtime, 'delay').mockResolvedValue();
  return runtime;
}

class DeferredRuntime implements ScenarioRuntimeLike {
  private readonly resolvers: Array<() => void> = [];
  private readonly events: string[] = [];
  private id = 0;

  now(): number { return new Date('2026-07-23T00:00:00.000Z').getTime(); }
  isoNow(): string { return '2026-07-23T00:00:00.000Z'; }
  nextId(prefix: string): string { this.id += 1; return `${prefix}-${this.id}`; }
  delay(): Promise<void> { return new Promise((resolve) => this.resolvers.push(resolve)); }
  reset(): void {}
  step(): void {}
  injectError(): void {}
  clearError(): void {}
  maybeThrow(): void {}
  logEvent(event: string): void { this.events.push(event); }
  getEvents(): readonly string[] { return [...this.events]; }
  resolveNext(): void { this.resolvers.shift()?.(); }
}
