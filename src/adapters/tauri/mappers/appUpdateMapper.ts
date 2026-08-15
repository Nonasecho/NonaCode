import type {
  AppUpdateCapabilities,
  AppUpdateSnapshot,
} from '../../../domain/appSettings';
import {
  APP_UPDATE_CAPABILITIES,
  appUpdateSnapshotValidationError,
  appUpdateTauriCapabilities,
} from '../../../domain/appSettings';
import { AppError } from '../../../shared/types';
import {
  expectEnum,
  expectNumber,
  expectNullableString,
  expectRecord,
  expectRecordField,
  expectString,
  type WireRecord,
} from './validation';

const CAPABILITY_ADAPTERS = ['mock-scenario', 'tauri'] as const;
const CAPABILITY_PERSISTENCE = ['session-only', 'config'] as const;
const UPDATE_STATUSES = ['available', 'up-to-date', 'ready'] as const;

export function mapAppUpdateSnapshotIpc(value: unknown): AppUpdateSnapshot {
  const context = 'App update snapshot';
  const dto = expectRecord(value, context);
  const releaseValue = readField(dto, 'release', context);
  const result: AppUpdateSnapshot = {
    revision: expectNumber(dto, 'revision', context),
    capabilities: mapAppUpdateCapabilities(
      expectRecordField(dto, 'capabilities', context),
    ),
    currentVersion: expectString(dto, 'currentVersion', context),
    latestVersion: expectString(dto, 'latestVersion', context),
    status: expectEnum(dto, 'status', UPDATE_STATUSES, context),
    release: releaseValue === null
      ? null
      : mapAppUpdateRelease(releaseValue, context),
    checkedAt: expectNullableString(dto, 'checkedAt', context),
    downloadedAt: expectNullableString(dto, 'downloadedAt', context),
    progress: expectNumber(dto, 'progress', context),
  };
  const validationError = appUpdateSnapshotValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

function mapAppUpdateCapabilities(value: unknown): AppUpdateCapabilities {
  const context = 'App update capabilities';
  const dto = expectRecord(value, context);
  // The exact capability key set is fixed and code-owned (mirroring the
  // domain's exact-key fail-closed rule); unknown keys are rejected before the
  // known fields are projected.
  if (Object.keys(dto).length !== 4) {
    throw invalidDomain(context, 'capability keys are invalid');
  }
  const capabilities = {
    adapter: expectEnum(dto, 'adapter', CAPABILITY_ADAPTERS, context),
    persistence: expectEnum(dto, 'persistence', CAPABILITY_PERSISTENCE, context),
    check: expectEnum(dto, 'check', ['simulated'] as const, context),
    download: expectEnum(dto, 'download', ['simulated'] as const, context),
  };
  // The wire may only carry one of the two known variants (Mock vs Tauri),
  // matching the Rust projection and the domain's capability validator.
  const known = [
    APP_UPDATE_CAPABILITIES,
    appUpdateTauriCapabilities,
  ] as const;
  if (!known.some((variant) => variant.adapter === capabilities.adapter
    && variant.persistence === capabilities.persistence
    && variant.check === capabilities.check
    && variant.download === capabilities.download)) {
    throw invalidDomain(context, 'capabilities variant is invalid');
  }
  return capabilities;
}

function mapAppUpdateRelease(value: unknown, parentContext: string): AppUpdateSnapshot['release'] {
  const context = `${parentContext} release`;
  const dto = expectRecord(value, context);
  return {
    version: expectString(dto, 'version', context),
    name: expectString(dto, 'name', context),
    notes: expectString(dto, 'notes', context),
    publishedAt: expectString(dto, 'publishedAt', context),
    sizeLabel: expectString(dto, 'sizeLabel', context),
  };
}

function readField(record: WireRecord, key: string, context: string): unknown {
  let descriptor: PropertyDescriptor | undefined;
  try {
    descriptor = Object.getOwnPropertyDescriptor(record, key);
  } catch {
    throw invalidDomain(context, 'payload is not readable');
  }
  if (!descriptor) {
    throw new AppError('IPC_ERROR', `Invalid ${context} payload: ${key} must be present`);
  }
  if (!('value' in descriptor)) {
    throw new AppError('IPC_ERROR', `Invalid ${context} payload: ${key} must be a data property`);
  }
  return descriptor.value;
}

function invalidDomain(context: string, detail: string): never {
  throw new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
