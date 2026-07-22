import { describe, expect, it, vi } from 'vitest';
import type { MemoryMutationService } from '../../contracts/MemoryMutationService';
import {
  cloneMemoryMutationResult,
  createMemoryAcceptInput,
  createMemoryCreateInput,
  createMemoryDeleteInput,
  createMemoryReadInput,
  createMemoryUpdateInput,
  type MemoryAcceptInput,
  type MemoryAcceptResult,
  type MemoryCreateInput,
  type MemoryCreateResult,
  type MemoryDeleteInput,
  type MemoryDeleteResult,
  type MemoryDetail,
  type MemoryUpdateInput,
  type MemoryUpdateResult,
} from '../../domain/memory';
import { MockMemoryStore } from '../../mocks/MockMemoryStore';
import { ScenarioRuntime } from '../../mocks/scenarioRuntime';
import { MockMemoryMutationService } from '../../services/MockMemoryMutationService';
import { MemoryMutationController } from './MemoryMutationController';

const WORKSPACE = '/mock/workspace';
const OTHER_WORKSPACE = '/home/user/projects/posix-project';

describe('MemoryMutationController', () => {
  it('validates and detaches create, update, accept, and delete results', async () => {
    const runtime = new ScenarioRuntime({ epoch: new Date('2026-07-23T00:00:00.000Z').getTime() });
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const store = new MockMemoryStore();
    const controller = new MemoryMutationController(new MockMemoryMutationService(runtime, store));
    controller.setActiveWorkspacePath(WORKSPACE);

    const created = await controller.create(createMemoryCreateInput(
      WORKSPACE,
      store.getCatalogRevision(),
      createDraft('controller-created'),
    ));
    expect(created).toMatchObject({ action: 'create', catalogRevision: 2, memory: { revision: 1 } });
    created!.memory.aliases.push('detached');
    expect(store.read(createMemoryReadInput(WORKSPACE, created!.memory.id)).aliases).not.toContain('detached');

    const canonicalCreated = store.read(createMemoryReadInput(WORKSPACE, created!.memory.id));
    const updated = await controller.update(createMemoryUpdateInput(
      WORKSPACE,
      canonicalCreated.id,
      canonicalCreated.revision,
      editableDraft(canonicalCreated, 'Updated by the controller.'),
    ));
    expect(updated).toMatchObject({ action: 'update', memory: { revision: 2, body: 'Updated by the controller.' } });

    const unreviewed = store.read(createMemoryReadInput(WORKSPACE, 'memory:untyped-memory-draft'));
    await expect(controller.accept(createMemoryAcceptInput(
      WORKSPACE,
      unreviewed.id,
      unreviewed.revision,
    ))).resolves.toMatchObject({ action: 'accept', memory: { reviewStatus: 'reviewed' } });

    await expect(controller.delete(createMemoryDeleteInput(
      WORKSPACE,
      canonicalCreated.id,
      store.getCatalogRevision(),
      updated!.memory.revision,
    ))).resolves.toEqual({
      action: 'delete',
      catalogRevision: 3,
      deletedMemoryId: canonicalCreated.id,
    });
  });

  it('rejects a mutation outside the active workspace before service work', async () => {
    const service = new DeferredMutationService();
    const controller = new MemoryMutationController(service);
    controller.setActiveWorkspacePath(WORKSPACE);
    await expect(controller.create(createMemoryCreateInput(
      OTHER_WORKSPACE,
      1,
      createDraft('outside-workspace'),
    ))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(service.createCalls).toHaveLength(0);
  });

  it('rejects malformed current correspondence as an IPC error', async () => {
    const service = new DeferredMutationService();
    const controller = new MemoryMutationController(service);
    controller.setActiveWorkspacePath(WORKSPACE);
    const input = createMemoryCreateInput(WORKSPACE, 1, createDraft('expected-slug'));
    const pending = controller.create(input);
    service.resolveCreate(0, {
      ...validCreateResult(input),
      memory: { ...validCreateResult(input).memory, slug: 'wrong-slug' },
    });
    await expect(pending).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('suppresses delayed success and failure after cancellation or workspace replacement', async () => {
    const service = new DeferredMutationService();
    const controller = new MemoryMutationController(service);
    controller.setActiveWorkspacePath(WORKSPACE);
    const input = createMemoryCreateInput(WORKSPACE, 1, createDraft('stale-result'));
    const staleSuccess = controller.create(input);
    controller.cancelAll();
    service.resolveCreate(0, validCreateResult(input));
    await expect(staleSuccess).resolves.toBeNull();

    const staleFailure = controller.create(input);
    controller.setActiveWorkspacePath(OTHER_WORKSPACE);
    service.rejectCreate(1, new Error('stale mutation failure'));
    await expect(staleFailure).resolves.toBeNull();
  });
});

function createDraft(slug: string) {
  return {
    slug,
    scope: 'project' as const,
    type: 'project' as const,
    description: 'A controller-created Memory entry.',
    body: 'Created through a validated controller boundary.',
    confidence: 'high' as const,
    sourceQuote: 'Controller evidence.',
    reasoning: 'Used to verify result correspondence.',
    aliases: ['controller memory'],
    relations: [],
  };
}

function editableDraft(memory: MemoryDetail, body: string) {
  return {
    description: memory.description,
    body,
    confidence: memory.confidence,
    sourceQuote: memory.sourceQuote,
    reasoning: memory.reasoning,
    aliases: [...memory.aliases],
    relations: memory.relations.map((relation) => ({
      kind: relation.kind,
      targetSlug: relation.targetSlug,
    })),
  };
}

function validCreateResult(input: MemoryCreateInput): MemoryCreateResult {
  const store = new MockMemoryStore();
  const transaction = store.beginCreate(input, 'memory-create:controller-test');
  return store.completeCreate(transaction, 'memory:controller-result', '2026-07-23T00:00:00.000Z');
}

class DeferredMutationService implements MemoryMutationService {
  readonly createCalls: MemoryCreateInput[] = [];
  private readonly createPending: Array<{
    resolve: (value: MemoryCreateResult) => void;
    reject: (reason: unknown) => void;
  }> = [];

  create(input: MemoryCreateInput): Promise<MemoryCreateResult> {
    this.createCalls.push(input);
    return new Promise((resolve, reject) => this.createPending.push({ resolve, reject }));
  }

  update(_input: MemoryUpdateInput): Promise<MemoryUpdateResult> {
    return Promise.reject(new Error('unused update'));
  }

  delete(_input: MemoryDeleteInput): Promise<MemoryDeleteResult> {
    return Promise.reject(new Error('unused delete'));
  }

  accept(_input: MemoryAcceptInput): Promise<MemoryAcceptResult> {
    return Promise.reject(new Error('unused accept'));
  }

  resolveCreate(index: number, result: MemoryCreateResult): void {
    this.createPending[index].resolve(cloneMemoryMutationResult(result) as MemoryCreateResult);
  }

  rejectCreate(index: number, reason: unknown): void {
    this.createPending[index].reject(reason);
  }
}
