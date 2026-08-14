import { AppError } from '../shared/types';

export const MCP_SERVER_TRANSPORT_KINDS = ['stdio', 'streamable-http', 'sse'] as const;
export type McpServerTransportKind = (typeof MCP_SERVER_TRANSPORT_KINDS)[number];

export const MCP_SERVER_LIFECYCLE_STATUSES = [
  'disabled',
  'enabling',
  'running',
  'disabling',
  'restarting',
  'error',
] as const;
export type McpServerLifecycleStatus = (typeof MCP_SERVER_LIFECYCLE_STATUSES)[number];

export const MCP_SERVER_HEALTH_STATUSES = ['untested', 'healthy', 'unhealthy'] as const;
export type McpServerHealthStatus = (typeof MCP_SERVER_HEALTH_STATUSES)[number];
export type McpServerConnectionOutcome = Exclude<McpServerHealthStatus, 'untested'>;

export const MCP_SERVER_CONFIGURED_VALUE_STATUSES = ['configured', 'needs-attention'] as const;
export type McpServerConfiguredValueStatus = (typeof MCP_SERVER_CONFIGURED_VALUE_STATUSES)[number];

export const MCP_SERVER_DIAGNOSTIC_SEVERITIES = ['pass', 'warning', 'fail'] as const;
export type McpServerDiagnosticSeverity = (typeof MCP_SERVER_DIAGNOSTIC_SEVERITIES)[number];

export const MCP_SERVER_TOOL_PROPERTY_TYPES = ['string', 'number', 'integer', 'boolean'] as const;
export type McpServerToolPropertyType = (typeof MCP_SERVER_TOOL_PROPERTY_TYPES)[number];

export const MCP_SERVER_ID_MAX_LENGTH = 96;
export const MCP_SERVER_NAME_MAX_LENGTH = 120;
export const MCP_SERVER_DESCRIPTION_MAX_LENGTH = 1_000;
export const MCP_SERVER_COMMAND_MAX_LENGTH = 500;
export const MCP_SERVER_ARGUMENT_MAX_LENGTH = 1_000;
export const MCP_SERVER_WORKING_DIRECTORY_MAX_LENGTH = 4_096;
export const MCP_SERVER_URL_MAX_LENGTH = 2_048;
export const MCP_SERVER_CONFIGURED_NAME_MAX_LENGTH = 120;
export const MCP_SERVER_TRANSIENT_VALUE_MAX_LENGTH = 8_192;
export const MCP_SERVER_SUMMARY_MAX_LENGTH = 500;
export const MCP_SERVER_DIAGNOSTIC_DETAIL_MAX_LENGTH = 2_000;
export const MCP_SERVER_TOOL_DESCRIPTION_MAX_LENGTH = 1_000;
export const MCP_SERVER_TOOL_PROPERTY_DESCRIPTION_MAX_LENGTH = 500;
export const MCP_SERVER_TOOL_ENUM_VALUE_MAX_LENGTH = 240;
export const MCP_SERVER_MAX_SERVERS = 100;
export const MCP_SERVER_MAX_INSTALLED_SOURCES = 100;
export const MCP_SERVER_MAX_ARGUMENTS = 64;
export const MCP_SERVER_MAX_CONFIGURED_VALUES = 64;
export const MCP_SERVER_MAX_DIAGNOSTIC_CHECKS = 32;
export const MCP_SERVER_MAX_TOOLS = 100;
export const MCP_SERVER_MAX_TOOL_PROPERTIES = 64;
export const MCP_SERVER_MAX_TOOL_ENUM_VALUES = 32;

export interface McpServerCapabilities {
  adapter: 'mock-scenario' | 'tauri';
  persistence: 'session-only' | 'config';
  transports: 'stdio-streamable-http-sse';
  mutations: 'simulated' | 'real';
  lifecycle: 'simulated';
  connectionTest: 'simulated';
  diagnostics: 'fixture';
  toolDiscovery: 'fixture';
  toolExecution: 'disabled';
  hostExecution: 'disabled';
  networkAccess: 'disabled';
  scope: 'application';
}

export interface McpServerSourceOption {
  id: string;
  name: string;
  publisher: string;
  installedAt: string;
}

export interface McpServerConfiguredValue {
  name: string;
  status: McpServerConfiguredValueStatus;
  updatedAt: string;
}

export type McpServerConfiguredValueChange =
  | {
      name: string;
      action: 'set';
      value: string;
    }
  | {
      name: string;
      action: 'keep';
    };

export type McpServerTransport =
  | {
      kind: 'stdio';
      command: string;
      arguments: string[];
      workingDirectory: string | null;
      environment: McpServerConfiguredValue[];
    }
  | {
      kind: 'streamable-http' | 'sse';
      url: string;
      headers: McpServerConfiguredValue[];
    };

export type McpServerTransportDraft =
  | {
      kind: 'stdio';
      command: string;
      arguments: string[];
      workingDirectory: string | null;
      environment: McpServerConfiguredValueChange[];
    }
  | {
      kind: 'streamable-http' | 'sse';
      url: string;
      headers: McpServerConfiguredValueChange[];
    };

export interface McpServerDraft {
  name: string;
  description: string | null;
  sourceEntryId: string | null;
  transport: McpServerTransportDraft;
}

export interface McpServerConnectionTestReceipt {
  id: string;
  outcome: McpServerConnectionOutcome;
  summary: string;
  testedAt: string;
}

export interface McpServerDiagnosticCheck {
  id: string;
  sortOrder: number;
  severity: McpServerDiagnosticSeverity;
  summary: string;
  detail: string;
}

export interface McpServerDiagnosticReport {
  id: string;
  overallSeverity: McpServerDiagnosticSeverity;
  generatedAt: string;
  checks: McpServerDiagnosticCheck[];
}

export interface McpServerToolInputProperty {
  type: McpServerToolPropertyType;
  description: string | null;
  enumValues: string[] | null;
}

export interface McpServerToolInputSchema {
  type: 'object';
  properties: Record<string, McpServerToolInputProperty>;
  required: string[];
  additionalProperties: false;
}

export interface McpServerToolHints {
  readOnly: boolean;
  destructive: boolean;
}

export interface McpServerToolDefinition {
  id: string;
  sortOrder: number;
  name: string;
  description: string;
  inputSchema: McpServerToolInputSchema;
  hints: McpServerToolHints | null;
}

export interface McpServer {
  id: string;
  revision: number;
  sortOrder: number;
  name: string;
  description: string | null;
  sourceEntryId: string | null;
  transport: McpServerTransport;
  lifecycleStatus: McpServerLifecycleStatus;
  healthStatus: McpServerHealthStatus;
  createdAt: string;
  updatedAt: string;
  lastStartedAt: string | null;
  lastRestartedAt: string | null;
  lastTest: McpServerConnectionTestReceipt | null;
  lastDiagnostics: McpServerDiagnosticReport | null;
}

export interface McpServerSnapshot {
  catalogRevision: number;
  capabilities: McpServerCapabilities;
  installedSources: McpServerSourceOption[];
  servers: McpServer[];
}

export interface McpServerCreateInput {
  action: 'create';
  expectedCatalogRevision: number;
  draft: McpServerDraft;
}

export interface McpServerUpdateInput {
  action: 'update';
  serverId: string;
  expectedServerRevision: number;
  draft: McpServerDraft;
}

export interface McpServerDeleteInput {
  action: 'delete';
  serverId: string;
  expectedCatalogRevision: number;
  expectedServerRevision: number;
}

export interface McpServerEnableInput {
  action: 'enable';
  serverId: string;
  expectedServerRevision: number;
}

export interface McpServerDisableInput {
  action: 'disable';
  serverId: string;
  expectedServerRevision: number;
}

export interface McpServerRestartInput {
  action: 'restart';
  serverId: string;
  expectedServerRevision: number;
}

export interface McpServerTestInput {
  action: 'test-connection';
  serverId: string;
  expectedServerRevision: number;
}

export interface McpServerDiagnoseInput {
  action: 'run-diagnostics';
  serverId: string;
  expectedServerRevision: number;
}

export interface McpServerListToolsInput {
  action: 'list-tools';
  serverId: string;
  expectedServerRevision: number;
}

export type McpServerOperationInput =
  | McpServerCreateInput
  | McpServerUpdateInput
  | McpServerDeleteInput
  | McpServerEnableInput
  | McpServerDisableInput
  | McpServerRestartInput
  | McpServerTestInput
  | McpServerDiagnoseInput
  | McpServerListToolsInput;

export type RetriableMcpServerOperationInput =
  | McpServerDeleteInput
  | McpServerEnableInput
  | McpServerDisableInput
  | McpServerRestartInput;

export interface McpServerCreateResult {
  action: 'create';
  catalogRevision: number;
  server: McpServer;
}

export interface McpServerUpdateResult {
  action: 'update';
  server: McpServer;
}

export interface McpServerDeleteResult {
  action: 'delete';
  catalogRevision: number;
  serverId: string;
  serverRevision: number;
}

export interface McpServerEnableResult {
  action: 'enable';
  server: McpServer;
}

export interface McpServerDisableResult {
  action: 'disable';
  server: McpServer;
}

export interface McpServerRestartResult {
  action: 'restart';
  server: McpServer;
}

export interface McpServerTestResult {
  action: 'test-connection';
  server: McpServer;
}

export interface McpServerDiagnoseResult {
  action: 'run-diagnostics';
  server: McpServer;
}

export interface McpServerToolsResult {
  action: 'list-tools';
  serverId: string;
  serverRevision: number;
  toolsRevision: number;
  tools: McpServerToolDefinition[];
  total: number;
  hasMore: false;
  nextCursor: null;
}

export type McpServerCanonicalMutationResult =
  | McpServerCreateResult
  | McpServerUpdateResult
  | McpServerDeleteResult
  | McpServerEnableResult
  | McpServerDisableResult
  | McpServerRestartResult
  | McpServerTestResult
  | McpServerDiagnoseResult;

export type McpServerOperationResult = McpServerCanonicalMutationResult | McpServerToolsResult;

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

export function createMcpServerCreateInput(
  draft: McpServerDraft,
  expectedCatalogRevision: number,
): McpServerCreateInput {
  return validatedOperationInput({
    action: 'create',
    expectedCatalogRevision,
    draft: normalizeMcpServerDraft(draft),
  }) as McpServerCreateInput;
}

export function createMcpServerUpdateInput(
  serverId: string,
  expectedServerRevision: number,
  draft: McpServerDraft,
): McpServerUpdateInput {
  return validatedOperationInput({
    action: 'update',
    serverId,
    expectedServerRevision,
    draft: normalizeMcpServerDraft(draft),
  }) as McpServerUpdateInput;
}

export function createMcpServerDeleteInput(
  serverId: string,
  expectedCatalogRevision: number,
  expectedServerRevision: number,
): McpServerDeleteInput {
  return validatedOperationInput({
    action: 'delete',
    serverId,
    expectedCatalogRevision,
    expectedServerRevision,
  }) as McpServerDeleteInput;
}

export function createMcpServerEnableInput(
  serverId: string,
  expectedServerRevision: number,
): McpServerEnableInput {
  return validatedOperationInput({ action: 'enable', serverId, expectedServerRevision }) as McpServerEnableInput;
}

export function createMcpServerDisableInput(
  serverId: string,
  expectedServerRevision: number,
): McpServerDisableInput {
  return validatedOperationInput({ action: 'disable', serverId, expectedServerRevision }) as McpServerDisableInput;
}

export function createMcpServerRestartInput(
  serverId: string,
  expectedServerRevision: number,
): McpServerRestartInput {
  return validatedOperationInput({ action: 'restart', serverId, expectedServerRevision }) as McpServerRestartInput;
}

export function createMcpServerTestInput(
  serverId: string,
  expectedServerRevision: number,
): McpServerTestInput {
  return validatedOperationInput({
    action: 'test-connection',
    serverId,
    expectedServerRevision,
  }) as McpServerTestInput;
}

export function createMcpServerDiagnoseInput(
  serverId: string,
  expectedServerRevision: number,
): McpServerDiagnoseInput {
  return validatedOperationInput({
    action: 'run-diagnostics',
    serverId,
    expectedServerRevision,
  }) as McpServerDiagnoseInput;
}

export function createMcpServerListToolsInput(
  serverId: string,
  expectedServerRevision: number,
): McpServerListToolsInput {
  return validatedOperationInput({
    action: 'list-tools',
    serverId,
    expectedServerRevision,
  }) as McpServerListToolsInput;
}

export function mcpServerTransportKindLabel(kind: McpServerTransportKind): string {
  switch (kind) {
    case 'stdio':
      return '标准输入输出';
    case 'streamable-http':
      return 'Streamable HTTP';
    case 'sse':
      return 'Legacy SSE';
    default:
      return assertNever(kind);
  }
}

export function mcpServerLifecycleStatusLabel(status: McpServerLifecycleStatus): string {
  switch (status) {
    case 'disabled':
      return '已停用';
    case 'enabling':
      return '正在启用';
    case 'running':
      return '运行中';
    case 'disabling':
      return '正在停用';
    case 'restarting':
      return '正在重启';
    case 'error':
      return '错误';
    default:
      return assertNever(status);
  }
}

export type McpServerLifecycleTone = 'positive' | 'danger' | 'warning' | 'neutral';

export function mcpServerLifecycleTone(status: McpServerLifecycleStatus): McpServerLifecycleTone {
  switch (status) {
    case 'running':
      return 'positive';
    case 'error':
      return 'danger';
    case 'enabling':
    case 'disabling':
    case 'restarting':
      return 'warning';
    case 'disabled':
      return 'neutral';
    default:
      return assertNever(status);
  }
}

export function mcpServerHealthStatusLabel(status: McpServerHealthStatus): string {
  switch (status) {
    case 'untested':
      return '未测试';
    case 'healthy':
      return '健康';
    case 'unhealthy':
      return '不健康';
    default:
      return assertNever(status);
  }
}

export function mcpServerConfiguredValueStatusLabel(status: McpServerConfiguredValueStatus): string {
  switch (status) {
    case 'configured':
      return '已配置';
    case 'needs-attention':
      return '需要处理';
    default:
      return assertNever(status);
  }
}

export function mcpServerDiagnosticSeverityLabel(severity: McpServerDiagnosticSeverity): string {
  switch (severity) {
    case 'pass':
      return '通过';
    case 'warning':
      return '警告';
    case 'fail':
      return '失败';
    default:
      return assertNever(severity);
  }
}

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

export function cloneMcpServerSnapshot(snapshot: McpServerSnapshot): McpServerSnapshot {
  return {
    catalogRevision: snapshot.catalogRevision,
    capabilities: { ...snapshot.capabilities },
    installedSources: snapshot.installedSources.map(cloneMcpServerSourceOption),
    servers: snapshot.servers.map(cloneMcpServer),
  };
}

export function cloneMcpServerOperationInput(input: McpServerOperationInput): McpServerOperationInput {
  switch (input.action) {
    case 'create':
    case 'update':
      return { ...input, draft: cloneMcpServerDraft(input.draft) };
    case 'delete':
    case 'enable':
    case 'disable':
    case 'restart':
    case 'test-connection':
    case 'run-diagnostics':
    case 'list-tools':
      return { ...input };
    default:
      return assertNever(input);
  }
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

export function cloneMcpServerOperationResult(result: McpServerOperationResult): McpServerOperationResult {
  switch (result.action) {
    case 'create':
      return { action: 'create', catalogRevision: result.catalogRevision, server: cloneMcpServer(result.server) };
    case 'update':
    case 'enable':
    case 'disable':
    case 'restart':
    case 'test-connection':
    case 'run-diagnostics':
      return { action: result.action, server: cloneMcpServer(result.server) };
    case 'delete':
      return { ...result };
    case 'list-tools':
      return {
        ...result,
        tools: result.tools.map(cloneMcpServerToolDefinition),
      };
    default:
      return assertNever(result);
  }
}

export function materializeMcpServerTransport(
  draft: McpServerTransportDraft,
  current: McpServerTransport | null,
  updatedAt: string,
  allowKeep: boolean,
): McpServerTransport {
  const normalized = normalizeMcpServerTransportDraft(draft);
  const draftError = mcpServerTransportDraftValidationError(normalized, allowKeep);
  if (draftError) throw new AppError('VALIDATION_ERROR', draftError);
  if (!canonicalIsoTimestamp(updatedAt)) {
    throw new AppError('VALIDATION_ERROR', 'MCP Server configured-value timestamp is invalid');
  }

  switch (normalized.kind) {
    case 'stdio': {
      const currentValues = current?.kind === 'stdio' ? current.environment : [];
      return {
        kind: 'stdio',
        command: normalized.command,
        arguments: [...normalized.arguments],
        workingDirectory: normalized.workingDirectory,
        environment: materializeConfiguredValues(
          normalized.environment,
          currentValues,
          updatedAt,
          allowKeep,
        ),
      };
    }
    case 'streamable-http':
    case 'sse': {
      const currentValues = current?.kind === normalized.kind ? current.headers : [];
      return {
        kind: normalized.kind,
        url: normalized.url,
        headers: materializeConfiguredValues(normalized.headers, currentValues, updatedAt, allowKeep),
      };
    }
    default:
      return assertNever(normalized);
  }
}

export function mergeMcpServerCanonicalResult(
  snapshot: McpServerSnapshot,
  result: McpServerCanonicalMutationResult,
): McpServerSnapshot {
  const snapshotError = mcpServerSnapshotValidationError(snapshot);
  if (snapshotError) throw new AppError('VALIDATION_ERROR', snapshotError);
  const resultError = mcpServerOperationResultValidationError(result);
  if (resultError) throw new AppError('VALIDATION_ERROR', resultError);

  let next: McpServerSnapshot;
  switch (result.action) {
    case 'create':
      if (result.catalogRevision !== snapshot.catalogRevision + 1) {
        throw new AppError('VALIDATION_ERROR', 'Created MCP Server catalog revision is not current');
      }
      if (snapshot.servers.some((server) => server.id === result.server.id)) {
        throw new AppError('VALIDATION_ERROR', 'Created MCP Server is already present in the current snapshot');
      }
      next = {
        ...cloneMcpServerSnapshot(snapshot),
        catalogRevision: result.catalogRevision,
        servers: [...snapshot.servers.map(cloneMcpServer), cloneMcpServer(result.server)],
      };
      break;
    case 'delete': {
      const current = snapshot.servers.find((server) => server.id === result.serverId);
      if (!current) {
        throw new AppError('VALIDATION_ERROR', 'Deleted MCP Server is not present in the current snapshot');
      }
      if (result.serverRevision !== current.revision
        || result.catalogRevision !== snapshot.catalogRevision + 1) {
        throw new AppError('VALIDATION_ERROR', 'Deleted MCP Server result is stale');
      }
      next = {
        ...cloneMcpServerSnapshot(snapshot),
        catalogRevision: result.catalogRevision,
        servers: snapshot.servers
          .filter((server) => server.id !== result.serverId)
          .map(cloneMcpServer),
      };
      break;
    }
    case 'update':
    case 'enable':
    case 'disable':
    case 'restart':
    case 'test-connection':
    case 'run-diagnostics': {
      const current = snapshot.servers.find((server) => server.id === result.server.id);
      if (!current) {
        throw new AppError('VALIDATION_ERROR', 'Updated MCP Server is not present in the current snapshot');
      }
      if (result.server.revision !== current.revision + 1) {
        throw new AppError('VALIDATION_ERROR', 'Updated MCP Server result is stale');
      }
      if (result.action === 'test-connection'
        && current.lastTest?.id === result.server.lastTest?.id) {
        throw new AppError('VALIDATION_ERROR', 'MCP Server connection-test receipt was not advanced');
      }
      if (result.action === 'run-diagnostics'
        && current.lastDiagnostics?.id === result.server.lastDiagnostics?.id) {
        throw new AppError('VALIDATION_ERROR', 'MCP Server diagnostic report was not advanced');
      }
      next = {
        ...cloneMcpServerSnapshot(snapshot),
        servers: snapshot.servers.map((server) => server.id === result.server.id
          ? cloneMcpServer(result.server)
          : cloneMcpServer(server)),
      };
      break;
    }
    default:
      return assertNever(result);
  }

  const nextError = mcpServerSnapshotValidationError(next);
  if (nextError) throw new AppError('VALIDATION_ERROR', nextError);
  return next;
}

export function mcpServerOperationResultCorrespondenceError(
  input: McpServerOperationInput,
  result: McpServerOperationResult,
): string | null {
  const inputError = mcpServerOperationInputValidationError(input);
  if (inputError) return inputError;
  const resultError = mcpServerOperationResultValidationError(result);
  if (resultError) return resultError;
  if (input.action !== result.action) return 'MCP Server operation result action does not correspond';

  switch (input.action) {
    case 'create': {
      if (result.action !== 'create') return 'MCP Server create result action does not correspond';
      if (result.catalogRevision !== input.expectedCatalogRevision + 1) {
        return 'MCP Server create catalog revision does not correspond';
      }
      if (result.server.revision !== 1 || result.server.lifecycleStatus !== 'disabled') {
        return 'Created MCP Server state does not correspond';
      }
      return mcpServerDraftCorrespondenceError(input.draft, result.server);
    }
    case 'update': {
      if (result.action !== 'update') return 'MCP Server update result action does not correspond';
      if (result.server.id !== input.serverId
        || result.server.revision !== input.expectedServerRevision + 1
        || result.server.lifecycleStatus !== 'disabled') {
        return 'Updated MCP Server state does not correspond';
      }
      return mcpServerDraftCorrespondenceError(input.draft, result.server);
    }
    case 'delete':
      if (result.action !== 'delete') return 'MCP Server delete result action does not correspond';
      return result.serverId === input.serverId
        && result.serverRevision === input.expectedServerRevision
        && result.catalogRevision === input.expectedCatalogRevision + 1
        ? null
        : 'Deleted MCP Server result does not correspond';
    case 'enable':
      return correspondingServerResult(
        result,
        'enable',
        input.serverId,
        input.expectedServerRevision,
        'running',
      );
    case 'disable':
      return correspondingServerResult(
        result,
        'disable',
        input.serverId,
        input.expectedServerRevision,
        'disabled',
      );
    case 'restart':
      return correspondingServerResult(
        result,
        'restart',
        input.serverId,
        input.expectedServerRevision,
        'running',
      );
    case 'test-connection': {
      const correspondence = correspondingServerResult(
        result,
        'test-connection',
        input.serverId,
        input.expectedServerRevision,
      );
      if (correspondence) return correspondence;
      return result.action === 'test-connection' && result.server.lastTest !== null
        ? null
        : 'MCP Server connection-test result is incomplete';
    }
    case 'run-diagnostics': {
      const correspondence = correspondingServerResult(
        result,
        'run-diagnostics',
        input.serverId,
        input.expectedServerRevision,
      );
      if (correspondence) return correspondence;
      return result.action === 'run-diagnostics' && result.server.lastDiagnostics !== null
        ? null
        : 'MCP Server diagnostic result is incomplete';
    }
    case 'list-tools':
      if (result.action !== 'list-tools') return 'MCP Server tools result action does not correspond';
      return result.serverId === input.serverId && result.serverRevision === input.expectedServerRevision
        ? null
        : 'MCP Server tools result does not correspond';
    default:
      return assertNever(input);
  }
}

export function mcpServerDraftCorrespondenceError(
  draft: McpServerDraft,
  server: McpServer,
): string | null {
  const normalized = normalizeMcpServerDraft(draft);
  const draftError = mcpServerDraftValidationError(normalized, true);
  if (draftError) return draftError;
  if (server.name !== normalized.name
    || server.description !== normalized.description
    || server.sourceEntryId !== normalized.sourceEntryId) {
    return 'MCP Server authored fields do not correspond';
  }
  if (server.transport.kind !== normalized.transport.kind) {
    return 'MCP Server transport kind does not correspond';
  }
  switch (normalized.transport.kind) {
    case 'stdio':
      if (server.transport.kind !== 'stdio') return 'MCP Server transport kind does not correspond';
      return server.transport.command === normalized.transport.command
        && arraysEqual(server.transport.arguments, normalized.transport.arguments)
        && server.transport.workingDirectory === normalized.transport.workingDirectory
        && configuredNamesCorrespond(normalized.transport.environment, server.transport.environment)
        ? null
        : 'MCP Server stdio transport does not correspond';
    case 'streamable-http':
    case 'sse':
      if (server.transport.kind !== normalized.transport.kind) {
        return 'MCP Server transport kind does not correspond';
      }
      return server.transport.url === normalized.transport.url
        && configuredNamesCorrespond(normalized.transport.headers, server.transport.headers)
        ? null
        : 'MCP Server HTTP transport does not correspond';
    default:
      return assertNever(normalized.transport);
  }
}

export function mcpServerOperationInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server operation input must be an object';
  switch (value.action) {
    case 'create':
      return mcpServerCreateInputValidationError(value);
    case 'update':
      return mcpServerUpdateInputValidationError(value);
    case 'delete':
      return mcpServerDeleteInputValidationError(value);
    case 'enable':
    case 'disable':
    case 'restart':
    case 'test-connection':
    case 'run-diagnostics':
    case 'list-tools':
      return targetOperationInputValidationError(value, value.action);
    default:
      return 'MCP Server operation action is invalid';
  }
}

export function mcpServerCreateInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server create input must be an object';
  if (value.action !== 'create') return 'MCP Server create action is invalid';
  if (!positiveInteger(value.expectedCatalogRevision)) {
    return 'MCP Server expected catalog revision must be positive';
  }
  return mcpServerDraftValidationError(value.draft, false);
}

export function mcpServerUpdateInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server update input must be an object';
  if (value.action !== 'update') return 'MCP Server update action is invalid';
  return protocolIdValidationError(value.serverId, 'MCP Server ID')
    ?? (positiveInteger(value.expectedServerRevision)
      ? null
      : 'MCP Server expected revision must be positive')
    ?? mcpServerDraftValidationError(value.draft, true);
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

export function mcpServerDraftValidationError(value: unknown, allowKeep: boolean): string | null {
  if (!isRecord(value)) return 'MCP Server draft must be an object';
  return canonicalTextValidationError(value.name, MCP_SERVER_NAME_MAX_LENGTH, 'MCP Server name')
    ?? nullableCanonicalTextValidationError(
      value.description,
      MCP_SERVER_DESCRIPTION_MAX_LENGTH,
      'MCP Server description',
    )
    ?? (value.sourceEntryId === null
      ? null
      : protocolIdValidationError(value.sourceEntryId, 'MCP Server source entry ID'))
    ?? mcpServerTransportDraftValidationError(value.transport, allowKeep);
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

export function mcpServerTransportValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server transport must be an object';
  switch (value.kind) {
    case 'stdio':
      if ('url' in value || 'headers' in value) return 'MCP Server transport fields cannot coexist';
      return canonicalTextValidationError(
        value.command,
        MCP_SERVER_COMMAND_MAX_LENGTH,
        'MCP Server command',
      )
        ?? argumentArrayValidationError(value.arguments)
        ?? nullableCanonicalTextValidationError(
          value.workingDirectory,
          MCP_SERVER_WORKING_DIRECTORY_MAX_LENGTH,
          'MCP Server working directory',
        )
        ?? configuredValuesValidationError(value.environment, 'MCP Server environment', false);
    case 'streamable-http':
    case 'sse':
      if ('command' in value
        || 'arguments' in value
        || 'workingDirectory' in value
        || 'environment' in value) {
        return 'MCP Server transport fields cannot coexist';
      }
      return httpUrlValidationError(value.url)
        ?? configuredValuesValidationError(value.headers, 'MCP Server header', true);
    default:
      return 'MCP Server transport kind is invalid';
  }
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

export function mcpServerToolInputSchemaValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server tool input schema must be an object';
  if (value.type !== 'object' || value.additionalProperties !== false) {
    return 'MCP Server tool input schema metadata is invalid';
  }
  if (!isRecord(value.properties)) return 'MCP Server tool properties must be an object';
  const entries = Object.entries(value.properties);
  if (entries.length > MCP_SERVER_MAX_TOOL_PROPERTIES) {
    return 'MCP Server tool properties exceed the configured bound';
  }
  for (const [name, property] of entries) {
    const nameError = toolPropertyNameValidationError(name);
    if (nameError) return nameError;
    const propertyError = mcpServerToolInputPropertyValidationError(property);
    if (propertyError) return propertyError;
  }
  const requiredError = boundedUniqueStringArrayValidationError(
    value.required,
    MCP_SERVER_MAX_TOOL_PROPERTIES,
    MCP_SERVER_CONFIGURED_NAME_MAX_LENGTH,
    'MCP Server required property',
  );
  if (requiredError) return requiredError;
  const propertyNames = new Set(entries.map(([name]) => name));
  return (value.required as string[]).every((name) => propertyNames.has(name))
    ? null
    : 'MCP Server required property is unavailable';
}

export function mcpServerToolDefinitionValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server tool definition must be an object';
  const shapeError = protocolIdValidationError(value.id, 'MCP Server tool ID')
    ?? (positiveInteger(value.sortOrder) ? null : 'MCP Server tool order must be positive')
    ?? canonicalTextValidationError(value.name, MCP_SERVER_NAME_MAX_LENGTH, 'MCP Server tool name')
    ?? canonicalTextValidationError(
      value.description,
      MCP_SERVER_TOOL_DESCRIPTION_MAX_LENGTH,
      'MCP Server tool description',
    )
    ?? mcpServerToolInputSchemaValidationError(value.inputSchema);
  if (shapeError) return shapeError;
  if (value.hints === null) return null;
  if (!isRecord(value.hints)
    || typeof value.hints.readOnly !== 'boolean'
    || typeof value.hints.destructive !== 'boolean') {
    return 'MCP Server tool hints are invalid';
  }
  return value.hints.readOnly && value.hints.destructive
    ? 'MCP Server tool hints are inconsistent'
    : null;
}

export function mcpServerValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server must be an object';
  const shapeError = protocolIdValidationError(value.id, 'MCP Server ID')
    ?? (positiveInteger(value.revision) ? null : 'MCP Server revision must be positive')
    ?? (positiveInteger(value.sortOrder) ? null : 'MCP Server order must be positive')
    ?? canonicalTextValidationError(value.name, MCP_SERVER_NAME_MAX_LENGTH, 'MCP Server name')
    ?? nullableCanonicalTextValidationError(
      value.description,
      MCP_SERVER_DESCRIPTION_MAX_LENGTH,
      'MCP Server description',
    )
    ?? (value.sourceEntryId === null
      ? null
      : protocolIdValidationError(value.sourceEntryId, 'MCP Server source entry ID'))
    ?? mcpServerTransportValidationError(value.transport)
    ?? enumValidationError(
      value.lifecycleStatus,
      MCP_SERVER_LIFECYCLE_STATUSES,
      'MCP Server lifecycle status',
    )
    ?? enumValidationError(value.healthStatus, MCP_SERVER_HEALTH_STATUSES, 'MCP Server health status')
    ?? timestampValidationError(value.createdAt, 'MCP Server createdAt')
    ?? timestampValidationError(value.updatedAt, 'MCP Server updatedAt')
    ?? nullableTimestampValidationError(value.lastStartedAt, 'MCP Server lastStartedAt')
    ?? nullableTimestampValidationError(value.lastRestartedAt, 'MCP Server lastRestartedAt')
    ?? (value.lastTest === null ? null : mcpServerConnectionTestReceiptValidationError(value.lastTest))
    ?? (value.lastDiagnostics === null
      ? null
      : mcpServerDiagnosticReportValidationError(value.lastDiagnostics));
  if (shapeError) return shapeError;

  const createdAt = Date.parse(value.createdAt as string);
  const updatedAt = Date.parse(value.updatedAt as string);
  if (updatedAt < createdAt) return 'MCP Server updatedAt cannot precede createdAt';
  for (const [label, timestamp] of [
    ['lastStartedAt', value.lastStartedAt],
    ['lastRestartedAt', value.lastRestartedAt],
  ] as const) {
    if (timestamp !== null && (Date.parse(timestamp as string) < createdAt || Date.parse(timestamp as string) > updatedAt)) {
      return `MCP Server ${label} is outside the Server lifetime`;
    }
  }
  if (value.lastRestartedAt !== null && value.lastStartedAt === null) {
    return 'MCP Server lastRestartedAt requires lastStartedAt';
  }
  if ((value.lifecycleStatus === 'running'
    || value.lifecycleStatus === 'restarting')
    && value.lastStartedAt === null) {
    return 'Active MCP Server state requires lastStartedAt';
  }
  if (value.lastTest === null) {
    if (value.healthStatus !== 'untested') return 'Untested MCP Server cannot have a health result';
  } else {
    const receipt = value.lastTest as McpServerConnectionTestReceipt;
    if (value.healthStatus !== receipt.outcome) return 'MCP Server health status is inconsistent';
    if (Date.parse(receipt.testedAt) < createdAt || Date.parse(receipt.testedAt) > updatedAt) {
      return 'MCP Server testedAt is outside the Server lifetime';
    }
  }
  if (value.lastDiagnostics !== null) {
    const report = value.lastDiagnostics as McpServerDiagnosticReport;
    if (Date.parse(report.generatedAt) < createdAt || Date.parse(report.generatedAt) > updatedAt) {
      return 'MCP Server diagnostics timestamp is outside the Server lifetime';
    }
  }
  return null;
}

export function mcpServerSnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server snapshot must be an object';
  if (!positiveInteger(value.catalogRevision)) return 'MCP Server catalog revision must be positive';
  if (!capabilitiesEqual(value.capabilities)) return 'MCP Server capabilities are invalid';
  if (!Array.isArray(value.installedSources)
    || value.installedSources.length > MCP_SERVER_MAX_INSTALLED_SOURCES) {
    return 'MCP Server installed sources must be a bounded array';
  }
  if (!Array.isArray(value.servers) || value.servers.length > MCP_SERVER_MAX_SERVERS) {
    return 'MCP Servers must be a bounded array';
  }
  const sourceIds = new Set<string>();
  for (const source of value.installedSources) {
    const sourceError = mcpServerSourceOptionValidationError(source);
    if (sourceError) return sourceError;
    const sourceId = (source as McpServerSourceOption).id;
    if (sourceIds.has(sourceId)) return 'Duplicate MCP Server source ID';
    sourceIds.add(sourceId);
  }
  const serversError = orderedCollectionValidationError(
    value.servers,
    mcpServerValidationError,
    'MCP Server',
  );
  if (serversError) return serversError;
  const names = new Set<string>();
  for (const server of value.servers as McpServer[]) {
    if (server.sourceEntryId !== null && !sourceIds.has(server.sourceEntryId)) {
      return 'MCP Server source reference is not currently installed';
    }
    const normalizedName = server.name.toLocaleLowerCase('en-US');
    if (names.has(normalizedName)) return 'Duplicate MCP Server name';
    names.add(normalizedName);
  }
  return null;
}

export function mcpServerOperationResultValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server operation result must be an object';
  switch (value.action) {
    case 'create':
      return positiveInteger(value.catalogRevision)
        ? mcpServerValidationError(value.server)
        : 'MCP Server catalog revision must be positive';
    case 'update':
      return serverResultValidationError(value, 'disabled');
    case 'delete':
      return protocolIdValidationError(value.serverId, 'MCP Server ID')
        ?? (positiveInteger(value.serverRevision) ? null : 'MCP Server revision must be positive')
        ?? (positiveInteger(value.catalogRevision) ? null : 'MCP Server catalog revision must be positive');
    case 'enable':
    case 'restart':
      return serverResultValidationError(value, 'running');
    case 'disable':
      return serverResultValidationError(value, 'disabled');
    case 'test-connection': {
      const serverError = serverResultValidationError(value);
      if (serverError) return serverError;
      return (value.server as McpServer).lastTest === null
        ? 'MCP Server connection-test result is incomplete'
        : null;
    }
    case 'run-diagnostics': {
      const serverError = serverResultValidationError(value);
      if (serverError) return serverError;
      return (value.server as McpServer).lastDiagnostics === null
        ? 'MCP Server diagnostic result is incomplete'
        : null;
    }
    case 'list-tools':
      return mcpServerToolsResultValidationError(value);
    default:
      return 'MCP Server operation result action is invalid';
  }
}

export function mcpServerToolsResultValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server tools result must be an object';
  if (value.action !== 'list-tools') return 'MCP Server tools result action is invalid';
  const shapeError = protocolIdValidationError(value.serverId, 'MCP Server ID')
    ?? (positiveInteger(value.serverRevision) ? null : 'MCP Server revision must be positive')
    ?? (positiveInteger(value.toolsRevision) ? null : 'MCP Server tools revision must be positive');
  if (shapeError) return shapeError;
  if (!Array.isArray(value.tools) || value.tools.length > MCP_SERVER_MAX_TOOLS) {
    return 'MCP Server tools must be a bounded array';
  }
  const toolsError = orderedCollectionValidationError(
    value.tools,
    mcpServerToolDefinitionValidationError,
    'MCP Server tool',
  );
  if (toolsError) return toolsError;
  const names = new Set<string>();
  for (const tool of value.tools as McpServerToolDefinition[]) {
    const normalizedName = tool.name.toLocaleLowerCase('en-US');
    if (names.has(normalizedName)) return 'Duplicate MCP Server tool name';
    names.add(normalizedName);
  }
  if (!Number.isInteger(value.total) || value.total !== value.tools.length) {
    return 'MCP Server tools total is inconsistent';
  }
  return value.hasMore === false && value.nextCursor === null
    ? null
    : 'MCP Server tools bounded-result metadata is invalid';
}

function targetOperationInputValidationError(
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

function argumentArrayValidationError(value: unknown): string | null {
  if (!Array.isArray(value) || value.length > MCP_SERVER_MAX_ARGUMENTS) {
    return 'MCP Server arguments must be a bounded array';
  }
  return value.every((argument) => typeof argument === 'string'
      && argument.length <= MCP_SERVER_ARGUMENT_MAX_LENGTH
      && !/[\r\n]/.test(argument))
    ? null
    : 'MCP Server argument is invalid';
}

function configuredValueChangesValidationError(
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

function configuredValuesValidationError(
  value: unknown,
  label: string,
  caseInsensitiveNames: boolean,
): string | null {
  if (!Array.isArray(value) || value.length > MCP_SERVER_MAX_CONFIGURED_VALUES) {
    return `${label} values must be a bounded array`;
  }
  const names = new Set<string>();
  for (const configuredValue of value) {
    const configuredError = mcpServerConfiguredValueValidationError(configuredValue);
    if (configuredError) return configuredError;
    const name = (configuredValue as McpServerConfiguredValue).name;
    const comparisonName = caseInsensitiveNames ? name.toLocaleLowerCase('en-US') : name;
    if (names.has(comparisonName)) return `Duplicate ${label} name`;
    names.add(comparisonName);
  }
  return null;
}

function materializeConfiguredValues(
  changes: McpServerConfiguredValueChange[],
  current: McpServerConfiguredValue[],
  updatedAt: string,
  allowKeep: boolean,
): McpServerConfiguredValue[] {
  const currentError = configuredValuesValidationError(current, 'MCP Server current configured', false);
  if (currentError) throw new AppError('VALIDATION_ERROR', currentError);
  const currentByName = new Map(current.map((value) => [value.name, value]));
  return changes.map((change) => {
    if (change.action === 'set') {
      return {
        name: change.name,
        status: 'configured',
        updatedAt,
      };
    }
    if (!allowKeep) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server configured keep is unavailable');
    }
    const existing = currentByName.get(change.name);
    if (!existing) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server configured keep references an unavailable name');
    }
    if (existing.status !== 'configured') {
      throw new AppError('VALIDATION_ERROR', 'MCP Server configured keep requires a configured value');
    }
    return cloneMcpServerConfiguredValue(existing);
  });
}

function orderedCollectionValidationError(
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

function deriveDiagnosticSeverity(checks: McpServerDiagnosticCheck[]): McpServerDiagnosticSeverity {
  if (checks.some((check) => check.severity === 'fail')) return 'fail';
  if (checks.some((check) => check.severity === 'warning')) return 'warning';
  return 'pass';
}

function serverResultValidationError(
  value: Record<string, unknown>,
  expectedStatus?: McpServerLifecycleStatus,
): string | null {
  const serverError = mcpServerValidationError(value.server);
  if (serverError) return serverError;
  const server = value.server as McpServer;
  if (expectedStatus !== undefined && server.lifecycleStatus !== expectedStatus) {
    return 'MCP Server operation final status is invalid';
  }
  return isStableMcpServerStatus(server.lifecycleStatus)
    ? null
    : 'MCP Server operation result cannot retain a transient status';
}

function correspondingServerResult(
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

function normalizeMcpServerDraft(draft: McpServerDraft): McpServerDraft {
  return {
    name: draft.name.trim(),
    description: normalizeNullableText(draft.description),
    sourceEntryId: normalizeNullableText(draft.sourceEntryId),
    transport: normalizeMcpServerTransportDraft(draft.transport),
  };
}

function normalizeMcpServerTransportDraft(transport: McpServerTransportDraft): McpServerTransportDraft {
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

function normalizeConfiguredValueChange(
  change: McpServerConfiguredValueChange,
): McpServerConfiguredValueChange {
  return change.action === 'set'
    ? { name: change.name.trim(), action: 'set', value: change.value }
    : { name: change.name.trim(), action: 'keep' };
}

function normalizeNullableText(value: string | null): string | null {
  if (value === null) return null;
  const normalized = value.trim();
  return normalized.length === 0 ? null : normalized;
}

function validatedOperationInput(input: McpServerOperationInput): McpServerOperationInput {
  const error = mcpServerOperationInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return cloneMcpServerOperationInput(input);
}

function configuredNamesCorrespond(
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

function arraysEqual(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function httpUrlValidationError(value: unknown): string | null {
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

function boundedUniqueStringArrayValidationError(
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

function toolPropertyNameValidationError(value: unknown): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MCP_SERVER_CONFIGURED_NAME_MAX_LENGTH
    && value === value.trim()
    && /^[A-Za-z][A-Za-z0-9_.-]*$/.test(value)
    ? null
    : 'MCP Server tool property name is invalid';
}

function configuredNameValidationError(value: unknown, label: string): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MCP_SERVER_CONFIGURED_NAME_MAX_LENGTH
    && value === value.trim()
    && /^[A-Za-z][A-Za-z0-9_.-]*$/.test(value)
    ? null
    : `${label} is invalid`;
}

function protocolIdValidationError(value: unknown, label: string): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MCP_SERVER_ID_MAX_LENGTH
    && value === value.trim()
    && /^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/.test(value)
    ? null
    : `${label} is invalid`;
}

function canonicalTextValidationError(value: unknown, maximumLength: number, label: string): string | null {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= maximumLength
    && value === value.trim()
    ? null
    : `${label} is required, trimmed, and bounded`;
}

function nullableCanonicalTextValidationError(
  value: unknown,
  maximumLength: number,
  label: string,
): string | null {
  return value === null ? null : canonicalTextValidationError(value, maximumLength, label);
}

function timestampValidationError(value: unknown, label: string): string | null {
  return canonicalIsoTimestamp(value) ? null : `${label} is invalid`;
}

function nullableTimestampValidationError(value: unknown, label: string): string | null {
  return value === null || canonicalIsoTimestamp(value) ? null : `${label} is invalid`;
}

function enumValidationError<T extends readonly string[]>(
  value: unknown,
  values: T,
  label: string,
): string | null {
  return typeof value === 'string' && values.includes(value as T[number]) ? null : `${label} is invalid`;
}

function capabilitiesEqual(value: unknown): boolean {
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

function canonicalIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function isStableMcpServerStatus(status: McpServerLifecycleStatus): boolean {
  return status === 'disabled' || status === 'running' || status === 'error';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertNever(value: never): never {
  throw new Error(`Unhandled MCP Server value: ${String(value)}`);
}
