/**
 * The MCP server vocabulary: transport, lifecycle, health and diagnostic unions, the field shapes they build and the kind constants those unions derive from.
 *
 * Part of the split of the former 1 905-line `domain/mcpServer.ts`. The modules are
 * banded by the dependency order of the original declarations (the helper graph is
 * braided, so a cut by line ranges could not be acyclic); no symbol changed name or kind.
 */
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

export type McpServerLifecycleTone = 'positive' | 'danger' | 'warning' | 'neutral';
