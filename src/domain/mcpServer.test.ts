import { describe, expect, it } from 'vitest';
import { AppError } from '../shared/types';
import {
  canDeleteMcpServer,
  canDiagnoseMcpServer,
  canDisableMcpServer,
  canEnableMcpServer,
  canListMcpServerTools,
  canRestartMcpServer,
  canTestMcpServer,
  canUpdateMcpServer,
  cloneMcpServerOperationResult,
  cloneMcpServerSnapshot,
  cloneRetriableMcpServerOperationInput,
  createMcpServerCreateInput,
  createMcpServerDeleteInput,
  createMcpServerDiagnoseInput,
  createMcpServerDisableInput,
  createMcpServerEnableInput,
  createMcpServerListToolsInput,
  createMcpServerRestartInput,
  createMcpServerTestInput,
  createMcpServerUpdateInput,
  materializeMcpServerTransport,
  mcpServerCapabilities,
  mcpServerConfiguredValueStatusLabel,
  mcpServerDiagnosticReportValidationError,
  mcpServerDiagnosticSeverityLabel,
  mcpServerDraftValidationError,
  mcpServerHealthStatusLabel,
  mcpServerLifecycleStatusLabel,
  mcpServerLifecycleTone,
  mcpServerOperationResultCorrespondenceError,
  mcpServerOperationResultValidationError,
  mcpServerSnapshotValidationError,
  mcpServerToolDefinitionValidationError,
  mcpServerToolsResultValidationError,
  mcpServerTransportKindLabel,
  mcpServerTransportValidationError,
  mergeMcpServerCanonicalResult,
  type McpServer,
  type McpServerDiagnosticReport,
  type McpServerDraft,
  type McpServerSnapshot,
  type McpServerToolDefinition,
  type McpServerToolsResult,
  type McpServerTransport,
} from './mcpServer';

const CREATED_AT = '2026-07-20T08:00:00.000Z';
const UPDATED_AT = '2026-07-20T08:05:00.000Z';
const TESTED_AT = '2026-07-20T08:04:00.000Z';

function sourceOption() {
  return {
    id: 'repo-navigator',
    name: 'Repo Navigator',
    publisher: 'Nona Labs',
    installedAt: '2026-07-20T07:55:00.000Z',
  };
}

function diagnosticReport(): McpServerDiagnosticReport {
  return {
    id: 'diagnostic-report-1',
    overallSeverity: 'warning',
    generatedAt: TESTED_AT,
    checks: [
      {
        id: 'configuration-shape',
        sortOrder: 1,
        severity: 'pass',
        summary: 'Configuration shape is valid',
        detail: 'The Mock fixture passed its bounded configuration checks.',
      },
      {
        id: 'fixture-readiness',
        sortOrder: 2,
        severity: 'warning',
        summary: 'Fixture readiness needs review',
        detail: 'The deterministic fixture reports a reviewable warning.',
      },
    ],
  };
}

function toolDefinition(overrides: Partial<McpServerToolDefinition> = {}): McpServerToolDefinition {
  return {
    id: 'repository-search',
    sortOrder: 1,
    name: 'repository.search',
    description: 'Search deterministic repository fixture metadata.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Text to match in the deterministic fixture.',
          enumValues: null,
        },
        limit: {
          type: 'integer',
          description: 'Maximum number of fixture matches.',
          enumValues: null,
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
    hints: { readOnly: true, destructive: false },
    ...overrides,
  };
}

function configuredTransport(kind: 'stdio' | 'streamable-http' | 'sse'): McpServerTransport {
  if (kind === 'stdio') {
    return {
      kind,
      command: 'nona-mcp',
      arguments: ['serve', '--fixture'],
      workingDirectory: '/workspace/demo',
      environment: [
        { name: 'NONA_MODE', status: 'configured', updatedAt: CREATED_AT },
      ],
    };
  }
  return {
    kind,
    url: kind === 'sse' ? 'https://fixtures.invalid/events' : 'https://fixtures.invalid/mcp',
    headers: [
      { name: 'Authorization', status: 'configured', updatedAt: CREATED_AT },
    ],
  };
}

function server(overrides: Partial<McpServer> = {}): McpServer {
  return {
    id: 'stdio-server',
    revision: 1,
    sortOrder: 1,
    name: 'Local Fixture Server',
    description: 'A deterministic stdio profile.',
    sourceEntryId: 'repo-navigator',
    transport: configuredTransport('stdio'),
    lifecycleStatus: 'disabled',
    healthStatus: 'untested',
    createdAt: CREATED_AT,
    updatedAt: UPDATED_AT,
    lastStartedAt: null,
    lastRestartedAt: null,
    lastTest: null,
    lastDiagnostics: null,
    ...overrides,
  };
}

function snapshot(servers: McpServer[] = [server()]): McpServerSnapshot {
  return {
    catalogRevision: 1,
    capabilities: { ...mcpServerCapabilities },
    installedSources: [sourceOption()],
    servers,
  };
}

function stdioDraft(): McpServerDraft {
  return {
    name: 'Local Fixture Server',
    description: 'A deterministic stdio profile.',
    sourceEntryId: 'repo-navigator',
    transport: {
      kind: 'stdio',
      command: 'nona-mcp',
      arguments: ['serve', '--fixture'],
      workingDirectory: '/workspace/demo',
      environment: [
        { name: 'NONA_MODE', action: 'set', value: 'x'.repeat(16) },
      ],
    },
  };
}

describe('MCP Server domain', () => {
  it('constructs normalized inputs for every transport and target operation', () => {
    const create = createMcpServerCreateInput({
      ...stdioDraft(),
      name: '  Local Fixture Server  ',
      description: '   ',
      transport: {
        kind: 'stdio',
        command: '  nona-mcp  ',
        arguments: ['serve', '--fixture'],
        workingDirectory: '   ',
        environment: [{ name: 'NONA_MODE', action: 'set', value: 'x'.repeat(16) }],
      },
    }, 1);
    expect(create.draft).toMatchObject({
      name: 'Local Fixture Server',
      description: null,
      transport: { kind: 'stdio', command: 'nona-mcp', workingDirectory: null },
    });

    const update = createMcpServerUpdateInput('stdio-server', 2, {
      name: 'HTTP Fixture',
      description: null,
      sourceEntryId: null,
      transport: {
        kind: 'streamable-http',
        url: '  https://fixtures.invalid/mcp  ',
        headers: [{ name: ' Authorization ', action: 'keep' }],
      },
    });
    expect(update.draft.transport).toEqual({
      kind: 'streamable-http',
      url: 'https://fixtures.invalid/mcp',
      headers: [{ name: 'Authorization', action: 'keep' }],
    });

    expect(createMcpServerDeleteInput('stdio-server', 1, 2).action).toBe('delete');
    expect(createMcpServerEnableInput('stdio-server', 2).action).toBe('enable');
    expect(createMcpServerDisableInput('stdio-server', 2).action).toBe('disable');
    expect(createMcpServerRestartInput('stdio-server', 2).action).toBe('restart');
    expect(createMcpServerTestInput('stdio-server', 2).action).toBe('test-connection');
    expect(createMcpServerDiagnoseInput('stdio-server', 2).action).toBe('run-diagnostics');
    expect(createMcpServerListToolsInput('stdio-server', 2).action).toBe('list-tools');
    expect(() => createMcpServerEnableInput('bad id', 1)).toThrow('MCP Server ID');
    expect(() => createMcpServerDeleteInput('stdio-server', 0, 1)).toThrow('catalog revision');
  });

  it('validates mutually exclusive transport shapes and all three profiles', () => {
    expect(mcpServerTransportValidationError(configuredTransport('stdio'))).toBeNull();
    expect(mcpServerTransportValidationError(configuredTransport('streamable-http'))).toBeNull();
    expect(mcpServerTransportValidationError(configuredTransport('sse'))).toBeNull();
    expect(mcpServerTransportValidationError({
      ...configuredTransport('stdio'),
      url: 'https://fixtures.invalid/mcp',
    })).toContain('cannot coexist');
    expect(mcpServerTransportValidationError({
      kind: 'streamable-http',
      url: 'file:///tmp/not-network',
      headers: [],
    })).toContain('URL');
    expect(mcpServerDraftValidationError({
      ...stdioDraft(),
      transport: {
        kind: 'sse',
        url: 'https://fixtures.invalid/events',
        headers: [{ name: 'Authorization', action: 'keep' }],
      },
    }, false)).toContain('unavailable during create');
  });

  it('materializes sensitive authored values into status-only canonical metadata', () => {
    const authoredValue = 'x'.repeat(24);
    const transport = materializeMcpServerTransport({
      kind: 'stdio',
      command: 'nona-mcp',
      arguments: [],
      workingDirectory: null,
      environment: [{ name: 'NONA_TOKEN', action: 'set', value: authoredValue }],
    }, null, UPDATED_AT, false);
    expect(transport).toEqual({
      kind: 'stdio',
      command: 'nona-mcp',
      arguments: [],
      workingDirectory: null,
      environment: [{ name: 'NONA_TOKEN', status: 'configured', updatedAt: UPDATED_AT }],
    });
    expect(JSON.stringify(transport)).not.toContain(authoredValue);
    expect(JSON.stringify(transport)).not.toContain('"value"');

    const updated = materializeMcpServerTransport({
      kind: 'stdio',
      command: 'nona-mcp',
      arguments: ['serve'],
      workingDirectory: null,
      environment: [
        { name: 'NONA_MODE', action: 'keep' },
        { name: 'NONA_REGION', action: 'set', value: 'y'.repeat(12) },
      ],
    }, configuredTransport('stdio'), UPDATED_AT, true);
    expect(updated.kind).toBe('stdio');
    if (updated.kind !== 'stdio') throw new Error('Expected stdio transport');
    expect(updated.environment).toEqual([
      { name: 'NONA_MODE', status: 'configured', updatedAt: CREATED_AT },
      { name: 'NONA_REGION', status: 'configured', updatedAt: UPDATED_AT },
    ]);
    expect(() => materializeMcpServerTransport({
      kind: 'stdio',
      command: 'nona-mcp',
      arguments: [],
      workingDirectory: null,
      environment: [{ name: 'MISSING_VALUE', action: 'keep' }],
    }, configuredTransport('stdio'), UPDATED_AT, true)).toThrow('unavailable name');
    const needsAttentionTransport = configuredTransport('stdio');
    if (needsAttentionTransport.kind !== 'stdio') throw new Error('Expected stdio transport');
    needsAttentionTransport.environment = [
      { name: 'NONA_MODE', status: 'needs-attention', updatedAt: CREATED_AT },
    ];
    expect(() => materializeMcpServerTransport({
      kind: 'stdio',
      command: 'nona-mcp',
      arguments: [],
      workingDirectory: null,
      environment: [{ name: 'NONA_MODE', action: 'keep' }],
    }, needsAttentionTransport, UPDATED_AT, true)).toThrow('requires a configured value');
  });

  it('validates canonical snapshots, independent revisions, statuses, and health metadata', () => {
    const running = server({
      id: 'http-server',
      revision: 4,
      sortOrder: 2,
      name: 'HTTP Fixture Server',
      transport: configuredTransport('streamable-http'),
      lifecycleStatus: 'running',
      healthStatus: 'healthy',
      lastStartedAt: CREATED_AT,
      lastTest: {
        id: 'connection-test-1',
        outcome: 'healthy',
        summary: 'The deterministic connection fixture is healthy.',
        testedAt: TESTED_AT,
      },
      lastDiagnostics: diagnosticReport(),
    });
    const failed = server({
      id: 'sse-server',
      revision: 2,
      sortOrder: 3,
      name: 'SSE Fixture Server',
      sourceEntryId: null,
      transport: configuredTransport('sse'),
      lifecycleStatus: 'error',
    });
    expect(mcpServerSnapshotValidationError(snapshot([server(), running, failed]))).toBeNull();
    expect(mcpServerSnapshotValidationError(snapshot([
      server(),
      server({ id: 'other-server', sortOrder: 2, name: 'local fixture server' }),
    ]))).toContain('Duplicate MCP Server name');
    expect(mcpServerSnapshotValidationError(snapshot([
      server({ lifecycleStatus: 'running' }),
    ]))).toContain('lastStartedAt');
    expect(mcpServerSnapshotValidationError(snapshot([
      server({ healthStatus: 'healthy' }),
    ]))).toContain('Untested');
    expect(mcpServerSnapshotValidationError({
      ...snapshot(),
      installedSources: [],
    })).toContain('not currently installed');
    expect(mcpServerSnapshotValidationError(snapshot([
      server({
        transport: {
          kind: 'stdio',
          command: 'nona-mcp',
          arguments: [],
          workingDirectory: null,
          environment: [{
            name: 'NONA_MODE',
            status: 'configured',
            updatedAt: CREATED_AT,
            value: 'not-allowed',
          }],
        } as unknown as McpServerTransport,
      }),
    ]))).toContain('cannot expose authored input');
  });

  it('validates deterministic diagnostics and restricted tool schemas', () => {
    expect(mcpServerDiagnosticReportValidationError(diagnosticReport())).toBeNull();
    expect(mcpServerDiagnosticReportValidationError({
      ...diagnosticReport(),
      overallSeverity: 'pass',
    })).toContain('inconsistent');
    expect(mcpServerToolDefinitionValidationError(toolDefinition())).toBeNull();
    expect(mcpServerToolDefinitionValidationError(toolDefinition({
      inputSchema: {
        ...toolDefinition().inputSchema,
        required: ['missing'],
      },
    }))).toContain('unavailable');
    expect(mcpServerToolDefinitionValidationError(toolDefinition({
      hints: { readOnly: true, destructive: true },
    }))).toContain('inconsistent');

    const result: McpServerToolsResult = {
      action: 'list-tools',
      serverId: 'stdio-server',
      serverRevision: 1,
      toolsRevision: 1,
      tools: [toolDefinition()],
      total: 1,
      hasMore: false,
      nextCursor: null,
    };
    expect(mcpServerToolsResultValidationError(result)).toBeNull();
    expect(mcpServerToolsResultValidationError({ ...result, total: 2 })).toContain('total');
    expect(mcpServerToolsResultValidationError({
      ...result,
      tools: [toolDefinition(), toolDefinition({ sortOrder: 2 })],
      total: 2,
    })).toContain('Duplicate MCP Server tool ID');
  });

  it('checks complete operation result correspondence without exposing authored values', () => {
    const draft = stdioDraft();
    const canonicalTransport = materializeMcpServerTransport(draft.transport, null, CREATED_AT, false);
    const created = server({ transport: canonicalTransport });
    const createInput = createMcpServerCreateInput(draft, 1);
    const createResult = { action: 'create', catalogRevision: 2, server: created } as const;
    expect(mcpServerOperationResultValidationError(createResult)).toBeNull();
    expect(mcpServerOperationResultCorrespondenceError(createInput, createResult)).toBeNull();
    expect(mcpServerOperationResultCorrespondenceError(createInput, {
      ...createResult,
      catalogRevision: 3,
    })).toContain('catalog revision');

    const enableInput = createMcpServerEnableInput(created.id, created.revision);
    const enabled = server({
      revision: 2,
      lifecycleStatus: 'running',
      lastStartedAt: UPDATED_AT,
    });
    expect(mcpServerOperationResultCorrespondenceError(enableInput, {
      action: 'enable',
      server: enabled,
    })).toBeNull();

    const toolsInput = createMcpServerListToolsInput(enabled.id, enabled.revision);
    const toolsResult: McpServerToolsResult = {
      action: 'list-tools',
      serverId: enabled.id,
      serverRevision: enabled.revision,
      toolsRevision: 1,
      tools: [],
      total: 0,
      hasMore: false,
      nextCursor: null,
    };
    expect(mcpServerOperationResultCorrespondenceError(toolsInput, toolsResult)).toBeNull();
    expect(mcpServerOperationResultCorrespondenceError(toolsInput, {
      ...toolsResult,
      serverRevision: enabled.revision + 1,
    })).toContain('does not correspond');
  });

  it('merges create, update, and delete results without mutating the prior snapshot', () => {
    const empty = snapshot([]);
    const created = server();
    const afterCreate = mergeMcpServerCanonicalResult(empty, {
      action: 'create',
      catalogRevision: 2,
      server: created,
    });
    expect(afterCreate.catalogRevision).toBe(2);
    expect(afterCreate.servers).toHaveLength(1);
    expect(empty.servers).toHaveLength(0);

    const updated = server({ revision: 2, description: 'Updated fixture description.' });
    const afterUpdate = mergeMcpServerCanonicalResult(afterCreate, { action: 'update', server: updated });
    expect(afterUpdate.catalogRevision).toBe(2);
    expect(afterUpdate.servers[0].description).toBe('Updated fixture description.');
    expect(afterCreate.servers[0].description).toBe('A deterministic stdio profile.');

    const afterDelete = mergeMcpServerCanonicalResult(afterUpdate, {
      action: 'delete',
      catalogRevision: 3,
      serverId: updated.id,
      serverRevision: updated.revision,
    });
    expect(afterDelete.catalogRevision).toBe(3);
    expect(afterDelete.servers).toEqual([]);
  });

  it('rejects stale canonical transitions and replayed check identities', () => {
    const tested = server({
      revision: 2,
      healthStatus: 'healthy',
      lastTest: {
        id: 'connection-test-1',
        outcome: 'healthy',
        summary: 'The deterministic connection check passed.',
        testedAt: TESTED_AT,
      },
      lastDiagnostics: diagnosticReport(),
    });
    const current = snapshot([tested]);

    expect(() => mergeMcpServerCanonicalResult(current, {
      action: 'delete',
      catalogRevision: current.catalogRevision + 1,
      serverId: tested.id,
      serverRevision: tested.revision - 1,
    })).toThrowError(/stale/);
    expect(() => mergeMcpServerCanonicalResult(current, {
      action: 'update',
      server: { ...tested },
    })).toThrowError(/stale/);
    expect(() => mergeMcpServerCanonicalResult(current, {
      action: 'test-connection',
      server: { ...tested, revision: tested.revision + 1 },
    })).toThrowError(/receipt was not advanced/);
    expect(() => mergeMcpServerCanonicalResult(current, {
      action: 'run-diagnostics',
      server: { ...tested, revision: tested.revision + 1 },
    })).toThrowError(/report was not advanced/);
    expect(() => mergeMcpServerCanonicalResult(snapshot([]), {
      action: 'create',
      catalogRevision: 3,
      server: server(),
    })).toThrowError(/catalog revision is not current/);
  });

  it('returns detached nested values and preserves tools as hook-local data', () => {
    const original = snapshot([server({ lastDiagnostics: diagnosticReport() })]);
    const clone = cloneMcpServerSnapshot(original);
    expect(clone).toEqual(original);
    expect(clone).not.toBe(original);
    expect(clone.servers[0]).not.toBe(original.servers[0]);
    expect(clone.servers[0].transport).not.toBe(original.servers[0].transport);
    clone.servers[0].name = 'Changed clone';
    expect(original.servers[0].name).toBe('Local Fixture Server');

    const toolsResult: McpServerToolsResult = {
      action: 'list-tools',
      serverId: 'stdio-server',
      serverRevision: 1,
      toolsRevision: 1,
      tools: [toolDefinition()],
      total: 1,
      hasMore: false,
      nextCursor: null,
    };
    const resultClone = cloneMcpServerOperationResult(toolsResult);
    expect(resultClone).toEqual(toolsResult);
    expect(resultClone).not.toBe(toolsResult);
    if (resultClone.action !== 'list-tools') throw new Error('Expected tools result');
    resultClone.tools[0].inputSchema.required[0] = 'limit';
    expect(toolsResult.tools[0].inputSchema.required[0]).toBe('query');
    expect('tools' in clone).toBe(false);
  });

  it('retains only explicitly approved content-free generic retry inputs', () => {
    const deleteInput = createMcpServerDeleteInput('stdio-server', 1, 1);
    const retry = cloneRetriableMcpServerOperationInput(deleteInput);
    expect(retry).toEqual(deleteInput);
    expect(retry).not.toBe(deleteInput);
    expect(cloneRetriableMcpServerOperationInput(createMcpServerCreateInput(stdioDraft(), 1))).toBeNull();
    expect(cloneRetriableMcpServerOperationInput(createMcpServerUpdateInput(
      'stdio-server',
      1,
      stdioDraft(),
    ))).toBeNull();
    expect(cloneRetriableMcpServerOperationInput(createMcpServerTestInput('stdio-server', 1))).toBeNull();
    expect(cloneRetriableMcpServerOperationInput(createMcpServerDiagnoseInput('stdio-server', 1))).toBeNull();
    expect(cloneRetriableMcpServerOperationInput(createMcpServerListToolsInput('stdio-server', 1))).toBeNull();
  });

  it('owns lifecycle legality and exhaustive presentation labels', () => {
    const disabled = server();
    const running = server({ lifecycleStatus: 'running', lastStartedAt: CREATED_AT });
    const failed = server({ lifecycleStatus: 'error' });
    expect([
      canUpdateMcpServer(disabled),
      canDeleteMcpServer(disabled),
      canEnableMcpServer(disabled),
      canTestMcpServer(disabled),
      canDiagnoseMcpServer(disabled),
    ]).toEqual([true, true, true, true, true]);
    expect([
      canDisableMcpServer(running),
      canRestartMcpServer(running),
      canListMcpServerTools(running),
    ]).toEqual([true, true, true]);
    expect(canEnableMcpServer(failed)).toBe(true);
    expect(canDisableMcpServer(failed)).toBe(true);
    expect(mcpServerTransportKindLabel('stdio')).toBe('标准输入输出');
    expect(mcpServerLifecycleStatusLabel('restarting')).toBe('正在重启');
    expect(mcpServerLifecycleTone('running')).toBe('positive');
    expect(mcpServerLifecycleTone('restarting')).toBe('warning');
    expect(mcpServerHealthStatusLabel('unhealthy')).toBe('不健康');
    expect(mcpServerConfiguredValueStatusLabel('needs-attention')).toBe('需要处理');
    expect(mcpServerDiagnosticSeverityLabel('warning')).toBe('警告');
  });

  it('uses typed AppError codes for constructor failures', () => {
    try {
      createMcpServerCreateInput({ ...stdioDraft(), name: '' }, 1);
      throw new Error('Expected validation failure');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe('VALIDATION_ERROR');
    }
  });
});
