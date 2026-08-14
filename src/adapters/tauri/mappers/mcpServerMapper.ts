import type {
  McpServer,
  McpServerCapabilities,
  McpServerConfiguredValue,
  McpServerConnectionTestReceipt,
  McpServerCreateResult,
  McpServerDeleteResult,
  McpServerDiagnosticCheck,
  McpServerDiagnosticReport,
  McpServerSnapshot,
  McpServerSourceOption,
  McpServerTransport,
  McpServerUpdateResult,
} from '../../../domain/mcpServer';
import {
  mcpServerOperationResultValidationError,
  mcpServerSnapshotValidationError,
} from '../../../domain/mcpServer';
import { AppError } from '../../../shared/types';
import {
  expectArray,
  expectEnum,
  expectNullableString,
  expectNumber,
  expectRecord,
  expectRecordField,
  expectString,
  type WireRecord,
} from './validation';

const CAPABILITY_ADAPTERS = ['mock-scenario', 'tauri'] as const;
const CAPABILITY_PERSISTENCE = ['session-only', 'config'] as const;
const CAPABILITY_TRANSPORTS = ['stdio-streamable-http-sse'] as const;
const CAPABILITY_MUTATIONS = ['simulated', 'real'] as const;
const SIMULATED_CAPABILITIES = ['simulated'] as const;
const FIXTURE_CAPABILITIES = ['fixture'] as const;
const DISABLED_CAPABILITIES = ['disabled'] as const;
const APPLICATION_CAPABILITIES = ['application'] as const;
const TRANSPORT_KINDS = ['stdio', 'streamable-http', 'sse'] as const;
const LIFECYCLE_STATUSES = [
  'disabled',
  'enabling',
  'running',
  'disabling',
  'restarting',
  'error',
] as const;
const HEALTH_STATUSES = ['untested', 'healthy', 'unhealthy'] as const;
const CONFIGURED_VALUE_STATUSES = ['configured', 'needs-attention'] as const;
const CONNECTION_OUTCOMES = ['healthy', 'unhealthy'] as const;
const DIAGNOSTIC_SEVERITIES = ['pass', 'warning', 'fail'] as const;

export function mapMcpServerCapabilitiesIpc(value: unknown): McpServerCapabilities {
  const context = 'MCP Server capabilities';
  const dto = expectRecord(value, context);
  return {
    adapter: expectEnum(dto, 'adapter', CAPABILITY_ADAPTERS, context),
    persistence: expectEnum(dto, 'persistence', CAPABILITY_PERSISTENCE, context),
    transports: expectEnum(dto, 'transports', CAPABILITY_TRANSPORTS, context),
    mutations: expectEnum(dto, 'mutations', CAPABILITY_MUTATIONS, context),
    lifecycle: expectEnum(dto, 'lifecycle', SIMULATED_CAPABILITIES, context),
    connectionTest: expectEnum(dto, 'connectionTest', SIMULATED_CAPABILITIES, context),
    diagnostics: expectEnum(dto, 'diagnostics', FIXTURE_CAPABILITIES, context),
    toolDiscovery: expectEnum(dto, 'toolDiscovery', FIXTURE_CAPABILITIES, context),
    toolExecution: expectEnum(dto, 'toolExecution', DISABLED_CAPABILITIES, context),
    hostExecution: expectEnum(dto, 'hostExecution', DISABLED_CAPABILITIES, context),
    networkAccess: expectEnum(dto, 'networkAccess', DISABLED_CAPABILITIES, context),
    scope: expectEnum(dto, 'scope', APPLICATION_CAPABILITIES, context),
  };
}

export function mapMcpServerSnapshotIpc(value: unknown): McpServerSnapshot {
  const context = 'MCP Server snapshot';
  const dto = expectRecord(value, context);
  const result: McpServerSnapshot = {
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    capabilities: mapMcpServerCapabilitiesIpc(expectRecordField(dto, 'capabilities', context)),
    installedSources: expectArray(dto, 'installedSources', context).map((source, index) =>
      mapSource(source, `MCP Server source ${index}`)),
    servers: expectArray(dto, 'servers', context).map((server, index) =>
      mapServer(server, `MCP Server ${index}`)),
  };
  const validationError = mcpServerSnapshotValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

export function mapMcpServerCreateResultIpc(value: unknown): McpServerCreateResult {
  const context = 'MCP Server create result';
  const dto = expectRecord(value, context);
  const result: McpServerCreateResult = {
    action: expectEnum(dto, 'action', ['create'] as const, context),
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    server: mapServer(expectRecordField(dto, 'server', context), `${context} server`),
  };
  const validationError = mcpServerOperationResultValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

export function mapMcpServerUpdateResultIpc(value: unknown): McpServerUpdateResult {
  const context = 'MCP Server update result';
  const dto = expectRecord(value, context);
  const result: McpServerUpdateResult = {
    action: expectEnum(dto, 'action', ['update'] as const, context),
    server: mapServer(expectRecordField(dto, 'server', context), `${context} server`),
  };
  const validationError = mcpServerOperationResultValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

export function mapMcpServerDeleteResultIpc(value: unknown): McpServerDeleteResult {
  const context = 'MCP Server delete result';
  const dto = expectRecord(value, context);
  const result: McpServerDeleteResult = {
    action: expectEnum(dto, 'action', ['delete'] as const, context),
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    serverId: expectString(dto, 'serverId', context),
    serverRevision: expectNumber(dto, 'serverRevision', context),
  };
  const validationError = mcpServerOperationResultValidationError(result);
  if (validationError) throw invalidDomain(context, validationError);
  return result;
}

function mapSource(value: unknown, context: string): McpServerSourceOption {
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    name: expectString(dto, 'name', context),
    publisher: expectString(dto, 'publisher', context),
    installedAt: expectString(dto, 'installedAt', context),
  };
}

function mapConfiguredValue(value: unknown, context: string): McpServerConfiguredValue {
  const dto = expectRecord(value, context);
  return {
    name: expectString(dto, 'name', context),
    status: expectEnum(dto, 'status', CONFIGURED_VALUE_STATUSES, context),
    updatedAt: expectString(dto, 'updatedAt', context),
  };
}

function mapTransport(value: unknown, context: string): McpServerTransport {
  const dto = expectRecord(value, context);
  const kind = expectEnum(dto, 'kind', TRANSPORT_KINDS, context);
  if (kind === 'stdio') {
    return {
      kind,
      command: expectString(dto, 'command', context),
      arguments: expectArray(dto, 'arguments', context).map((argument, index) =>
        expectStringLike(argument, `${context} argument ${index}`)),
      workingDirectory: expectNullableString(dto, 'workingDirectory', context),
      environment: expectArray(dto, 'environment', context).map((configuredValue, index) =>
        mapConfiguredValue(configuredValue, `${context} environment ${index}`)),
    };
  }
  return {
    kind,
    url: expectString(dto, 'url', context),
    headers: expectArray(dto, 'headers', context).map((header, index) =>
      mapConfiguredValue(header, `${context} header ${index}`)),
  };
}

function mapReceipt(value: unknown, context: string): McpServerConnectionTestReceipt {
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    outcome: expectEnum(dto, 'outcome', CONNECTION_OUTCOMES, context),
    summary: expectString(dto, 'summary', context),
    testedAt: expectString(dto, 'testedAt', context),
  };
}

function mapCheck(value: unknown, context: string): McpServerDiagnosticCheck {
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    sortOrder: expectNumber(dto, 'sortOrder', context),
    severity: expectEnum(dto, 'severity', DIAGNOSTIC_SEVERITIES, context),
    summary: expectString(dto, 'summary', context),
    detail: expectString(dto, 'detail', context),
  };
}

function mapReport(value: unknown, context: string): McpServerDiagnosticReport {
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    overallSeverity: expectEnum(dto, 'overallSeverity', DIAGNOSTIC_SEVERITIES, context),
    generatedAt: expectString(dto, 'generatedAt', context),
    checks: expectArray(dto, 'checks', context).map((check, index) =>
      mapCheck(check, `${context} check ${index}`)),
  };
}

function mapServer(value: unknown, context: string): McpServer {
  const dto = expectRecord(value, context);
  const server: McpServer = {
    id: expectString(dto, 'id', context),
    revision: expectNumber(dto, 'revision', context),
    sortOrder: expectNumber(dto, 'sortOrder', context),
    name: expectString(dto, 'name', context),
    description: expectNullableString(dto, 'description', context),
    sourceEntryId: expectNullableString(dto, 'sourceEntryId', context),
    transport: mapTransport(expectRecordField(dto, 'transport', context), `${context} transport`),
    lifecycleStatus: expectEnum(dto, 'lifecycleStatus', LIFECYCLE_STATUSES, context),
    healthStatus: expectEnum(dto, 'healthStatus', HEALTH_STATUSES, context),
    createdAt: expectString(dto, 'createdAt', context),
    updatedAt: expectString(dto, 'updatedAt', context),
    lastStartedAt: expectNullableString(dto, 'lastStartedAt', context),
    lastRestartedAt: expectNullableString(dto, 'lastRestartedAt', context),
    lastTest: mapNullableRecord(dto, 'lastTest', mapReceipt, `${context} lastTest`),
    lastDiagnostics: mapNullableRecord(
      dto,
      'lastDiagnostics',
      mapReport,
      `${context} lastDiagnostics`,
    ),
  };
  return server;
}

function mapNullableRecord<T>(
  dto: WireRecord,
  key: string,
  mapper: (value: unknown, context: string) => T,
  context: string,
): T | null {
  let value: unknown;
  try {
    value = Reflect.get(dto, key);
  } catch {
    throw invalidDomain(context, `field ${key} is unreadable`);
  }
  if (value === null) return null;
  return mapper(value, context);
}

function expectStringLike(value: unknown, context: string): string {
  if (typeof value !== 'string') {
    throw invalidDomain(context, `array item must be a string`);
  }
  return value;
}

function invalidDomain(context: string, detail: string): never {
  throw new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
