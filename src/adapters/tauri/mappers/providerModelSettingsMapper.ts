import type {
  CliAgentDetection,
  ModelProtocol,
  ModelProtocolSuggestion,
  ModelProtocolSuggestionSource,
  ModelRole,
  ModelRoles,
  ProviderCredentialSource,
  ProviderCredentialStatus,
  ProviderDefinition,
  ProviderKind,
  ProviderModelDefinition,
  ProviderModelDiscoveryCandidate,
  ProviderModelDiscoveryResult,
  ProviderModelImportIssue,
  ProviderModelImportPreview,
  ProviderModelSettingsSnapshot,
  RemoteDaemonHealth,
} from '../../../domain/providerModelSettings';
import {
  MODEL_PROTOCOLS,
  MODEL_PROTOCOL_SUGGESTION_SOURCES,
  MODEL_ROLE_KEYS,
  providerModelImportPreviewValidationError,
  providerModelSettingsSnapshotValidationError,
} from '../../../domain/providerModelSettings';
import { AppError } from '../../../shared/types';
import {
  expectArray,
  expectBoolean,
  expectEnum,
  expectNullableString,
  expectNumber,
  expectNullableNumber,
  expectRecord,
  expectRecordField,
  expectString,
  invalidEnum,
} from './validation';

const PROVIDER_KINDS = ['built-in', 'custom'] as const satisfies readonly ProviderKind[];
const MODEL_PROTOCOL_VALUES = MODEL_PROTOCOLS as readonly ModelProtocol[];
const SUGGESTION_SOURCES =
  MODEL_PROTOCOL_SUGGESTION_SOURCES as readonly ModelProtocolSuggestionSource[];
const CREDENTIAL_STATUSES = [
  'missing',
  'configured',
  'needs-attention',
] as const satisfies readonly ProviderCredentialStatus[];
const CREDENTIAL_SOURCES = [
  'fixture',
  'mock-entry',
  'mock-import',
  'keystore',
] as const satisfies readonly ProviderCredentialSource[];
const MUTATION_CAPABILITIES = ['simulated', 'real'] as const;
const CREDENTIAL_CAPABILITIES = ['status-only', 'keystore'] as const;
const IMPORT_CAPABILITIES = ['simulated', 'real'] as const;

export function mapProviderModelSettingsSnapshotIpc(value: unknown): ProviderModelSettingsSnapshot {
  const context = 'provider settings snapshot';
  const dto = expectRecord(value, context);
  const capabilitiesDto = expectRecordField(dto, 'capabilities', context);
  const rolesDto = expectRecordField(dto, 'modelRoles', context);
  const snapshot: ProviderModelSettingsSnapshot = {
    revision: expectNumber(dto, 'revision', context),
    capabilities: {
      mutations: expectEnum(
        capabilitiesDto,
        'mutations',
        MUTATION_CAPABILITIES,
        'provider settings capabilities',
      ),
      credentials: expectEnum(
        capabilitiesDto,
        'credentials',
        CREDENTIAL_CAPABILITIES,
        'provider settings capabilities',
      ),
      import: expectEnum(
        capabilitiesDto,
        'import',
        IMPORT_CAPABILITIES,
        'provider settings capabilities',
      ),
    },
    defaultModelId: expectString(dto, 'defaultModelId', context),
    modelRoles: mapModelRoles(rolesDto, context),
    providers: expectArray(dto, 'providers', context).map(mapProvider),
  };
  const validationError = providerModelSettingsSnapshotValidationError(snapshot);
  if (validationError) throw invalidDomain(context, validationError);
  return snapshot;
}

export function mapProviderModelImportPreviewIpc(value: unknown): ProviderModelImportPreview {
  const context = 'provider import preview';
  const dto = expectRecord(value, context);
  const countsDto = expectRecordField(dto, 'counts', context);
  const preview: ProviderModelImportPreview = {
    id: expectString(dto, 'id', context),
    baseRevision: expectNumber(dto, 'baseRevision', context),
    canApply: expectBoolean(dto, 'canApply', context),
    hasChanges: expectBoolean(dto, 'hasChanges', context),
    counts: {
      providersCreated: expectNumber(countsDto, 'providersCreated', 'provider import counts'),
      providersUpdated: expectNumber(countsDto, 'providersUpdated', 'provider import counts'),
      modelsCreated: expectNumber(countsDto, 'modelsCreated', 'provider import counts'),
      modelsUpdated: expectNumber(countsDto, 'modelsUpdated', 'provider import counts'),
      unchanged: expectNumber(countsDto, 'unchanged', 'provider import counts'),
      credentialChanges: expectNumber(countsDto, 'credentialChanges', 'provider import counts'),
    },
    conflicts: expectArray(dto, 'conflicts', context).map((issue, index) =>
      mapImportIssue(issue, `provider import conflict ${index}`)),
    warnings: expectArray(dto, 'warnings', context).map((issue, index) =>
      mapImportIssue(issue, `provider import warning ${index}`)),
    clearedRoles: expectArray(dto, 'clearedRoles', context).map((role, index) => {
      if (typeof role !== 'string' || !MODEL_ROLE_KEYS.includes(role as ModelRole)) {
        throw invalidDomain(context, `Invalid cleared role at index ${index}`);
      }
      return role as ModelRole;
    }),
  };
  const validationError = providerModelImportPreviewValidationError(preview);
  if (validationError) throw invalidDomain(context, validationError);
  return preview;
}

export function mapApplyProviderModelImportResultIpc(value: unknown): {
  snapshot: ProviderModelSettingsSnapshot;
  clearedRoles: ModelRole[];
} {
  const context = 'provider import apply result';
  const dto = expectRecord(value, context);
  const clearedRoles = expectArray(dto, 'clearedRoles', context).map((role, index) => {
    if (typeof role !== 'string' || !MODEL_ROLE_KEYS.includes(role as ModelRole)) {
      throw invalidDomain(context, `Invalid cleared role at index ${index}`);
    }
    return role as ModelRole;
  });
  if (new Set(clearedRoles).size !== clearedRoles.length) {
    throw invalidDomain(context, 'Cleared roles must be unique');
  }
  return {
    snapshot: mapProviderModelSettingsSnapshotIpc(dto.snapshot),
    clearedRoles,
  };
}

function mapModelRoles(dto: Record<string, unknown>, context: string): ModelRoles {
  const keys = Object.keys(dto);
  if (
    keys.length !== MODEL_ROLE_KEYS.length
    || keys.some((key) => !MODEL_ROLE_KEYS.includes(key as ModelRole))
  ) {
    throw invalidDomain(context, 'Model roles must contain the canonical role set');
  }
  return {
    judge: expectNullableString(dto, 'judge', context),
    direct: expectNullableString(dto, 'direct', context),
    plan: expectNullableString(dto, 'plan', context),
    execute: expectNullableString(dto, 'execute', context),
    review: expectNullableString(dto, 'review', context),
    search: expectNullableString(dto, 'search', context),
  };
}

function mapProvider(value: unknown, index: number): ProviderDefinition {
  const context = `provider settings provider ${index}`;
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    kind: expectEnum(dto, 'kind', PROVIDER_KINDS, context),
    displayName: expectString(dto, 'displayName', context),
    baseUrl: expectString(dto, 'baseUrl', context),
    credential: mapCredential(expectRecordField(dto, 'credential', context), index),
    models: expectArray(dto, 'models', context).map((model, modelIndex) =>
      mapModel(model, index, modelIndex)),
  };
}

function mapCredential(
  dto: Record<string, unknown>,
  providerIndex: number,
): ProviderDefinition['credential'] {
  const context = `provider settings credential ${providerIndex}`;
  const source = expectNullableString(dto, 'source', context);
  if (source !== null && !CREDENTIAL_SOURCES.includes(source as ProviderCredentialSource)) {
    return invalidEnum(context, 'source', source);
  }
  return {
    status: expectEnum(dto, 'status', CREDENTIAL_STATUSES, context),
    source: source as ProviderCredentialSource | null,
    updatedAt: expectNullableString(dto, 'updatedAt', context),
  };
}

function mapModel(
  value: unknown,
  providerIndex: number,
  modelIndex: number,
): ProviderModelDefinition {
  const context = `provider settings provider ${providerIndex} model ${modelIndex}`;
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    providerId: expectString(dto, 'providerId', context),
    label: expectString(dto, 'label', context),
    description: expectString(dto, 'description', context),
    contextWindow: expectNullableNumber(dto, 'contextWindow', context),
    maxTokens: expectNullableNumber(dto, 'maxTokens', context),
    temperature: expectNullableNumber(dto, 'temperature', context),
    topP: expectNullableNumber(dto, 'topP', context),
    enabled: expectBoolean(dto, 'enabled', context),
    // Fail closed: a missing/unknown model protocol is a corrupted payload,
    // never a signal to fall back to OpenAI Completions.
    protocol: expectEnum(dto, 'protocol', MODEL_PROTOCOL_VALUES, context),
  };
}

/** Maps a discovery listing: candidates plus their local catalog suggestions. */
export function mapProviderModelDiscoveryResultIpc(value: unknown): ProviderModelDiscoveryResult {
  const context = 'provider model discovery result';
  const dto = expectRecord(value, context);
  return {
    models: expectArray(dto, 'models', context).map((candidate, index) =>
      mapDiscoveryCandidate(candidate, index)),
  };
}

function mapDiscoveryCandidate(value: unknown, index: number): ProviderModelDiscoveryCandidate {
  const context = `provider model discovery candidate ${index}`;
  const dto = expectRecord(value, context);
  const suggestion = dto.protocolSuggestion;
  return {
    id: expectString(dto, 'id', context),
    label: expectNullableString(dto, 'label', context),
    contextWindow: expectNullableNumber(dto, 'contextWindow', context),
    maxTokens: expectNullableNumber(dto, 'maxTokens', context),
    protocolSuggestion: suggestion === null ? null : mapProtocolSuggestion(suggestion, context),
  };
}

function mapProtocolSuggestion(value: unknown, context: string): ModelProtocolSuggestion {
  const dto = expectRecord(value, `${context} protocol suggestion`);
  return {
    protocol: expectEnum(dto, 'protocol', MODEL_PROTOCOL_VALUES, context),
    source: expectEnum(dto, 'source', SUGGESTION_SOURCES, context),
    catalogVersion: expectString(dto, 'catalogVersion', context),
  };
}

function mapImportIssue(value: unknown, context: string): ProviderModelImportIssue {
  const dto = expectRecord(value, context);
  return {
    code: expectString(dto, 'code', context),
    message: expectString(dto, 'message', context),
    providerId: expectNullableString(dto, 'providerId', context),
    modelId: expectNullableString(dto, 'modelId', context),
  };
}

export function mapCliAgentDetectionsIpc(value: unknown): CliAgentDetection[] {
  const context = 'cli agent detections';
  if (!Array.isArray(value)) {
    throw invalidDomain(context, 'CLI agent detections must be an array');
  }
  return value.map((entry, index) => {
    const itemContext = `cli agent detection ${index}`;
    const dto = expectRecord(entry, itemContext);
    return {
      id: expectString(dto, 'id', itemContext),
      displayName: expectString(dto, 'displayName', itemContext),
      protocol: expectEnum(dto, 'protocol', MODEL_PROTOCOL_VALUES, itemContext),
      defaultBaseUrl: expectString(dto, 'defaultBaseUrl', itemContext),
      installed: expectBoolean(dto, 'installed', itemContext),
      executablePath: expectNullableString(dto, 'executablePath', itemContext),
      version: expectNullableString(dto, 'version', itemContext),
    };
  });
}

export function mapRemoteDaemonHealthIpc(value: unknown): RemoteDaemonHealth {
  const context = 'remote daemon health';
  const dto = expectRecord(value, context);
  return {
    ok: expectBoolean(dto, 'ok', context),
    service: expectString(dto, 'service', context),
    version: expectString(dto, 'version', context),
    hostname: expectString(dto, 'hostname', context),
    os: expectString(dto, 'os', context),
    defaultWorkspace: expectNullableString(dto, 'defaultWorkspace', context),
    clis: mapCliAgentDetectionsIpc(dto.clis),
  };
}

function invalidDomain(context: string, detail: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
