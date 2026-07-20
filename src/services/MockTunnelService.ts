import type { TunnelService } from '../contracts/TunnelService';
import type {
  CreateTunnelInput,
  LoadTunnelInput,
  StopTunnelInput,
  TunnelCapabilities,
  TunnelMutationInput,
  TunnelWorkspaceSnapshot,
} from '../domain/tunnel';
import {
  cloneTunnelMutationInput,
  tunnelCapabilities,
  tunnelLoadInputValidationError,
  tunnelMutationValidationError,
} from '../domain/tunnel';
import { MockTunnelStore } from '../mocks/MockTunnelStore';
import { createTunnelPublicUrl } from '../mocks/fixtures/tunnelFixtures';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

type TunnelPublicUrlFactory = (tunnelId: string) => string;

export class MockTunnelService implements TunnelService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockTunnelStore,
    private readonly publicUrlFactory: TunnelPublicUrlFactory = createTunnelPublicUrl,
  ) {}

  getCapabilities(): TunnelCapabilities {
    return { ...tunnelCapabilities };
  }

  async load(input: LoadTunnelInput): Promise<TunnelWorkspaceSnapshot> {
    const error = tunnelLoadInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detachedInput = { ...input };
    const generation = this.store.getGeneration();
    await this.prepare('tunnel.load', 45);
    this.store.assertGeneration(generation);
    return this.store.read(detachedInput.workspacePath);
  }

  async create(input: CreateTunnelInput): Promise<TunnelWorkspaceSnapshot> {
    const detachedInput = this.mutation(input);
    const generation = this.store.getGeneration();
    await this.prepare('tunnel.create', 70);
    this.store.assertGeneration(generation);
    const tunnelId = this.runtime.nextId('local-tunnel');
    return this.store.create(
      detachedInput,
      tunnelId,
      this.publicUrlFactory(tunnelId),
      this.runtime.isoNow(),
    );
  }

  async stop(input: StopTunnelInput): Promise<TunnelWorkspaceSnapshot> {
    const detachedInput = this.mutation(input);
    const generation = this.store.getGeneration();
    await this.prepare('tunnel.stop', 70);
    this.store.assertGeneration(generation);
    return this.store.stop(detachedInput, this.runtime.isoNow());
  }

  reset(): void {
    this.store.reset();
  }

  private mutation<T extends TunnelMutationInput>(input: T): T {
    const error = tunnelMutationValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneTunnelMutationInput(input);
  }

  private async prepare(operation: string, delayMs: number): Promise<void> {
    this.runtime.logEvent(operation);
    this.runtime.maybeThrow(operation);
    await this.runtime.delay(delayMs);
  }
}
