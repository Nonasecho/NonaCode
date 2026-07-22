import type { MemoryMutationService } from '../contracts/MemoryMutationService';
import type {
  MemoryAcceptInput,
  MemoryAcceptResult,
  MemoryCreateInput,
  MemoryCreateResult,
  MemoryDeleteInput,
  MemoryDeleteResult,
  MemoryUpdateInput,
  MemoryUpdateResult,
} from '../domain/memory';
import {
  cloneMemoryAcceptInput,
  cloneMemoryCreateInput,
  cloneMemoryDeleteInput,
  cloneMemoryUpdateInput,
  memoryAcceptInputValidationError,
  memoryCreateInputValidationError,
  memoryDeleteInputValidationError,
  memoryUpdateInputValidationError,
} from '../domain/memory';
import { MockMemoryStore } from '../mocks/MockMemoryStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

const CREATE_DELAY_MS = 60;
const UPDATE_DELAY_MS = 55;
const DELETE_DELAY_MS = 50;
const ACCEPT_DELAY_MS = 40;

export class MockMemoryMutationService implements MemoryMutationService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockMemoryStore = new MockMemoryStore(),
  ) {}

  async create(input: MemoryCreateInput): Promise<MemoryCreateResult> {
    const error = memoryCreateInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detachedInput = cloneMemoryCreateInput(input);
    const generation = this.store.getGeneration();
    this.runtime.logEvent('memory.create');
    const transaction = this.store.beginCreate(detachedInput, this.runtime.nextId('memory-create'));
    try {
      this.runtime.maybeThrow('memory.create');
      await this.runtime.delay(CREATE_DELAY_MS);
      this.store.assertGeneration(generation);
      return this.store.completeCreate(
        transaction,
        this.runtime.nextId('memory'),
        this.runtime.isoNow(),
      );
    } catch (cause) {
      this.store.rollback(transaction);
      throw cause;
    }
  }

  async update(input: MemoryUpdateInput): Promise<MemoryUpdateResult> {
    const error = memoryUpdateInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detachedInput = cloneMemoryUpdateInput(input);
    const generation = this.store.getGeneration();
    this.runtime.logEvent('memory.update');
    const transaction = this.store.beginUpdate(detachedInput, this.runtime.nextId('memory-update'));
    try {
      this.runtime.maybeThrow('memory.update');
      await this.runtime.delay(UPDATE_DELAY_MS);
      this.store.assertGeneration(generation);
      return this.store.completeUpdate(transaction, this.runtime.isoNow());
    } catch (cause) {
      this.store.rollback(transaction);
      throw cause;
    }
  }

  async delete(input: MemoryDeleteInput): Promise<MemoryDeleteResult> {
    const error = memoryDeleteInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detachedInput = cloneMemoryDeleteInput(input);
    const generation = this.store.getGeneration();
    this.runtime.logEvent('memory.delete');
    const transaction = this.store.beginDelete(detachedInput, this.runtime.nextId('memory-delete'));
    try {
      this.runtime.maybeThrow('memory.delete');
      await this.runtime.delay(DELETE_DELAY_MS);
      this.store.assertGeneration(generation);
      return this.store.completeDelete(transaction, this.runtime.isoNow());
    } catch (cause) {
      this.store.rollback(transaction);
      throw cause;
    }
  }

  async accept(input: MemoryAcceptInput): Promise<MemoryAcceptResult> {
    const error = memoryAcceptInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detachedInput = cloneMemoryAcceptInput(input);
    const generation = this.store.getGeneration();
    this.runtime.logEvent('memory.accept');
    const transaction = this.store.beginAccept(detachedInput, this.runtime.nextId('memory-accept'));
    try {
      this.runtime.maybeThrow('memory.accept');
      await this.runtime.delay(ACCEPT_DELAY_MS);
      this.store.assertGeneration(generation);
      return this.store.completeAccept(transaction, this.runtime.isoNow());
    } catch (cause) {
      this.store.rollback(transaction);
      throw cause;
    }
  }

  reset(): void {
    this.store.reset();
  }
}
