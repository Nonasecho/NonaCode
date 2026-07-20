import type { McpHubService } from '../contracts/McpHubService';
import type {
  McpHubBrowseInput,
  McpHubBrowseResult,
  McpHubCapabilities,
  McpHubInstallInput,
  McpHubInstallResult,
} from '../domain/mcpHub';
import {
  cloneMcpHubBrowseInput,
  cloneMcpHubInstallInput,
  mcpHubBrowseInputValidationError,
  mcpHubCapabilities,
  mcpHubInstallInputValidationError,
} from '../domain/mcpHub';
import { MockMcpHubStore } from '../mocks/MockMcpHubStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

export class MockMcpHubService implements McpHubService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockMcpHubStore = new MockMcpHubStore(),
  ) {}

  getCapabilities(): McpHubCapabilities {
    return { ...mcpHubCapabilities };
  }

  async browse(input: McpHubBrowseInput): Promise<McpHubBrowseResult> {
    const error = mcpHubBrowseInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detachedInput = cloneMcpHubBrowseInput(input);
    const generation = this.store.getGeneration();
    await this.prepare('mcpHub.browse', 45);
    this.store.assertGeneration(generation);
    return this.store.browse(detachedInput);
  }

  async install(input: McpHubInstallInput): Promise<McpHubInstallResult> {
    const error = mcpHubInstallInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detachedInput = cloneMcpHubInstallInput(input);
    const generation = this.store.getGeneration();
    this.runtime.logEvent('mcpHub.install');
    const transaction = this.store.beginInstall(
      detachedInput,
      this.runtime.nextId('mcp-install'),
    );
    try {
      this.runtime.maybeThrow('mcpHub.install');
      await this.runtime.delay(80);
      this.store.assertGeneration(generation);
      return this.store.completeInstall(transaction, this.runtime.isoNow());
    } catch (cause) {
      this.store.rollbackInstall(transaction);
      throw cause;
    }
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
