import type {
  CreateTunnelInput,
  StopTunnelInput,
  TunnelMutationInput,
  TunnelWorkspaceSnapshot,
  TunnelWorkspaceState,
} from '../domain/tunnel';
import {
  cloneTunnelWorkspaceSnapshot,
  cloneTunnelWorkspaceState,
  tunnelCapabilities,
  tunnelLoadInputValidationError,
  tunnelMutationValidationError,
  tunnelWorkspaceSnapshotValidationError,
  tunnelWorkspaceStateValidationError,
} from '../domain/tunnel';
import { AppError } from '../shared/types';
import { createTunnelFixture } from './fixtures/tunnelFixtures';

type TunnelFixtureFactory = (workspacePath: string) => TunnelWorkspaceState;

export class MockTunnelStore {
  private readonly workspaceStates = new Map<string, TunnelWorkspaceState>();
  private generation = 0;

  constructor(private readonly fixtureFactory: TunnelFixtureFactory = createTunnelFixture) {}

  getGeneration(): number {
    return this.generation;
  }

  assertGeneration(expected: number): void {
    if (expected !== this.generation) {
      throw new AppError('VALIDATION_ERROR', 'Tunnel state changed during the operation');
    }
  }

  read(workspacePath: string): TunnelWorkspaceSnapshot {
    const error = tunnelLoadInputValidationError({ workspacePath });
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return this.project(workspacePath, this.stateFor(workspacePath));
  }

  create(
    input: CreateTunnelInput,
    tunnelId: string,
    publicUrl: string,
    timestamp: string,
  ): TunnelWorkspaceSnapshot {
    return this.mutate(input, (state) => {
      if (state.tunnel?.status === 'active') {
        throw new AppError('VALIDATION_ERROR', 'An active Tunnel already exists');
      }
      state.tunnel = {
        id: tunnelId,
        localPort: input.localPort,
        publicUrl,
        status: 'active',
        createdAt: timestamp,
        updatedAt: timestamp,
        stoppedAt: null,
        failureMessage: null,
      };
    });
  }

  stop(input: StopTunnelInput, timestamp: string): TunnelWorkspaceSnapshot {
    return this.mutate(input, (state) => {
      const tunnel = state.tunnel;
      if (!tunnel || tunnel.id !== input.tunnelId) {
        throw new AppError('NOT_FOUND', 'Tunnel was not found');
      }
      if (tunnel.status !== 'active') {
        throw new AppError('VALIDATION_ERROR', 'Tunnel is not active');
      }
      tunnel.status = 'stopped';
      tunnel.updatedAt = timestamp;
      tunnel.stoppedAt = timestamp;
    });
  }

  reset(): void {
    this.generation += 1;
    this.workspaceStates.clear();
  }

  private mutate(
    input: TunnelMutationInput,
    apply: (state: TunnelWorkspaceState) => void,
  ): TunnelWorkspaceSnapshot {
    const inputError = tunnelMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const current = this.stateFor(input.workspacePath);
    if (current.revision !== input.expectedRevision) {
      throw new AppError('VALIDATION_ERROR', 'Tunnel revision is stale');
    }
    const next = cloneTunnelWorkspaceState(current);
    apply(next);
    if (!tunnelStatesEqual(next, current)) next.revision = current.revision + 1;
    const stateError = tunnelWorkspaceStateValidationError(next);
    if (stateError) throw new AppError('VALIDATION_ERROR', stateError);
    const snapshot = this.project(input.workspacePath, next);
    this.workspaceStates.set(input.workspacePath, cloneTunnelWorkspaceState(next));
    return cloneTunnelWorkspaceSnapshot(snapshot);
  }

  private stateFor(workspacePath: string): TunnelWorkspaceState {
    const existing = this.workspaceStates.get(workspacePath);
    if (existing) return existing;
    const fixture = this.fixtureFactory(workspacePath);
    const error = tunnelWorkspaceStateValidationError(fixture);
    if (error) throw new Error(error);
    this.workspaceStates.set(workspacePath, cloneTunnelWorkspaceState(fixture));
    return this.workspaceStates.get(workspacePath)!;
  }

  private project(workspacePath: string, state: TunnelWorkspaceState): TunnelWorkspaceSnapshot {
    const snapshot: TunnelWorkspaceSnapshot = {
      workspacePath,
      revision: state.revision,
      capabilities: { ...tunnelCapabilities },
      tunnel: state.tunnel ? { ...state.tunnel } : null,
    };
    const error = tunnelWorkspaceSnapshotValidationError(snapshot);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return cloneTunnelWorkspaceSnapshot(snapshot);
  }
}

function tunnelStatesEqual(left: TunnelWorkspaceState, right: TunnelWorkspaceState): boolean {
  return JSON.stringify(left.tunnel) === JSON.stringify(right.tunnel);
}
