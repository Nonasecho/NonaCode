import type {
  LocalTunnel,
  TunnelCapabilities,
  TunnelWorkspaceSnapshot,
} from '../../../domain/tunnel';
import { tunnelWorkspaceSnapshotValidationError } from '../../../domain/tunnel';
import { AppError } from '../../../shared/types';
import {
  expectEnum,
  expectNullableNumber,
  expectNullableString,
  expectNumber,
  expectRecord,
  expectRecordField,
  expectString,
  type WireRecord,
} from './validation';

const CAPABILITY_ADAPTERS = ['mock-scenario', 'tauri'] as const;
const SIMULATED_CAPABILITIES = ['simulated'] as const;
const CAPABILITY_PERSISTENCE = ['session-only', 'config'] as const;
const DISABLED_CAPABILITIES = ['disabled'] as const;
const WORKSPACE_CAPABILITIES = ['workspace'] as const;
const TUNNEL_STATUSES = ['active', 'stopped', 'failed'] as const;

export function mapTunnelSnapshotIpc(value: unknown): TunnelWorkspaceSnapshot {
  const context = 'Tunnel snapshot';
  const dto = expectRecord(value, context);
  const result: TunnelWorkspaceSnapshot = {
    workspacePath: expectString(dto, 'workspacePath', context),
    revision: expectNumber(dto, 'revision', context),
    capabilities: mapTunnelCapabilities(expectRecordField(dto, 'capabilities', context)),
    tunnel: mapTunnel(expectTunnelField(dto, 'tunnel', context), context),
  };
  const validationError = tunnelWorkspaceSnapshotValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

function mapTunnelCapabilities(value: unknown): TunnelCapabilities {
  const context = 'Tunnel capabilities';
  const dto = expectRecord(value, context);
  return {
    adapter: expectEnum(dto, 'adapter', CAPABILITY_ADAPTERS, context),
    exposure: expectEnum(dto, 'exposure', SIMULATED_CAPABILITIES, context),
    persistence: expectEnum(dto, 'persistence', CAPABILITY_PERSISTENCE, context),
    hostExecution: expectEnum(dto, 'hostExecution', DISABLED_CAPABILITIES, context),
    networkExposure: expectEnum(dto, 'networkExposure', DISABLED_CAPABILITIES, context),
    scope: expectEnum(dto, 'scope', WORKSPACE_CAPABILITIES, context),
  };
}

function mapTunnel(value: unknown, parentContext: string): LocalTunnel | null {
  if (value === null) return null;
  const context = `${parentContext} tunnel`;
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    localPort: expectNumber(dto, 'localPort', context),
    publicUrl: expectNullableString(dto, 'publicUrl', context),
    status: expectEnum(dto, 'status', TUNNEL_STATUSES, context),
    createdAt: expectString(dto, 'createdAt', context),
    updatedAt: expectString(dto, 'updatedAt', context),
    stoppedAt: expectNullableString(dto, 'stoppedAt', context),
    failureMessage: expectNullableString(dto, 'failureMessage', context),
  };
}

/**
 * Reads the optional `tunnel` record: `null`/absent maps to a null tunnel (the
 * empty-workspace seed shape), anything else must be a record.
 */
function expectTunnelField(record: WireRecord, key: string, context: string): unknown {
  let descriptor: PropertyDescriptor | undefined;
  try {
    descriptor = Object.getOwnPropertyDescriptor(record, key);
  } catch {
    return invalidTunnelField(context, key, 'a readable data property');
  }
  if (!descriptor) return invalidTunnelField(context, key, 'present');
  if (!('value' in descriptor)) return invalidTunnelField(context, key, 'a data property');
  const value = descriptor.value;
  if (value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    return invalidTunnelField(context, key, 'an object or null');
  }
  return value;
}

function invalidTunnelField(context: string, field: string, expected: string): never {
  throw new AppError('IPC_ERROR', `Invalid ${context} payload: ${field} must be ${expected}`, {
    context,
    field,
    expected,
  });
}

function invalidDomain(context: string, detail: string): never {
  throw new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
