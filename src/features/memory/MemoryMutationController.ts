import type { MemoryMutationService } from '../../contracts/MemoryMutationService';
import type {
  MemoryAcceptInput,
  MemoryAcceptResult,
  MemoryCreateInput,
  MemoryCreateResult,
  MemoryDeleteInput,
  MemoryDeleteResult,
  MemoryEditableDraft,
  MemoryMutationInput,
  MemoryMutationResult,
  MemoryRelation,
  MemoryUpdateInput,
  MemoryUpdateResult,
} from '../../domain/memory';
import {
  cloneMemoryAcceptInput,
  cloneMemoryCreateInput,
  cloneMemoryDeleteInput,
  cloneMemoryDetail,
  cloneMemoryUpdateInput,
  memoryIsVisibleInWorkspace,
  memoryMutationInputValidationError,
  memoryMutationResultValidationError,
  resolveMemoryConfidence,
} from '../../domain/memory';
import { AppError } from '../../shared/types';

export class MemoryMutationController {
  private activeWorkspacePath: string | null = null;
  private mutationEpoch = 0;

  constructor(private readonly service: MemoryMutationService) {}

  setActiveWorkspacePath(path: string | null): void {
    if (path === this.activeWorkspacePath) return;
    this.activeWorkspacePath = path;
    this.cancelAll();
  }

  cancelAll(): void {
    this.mutationEpoch += 1;
  }

  create(input: MemoryCreateInput): Promise<MemoryCreateResult | null> {
    return this.run(
      input,
      cloneMemoryCreateInput,
      (detached) => this.service.create(detached),
      (result) => ({ ...result, memory: cloneMemoryDetail(result.memory) }),
    );
  }

  update(input: MemoryUpdateInput): Promise<MemoryUpdateResult | null> {
    return this.run(
      input,
      cloneMemoryUpdateInput,
      (detached) => this.service.update(detached),
      (result) => ({ ...result, memory: cloneMemoryDetail(result.memory) }),
    );
  }

  delete(input: MemoryDeleteInput): Promise<MemoryDeleteResult | null> {
    return this.run(
      input,
      cloneMemoryDeleteInput,
      (detached) => this.service.delete(detached),
      (result) => ({ ...result }),
    );
  }

  accept(input: MemoryAcceptInput): Promise<MemoryAcceptResult | null> {
    return this.run(
      input,
      cloneMemoryAcceptInput,
      (detached) => this.service.accept(detached),
      (result) => ({ ...result, memory: cloneMemoryDetail(result.memory) }),
    );
  }

  private async run<TInput extends MemoryMutationInput, TResult extends MemoryMutationResult>(
    input: TInput,
    cloneInput: (input: TInput) => TInput,
    execute: (input: TInput) => Promise<TResult>,
    cloneResult: (result: TResult) => TResult,
  ): Promise<TResult | null> {
    const inputError = memoryMutationInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertActiveWorkspace(input.workspacePath);
    const detachedInput = cloneInput(input);
    const epoch = ++this.mutationEpoch;
    try {
      const result = await execute(detachedInput);
      if (epoch !== this.mutationEpoch || this.activeWorkspacePath !== input.workspacePath) return null;
      validateMutationCorrespondence(result, detachedInput);
      return cloneResult(result);
    } catch (cause) {
      if (epoch !== this.mutationEpoch || this.activeWorkspacePath !== input.workspacePath) return null;
      throw cause;
    }
  }

  private assertActiveWorkspace(workspacePath: string): void {
    if (this.activeWorkspacePath !== workspacePath) {
      throw new AppError('VALIDATION_ERROR', 'Memory mutation is outside the active workspace', {
        expectedWorkspacePath: this.activeWorkspacePath,
        requestedWorkspacePath: workspacePath,
      });
    }
  }
}

function validateMutationCorrespondence(result: MemoryMutationResult, input: MemoryMutationInput): void {
  const resultError = memoryMutationResultValidationError(result);
  if (resultError) throw new AppError('IPC_ERROR', resultError);
  if (result.action !== input.action) {
    throw new AppError('IPC_ERROR', 'Memory mutation result action does not match the request');
  }
  switch (input.action) {
    case 'create': {
      if (result.action !== 'create') throw new AppError('IPC_ERROR', 'Memory create result action is invalid');
      const expectedWorkspacePath = input.draft.scope === 'project' ? input.workspacePath : null;
      if (result.catalogRevision !== input.expectedCatalogRevision + 1
        || result.memory.revision !== 1
        || result.memory.reviewStatus !== 'reviewed'
        || result.memory.slug !== input.draft.slug
        || result.memory.scope !== input.draft.scope
        || result.memory.workspacePath !== expectedWorkspacePath
        || result.memory.type !== input.draft.type
        || !memoryIsVisibleInWorkspace(result.memory, input.workspacePath)
        || !editableDraftMatches(result.memory, input.draft)) {
        throw new AppError('IPC_ERROR', 'Memory create result does not match the request');
      }
      return;
    }
    case 'update':
      if (result.action !== 'update') throw new AppError('IPC_ERROR', 'Memory update result action is invalid');
      if (result.memory.id !== input.memoryId
        || result.memory.revision !== input.expectedMemoryRevision + 1
        || !memoryIsVisibleInWorkspace(result.memory, input.workspacePath)
        || !editableDraftMatches(result.memory, input.draft)) {
        throw new AppError('IPC_ERROR', 'Memory update result does not match the request');
      }
      return;
    case 'delete':
      if (result.action !== 'delete') throw new AppError('IPC_ERROR', 'Memory delete result action is invalid');
      if (result.deletedMemoryId !== input.memoryId
        || result.catalogRevision !== input.expectedCatalogRevision + 1) {
        throw new AppError('IPC_ERROR', 'Memory delete result does not match the request');
      }
      return;
    case 'accept':
      if (result.action !== 'accept') throw new AppError('IPC_ERROR', 'Memory accept result action is invalid');
      if (result.memory.id !== input.memoryId
        || result.memory.revision !== input.expectedMemoryRevision + 1
        || result.memory.reviewStatus !== 'reviewed'
        || !memoryIsVisibleInWorkspace(result.memory, input.workspacePath)) {
        throw new AppError('IPC_ERROR', 'Memory accept result does not match the request');
      }
      return;
    default:
      return assertNever(input);
  }
}

function editableDraftMatches(memory: MemoryUpdateResult['memory'], draft: MemoryEditableDraft): boolean {
  const confidence = resolveMemoryConfidence(draft.confidence, draft.sourceQuote);
  return memory.description === draft.description
    && memory.body === draft.body
    && memory.confidence === confidence.confidence
    && memory.confidenceAutoDowngraded === confidence.confidenceAutoDowngraded
    && memory.sourceQuote === draft.sourceQuote
    && memory.reasoning === draft.reasoning
    && arraysEqual(memory.aliases, draft.aliases)
    && relationKeysEqual(memory.relations, draft.relations);
}

function relationKeysEqual(
  relations: MemoryRelation[],
  drafts: MemoryEditableDraft['relations'],
): boolean {
  const actual = relations.map((relation) => `${relation.kind}:${relation.targetSlug}`).sort();
  const expected = drafts.map((relation) => `${relation.kind}:${relation.targetSlug}`).sort();
  return arraysEqual(actual, expected);
}

function arraysEqual(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function assertNever(value: never): never {
  throw new Error(`Unhandled Memory mutation value: ${String(value)}`);
}
