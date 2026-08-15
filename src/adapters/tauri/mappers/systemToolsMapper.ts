import type {
  HookCapabilities,
  HookEntry,
  HookSnapshot,
  SystemToolSettingsCapabilities,
  SystemToolEntry,
  SystemToolSettingsSnapshot,
} from '../../../domain/systemTools';
import {
  HOOK_IDS,
  SYSTEM_TOOL_CATEGORIES,
  SYSTEM_TOOL_IDS,
  SYSTEM_TOOL_PERMISSIONS,
  hookSnapshotValidationError,
  systemToolSettingsSnapshotValidationError,
} from '../../../domain/systemTools';
import { AppError } from '../../../shared/types';
import {
  expectArray,
  expectBoolean,
  expectEnum,
  expectNumber,
  expectRecord,
  expectRecordField,
  expectString,
} from './validation';

const CAPABILITY_ADAPTERS = ['mock-scenario', 'tauri'] as const;
const CAPABILITY_PERSISTENCE = ['session-only', 'config'] as const;
const SESSION_ONLY_CAPABILITIES = ['session-only'] as const;
const SIMULATED_CAPABILITIES = ['simulated'] as const;
const DISABLED_CAPABILITIES = ['disabled'] as const;
const APPLICATION_CAPABILITIES = ['application'] as const;

export function mapSystemToolSettingsSnapshotIpc(value: unknown): SystemToolSettingsSnapshot {
  const context = 'System tool settings snapshot';
  const dto = expectRecord(value, context);
  const result: SystemToolSettingsSnapshot = {
    revision: expectNumber(dto, 'revision', context),
    capabilities: mapSystemToolSettingsCapabilities(
      expectRecordField(dto, 'capabilities', context),
    ),
    tools: expectArray(dto, 'tools', context).map((entry, index) =>
      mapSystemToolEntry(entry, `${context} tools[${index}]`)),
  };
  const validationError = systemToolSettingsSnapshotValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

export function mapHookSnapshotIpc(value: unknown): HookSnapshot {
  const context = 'Hook settings snapshot';
  const dto = expectRecord(value, context);
  const result: HookSnapshot = {
    revision: expectNumber(dto, 'revision', context),
    capabilities: mapHookCapabilities(expectRecordField(dto, 'capabilities', context)),
    hooks: expectArray(dto, 'hooks', context).map((entry, index) =>
      mapHookEntry(entry, `${context} hooks[${index}]`)),
  };
  const validationError = hookSnapshotValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

function mapSystemToolSettingsCapabilities(value: unknown): SystemToolSettingsCapabilities {
  const context = 'System tool settings capabilities';
  const dto = expectRecord(value, context);
  return {
    adapter: expectEnum(dto, 'adapter', CAPABILITY_ADAPTERS, context),
    policy: expectEnum(dto, 'policy', SESSION_ONLY_CAPABILITIES, context),
    execution: expectEnum(dto, 'execution', DISABLED_CAPABILITIES, context),
    persistence: expectEnum(dto, 'persistence', CAPABILITY_PERSISTENCE, context),
    hostExecution: expectEnum(dto, 'hostExecution', DISABLED_CAPABILITIES, context),
    scope: expectEnum(dto, 'scope', APPLICATION_CAPABILITIES, context),
  };
}

function mapHookCapabilities(value: unknown): HookCapabilities {
  const context = 'Hook capabilities';
  const dto = expectRecord(value, context);
  return {
    adapter: expectEnum(dto, 'adapter', CAPABILITY_ADAPTERS, context),
    configuration: expectEnum(dto, 'configuration', SIMULATED_CAPABILITIES, context),
    execution: expectEnum(dto, 'execution', DISABLED_CAPABILITIES, context),
    persistence: expectEnum(dto, 'persistence', CAPABILITY_PERSISTENCE, context),
    registration: expectEnum(dto, 'registration', DISABLED_CAPABILITIES, context),
    scope: expectEnum(dto, 'scope', APPLICATION_CAPABILITIES, context),
  };
}

function mapSystemToolEntry(value: unknown, context: string): SystemToolEntry {
  const dto = expectRecord(value, context);
  return {
    id: expectEnum(dto, 'id', SYSTEM_TOOL_IDS, context),
    label: expectString(dto, 'label', context),
    description: expectString(dto, 'description', context),
    category: expectEnum(dto, 'category', SYSTEM_TOOL_CATEGORIES, context),
    capabilityExplanation: expectString(dto, 'capabilityExplanation', context),
    permission: expectEnum(dto, 'permission', SYSTEM_TOOL_PERMISSIONS, context),
  };
}

function mapHookEntry(value: unknown, context: string): HookEntry {
  const dto = expectRecord(value, context);
  return {
    id: expectEnum(dto, 'id', HOOK_IDS, context),
    label: expectString(dto, 'label', context),
    event: expectEnum(dto, 'event', HOOK_IDS, context),
    description: expectString(dto, 'description', context),
    capabilityExplanation: expectString(dto, 'capabilityExplanation', context),
    enabled: expectBoolean(dto, 'enabled', context),
  };
}

function invalidDomain(context: string, detail: string): never {
  throw new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
