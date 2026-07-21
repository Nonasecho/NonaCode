import {
  cloneMcpServerConnectionTestReceipt,
  cloneMcpServerDiagnosticReport,
  cloneMcpServerSnapshot,
  cloneMcpServerSourceOption,
  cloneMcpServerToolDefinition,
  mcpServerCapabilities,
  mcpServerConnectionTestReceiptValidationError,
  mcpServerDiagnosticReportValidationError,
  mcpServerSnapshotValidationError,
  mcpServerToolsResultValidationError,
  type McpServerConnectionTestReceipt,
  type McpServerDiagnosticReport,
  type McpServerSnapshot,
  type McpServerSourceOption,
  type McpServerToolDefinition,
} from '../../domain/mcpServer';

export interface McpServerConnectionFixture {
  serverId: string;
  receipt: McpServerConnectionTestReceipt;
}

export interface McpServerDiagnosticFixture {
  serverId: string;
  report: McpServerDiagnosticReport;
}

export interface McpServerToolCatalogFixture {
  serverId: string;
  toolsRevision: number;
  tools: McpServerToolDefinition[];
}

export interface McpServerFixture {
  snapshot: McpServerSnapshot;
  defaults: {
    connectionTest: McpServerConnectionTestReceipt;
    diagnostics: McpServerDiagnosticReport;
    toolsRevision: number;
    tools: McpServerToolDefinition[];
  };
  connectionTests: McpServerConnectionFixture[];
  diagnostics: McpServerDiagnosticFixture[];
  toolCatalogs: McpServerToolCatalogFixture[];
}

const FIXTURE_CREATED_AT = '2026-07-17T23:00:00.000Z';
const FIXTURE_CONFIGURED_AT = '2026-07-17T23:02:00.000Z';
const FIXTURE_STARTED_AT = '2026-07-17T23:10:00.000Z';
const FIXTURE_TESTED_AT = '2026-07-17T23:20:00.000Z';
const FIXTURE_DIAGNOSED_AT = '2026-07-17T23:25:00.000Z';
const FIXTURE_UPDATED_AT = '2026-07-17T23:30:00.000Z';
const FIXTURE_FAILED_AT = '2026-07-17T23:40:00.000Z';

const longDiagnosticDetail = [
  'This deterministic diagnostic explains how the Mock profile is validated without opening a socket,',
  'spawning a process, reading host configuration, or contacting a registry. The intentionally long copy',
  'exercises wrapping inside the Server detail panel while remaining fixture-owned, bounded, repeatable,',
  'and free of environment or header values.',
].join(' ');

const longToolDescription = [
  'Inspect a deterministic repository-shaped fixture and return bounded metadata only.',
  'The definition is deliberately verbose so the management surface must contain long MCP tool copy,',
  'schema property names, and descriptions locally without widening the application root.',
].join(' ');

const localConnectionReceipt: McpServerConnectionTestReceipt = {
  id: 'connection-local-1',
  outcome: 'healthy',
  summary: 'The local Mock profile accepts its deterministic configuration.',
  testedAt: FIXTURE_TESTED_AT,
};

const knowledgeConnectionReceipt: McpServerConnectionTestReceipt = {
  id: 'connection-knowledge-1',
  outcome: 'healthy',
  summary: 'The streamable HTTP fixture reports a healthy simulated handshake.',
  testedAt: FIXTURE_TESTED_AT,
};

const legacyConnectionReceipt: McpServerConnectionTestReceipt = {
  id: 'connection-legacy-1',
  outcome: 'unhealthy',
  summary: 'The legacy SSE fixture reports a deterministic compatibility warning.',
  testedAt: FIXTURE_FAILED_AT,
};

const localDiagnosticReport: McpServerDiagnosticReport = {
  id: 'diagnostic-local-1',
  overallSeverity: 'pass',
  generatedAt: FIXTURE_DIAGNOSED_AT,
  checks: [
    {
      id: 'local-shape',
      sortOrder: 10,
      severity: 'pass',
      summary: 'The stdio fixture shape is valid.',
      detail: 'Command, arguments, working directory, and configured-value metadata are bounded.',
    },
  ],
};

const knowledgeDiagnosticReport: McpServerDiagnosticReport = {
  id: 'diagnostic-knowledge-1',
  overallSeverity: 'warning',
  generatedAt: FIXTURE_DIAGNOSED_AT,
  checks: [
    {
      id: 'knowledge-shape',
      sortOrder: 10,
      severity: 'pass',
      summary: 'The streamable HTTP fixture shape is valid.',
      detail: longDiagnosticDetail,
    },
    {
      id: 'knowledge-review',
      sortOrder: 20,
      severity: 'warning',
      summary: 'Configured header status should be reviewed periodically.',
      detail: 'Only status metadata is retained; the authored header value is never available here.',
    },
  ],
};

const legacyDiagnosticReport: McpServerDiagnosticReport = {
  id: 'diagnostic-legacy-1',
  overallSeverity: 'fail',
  generatedAt: FIXTURE_FAILED_AT,
  checks: [
    {
      id: 'legacy-compatibility',
      sortOrder: 10,
      severity: 'fail',
      summary: 'The legacy fixture requires attention before enablement.',
      detail: 'The failure is fixture data and does not represent live network or host telemetry.',
    },
  ],
};

const repositoryInspectTool: McpServerToolDefinition = {
  id: 'repository-inspect',
  sortOrder: 10,
  name: 'repository.inspect',
  description: longToolDescription,
  inputSchema: {
    type: 'object',
    properties: {
      path: {
        type: 'string',
        description: 'A fixture-owned repository-relative path.',
        enumValues: null,
      },
      detailLevel: {
        type: 'string',
        description: 'The bounded detail projection to return.',
        enumValues: ['summary', 'detailed'],
      },
    },
    required: ['path'],
    additionalProperties: false,
  },
  hints: { readOnly: true, destructive: false },
};

const schemaCompareTool: McpServerToolDefinition = {
  id: 'schema-compare',
  sortOrder: 20,
  name: 'schema.compare',
  description: 'Compare two deterministic schema fixture revisions without reading a database.',
  inputSchema: {
    type: 'object',
    properties: {
      baseline: {
        type: 'string',
        description: 'Stable baseline fixture identity.',
        enumValues: null,
      },
      candidate: {
        type: 'string',
        description: 'Stable candidate fixture identity.',
        enumValues: null,
      },
      includeUnchanged: {
        type: 'boolean',
        description: 'Whether unchanged fixture fields should be included.',
        enumValues: null,
      },
    },
    required: ['baseline', 'candidate'],
    additionalProperties: false,
  },
  hints: { readOnly: true, destructive: false },
};

const legacyStatusTool: McpServerToolDefinition = {
  id: 'legacy-status',
  sortOrder: 10,
  name: 'legacy.status',
  description: 'Return the deterministic compatibility status for the legacy fixture.',
  inputSchema: {
    type: 'object',
    properties: {},
    required: [],
    additionalProperties: false,
  },
  hints: { readOnly: true, destructive: false },
};

export function createMcpServerFixture(installedSources: McpServerSourceOption[]): McpServerFixture {
  const sourceEntryId = installedSources[0]?.id ?? null;
  const fixture: McpServerFixture = {
    snapshot: {
      catalogRevision: 1,
      capabilities: { ...mcpServerCapabilities },
      installedSources: installedSources.map(cloneMcpServerSourceOption),
      servers: [
        {
          id: 'local-fixture',
          revision: 1,
          sortOrder: 10,
          name: 'Local Fixture Server',
          description: 'A disabled stdio profile ready for deterministic configuration checks.',
          sourceEntryId,
          transport: {
            kind: 'stdio',
            command: 'nona-mcp-fixture',
            arguments: ['serve', '--profile', 'local'],
            workingDirectory: '/mock/workspace',
            environment: [
              { name: 'NONA_PROFILE', status: 'configured', updatedAt: FIXTURE_CONFIGURED_AT },
              { name: 'NONA_CACHE_MODE', status: 'needs-attention', updatedAt: FIXTURE_CONFIGURED_AT },
            ],
          },
          lifecycleStatus: 'disabled',
          healthStatus: 'untested',
          createdAt: FIXTURE_CREATED_AT,
          updatedAt: FIXTURE_UPDATED_AT,
          lastStartedAt: null,
          lastRestartedAt: null,
          lastTest: null,
          lastDiagnostics: null,
        },
        {
          id: 'knowledge-stream',
          revision: 3,
          sortOrder: 20,
          name: 'Knowledge Stream Fixture',
          description: 'A running Streamable HTTP profile with retained health, diagnostics, and multiple discoverable tool definitions.',
          sourceEntryId: null,
          transport: {
            kind: 'streamable-http',
            url: 'https://knowledge-stream.invalid/mcp',
            headers: [
              { name: 'Authorization', status: 'configured', updatedAt: FIXTURE_CONFIGURED_AT },
              { name: 'X-Workspace-Mode', status: 'configured', updatedAt: FIXTURE_CONFIGURED_AT },
            ],
          },
          lifecycleStatus: 'running',
          healthStatus: 'healthy',
          createdAt: FIXTURE_CREATED_AT,
          updatedAt: FIXTURE_UPDATED_AT,
          lastStartedAt: FIXTURE_STARTED_AT,
          lastRestartedAt: null,
          lastTest: knowledgeConnectionReceipt,
          lastDiagnostics: knowledgeDiagnosticReport,
        },
        {
          id: 'legacy-events',
          revision: 2,
          sortOrder: 30,
          name: 'Legacy Events Fixture',
          description: 'A legacy SSE profile in a deterministic error state for recovery and retry coverage.',
          sourceEntryId: null,
          transport: {
            kind: 'sse',
            url: 'https://legacy-events.invalid/events',
            headers: [
              { name: 'Authorization', status: 'needs-attention', updatedAt: FIXTURE_CONFIGURED_AT },
            ],
          },
          lifecycleStatus: 'error',
          healthStatus: 'unhealthy',
          createdAt: FIXTURE_CREATED_AT,
          updatedAt: FIXTURE_FAILED_AT,
          lastStartedAt: null,
          lastRestartedAt: null,
          lastTest: legacyConnectionReceipt,
          lastDiagnostics: legacyDiagnosticReport,
        },
      ],
    },
    defaults: {
      connectionTest: localConnectionReceipt,
      diagnostics: localDiagnosticReport,
      toolsRevision: 1,
      tools: [],
    },
    connectionTests: [
      { serverId: 'local-fixture', receipt: localConnectionReceipt },
      { serverId: 'knowledge-stream', receipt: knowledgeConnectionReceipt },
      { serverId: 'legacy-events', receipt: legacyConnectionReceipt },
    ],
    diagnostics: [
      { serverId: 'local-fixture', report: localDiagnosticReport },
      { serverId: 'knowledge-stream', report: knowledgeDiagnosticReport },
      { serverId: 'legacy-events', report: legacyDiagnosticReport },
    ],
    toolCatalogs: [
      { serverId: 'local-fixture', toolsRevision: 1, tools: [] },
      {
        serverId: 'knowledge-stream',
        toolsRevision: 2,
        tools: [repositoryInspectTool, schemaCompareTool],
      },
      { serverId: 'legacy-events', toolsRevision: 1, tools: [legacyStatusTool] },
    ],
  };
  return validatedClone(fixture);
}

export function createEmptyMcpServerFixture(installedSources: McpServerSourceOption[]): McpServerFixture {
  return validatedClone({
    snapshot: {
      catalogRevision: 1,
      capabilities: { ...mcpServerCapabilities },
      installedSources: installedSources.map(cloneMcpServerSourceOption),
      servers: [],
    },
    defaults: {
      connectionTest: localConnectionReceipt,
      diagnostics: localDiagnosticReport,
      toolsRevision: 1,
      tools: [],
    },
    connectionTests: [],
    diagnostics: [],
    toolCatalogs: [],
  });
}

export function cloneMcpServerFixture(fixture: McpServerFixture): McpServerFixture {
  return {
    snapshot: cloneMcpServerSnapshot(fixture.snapshot),
    defaults: {
      connectionTest: cloneMcpServerConnectionTestReceipt(fixture.defaults.connectionTest),
      diagnostics: cloneMcpServerDiagnosticReport(fixture.defaults.diagnostics),
      toolsRevision: fixture.defaults.toolsRevision,
      tools: fixture.defaults.tools.map(cloneMcpServerToolDefinition),
    },
    connectionTests: fixture.connectionTests.map((entry) => ({
      serverId: entry.serverId,
      receipt: cloneMcpServerConnectionTestReceipt(entry.receipt),
    })),
    diagnostics: fixture.diagnostics.map((entry) => ({
      serverId: entry.serverId,
      report: cloneMcpServerDiagnosticReport(entry.report),
    })),
    toolCatalogs: fixture.toolCatalogs.map((entry) => ({
      serverId: entry.serverId,
      toolsRevision: entry.toolsRevision,
      tools: entry.tools.map(cloneMcpServerToolDefinition),
    })),
  };
}

function validatedClone(fixture: McpServerFixture): McpServerFixture {
  const snapshotError = mcpServerSnapshotValidationError(fixture.snapshot);
  if (snapshotError) throw new Error(snapshotError);
  const serverById = new Map(fixture.snapshot.servers.map((server) => [server.id, server]));
  const defaultConnectionError = mcpServerConnectionTestReceiptValidationError(fixture.defaults.connectionTest);
  if (defaultConnectionError) throw new Error(defaultConnectionError);
  const defaultDiagnosticsError = mcpServerDiagnosticReportValidationError(fixture.defaults.diagnostics);
  if (defaultDiagnosticsError) throw new Error(defaultDiagnosticsError);
  const defaultToolsError = mcpServerToolsResultValidationError({
    action: 'list-tools',
    serverId: 'fixture-default',
    serverRevision: 1,
    toolsRevision: fixture.defaults.toolsRevision,
    tools: fixture.defaults.tools,
    total: fixture.defaults.tools.length,
    hasMore: false,
    nextCursor: null,
  });
  if (defaultToolsError) throw new Error(defaultToolsError);
  const connectionError = fixtureReferenceValidationError(
    fixture.connectionTests,
    serverById,
    (entry) => mcpServerConnectionTestReceiptValidationError(entry.receipt),
    'connection fixture',
  );
  if (connectionError) throw new Error(connectionError);
  const diagnosticError = fixtureReferenceValidationError(
    fixture.diagnostics,
    serverById,
    (entry) => mcpServerDiagnosticReportValidationError(entry.report),
    'diagnostic fixture',
  );
  if (diagnosticError) throw new Error(diagnosticError);
  const toolsError = fixtureReferenceValidationError(
    fixture.toolCatalogs,
    serverById,
    (entry) => {
      const server = serverById.get(entry.serverId);
      if (!server) return 'MCP Server tool fixture target is unavailable';
      return mcpServerToolsResultValidationError({
        action: 'list-tools',
        serverId: entry.serverId,
        serverRevision: server.revision,
        toolsRevision: entry.toolsRevision,
        tools: entry.tools,
        total: entry.tools.length,
        hasMore: false,
        nextCursor: null,
      });
    },
    'tool fixture',
  );
  if (toolsError) throw new Error(toolsError);
  return cloneMcpServerFixture(fixture);
}

function fixtureReferenceValidationError<T extends { serverId: string }>(
  entries: T[],
  serverById: Map<string, unknown>,
  validator: (entry: T) => string | null,
  label: string,
): string | null {
  const serverIds = new Set<string>();
  for (const entry of entries) {
    if (!serverById.has(entry.serverId)) return `MCP Server ${label} target is unavailable`;
    if (serverIds.has(entry.serverId)) return `Duplicate MCP Server ${label} target`;
    serverIds.add(entry.serverId);
    const error = validator(entry);
    if (error) return error;
  }
  return null;
}
