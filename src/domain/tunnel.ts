import { AppError } from '../shared/types';

export const TUNNEL_STATUSES = ['active', 'stopped', 'failed'] as const;
export type TunnelStatus = (typeof TUNNEL_STATUSES)[number];

export const TUNNEL_PORT_MIN = 1;
export const TUNNEL_PORT_MAX = 65_535;
export const TUNNEL_WORKSPACE_PATH_MAX_LENGTH = 4_096;
export const TUNNEL_ID_MAX_LENGTH = 96;
export const TUNNEL_PUBLIC_URL_MAX_LENGTH = 2_048;
export const TUNNEL_FAILURE_MESSAGE_MAX_LENGTH = 500;

export interface TunnelCapabilities {
  adapter: 'mock-scenario' | 'tauri';
  exposure: 'simulated';
  persistence: 'session-only' | 'config';
  hostExecution: 'disabled';
  networkExposure: 'disabled';
  scope: 'workspace';
}

export interface LocalTunnel {
  id: string;
  localPort: number;
  publicUrl: string | null;
  status: TunnelStatus;
  createdAt: string;
  updatedAt: string;
  stoppedAt: string | null;
  failureMessage: string | null;
}

export interface TunnelWorkspaceState {
  revision: number;
  tunnel: LocalTunnel | null;
}

export interface TunnelWorkspaceSnapshot extends TunnelWorkspaceState {
  workspacePath: string;
  capabilities: TunnelCapabilities;
}

export interface LoadTunnelInput {
  workspacePath: string;
}

export interface CreateTunnelInput {
  action: 'create-tunnel';
  workspacePath: string;
  expectedRevision: number;
  localPort: number;
}

export interface StopTunnelInput {
  action: 'stop-tunnel';
  workspacePath: string;
  expectedRevision: number;
  tunnelId: string;
}

export type TunnelMutationInput = CreateTunnelInput | StopTunnelInput;

export const tunnelCapabilities: TunnelCapabilities = {
  adapter: 'mock-scenario',
  exposure: 'simulated',
  persistence: 'session-only',
  hostExecution: 'disabled',
  networkExposure: 'disabled',
  scope: 'workspace',
};

/**
 * Tauri 真实路由的能力投影（Task 9.2.1）：config DB per-workspace 持久化的
 * 确定性模拟 tunnel（adapter=tauri、persistence=config），exposure 仍为
 * simulated、hostExecution/networkExposure 保持 disabled。与 Rust
 * `tunnel::store::tunnel_capabilities` 一致，由 `TauriTunnelService.getCapabilities()`
 * 同步返回。
 */
export const tunnelTauriCapabilities: TunnelCapabilities = {
  adapter: 'tauri',
  exposure: 'simulated',
  persistence: 'config',
  hostExecution: 'disabled',
  networkExposure: 'disabled',
  scope: 'workspace',
};

export function createTunnelInput(
  workspacePath: string,
  expectedRevision: number,
  localPort: number,
): CreateTunnelInput {
  return validatedTunnelMutation({
    action: 'create-tunnel',
    workspacePath,
    expectedRevision,
    localPort,
  });
}

export function parseTunnelPortDraft(value: string): number {
  const normalized = value.trim();
  if (!/^\d+$/.test(normalized)) {
    throw new AppError('VALIDATION_ERROR', 'Tunnel local port must be a whole number');
  }
  const localPort = Number(normalized);
  const error = tunnelPortValidationError(localPort);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return localPort;
}

export function stopTunnelInput(
  workspacePath: string,
  expectedRevision: number,
  tunnelId: string,
): StopTunnelInput {
  return validatedTunnelMutation({
    action: 'stop-tunnel',
    workspacePath,
    expectedRevision,
    tunnelId,
  });
}

export function tunnelIsActive(tunnel: LocalTunnel | null): boolean {
  return tunnel?.status === 'active';
}

export function activeTunnelCount(snapshot: TunnelWorkspaceSnapshot | null): number {
  return tunnelIsActive(snapshot?.tunnel ?? null) ? 1 : 0;
}

export function tunnelStatusLabel(status: TunnelStatus): string {
  switch (status) {
    case 'active': return '运行中';
    case 'stopped': return '已停止';
    case 'failed': return '失败';
    default: return assertNever(status);
  }
}

export function cloneLocalTunnel(tunnel: LocalTunnel): LocalTunnel {
  return { ...tunnel };
}

export function cloneTunnelWorkspaceState(state: TunnelWorkspaceState): TunnelWorkspaceState {
  return {
    revision: state.revision,
    tunnel: state.tunnel ? cloneLocalTunnel(state.tunnel) : null,
  };
}

export function cloneTunnelWorkspaceSnapshot(snapshot: TunnelWorkspaceSnapshot): TunnelWorkspaceSnapshot {
  return {
    workspacePath: snapshot.workspacePath,
    revision: snapshot.revision,
    capabilities: { ...snapshot.capabilities },
    tunnel: snapshot.tunnel ? cloneLocalTunnel(snapshot.tunnel) : null,
  };
}

export function cloneTunnelMutationInput<T extends TunnelMutationInput>(input: T): T {
  return { ...input };
}

export function assertTunnelWorkspaceSnapshot(value: unknown): asserts value is TunnelWorkspaceSnapshot {
  const error = tunnelWorkspaceSnapshotValidationError(value);
  if (error) throw new AppError('VALIDATION_ERROR', error);
}

export function tunnelLoadInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Tunnel load input must be an object';
  return tunnelWorkspacePathValidationError(value.workspacePath);
}

export function tunnelMutationValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Tunnel mutation must be an object';
  const baseError = tunnelWorkspacePathValidationError(value.workspacePath)
    ?? (isPositiveInteger(value.expectedRevision) ? null : 'Expected revision must be positive');
  if (baseError) return baseError;
  switch (value.action) {
    case 'create-tunnel':
      return tunnelPortValidationError(value.localPort);
    case 'stop-tunnel':
      return tunnelIdValidationError(value.tunnelId);
    default:
      return 'Tunnel mutation action is invalid';
  }
}

export function tunnelWorkspaceStateValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Tunnel workspace state must be an object';
  if (!isPositiveInteger(value.revision)) return 'Tunnel revision must be positive';
  return value.tunnel === null ? null : localTunnelValidationError(value.tunnel);
}

export function tunnelWorkspaceSnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Tunnel workspace snapshot must be an object';
  const workspaceError = tunnelWorkspacePathValidationError(value.workspacePath);
  if (workspaceError) return workspaceError;
  const stateError = tunnelWorkspaceStateValidationError({
    revision: value.revision,
    tunnel: value.tunnel,
  });
  if (stateError) return stateError;
  return capabilitiesEqual(value.capabilities) ? null : 'Tunnel capabilities are invalid';
}

export function localTunnelValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Tunnel must be an object';
  const shapeError = tunnelIdValidationError(value.id)
    ?? tunnelPortValidationError(value.localPort)
    ?? enumValidationError(value.status, TUNNEL_STATUSES, 'Tunnel status')
    ?? timestampValidationError(value.createdAt, 'Tunnel createdAt')
    ?? timestampValidationError(value.updatedAt, 'Tunnel updatedAt')
    ?? nullableTimestampValidationError(value.stoppedAt, 'Tunnel stoppedAt')
    ?? nullablePublicUrlValidationError(value.publicUrl)
    ?? nullableFailureMessageValidationError(value.failureMessage);
  if (shapeError) return shapeError;

  const created = Date.parse(value.createdAt as string);
  const updated = Date.parse(value.updatedAt as string);
  if (updated < created) return 'Tunnel updatedAt cannot precede createdAt';
  if (value.stoppedAt !== null) {
    const stopped = Date.parse(value.stoppedAt as string);
    if (stopped < created || stopped > updated) return 'Tunnel stoppedAt is inconsistent';
  }

  switch (value.status) {
    case 'active':
      return value.publicUrl !== null && value.stoppedAt === null && value.failureMessage === null
        ? null
        : 'Active Tunnel metadata is inconsistent';
    case 'stopped':
      return value.publicUrl !== null && value.stoppedAt !== null && value.failureMessage === null
        ? null
        : 'Stopped Tunnel metadata is inconsistent';
    case 'failed':
      return value.publicUrl === null && value.stoppedAt === null && value.failureMessage !== null
        ? null
        : 'Failed Tunnel metadata is inconsistent';
    default:
      return 'Tunnel status is invalid';
  }
}

export function tunnelPortValidationError(value: unknown): string | null {
  return Number.isInteger(value)
    && (value as number) >= TUNNEL_PORT_MIN
    && (value as number) <= TUNNEL_PORT_MAX
    ? null
    : `Tunnel local port must be an integer from ${TUNNEL_PORT_MIN} through ${TUNNEL_PORT_MAX}`;
}

function validatedTunnelMutation<T extends TunnelMutationInput>(input: T): T {
  const error = tunnelMutationValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return { ...input };
}

function tunnelWorkspacePathValidationError(value: unknown): string | null {
  return canonicalText(value, TUNNEL_WORKSPACE_PATH_MAX_LENGTH)
    ? null
    : 'Workspace path is required, trimmed, and bounded';
}

function tunnelIdValidationError(value: unknown): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= TUNNEL_ID_MAX_LENGTH
    && value === value.trim()
    && /^[a-zA-Z0-9._:-]+$/.test(value)
    ? null
    : 'Tunnel ID is invalid';
}

function nullablePublicUrlValidationError(value: unknown): string | null {
  if (value === null) return null;
  if (!canonicalText(value, TUNNEL_PUBLIC_URL_MAX_LENGTH)) return 'Tunnel public URL is invalid';
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:'
      && parsed.username === ''
      && parsed.password === ''
      && parsed.hash === ''
      && parsed.toString() === value
      ? null
      : 'Tunnel public URL must be canonical HTTPS';
  } catch {
    return 'Tunnel public URL is invalid';
  }
}

function nullableFailureMessageValidationError(value: unknown): string | null {
  return value === null || canonicalText(value, TUNNEL_FAILURE_MESSAGE_MAX_LENGTH)
    ? null
    : 'Tunnel failure message is invalid';
}

function timestampValidationError(value: unknown, label: string): string | null {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
    ? null
    : `${label} is invalid`;
}

function nullableTimestampValidationError(value: unknown, label: string): string | null {
  return value === null ? null : timestampValidationError(value, label);
}

function capabilitiesEqual(value: unknown): boolean {
  if (!isRecord(value)) return false;
  // The adapter/persistence fields vary by implementation (Mock vs Tauri,
  // Task 9.2.1); every other field is fixed across variants.
  return (value.adapter === 'mock-scenario' || value.adapter === 'tauri')
    && (value.persistence === 'session-only' || value.persistence === 'config')
    && value.exposure === 'simulated'
    && value.hostExecution === 'disabled'
    && value.networkExposure === 'disabled'
    && value.scope === 'workspace';
}

function canonicalText(value: unknown, maximumLength: number): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= maximumLength
    && value === value.trim();
}

function enumValidationError<T extends readonly string[]>(
  value: unknown,
  values: T,
  label: string,
): string | null {
  return typeof value === 'string' && values.includes(value as T[number]) ? null : `${label} is invalid`;
}

function isPositiveInteger(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertNever(value: never): never {
  throw new Error(`Unhandled Tunnel value: ${String(value)}`);
}
