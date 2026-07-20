import type {
  CreateTunnelInput,
  LoadTunnelInput,
  StopTunnelInput,
  TunnelCapabilities,
  TunnelWorkspaceSnapshot,
} from '../domain/tunnel';

export interface TunnelService {
  getCapabilities(): TunnelCapabilities;
  load(input: LoadTunnelInput): Promise<TunnelWorkspaceSnapshot>;
  create(input: CreateTunnelInput): Promise<TunnelWorkspaceSnapshot>;
  stop(input: StopTunnelInput): Promise<TunnelWorkspaceSnapshot>;
}
