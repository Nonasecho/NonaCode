import type { TunnelService } from '../../contracts/TunnelService';
import type {
  CreateTunnelInput,
  StopTunnelInput,
  TunnelMutationInput,
  TunnelWorkspaceSnapshot,
} from '../../domain/tunnel';
import {
  cloneTunnelWorkspaceSnapshot,
  tunnelLoadInputValidationError,
  tunnelMutationValidationError,
  tunnelWorkspaceSnapshotValidationError,
} from '../../domain/tunnel';
import { AppError } from '../../shared/types';

export class TunnelController {
  private activeWorkspacePath: string | null = null;
  private readEpoch = 0;
  private mutationEpoch = 0;

  constructor(private readonly service: TunnelService) {}

  setActiveWorkspace(workspacePath: string | null): void {
    const normalized = workspacePath?.trim() || null;
    if (normalized !== null) {
      const error = tunnelLoadInputValidationError({ workspacePath: normalized });
      if (error) throw new AppError('VALIDATION_ERROR', error);
    }
    if (normalized === this.activeWorkspacePath) return;
    this.activeWorkspacePath = normalized;
    this.cancelAll();
  }

  cancelAll(): void {
    this.readEpoch += 1;
    this.mutationEpoch += 1;
  }

  async refresh(): Promise<TunnelWorkspaceSnapshot | null> {
    const workspacePath = this.requireActiveWorkspace();
    const epoch = ++this.readEpoch;
    try {
      const snapshot = await this.service.load({ workspacePath });
      if (epoch !== this.readEpoch || workspacePath !== this.activeWorkspacePath) return null;
      validateSnapshot(snapshot, workspacePath);
      return cloneTunnelWorkspaceSnapshot(snapshot);
    } catch (error) {
      if (epoch !== this.readEpoch || workspacePath !== this.activeWorkspacePath) return null;
      throw error;
    }
  }

  create(input: CreateTunnelInput): Promise<TunnelWorkspaceSnapshot | null> {
    return this.mutate(input, () => this.service.create(input));
  }

  stop(input: StopTunnelInput): Promise<TunnelWorkspaceSnapshot | null> {
    return this.mutate(input, () => this.service.stop(input));
  }

  private async mutate(
    input: TunnelMutationInput,
    execute: () => Promise<TunnelWorkspaceSnapshot>,
  ): Promise<TunnelWorkspaceSnapshot | null> {
    const error = tunnelMutationValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.assertActiveScope(input.workspacePath);
    const epoch = ++this.mutationEpoch;
    this.readEpoch += 1;
    try {
      const snapshot = await execute();
      if (epoch !== this.mutationEpoch || input.workspacePath !== this.activeWorkspacePath) return null;
      validateMutationSnapshot(snapshot, input);
      return cloneTunnelWorkspaceSnapshot(snapshot);
    } catch (cause) {
      if (epoch !== this.mutationEpoch || input.workspacePath !== this.activeWorkspacePath) return null;
      throw cause;
    }
  }

  private requireActiveWorkspace(): string {
    if (!this.activeWorkspacePath) {
      throw new AppError('VALIDATION_ERROR', 'Tunnel requires an active workspace');
    }
    return this.activeWorkspacePath;
  }

  private assertActiveScope(workspacePath: string): void {
    if (!this.activeWorkspacePath || workspacePath !== this.activeWorkspacePath) {
      throw new AppError('VALIDATION_ERROR', 'Tunnel input does not match the active workspace');
    }
  }
}

function validateSnapshot(snapshot: TunnelWorkspaceSnapshot, workspacePath: string): void {
  const error = tunnelWorkspaceSnapshotValidationError(snapshot);
  if (error) throw new AppError('IPC_ERROR', error);
  if (snapshot.workspacePath !== workspacePath) {
    throw new AppError('IPC_ERROR', 'Tunnel result workspace is invalid');
  }
}

function validateMutationSnapshot(
  snapshot: TunnelWorkspaceSnapshot,
  input: TunnelMutationInput,
): void {
  validateSnapshot(snapshot, input.workspacePath);
  if (snapshot.revision !== input.expectedRevision + 1) {
    throw new AppError('IPC_ERROR', 'Tunnel result revision is invalid');
  }
  switch (input.action) {
    case 'create-tunnel':
      if (!snapshot.tunnel || snapshot.tunnel.status !== 'active' || snapshot.tunnel.localPort !== input.localPort) {
        throw new AppError('IPC_ERROR', 'Tunnel result does not contain the created Tunnel');
      }
      return;
    case 'stop-tunnel':
      if (!snapshot.tunnel || snapshot.tunnel.id !== input.tunnelId || snapshot.tunnel.status !== 'stopped') {
        throw new AppError('IPC_ERROR', 'Tunnel result does not contain the stopped Tunnel');
      }
      return;
    default:
      return assertNever(input);
  }
}

function assertNever(value: never): never {
  throw new AppError('IPC_ERROR', `Unhandled Tunnel result: ${String(value)}`);
}
