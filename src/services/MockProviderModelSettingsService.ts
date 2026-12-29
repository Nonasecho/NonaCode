import type { ProviderModelSettingsService } from '../contracts/ProviderModelSettingsService';
import type {
  ApplyProviderModelImportInput,
  ApplyProviderModelImportResult,
  CliAgentDetection,
  ModelProtocolSuggestion,
  ProviderModelImportInput,
  ProviderModelImportPreview,
  ProviderModelDiscoveryInput,
  ProviderModelDiscoveryResult,
  ProviderModelMutationInput,
  ProviderModelSettingsSnapshot,
} from '../domain/providerModelSettings';
import { MockProviderModelStore } from '../mocks/MockProviderModelStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { createProviderModelDiscoveryFixture } from '../mocks/fixtures/providerModelSettingsFixtures';
import { suggestModelProtocolFromCurrentCatalog } from '../domain/modelProtocolCatalog';

export class MockProviderModelSettingsService implements ProviderModelSettingsService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockProviderModelStore = new MockProviderModelStore(runtime),
  ) {}

  async loadSettings(): Promise<ProviderModelSettingsSnapshot> {
    const generation = this.store.getGeneration();
    await this.prepare('providerSettings.load', 45);
    this.store.assertGeneration(generation);
    return this.store.read();
  }

  async detectCliAgents(): Promise<CliAgentDetection[]> {
    const generation = this.store.getGeneration();
    await this.prepare('providerSettings.detectCliAgents', 30);
    this.store.assertGeneration(generation);
    return [
      {
        id: 'claude',
        displayName: 'Claude Code',
        protocol: 'claude-code-cli',
        defaultBaseUrl: 'cli://claude',
        installed: true,
        executablePath: '/usr/local/bin/claude',
        version: 'claude 2.1.0',
      },
      {
        id: 'codex',
        displayName: 'Codex CLI',
        protocol: 'codex-cli',
        defaultBaseUrl: 'cli://codex',
        installed: true,
        executablePath: '/usr/local/bin/codex',
        version: 'codex 0.155.0',
      },
    ];
  }

  async mutateSettings(input: ProviderModelMutationInput): Promise<ProviderModelSettingsSnapshot> {
    const generation = this.store.getGeneration();
    await this.prepare(`providerSettings.${input.action}`, 70);
    this.store.assertGeneration(generation);
    return this.store.mutate(input);
  }

  async discoverModels(input: ProviderModelDiscoveryInput): Promise<ProviderModelDiscoveryResult> {
    const generation = this.store.getGeneration();
    await this.prepare('providerSettings.discoverModels', 80);
    this.store.assertGeneration(generation);
    const provider = this.store.read().providers.find((candidate) => candidate.id === input.providerId);
    if (!provider) throw new Error('Provider is unavailable');
    return createProviderModelDiscoveryFixture(provider);
  }

  async suggestModelProtocol(providerId: string, modelId: string): Promise<ModelProtocolSuggestion | null> {
    const generation = this.store.getGeneration();
    await this.prepare('providerSettings.suggestModelProtocol', 40);
    this.store.assertGeneration(generation);
    // Same catalog and rules as the real backend command: the mock cannot
    // mask a backend behavior change.
    return suggestModelProtocolFromCurrentCatalog(providerId, modelId);
  }

  async previewImport(input: ProviderModelImportInput): Promise<ProviderModelImportPreview> {
    const generation = this.store.getGeneration();
    await this.prepare('providerSettings.previewImport', 80);
    this.store.assertGeneration(generation);
    return this.store.previewImport(input.sourceText);
  }

  async applyImport(input: ApplyProviderModelImportInput): Promise<ApplyProviderModelImportResult> {
    const generation = this.store.getGeneration();
    await this.prepare('providerSettings.applyImport', 90);
    this.store.assertGeneration(generation);
    return this.store.applyImport(input);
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
