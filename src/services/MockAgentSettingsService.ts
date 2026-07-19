import type { AgentCatalogService } from '../contracts/AgentCatalogService';
import type { DelegationService } from '../contracts/DelegationService';
import type {
  AgentSettingsMutationInput,
  AgentSettingsSnapshot,
  DelegationReceipt,
  DelegationRequestInput,
} from '../domain/agentSettings';
import { MockAgentSettingsStore } from '../mocks/MockAgentSettingsStore';
import { MockProviderModelStore } from '../mocks/MockProviderModelStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';

export class MockAgentSettingsService implements AgentCatalogService, DelegationService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockAgentSettingsStore = new MockAgentSettingsStore(
      new MockProviderModelStore(runtime),
    ),
  ) {}

  async loadCatalog(): Promise<AgentSettingsSnapshot> {
    const generation = this.store.getGeneration();
    await this.prepare('agentCatalog.load', 45);
    this.store.assertGeneration(generation);
    return this.store.read();
  }

  async mutateCatalog(input: AgentSettingsMutationInput): Promise<AgentSettingsSnapshot> {
    const generation = this.store.getGeneration();
    await this.prepare(`agentCatalog.${input.action}`, 70);
    this.store.assertGeneration(generation);
    return this.store.mutate(input);
  }

  async testDelegation(input: DelegationRequestInput): Promise<DelegationReceipt> {
    const generation = this.store.getGeneration();
    await this.prepare('delegation.test', 80);
    this.store.assertGeneration(generation);
    return this.store.testDelegation(
      input,
      this.runtime.nextId('delegation-receipt'),
      this.runtime.isoNow(),
    );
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
