import type { MemoryBrowserService } from '../contracts/MemoryBrowserService';
import type {
  MemoryBrowseInput,
  MemoryBrowsePage,
  MemoryDetail,
  MemoryReadInput,
} from '../domain/memory';
import {
  cloneMemoryBrowseInput,
  memoryBrowseInputValidationError,
  memoryReadInputValidationError,
} from '../domain/memory';
import { MockMemoryStore } from '../mocks/MockMemoryStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

export class MockMemoryBrowserService implements MemoryBrowserService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockMemoryStore = new MockMemoryStore(),
  ) {}

  async browse(input: MemoryBrowseInput): Promise<MemoryBrowsePage> {
    const error = memoryBrowseInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detachedInput = cloneMemoryBrowseInput(input);
    const generation = this.store.getGeneration();
    await this.prepare('memory.browse', 45);
    this.store.assertGeneration(generation);
    return this.store.browse(detachedInput);
  }

  async read(input: MemoryReadInput): Promise<MemoryDetail> {
    const error = memoryReadInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detachedInput: MemoryReadInput = { ...input };
    const generation = this.store.getGeneration();
    await this.prepare('memory.read', 35);
    this.store.assertGeneration(generation);
    return this.store.read(detachedInput);
  }

  reset(): void {
    this.store.reset();
  }

  private async prepare(operation: string, delayMs: number): Promise<void> {
    this.runtime.logEvent(operation);
    this.runtime.maybeThrow(operation);
    await this.runtime.delay(delayMs);
  }
}
