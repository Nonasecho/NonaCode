import type { ClawHubService } from '../contracts/ClawHubService';
import type {
  ClawHubBrowseInput,
  ClawHubBrowseResult,
  ClawHubCapabilities,
  ClawHubDetail,
  ClawHubDetailInput,
  ClawHubMutationInput,
  ClawHubMutationResult,
} from '../domain/clawHub';
import {
  clawHubBrowseInputValidationError,
  clawHubCapabilities,
  clawHubDetailInputValidationError,
  clawHubMutationInputValidationError,
  cloneClawHubBrowseInput,
  cloneClawHubDetailInput,
  cloneClawHubMutationInput,
} from '../domain/clawHub';
import { MockClawHubStore } from '../mocks/MockClawHubStore';
import {
  MockSkillLibraryStore,
  createSkillLibraryRegistryMutationRequest,
  type SkillLibraryRegistryTransaction,
} from '../mocks/MockSkillLibraryStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

export class MockClawHubService implements ClawHubService {
  private readonly store: MockClawHubStore;

  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly skillLibrary: MockSkillLibraryStore = new MockSkillLibraryStore(),
  ) {
    this.store = new MockClawHubStore(skillLibrary);
  }

  getCapabilities(): ClawHubCapabilities {
    return { ...clawHubCapabilities };
  }

  async browse(input: ClawHubBrowseInput): Promise<ClawHubBrowseResult> {
    const error = clawHubBrowseInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = cloneClawHubBrowseInput(input);
    const generation = this.store.getGeneration();
    await this.prepare('clawHub.browse', 55);
    this.store.assertGeneration(generation);
    return this.store.browse(detached);
  }

  async loadDetail(input: ClawHubDetailInput): Promise<ClawHubDetail> {
    const error = clawHubDetailInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = cloneClawHubDetailInput(input);
    const generation = this.store.getGeneration();
    await this.prepare('clawHub.detail', 60);
    this.store.assertGeneration(generation);
    return this.store.loadDetail(detached);
  }

  async mutate(input: ClawHubMutationInput): Promise<ClawHubMutationResult> {
    const error = clawHubMutationInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detached = cloneClawHubMutationInput(input);
    const operation = detached.action === 'install' ? 'clawHub.install' : 'clawHub.update';
    this.runtime.logEvent(operation);
    const transaction = this.store.beginMutation(
      detached,
      this.runtime.nextId('clawhub-mutation'),
    );
    let registryTransaction: SkillLibraryRegistryTransaction | null = null;
    try {
      if (transaction.registryAction !== null) {
        registryTransaction = this.skillLibrary.beginRegistryMutation(
          this.createRegistryRequest(transaction),
          this.runtime.nextId('skill-registry'),
        );
      }
      this.runtime.maybeThrow(operation);
      await this.runtime.delay(95);
      this.store.assertMutationCurrent(transaction);
      if (!registryTransaction) return this.store.completeBlockedMutation(transaction);
      const registryResult = this.skillLibrary.completeRegistryMutation(
        registryTransaction,
        this.runtime.isoNow(),
      );
      return this.store.completeMutation(transaction, registryResult);
    } catch (cause) {
      if (registryTransaction) this.skillLibrary.rollbackRegistryMutation(registryTransaction);
      this.store.rollbackMutation(transaction);
      throw cause;
    }
  }

  reset(): void {
    this.store.reset();
  }

  private createRegistryRequest(transaction: ReturnType<MockClawHubStore['beginMutation']>) {
    return createSkillLibraryRegistryMutationRequest(
      transaction.registryAction as NonNullable<typeof transaction.registryAction>,
      transaction.input.expectedLibraryCatalogRevision,
      transaction.registryAction === 'install'
        ? null
        : transaction.input.expectedInstalledSkillId,
      transaction.registryAction === 'install'
        ? null
        : transaction.input.expectedInstalledSkillRevision,
      transaction.registryAction === 'install'
        ? this.runtime.nextId('skill')
        : null,
      transaction.candidate,
    );
  }

  private async prepare(operation: string, delayMs: number): Promise<void> {
    this.runtime.logEvent(operation);
    this.runtime.maybeThrow(operation);
    await this.runtime.delay(delayMs);
  }
}
