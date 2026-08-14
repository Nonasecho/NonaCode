import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mcpServerTauriCapabilities } from '../domain/mcpServer';
import type { McpServerCreateInput, McpServerUpdateInput } from '../domain/mcpServer';
import { createMcpServerFixture } from '../mocks/fixtures/mcpServerFixtures';
import { TauriMcpServerService } from './TauriMcpServerService';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

describe('TauriMcpServerService', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('reports only the capabilities this route can execute', () => {
    const service = new TauriMcpServerService();
    const capabilities = service.getCapabilities();

    expect(capabilities).toEqual(mcpServerTauriCapabilities);
    expect(capabilities).not.toBe(mcpServerTauriCapabilities);
    expect(capabilities).toMatchObject({
      adapter: 'tauri',
      persistence: 'config',
      mutations: 'real',
      transports: 'stdio-streamable-http-sse',
      lifecycle: 'simulated',
      connectionTest: 'simulated',
      diagnostics: 'fixture',
      toolDiscovery: 'fixture',
      toolExecution: 'disabled',
      hostExecution: 'disabled',
      networkAccess: 'disabled',
      scope: 'application',
    });
  });

  it('invokes the exact load/create/update/delete commands with camelCase arguments', async () => {
    const service = new TauriMcpServerService();
    invokeMock
      .mockResolvedValueOnce(createSnapshotPayload())
      .mockResolvedValueOnce(createCreatePayload())
      .mockResolvedValueOnce(createUpdatePayload())
      .mockResolvedValueOnce(createDeletePayload());

    const snapshot = await service.load();
    const created = await service.create(createInput());
    const updated = await service.update(updateInput());
    const deleted = await service.delete({
      action: 'delete',
      serverId: 'local-fixture',
      expectedCatalogRevision: 1,
      expectedServerRevision: 2,
    });

    expect(snapshot).toMatchObject({ catalogRevision: 1 });
    expect(created).toMatchObject({ action: 'create', catalogRevision: 2 });
    expect(updated).toMatchObject({ action: 'update' });
    expect(deleted).toMatchObject({ action: 'delete', serverId: 'local-fixture' });
    expect(invokeMock.mock.calls).toEqual([
      ['mcp_server_load'],
      ['mcp_server_create', {
        input: {
          action: 'create',
          expectedCatalogRevision: 1,
          draft: createInput().draft,
        },
      }],
      ['mcp_server_update', {
        input: {
          action: 'update',
          serverId: 'local-fixture',
          expectedServerRevision: 2,
          draft: updateInput().draft,
        },
      }],
      ['mcp_server_delete', {
        input: {
          action: 'delete',
          serverId: 'local-fixture',
          expectedCatalogRevision: 1,
          expectedServerRevision: 2,
        },
      }],
    ]);
  });

  it('returns mapper output rather than the raw wire object', async () => {
    const payload = createSnapshotPayload();
    invokeMock.mockResolvedValueOnce(payload);

    const mapped = await new TauriMcpServerService().load();

    expect(mapped).not.toBe(payload);
    expect(mapped.capabilities).not.toBe(payload.capabilities);
    expect(mapped.servers[0]).not.toBe(payload.servers[0]);
  });

  it('closes the request DTOs against hostile extra fields including secrets', async () => {
    invokeMock
      .mockResolvedValueOnce(createCreatePayload())
      .mockResolvedValueOnce(createUpdatePayload())
      .mockResolvedValueOnce(createDeletePayload());

    const service = new TauriMcpServerService();
    await service.create({
      ...createInput(),
      secret: 'create-secret-must-not-cross-ipc',
    } as never);
    await service.update({
      ...updateInput(),
      secret: 'update-secret-must-not-cross-ipc',
    } as never);
    await service.delete({
      action: 'delete',
      serverId: 'local-fixture',
      expectedCatalogRevision: 1,
      expectedServerRevision: 2,
      secret: 'delete-secret-must-not-cross-ipc',
    } as never);

    expect(invokeMock.mock.calls[0]).toEqual([
      'mcp_server_create',
      { input: { action: 'create', expectedCatalogRevision: 1, draft: createInput().draft } },
    ]);
    expect(invokeMock.mock.calls[1]).toEqual([
      'mcp_server_update',
      {
        input: {
          action: 'update',
          serverId: 'local-fixture',
          expectedServerRevision: 2,
          draft: updateInput().draft,
        },
      },
    ]);
    expect(invokeMock.mock.calls[2]).toEqual([
      'mcp_server_delete',
      {
        input: {
          action: 'delete',
          serverId: 'local-fixture',
          expectedCatalogRevision: 1,
          expectedServerRevision: 2,
        },
      },
    ]);
    expect(JSON.stringify(invokeMock.mock.calls)).not.toContain('must-not-cross-ipc');
  });

  it('preserves the validated code but replaces backend text for structured failures', async () => {
    const privateText = 'private-env-value';
    invokeMock.mockRejectedValueOnce({
      code: 'VALIDATION_ERROR',
      message: `MCP Server draft rejected authored value ${privateText}`,
      context: { field: 'environment' },
    });

    const error = await new TauriMcpServerService().create(createInput())
      .catch((cause: unknown) => cause);

    expect(error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'MCP Server input is invalid',
    });
    expect(error).toHaveProperty('context', undefined);
    expect(String(error)).not.toContain(privateText);
  });

  it('normalizes stale-revision conflicts to the validated code with fixed text', async () => {
    invokeMock.mockRejectedValueOnce({
      code: 'VALIDATION_ERROR',
      message: 'Expected revision 3 for private-server-id',
    });

    const error = await new TauriMcpServerService().delete({
      action: 'delete',
      serverId: 'local-fixture',
      expectedCatalogRevision: 1,
      expectedServerRevision: 2,
    }).catch((cause: unknown) => cause);

    expect(error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'MCP Server input is invalid',
    });
    expect(String(error)).not.toContain('private');
  });

  it('normalizes legacy string, native, mapper, and hostile failures to IPC_ERROR', async () => {
    const privateText = 'private-server-failure';
    const service = new TauriMcpServerService();

    invokeMock.mockRejectedValueOnce(`legacy MCP Server failure ${privateText}`);
    const legacyError = await service.load().catch((cause: unknown) => cause);
    expect(legacyError).toMatchObject({ code: 'IPC_ERROR', message: 'MCP Server command failed' });
    expect(String(legacyError)).not.toContain(privateText);

    invokeMock.mockRejectedValueOnce(new Error(`native MCP Server failure ${privateText}`));
    const nativeError = await service.load().catch((cause: unknown) => cause);
    expect(nativeError).toMatchObject({ code: 'IPC_ERROR', message: 'MCP Server command failed' });
    expect(String(nativeError)).not.toContain(privateText);

    invokeMock.mockResolvedValueOnce({ ...createSnapshotPayload(), catalogRevision: privateText });
    const mapperError = await service.load().catch((cause: unknown) => cause);
    expect(mapperError).toMatchObject({ code: 'IPC_ERROR', message: 'MCP Server command failed' });
    expect(mapperError).toHaveProperty('context', undefined);
    expect(String(mapperError)).not.toContain(privateText);

    const hostile = new Proxy({}, {
      getPrototypeOf() {
        throw new Error(privateText);
      },
    });
    invokeMock.mockRejectedValueOnce(hostile);
    const hostileError = await service.load().catch((cause: unknown) => cause);
    expect(hostileError).toMatchObject({ code: 'IPC_ERROR', message: 'MCP Server command failed' });
    expect(String(hostileError)).not.toContain(privateText);
  });

  it('invokes the exact Task 8.2.2 commands with camelCase target arguments', async () => {
    const service = new TauriMcpServerService();
    const fixture = createMcpServerFixture([]);
    const running = fixture.snapshot.servers.find((server) => server.id === 'knowledge-stream')!;
    const disabled = fixture.snapshot.servers.find((server) => server.id === 'local-fixture')!;
    const catalog = fixture.toolCatalogs.find((entry) => entry.serverId === 'knowledge-stream')!;
    invokeMock
      .mockResolvedValueOnce({ action: 'enable', server: running })
      .mockResolvedValueOnce({ action: 'disable', server: disabled })
      .mockResolvedValueOnce({ action: 'restart', server: running })
      .mockResolvedValueOnce({ action: 'test-connection', server: running })
      .mockResolvedValueOnce({ action: 'run-diagnostics', server: running })
      .mockResolvedValueOnce({
        action: 'list-tools',
        serverId: 'knowledge-stream',
        serverRevision: 3,
        toolsRevision: catalog.toolsRevision,
        tools: catalog.tools,
        total: catalog.tools.length,
        hasMore: false,
        nextCursor: null,
      });

    const enabled = await service.enable({ action: 'enable', serverId: 'local-fixture', expectedServerRevision: 1 });
    const disabledResult = await service.disable({ action: 'disable', serverId: 'knowledge-stream', expectedServerRevision: 3 });
    const restarted = await service.restart({ action: 'restart', serverId: 'knowledge-stream', expectedServerRevision: 3 });
    const tested = await service.testConnection({ action: 'test-connection', serverId: 'local-fixture', expectedServerRevision: 1 });
    const diagnosed = await service.diagnose({ action: 'run-diagnostics', serverId: 'knowledge-stream', expectedServerRevision: 3 });
    const tools = await service.listTools({ action: 'list-tools', serverId: 'knowledge-stream', expectedServerRevision: 3 });

    expect(enabled).toMatchObject({ action: 'enable' });
    expect(disabledResult).toMatchObject({ action: 'disable' });
    expect(restarted).toMatchObject({ action: 'restart' });
    expect(tested).toMatchObject({ action: 'test-connection' });
    expect(diagnosed).toMatchObject({ action: 'run-diagnostics' });
    expect(tools).toMatchObject({ action: 'list-tools', total: 2, toolsRevision: 2 });
    expect(invokeMock.mock.calls).toEqual([
      ['mcp_server_enable', { input: { action: 'enable', serverId: 'local-fixture', expectedServerRevision: 1 } }],
      ['mcp_server_disable', { input: { action: 'disable', serverId: 'knowledge-stream', expectedServerRevision: 3 } }],
      ['mcp_server_restart', { input: { action: 'restart', serverId: 'knowledge-stream', expectedServerRevision: 3 } }],
      ['mcp_server_test_connection', { input: { action: 'test-connection', serverId: 'local-fixture', expectedServerRevision: 1 } }],
      ['mcp_server_diagnose', { input: { action: 'run-diagnostics', serverId: 'knowledge-stream', expectedServerRevision: 3 } }],
      ['mcp_server_list_tools', { input: { action: 'list-tools', serverId: 'knowledge-stream', expectedServerRevision: 3 } }],
    ]);
  });

  it('returns mapper output rather than the raw wire object for Task 8.2.2 results', async () => {
    const service = new TauriMcpServerService();
    const fixture = createMcpServerFixture([]);
    const running = fixture.snapshot.servers.find((server) => server.id === 'knowledge-stream')!;
    const payload = { action: 'enable', server: running };
    invokeMock.mockResolvedValueOnce(payload);

    const mapped = await service.enable({ action: 'enable', serverId: 'knowledge-stream', expectedServerRevision: 3 });

    expect(mapped).not.toBe(payload);
    expect(mapped.server).not.toBe(payload.server);
    expect(mapped.server).toEqual(payload.server);
  });

  it('closes the Task 8.2.2 request DTOs against hostile extra fields including secrets', async () => {
    const service = new TauriMcpServerService();
    const fixture = createMcpServerFixture([]);
    const running = fixture.snapshot.servers.find((server) => server.id === 'knowledge-stream')!;
    invokeMock
      .mockResolvedValueOnce({ action: 'enable', server: running })
      .mockResolvedValueOnce({ action: 'list-tools', serverId: 'knowledge-stream', serverRevision: 3, toolsRevision: 1, tools: [], total: 0, hasMore: false, nextCursor: null });

    await service.enable({
      action: 'enable',
      serverId: 'knowledge-stream',
      expectedServerRevision: 3,
      secret: 'enable-secret-must-not-cross-ipc',
    } as never);
    await service.listTools({
      action: 'list-tools',
      serverId: 'knowledge-stream',
      expectedServerRevision: 3,
      secret: 'tools-secret-must-not-cross-ipc',
    } as never);

    expect(invokeMock.mock.calls[0]).toEqual([
      'mcp_server_enable',
      { input: { action: 'enable', serverId: 'knowledge-stream', expectedServerRevision: 3 } },
    ]);
    expect(invokeMock.mock.calls[1]).toEqual([
      'mcp_server_list_tools',
      { input: { action: 'list-tools', serverId: 'knowledge-stream', expectedServerRevision: 3 } },
    ]);
    expect(JSON.stringify(invokeMock.mock.calls)).not.toContain('must-not-cross-ipc');
  });

  it('preserves the validated code but replaces backend text for Task 8.2.2 failures', async () => {
    const privateText = 'private-server-lifecycle';
    invokeMock.mockRejectedValueOnce({
      code: 'VALIDATION_ERROR',
      message: `MCP Server cannot be enabled from ${privateText}`,
      context: { field: 'serverId' },
    });

    const error = await new TauriMcpServerService().enable({
      action: 'enable',
      serverId: 'local-fixture',
      expectedServerRevision: 1,
    }).catch((cause: unknown) => cause);

    expect(error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'MCP Server input is invalid',
    });
    expect(error).toHaveProperty('context', undefined);
    expect(String(error)).not.toContain(privateText);
  });

  it('normalizes hostile and mapper failures for Task 8.2.2 operations to IPC_ERROR', async () => {
    const privateText = 'private-tools-failure';
    const service = new TauriMcpServerService();
    invokeMock.mockResolvedValueOnce({
      action: 'list-tools',
      serverId: 'knowledge-stream',
      serverRevision: privateText,
      toolsRevision: 1,
      tools: [],
      total: 0,
      hasMore: false,
      nextCursor: null,
    });
    const mapperError = await service.listTools({
      action: 'list-tools',
      serverId: 'knowledge-stream',
      expectedServerRevision: 3,
    }).catch((cause: unknown) => cause);
    expect(mapperError).toMatchObject({ code: 'IPC_ERROR', message: 'MCP Server command failed' });
    expect(String(mapperError)).not.toContain(privateText);
  });
});

interface WireServer {
  id: string;
  revision: number;
  sortOrder: number;
  name: string;
  description: string | null;
  sourceEntryId: string | null;
  transport: Record<string, unknown>;
  lifecycleStatus: string;
  healthStatus: string;
  createdAt: string;
  updatedAt: string;
  lastStartedAt: string | null;
  lastRestartedAt: string | null;
  lastTest: Record<string, unknown> | null;
  lastDiagnostics: Record<string, unknown> | null;
}

function createServerPayload(): WireServer {
  return {
    id: 'local-fixture',
    revision: 1,
    sortOrder: 10,
    name: 'Local Fixture Server',
    description: 'A disabled stdio profile ready for deterministic configuration checks.',
    sourceEntryId: 'schema-lens',
    transport: {
      kind: 'stdio',
      command: 'nona-mcp-fixture',
      arguments: ['serve', '--profile', 'local'],
      workingDirectory: '/mock/workspace',
      environment: [
        { name: 'NONA_PROFILE', status: 'configured', updatedAt: '2026-07-17T23:02:00.000Z' },
      ],
    },
    lifecycleStatus: 'disabled',
    healthStatus: 'untested',
    createdAt: '2026-07-17T23:00:00.000Z',
    updatedAt: '2026-07-17T23:30:00.000Z',
    lastStartedAt: null,
    lastRestartedAt: null,
    lastTest: null,
    lastDiagnostics: null,
  };
}

function createSnapshotPayload(): {
  catalogRevision: number;
  capabilities: Record<string, unknown>;
  installedSources: Record<string, unknown>[];
  servers: WireServer[];
} {
  return {
    catalogRevision: 1,
    capabilities: { ...mcpServerTauriCapabilities },
    installedSources: [
      {
        id: 'schema-lens',
        name: 'Schema Lens',
        publisher: 'Northstar Works',
        installedAt: '2026-07-18T00:00:00.000Z',
      },
    ],
    servers: [createServerPayload()],
  };
}

function createDraft(): McpServerCreateInput['draft'] {
  return {
    name: 'Local Fixture Server',
    description: 'A disabled stdio profile ready for deterministic configuration checks.',
    sourceEntryId: 'schema-lens',
    transport: {
      kind: 'stdio',
      command: 'nona-mcp-fixture',
      arguments: ['serve', '--profile', 'local'],
      workingDirectory: '/mock/workspace',
      environment: [
        { name: 'NONA_PROFILE', action: 'set', value: 'profile-value' },
      ],
    },
  };
}

function createInput(): McpServerCreateInput {
  return {
    action: 'create',
    expectedCatalogRevision: 1,
    draft: createDraft(),
  };
}

function updateInput(): McpServerUpdateInput {
  return {
    action: 'update',
    serverId: 'local-fixture',
    expectedServerRevision: 2,
    draft: createDraft(),
  };
}

function createCreatePayload(): Record<string, unknown> {
  return {
    action: 'create',
    catalogRevision: 2,
    server: createServerPayload(),
  };
}

function createUpdatePayload(): Record<string, unknown> {
  return {
    action: 'update',
    server: { ...createServerPayload(), revision: 2 },
  };
}

function createDeletePayload(): Record<string, unknown> {
  return {
    action: 'delete',
    catalogRevision: 2,
    serverId: 'local-fixture',
    serverRevision: 1,
  };
}
