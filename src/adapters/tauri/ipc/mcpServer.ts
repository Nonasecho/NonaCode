/**
 * MCP Server IPC wire types (Task 8.2.1 configuration surface; Task 8.2.2
 * lifecycle/tools/diagnostics surface).
 *
 * These types document the transport shape only. The Tauri service projects
 * caller inputs onto the declared request DTOs and the mapper validates every
 * response from `unknown` before it becomes domain data.
 */

export interface McpServerCapabilitiesIpcDto {
  adapter: string;
  persistence: string;
  transports: string;
  mutations: string;
  lifecycle: string;
  connectionTest: string;
  diagnostics: string;
  toolDiscovery: string;
  toolExecution: string;
  hostExecution: string;
  networkAccess: string;
  scope: string;
}

export interface McpServerSourceOptionIpcDto {
  id: string;
  name: string;
  publisher: string;
  installedAt: string;
}

export interface McpServerConfiguredValueIpcDto {
  name: string;
  status: 'configured' | 'needs-attention';
  updatedAt: string;
}

export type McpServerTransportIpcDto =
  | {
      kind: 'stdio';
      command: string;
      arguments: string[];
      workingDirectory: string | null;
      environment: McpServerConfiguredValueIpcDto[];
    }
  | {
      kind: 'streamable-http' | 'sse';
      url: string;
      headers: McpServerConfiguredValueIpcDto[];
    };

export interface McpServerConnectionTestReceiptIpcDto {
  id: string;
  outcome: 'healthy' | 'unhealthy';
  summary: string;
  testedAt: string;
}

export interface McpServerDiagnosticCheckIpcDto {
  id: string;
  sortOrder: number;
  severity: 'pass' | 'warning' | 'fail';
  summary: string;
  detail: string;
}

export interface McpServerDiagnosticReportIpcDto {
  id: string;
  overallSeverity: 'pass' | 'warning' | 'fail';
  generatedAt: string;
  checks: McpServerDiagnosticCheckIpcDto[];
}

export interface McpServerIpcDto {
  id: string;
  revision: number;
  sortOrder: number;
  name: string;
  description: string | null;
  sourceEntryId: string | null;
  transport: McpServerTransportIpcDto;
  lifecycleStatus: 'disabled' | 'enabling' | 'running' | 'disabling' | 'restarting' | 'error';
  healthStatus: 'untested' | 'healthy' | 'unhealthy';
  createdAt: string;
  updatedAt: string;
  lastStartedAt: string | null;
  lastRestartedAt: string | null;
  lastTest: McpServerConnectionTestReceiptIpcDto | null;
  lastDiagnostics: McpServerDiagnosticReportIpcDto | null;
}

export interface McpServerSnapshotIpcDto {
  catalogRevision: number;
  capabilities: McpServerCapabilitiesIpcDto;
  installedSources: McpServerSourceOptionIpcDto[];
  servers: McpServerIpcDto[];
}

export interface McpServerCreateResultIpcDto {
  action: 'create';
  catalogRevision: number;
  server: McpServerIpcDto;
}

export interface McpServerUpdateResultIpcDto {
  action: 'update';
  server: McpServerIpcDto;
}

export interface McpServerDeleteResultIpcDto {
  action: 'delete';
  catalogRevision: number;
  serverId: string;
  serverRevision: number;
}

export type McpServerMutationResultIpcDto =
  | McpServerCreateResultIpcDto
  | McpServerUpdateResultIpcDto
  | McpServerDeleteResultIpcDto;

/**
 * Shared configured-value change shape on the wire: `set` carries the authored
 * transient value, `keep` never does.
 */
export interface McpServerConfiguredValueChangeIpc {
  name: string;
  action: 'set' | 'keep';
  value?: string;
}

export type McpServerTransportDraftIpc =
  | {
      kind: 'stdio';
      command: string;
      arguments: string[];
      workingDirectory: string | null;
      environment: McpServerConfiguredValueChangeIpc[];
    }
  | {
      kind: 'streamable-http' | 'sse';
      url: string;
      headers: McpServerConfiguredValueChangeIpc[];
    };

export interface McpServerDraftIpc {
  name: string;
  description: string | null;
  sourceEntryId: string | null;
  transport: McpServerTransportDraftIpc;
}

/** Load command takes no arguments. */
export interface McpServerLoadIpcArgs extends Record<string, unknown> {}

/** Create command takes one `input` argument. */
export interface McpServerCreateIpcArgs extends Record<string, unknown> {
  input: {
    action: 'create';
    expectedCatalogRevision: number;
    draft: McpServerDraftIpc;
  };
}

/** Update command takes one `input` argument. */
export interface McpServerUpdateIpcArgs extends Record<string, unknown> {
  input: {
    action: 'update';
    serverId: string;
    expectedServerRevision: number;
    draft: McpServerDraftIpc;
  };
}

/** Delete command takes one `input` argument. */
export interface McpServerDeleteIpcArgs extends Record<string, unknown> {
  input: {
    action: 'delete';
    serverId: string;
    expectedCatalogRevision: number;
    expectedServerRevision: number;
  };
}

/**
 * Shared target-operation wire shape (Task 8.2.2): enable / disable / restart /
 * test-connection / run-diagnostics / list-tools all carry the same closed
 * `input` object.
 */
export interface McpServerTargetOperationIpcArgs extends Record<string, unknown> {
  input: {
    action: 'enable' | 'disable' | 'restart' | 'test-connection' | 'run-diagnostics' | 'list-tools';
    serverId: string;
    expectedServerRevision: number;
  };
}

export interface McpServerEnableResultIpcDto {
  action: 'enable';
  server: McpServerIpcDto;
}

export interface McpServerDisableResultIpcDto {
  action: 'disable';
  server: McpServerIpcDto;
}

export interface McpServerRestartResultIpcDto {
  action: 'restart';
  server: McpServerIpcDto;
}

export interface McpServerTestResultIpcDto {
  action: 'test-connection';
  server: McpServerIpcDto;
}

export interface McpServerDiagnoseResultIpcDto {
  action: 'run-diagnostics';
  server: McpServerIpcDto;
}

export interface McpServerToolInputPropertyIpcDto {
  type: string;
  description: string | null;
  enumValues: string[] | null;
}

export interface McpServerToolInputSchemaIpcDto {
  type: 'object';
  properties: Record<string, McpServerToolInputPropertyIpcDto>;
  required: string[];
  additionalProperties: false;
}

export interface McpServerToolHintsIpcDto {
  readOnly: boolean;
  destructive: boolean;
}

export interface McpServerToolDefinitionIpcDto {
  id: string;
  sortOrder: number;
  name: string;
  description: string;
  inputSchema: McpServerToolInputSchemaIpcDto;
  hints: McpServerToolHintsIpcDto | null;
}

export interface McpServerToolsResultIpcDto {
  action: 'list-tools';
  serverId: string;
  serverRevision: number;
  toolsRevision: number;
  tools: McpServerToolDefinitionIpcDto[];
  total: number;
  hasMore: false;
  nextCursor: null;
}
