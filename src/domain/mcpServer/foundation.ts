import { MCP_SERVER_ARGUMENT_MAX_LENGTH, MCP_SERVER_COMMAND_MAX_LENGTH, MCP_SERVER_CONFIGURED_NAME_MAX_LENGTH, MCP_SERVER_DIAGNOSTIC_DETAIL_MAX_LENGTH, MCP_SERVER_ID_MAX_LENGTH, MCP_SERVER_MAX_ARGUMENTS, MCP_SERVER_MAX_CONFIGURED_VALUES, MCP_SERVER_MAX_DIAGNOSTIC_CHECKS, MCP_SERVER_MAX_TOOL_ENUM_VALUES, MCP_SERVER_NAME_MAX_LENGTH, MCP_SERVER_SUMMARY_MAX_LENGTH, MCP_SERVER_TOOL_ENUM_VALUE_MAX_LENGTH, MCP_SERVER_TOOL_PROPERTY_DESCRIPTION_MAX_LENGTH, MCP_SERVER_TRANSIENT_VALUE_MAX_LENGTH, MCP_SERVER_URL_MAX_LENGTH, MCP_SERVER_WORKING_DIRECTORY_MAX_LENGTH } from './constraints';
import { MCP_SERVER_CONFIGURED_VALUE_STATUSES, MCP_SERVER_DIAGNOSTIC_SEVERITIES, MCP_SERVER_TOOL_PROPERTY_TYPES, type McpServer, type McpServerCapabilities, type McpServerConfiguredValue, type McpServerConfiguredValueChange, type McpServerConnectionTestReceipt, type McpServerDiagnoseInput, type McpServerDiagnoseResult, type McpServerDiagnosticCheck, type McpServerDiagnosticReport, type McpServerDiagnosticSeverity, type McpServerDisableInput, type McpServerDisableResult, type McpServerDraft, type McpServerEnableInput, type McpServerEnableResult, type McpServerLifecycleStatus, type McpServerListToolsInput, type McpServerOperationInput, type McpServerOperationResult, type McpServerRestartInput, type McpServerRestartResult, type McpServerSourceOption, type McpServerTestInput, type McpServerTestResult, type McpServerToolDefinition, type McpServerToolInputProperty, type McpServerToolInputSchema, type McpServerTransport, type McpServerTransportDraft, type McpServerUpdateResult, type RetriableMcpServerOperationInput } from './types';

/**
 * The value layer everything else builds on: the Mock/Tauri capability projections, the capability predicates, the clone helpers for every value type, and the field-level validators together with the primitives they share.
 *
 * Part of the split of the former 1 905-line `domain/mcpServer.ts`. The modules are
 * banded by the dependency order of the original declarations (the helper graph is
 * braided, so a cut by line ranges could not be acyclic); no symbol changed name or kind.
 */
/**
 * The Mock (scenario) capability projection.
 *
 * Both the Mock and the Tauri projection live next to the capability contract
 * they describe, on purpose: the domain owns the *whitelist of supported
 * capability combinations* (`*_SUPPORTED_CAPABILITIES` / `*CapabilitiesMatch`)
 * that decides whether a projection reported by an adapter is one this system
 * implements. Splitting the pair across layers would force `domain/` to import
 * `adapters/tauri/`, inverting the hexagonal dependency direction, so the pair
 * stays here while adapter-local *behaviour* stays in the adapters.
 */
export const mcpServerCapabilities: McpServerCapabilities = {
  adapter: 'mock-scenario',
  persistence: 'session-only',
  transports: 'stdio-streamable-http-sse',
  mutations: 'simulated',
  lifecycle: 'simulated',
  connectionTest: 'simulated',
  diagnostics: 'fixture',
  toolDiscovery: 'fixture',
  toolExecution: 'disabled',
  hostExecution: 'disabled',
  networkAccess: 'disabled',
  scope: 'application',
};

/**
 * Tauri 真实路由的能力投影（Task 8.2.1）：config DB 持久化 server catalog、
 * 配置面 mutation 真实执行；进程 lifecycle/tools/diagnostics 仍属 Task 8.2.2，
 * 如实保留 simulated/fixture/disabled 语义。与 Rust
 * `mcp_server::store::capabilities()` 一致，由
 * `TauriMcpServerService.getCapabilities()` 同步返回。
 */
export const mcpServerTauriCapabilities: McpServerCapabilities = {
  adapter: 'tauri',
  persistence: 'config',
  transports: 'stdio-streamable-http-sse',
  mutations: 'real',
  lifecycle: 'simulated',
  connectionTest: 'simulated',
  diagnostics: 'fixture',
  toolDiscovery: 'fixture',
  toolExecution: 'disabled',
  hostExecution: 'disabled',
  networkAccess: 'disabled',
  scope: 'application',
};

export function canUpdateMcpServer(server: McpServer): boolean {
  return server.lifecycleStatus === 'disabled';
}

export function canDeleteMcpServer(server: McpServer): boolean {
  return server.lifecycleStatus === 'disabled';
}

export function canEnableMcpServer(server: McpServer): boolean {
  return server.lifecycleStatus === 'disabled' || server.lifecycleStatus === 'error';
}

export function canDisableMcpServer(server: McpServer): boolean {
  return server.lifecycleStatus === 'running' || server.lifecycleStatus === 'error';
}

export function canRestartMcpServer(server: McpServer): boolean {
  return server.lifecycleStatus === 'running';
}

export function canTestMcpServer(server: McpServer): boolean {
  return isStableMcpServerStatus(server.lifecycleStatus);
}

export function canDiagnoseMcpServer(server: McpServer): boolean {
  return isStableMcpServerStatus(server.lifecycleStatus);
}

export function canListMcpServerTools(server: McpServer): boolean {
  return server.lifecycleStatus === 'running';
}

export function cloneMcpServerSourceOption(source: McpServerSourceOption): McpServerSourceOption {
  return { ...source };
}

export function cloneMcpServerConfiguredValue(value: McpServerConfiguredValue): McpServerConfiguredValue {
  return { ...value };
}

export function cloneMcpServerConfiguredValueChange(
  change: McpServerConfiguredValueChange,
): McpServerConfiguredValueChange {
  return { ...change };
}

export function cloneMcpServerTransport(transport: McpServerTransport): McpServerTransport {
  switch (transport.kind) {
    case 'stdio':
      return {
        ...transport,
        arguments: [...transport.arguments],
        environment: transport.environment.map(cloneMcpServerConfiguredValue),
      };
    case 'streamable-http':
    case 'sse':
      return {
        ...transport,
        headers: transport.headers.map(cloneMcpServerConfiguredValue),
      };
    default:
      return assertNever(transport);
  }
}

export function cloneMcpServerTransportDraft(transport: McpServerTransportDraft): McpServerTransportDraft {
  switch (transport.kind) {
    case 'stdio':
      return {
        ...transport,
        arguments: [...transport.arguments],
        environment: transport.environment.map(cloneMcpServerConfiguredValueChange),
      };
    case 'streamable-http':
    case 'sse':
      return {
        ...transport,
        headers: transport.headers.map(cloneMcpServerConfiguredValueChange),
      };
    default:
      return assertNever(transport);
  }
}

export function cloneMcpServerDraft(draft: McpServerDraft): McpServerDraft {
  return {
    ...draft,
    transport: cloneMcpServerTransportDraft(draft.transport),
  };
}

export function cloneMcpServerConnectionTestReceipt(
  receipt: McpServerConnectionTestReceipt,
): McpServerConnectionTestReceipt {
  return { ...receipt };
}

export function cloneMcpServerDiagnosticCheck(check: McpServerDiagnosticCheck): McpServerDiagnosticCheck {
  return { ...check };
}

export function cloneMcpServerDiagnosticReport(report: McpServerDiagnosticReport): McpServerDiagnosticReport {
  return {
    ...report,
    checks: report.checks.map(cloneMcpServerDiagnosticCheck),
  };
}

export function cloneMcpServerToolInputProperty(
  property: McpServerToolInputProperty,
): McpServerToolInputProperty {
  return {
    ...property,
    enumValues: property.enumValues === null ? null : [...property.enumValues],
  };
}

export function cloneMcpServerToolInputSchema(schema: McpServerToolInputSchema): McpServerToolInputSchema {
  return {
    type: 'object',
    properties: Object.fromEntries(
      Object.entries(schema.properties).map(([name, property]) => [
        name,
        cloneMcpServerToolInputProperty(property),
      ]),
    ),
    required: [...schema.required],
    additionalProperties: false,
  };
}

export function cloneMcpServerToolDefinition(tool: McpServerToolDefinition): McpServerToolDefinition {
  return {
    ...tool,
    inputSchema: cloneMcpServerToolInputSchema(tool.inputSchema),
    hints: tool.hints === null ? null : { ...tool.hints },
  };
}

export function cloneMcpServer(server: McpServer): McpServer {
  return {
    ...server,
    transport: cloneMcpServerTransport(server.transport),
    lastTest: server.lastTest === null ? null : cloneMcpServerConnectionTestReceipt(server.lastTest),
    lastDiagnostics: server.lastDiagnostics === null
      ? null
      : cloneMcpServerDiagnosticReport(server.lastDiagnostics),
  };
}

export function cloneRetriableMcpServerOperationInput(
  input: McpServerOperationInput,
): RetriableMcpServerOperationInput | null {
  switch (input.action) {
    case 'delete':
    case 'enable':
    case 'disable':
    case 'restart':
      return { ...input };
    case 'create':
    case 'update':
    case 'test-connection':
    case 'run-diagnostics':
    case 'list-tools':
      return null;
    default:
      return assertNever(input);
  }
}

export function mcpServerDeleteInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server delete input must be an object';
  if (value.action !== 'delete') return 'MCP Server delete action is invalid';
  return protocolIdValidationError(value.serverId, 'MCP Server ID')
    ?? (positiveInteger(value.expectedCatalogRevision)
      ? null
      : 'MCP Server expected catalog revision must be positive')
    ?? (positiveInteger(value.expectedServerRevision)
      ? null
      : 'MCP Server expected revision must be positive');
}

export function mcpServerTransportDraftValidationError(value: unknown, allowKeep: boolean): string | null {
  if (!isRecord(value)) return 'MCP Server transport draft must be an object';
  switch (value.kind) {
    case 'stdio': {
      if ('url' in value || 'headers' in value) return 'MCP Server transport fields cannot coexist';
      const commandError = canonicalTextValidationError(
        value.command,
        MCP_SERVER_COMMAND_MAX_LENGTH,
        'MCP Server command',
      );
      if (commandError) return commandError;
      const argumentsError = argumentArrayValidationError(value.arguments);
      if (argumentsError) return argumentsError;
      const workingDirectoryError = nullableCanonicalTextValidationError(
        value.workingDirectory,
        MCP_SERVER_WORKING_DIRECTORY_MAX_LENGTH,
        'MCP Server working directory',
      );
      if (workingDirectoryError) return workingDirectoryError;
      return configuredValueChangesValidationError(
        value.environment,
        'MCP Server environment',
        allowKeep,
        false,
      );
    }
    case 'streamable-http':
    case 'sse':
      if ('command' in value
        || 'arguments' in value
        || 'workingDirectory' in value
        || 'environment' in value) {
        return 'MCP Server transport fields cannot coexist';
      }
      return httpUrlValidationError(value.url)
        ?? configuredValueChangesValidationError(
          value.headers,
          'MCP Server header',
          allowKeep,
          true,
        );
    default:
      return 'MCP Server transport kind is invalid';
  }
}

export function mcpServerSourceOptionValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server source option must be an object';
  return protocolIdValidationError(value.id, 'MCP Server source ID')
    ?? canonicalTextValidationError(value.name, MCP_SERVER_NAME_MAX_LENGTH, 'MCP Server source name')
    ?? canonicalTextValidationError(value.publisher, MCP_SERVER_NAME_MAX_LENGTH, 'MCP Server source publisher')
    ?? timestampValidationError(value.installedAt, 'MCP Server source installedAt');
}

export function mcpServerConfiguredValueValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server configured value must be an object';
  if ('value' in value || 'action' in value) {
    return 'MCP Server configured value cannot expose authored input';
  }
  return configuredNameValidationError(value.name, 'MCP Server configured value name')
    ?? enumValidationError(
      value.status,
      MCP_SERVER_CONFIGURED_VALUE_STATUSES,
      'MCP Server configured value status',
    )
    ?? timestampValidationError(value.updatedAt, 'MCP Server configured value updatedAt');
}

export function mcpServerConnectionTestReceiptValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server connection-test receipt must be an object';
  return protocolIdValidationError(value.id, 'MCP Server connection-test ID')
    ?? enumValidationError(value.outcome, ['healthy', 'unhealthy'] as const, 'MCP Server connection outcome')
    ?? canonicalTextValidationError(value.summary, MCP_SERVER_SUMMARY_MAX_LENGTH, 'MCP Server test summary')
    ?? timestampValidationError(value.testedAt, 'MCP Server testedAt');
}

export function mcpServerDiagnosticCheckValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server diagnostic check must be an object';
  return protocolIdValidationError(value.id, 'MCP Server diagnostic check ID')
    ?? (positiveInteger(value.sortOrder) ? null : 'MCP Server diagnostic check order must be positive')
    ?? enumValidationError(
      value.severity,
      MCP_SERVER_DIAGNOSTIC_SEVERITIES,
      'MCP Server diagnostic severity',
    )
    ?? canonicalTextValidationError(
      value.summary,
      MCP_SERVER_SUMMARY_MAX_LENGTH,
      'MCP Server diagnostic summary',
    )
    ?? canonicalTextValidationError(
      value.detail,
      MCP_SERVER_DIAGNOSTIC_DETAIL_MAX_LENGTH,
      'MCP Server diagnostic detail',
    );
}

export function mcpServerDiagnosticReportValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server diagnostic report must be an object';
  const shapeError = protocolIdValidationError(value.id, 'MCP Server diagnostic report ID')
    ?? enumValidationError(
      value.overallSeverity,
      MCP_SERVER_DIAGNOSTIC_SEVERITIES,
      'MCP Server diagnostic severity',
    )
    ?? timestampValidationError(value.generatedAt, 'MCP Server diagnostics generatedAt');
  if (shapeError) return shapeError;
  if (!Array.isArray(value.checks)
    || value.checks.length === 0
    || value.checks.length > MCP_SERVER_MAX_DIAGNOSTIC_CHECKS) {
    return 'MCP Server diagnostic checks must be a non-empty bounded array';
  }
  const checksError = orderedCollectionValidationError(
    value.checks,
    mcpServerDiagnosticCheckValidationError,
    'MCP Server diagnostic check',
  );
  if (checksError) return checksError;
  return value.overallSeverity === deriveDiagnosticSeverity(value.checks as McpServerDiagnosticCheck[])
    ? null
    : 'MCP Server diagnostic severity is inconsistent';
}

export function mcpServerToolInputPropertyValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server tool input property must be an object';
  const shapeError = enumValidationError(
    value.type,
    MCP_SERVER_TOOL_PROPERTY_TYPES,
    'MCP Server tool property type',
  )
    ?? nullableCanonicalTextValidationError(
      value.description,
      MCP_SERVER_TOOL_PROPERTY_DESCRIPTION_MAX_LENGTH,
      'MCP Server tool property description',
    );
  if (shapeError) return shapeError;
  if (value.enumValues === null) return null;
  if (value.type !== 'string') return 'MCP Server tool enum values require a string property';
  return boundedUniqueStringArrayValidationError(
    value.enumValues,
    MCP_SERVER_MAX_TOOL_ENUM_VALUES,
    MCP_SERVER_TOOL_ENUM_VALUE_MAX_LENGTH,
    'MCP Server tool enum value',
  );
}

export function targetOperationInputValidationError(
  value: Record<string, unknown>,
  action: McpServerEnableInput['action']
    | McpServerDisableInput['action']
    | McpServerRestartInput['action']
    | McpServerTestInput['action']
    | McpServerDiagnoseInput['action']
    | McpServerListToolsInput['action'],
): string | null {
  if (value.action !== action) return 'MCP Server target operation action is invalid';
  return protocolIdValidationError(value.serverId, 'MCP Server ID')
    ?? (positiveInteger(value.expectedServerRevision)
      ? null
      : 'MCP Server expected revision must be positive');
}

export function argumentArrayValidationError(value: unknown): string | null {
  if (!Array.isArray(value) || value.length > MCP_SERVER_MAX_ARGUMENTS) {
    return 'MCP Server arguments must be a bounded array';
  }
  return value.every((argument) => typeof argument === 'string'
      && argument.length <= MCP_SERVER_ARGUMENT_MAX_LENGTH
      && !/[\r\n]/.test(argument))
    ? null
    : 'MCP Server argument is invalid';
}

export function configuredValueChangesValidationError(
  value: unknown,
  label: string,
  allowKeep: boolean,
  caseInsensitiveNames: boolean,
): string | null {
  if (!Array.isArray(value) || value.length > MCP_SERVER_MAX_CONFIGURED_VALUES) {
    return `${label} changes must be a bounded array`;
  }
  const names = new Set<string>();
  for (const change of value) {
    if (!isRecord(change)) return `${label} change must be an object`;
    const nameError = configuredNameValidationError(change.name, `${label} name`);
    if (nameError) return nameError;
    const name = change.name as string;
    const comparisonName = caseInsensitiveNames ? name.toLocaleLowerCase('en-US') : name;
    if (names.has(comparisonName)) return `Duplicate ${label} name`;
    names.add(comparisonName);
    if (change.action === 'set') {
      if (typeof change.value !== 'string'
        || change.value.length === 0
        || change.value.length > MCP_SERVER_TRANSIENT_VALUE_MAX_LENGTH) {
        return `${label} authored value is invalid`;
      }
      continue;
    }
    if (change.action === 'keep') {
      if (!allowKeep) return `${label} keep is unavailable during create`;
      if ('value' in change) return `${label} keep cannot include an authored value`;
      continue;
    }
    return `${label} change action is invalid`;
  }
  return null;
}

export function orderedCollectionValidationError(
  value: unknown[],
  validator: (entry: unknown) => string | null,
  label: string,
): string | null {
  const ids = new Set<string>();
  const orders = new Set<number>();
  let previousOrder = 0;
  for (const entry of value) {
    const entryError = validator(entry);
    if (entryError) return entryError;
    const item = entry as { id: string; sortOrder: number };
    if (ids.has(item.id)) return `Duplicate ${label} ID`;
    if (orders.has(item.sortOrder) || item.sortOrder <= previousOrder) {
      return `${label} order must be unique and strictly increasing`;
    }
    ids.add(item.id);
    orders.add(item.sortOrder);
    previousOrder = item.sortOrder;
  }
  return null;
}

export function deriveDiagnosticSeverity(checks: McpServerDiagnosticCheck[]): McpServerDiagnosticSeverity {
  if (checks.some((check) => check.severity === 'fail')) return 'fail';
  if (checks.some((check) => check.severity === 'warning')) return 'warning';
  return 'pass';
}

export function correspondingServerResult(
  result: McpServerOperationResult,
  action: McpServerUpdateResult['action']
    | McpServerEnableResult['action']
    | McpServerDisableResult['action']
    | McpServerRestartResult['action']
    | McpServerTestResult['action']
    | McpServerDiagnoseResult['action'],
  serverId: string,
  expectedServerRevision: number,
  expectedStatus?: McpServerLifecycleStatus,
): string | null {
  if (result.action !== action) return 'MCP Server target result action does not correspond';
  switch (result.action) {
    case 'update':
    case 'enable':
    case 'disable':
    case 'restart':
    case 'test-connection':
    case 'run-diagnostics':
      if (result.server.id !== serverId || result.server.revision !== expectedServerRevision + 1) {
        return 'MCP Server target result does not correspond';
      }
      return expectedStatus === undefined || result.server.lifecycleStatus === expectedStatus
        ? null
        : 'MCP Server target result status does not correspond';
    default:
      return 'MCP Server target result action does not correspond';
  }
}

export function normalizeMcpServerDraft(draft: McpServerDraft): McpServerDraft {
  return {
    name: draft.name.trim(),
    description: normalizeNullableText(draft.description),
    sourceEntryId: normalizeNullableText(draft.sourceEntryId),
    transport: normalizeMcpServerTransportDraft(draft.transport),
  };
}

export function normalizeMcpServerTransportDraft(transport: McpServerTransportDraft): McpServerTransportDraft {
  switch (transport.kind) {
    case 'stdio':
      return {
        kind: 'stdio',
        command: transport.command.trim(),
        arguments: [...transport.arguments],
        workingDirectory: normalizeNullableText(transport.workingDirectory),
        environment: transport.environment.map(normalizeConfiguredValueChange),
      };
    case 'streamable-http':
    case 'sse':
      return {
        kind: transport.kind,
        url: transport.url.trim(),
        headers: transport.headers.map(normalizeConfiguredValueChange),
      };
    default:
      return assertNever(transport);
  }
}

export function normalizeConfiguredValueChange(
  change: McpServerConfiguredValueChange,
): McpServerConfiguredValueChange {
  return change.action === 'set'
    ? { name: change.name.trim(), action: 'set', value: change.value }
    : { name: change.name.trim(), action: 'keep' };
}

export function normalizeNullableText(value: string | null): string | null {
  if (value === null) return null;
  const normalized = value.trim();
  return normalized.length === 0 ? null : normalized;
}

export function configuredNamesCorrespond(
  changes: McpServerConfiguredValueChange[],
  configuredValues: McpServerConfiguredValue[],
): boolean {
  if (changes.length !== configuredValues.length) return false;
  return changes.every((change, index) => {
    const configuredValue = configuredValues[index];
    return configuredValue?.name === change.name
      && (change.action === 'keep' || configuredValue.status === 'configured');
  });
}

export function arraysEqual(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export function httpUrlValidationError(value: unknown): string | null {
  if (typeof value !== 'string'
    || value.length === 0
    || value.length > MCP_SERVER_URL_MAX_LENGTH
    || value !== value.trim()) {
    return 'MCP Server URL is invalid';
  }
  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
      && parsed.username.length === 0
      && parsed.password.length === 0
      ? null
      : 'MCP Server URL is invalid';
  } catch {
    return 'MCP Server URL is invalid';
  }
}

export function boundedUniqueStringArrayValidationError(
  value: unknown,
  maximumItems: number,
  maximumLength: number,
  label: string,
): string | null {
  if (!Array.isArray(value) || value.length > maximumItems) return `${label} values must be a bounded array`;
  const seen = new Set<string>();
  for (const entry of value) {
    const entryError = canonicalTextValidationError(entry, maximumLength, label);
    if (entryError) return entryError;
    if (seen.has(entry as string)) return `Duplicate ${label}`;
    seen.add(entry as string);
  }
  return null;
}

export function toolPropertyNameValidationError(value: unknown): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MCP_SERVER_CONFIGURED_NAME_MAX_LENGTH
    && value === value.trim()
    && /^[A-Za-z][A-Za-z0-9_.-]*$/.test(value)
    ? null
    : 'MCP Server tool property name is invalid';
}

export function configuredNameValidationError(value: unknown, label: string): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MCP_SERVER_CONFIGURED_NAME_MAX_LENGTH
    && value === value.trim()
    && /^[A-Za-z][A-Za-z0-9_.-]*$/.test(value)
    ? null
    : `${label} is invalid`;
}

export function protocolIdValidationError(value: unknown, label: string): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MCP_SERVER_ID_MAX_LENGTH
    && value === value.trim()
    && /^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/.test(value)
    ? null
    : `${label} is invalid`;
}

export function canonicalTextValidationError(value: unknown, maximumLength: number, label: string): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= maximumLength
    && value === value.trim()
    ? null
    : `${label} is required, trimmed, and bounded`;
}

export function nullableCanonicalTextValidationError(
  value: unknown,
  maximumLength: number,
  label: string,
): string | null {
  return value === null ? null : canonicalTextValidationError(value, maximumLength, label);
}

export function timestampValidationError(value: unknown, label: string): string | null {
  return canonicalIsoTimestamp(value) ? null : `${label} is invalid`;
}

export function nullableTimestampValidationError(value: unknown, label: string): string | null {
  return value === null || canonicalIsoTimestamp(value) ? null : `${label} is invalid`;
}

export function enumValidationError<T extends readonly string[]>(
  value: unknown,
  values: T,
  label: string,
): string | null {
  return typeof value === 'string' && values.includes(value as T[number]) ? null : `${label} is invalid`;
}

export function capabilitiesEqual(value: unknown): boolean {
  if (!isRecord(value)) return false;
  // The adapter/persistence/mutations fields vary by implementation (Mock vs
  // Tauri, Task 8.2.1); every other field is fixed across variants.
  return (value.adapter === 'mock-scenario' || value.adapter === 'tauri')
    && (value.persistence === 'session-only' || value.persistence === 'config')
    && (value.mutations === 'simulated' || value.mutations === 'real')
    && value.transports === mcpServerCapabilities.transports
    && value.lifecycle === mcpServerCapabilities.lifecycle
    && value.connectionTest === mcpServerCapabilities.connectionTest
    && value.diagnostics === mcpServerCapabilities.diagnostics
    && value.toolDiscovery === mcpServerCapabilities.toolDiscovery
    && value.toolExecution === mcpServerCapabilities.toolExecution
    && value.hostExecution === mcpServerCapabilities.hostExecution
    && value.networkAccess === mcpServerCapabilities.networkAccess
    && value.scope === mcpServerCapabilities.scope;
}

export function canonicalIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}

export function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

export function isStableMcpServerStatus(status: McpServerLifecycleStatus): boolean {
  return status === 'disabled' || status === 'running' || status === 'error';
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function assertNever(value: never): never {
  throw new Error(`Unhandled MCP Server value: ${String(value)}`);
}
