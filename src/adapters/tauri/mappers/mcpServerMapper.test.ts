import { describe, expect, it } from 'vitest';
import { mcpServerTauriCapabilities } from '../../../domain/mcpServer';
import type {
  McpServerCapabilities,
  McpServerSourceOption,
} from '../../../domain/mcpServer';
import { createMcpServerFixture } from '../../../mocks/fixtures/mcpServerFixtures';
import { expectIpcMapperError } from '../../../test/tauriMapperTestUtils';
import {
  mapMcpServerCapabilitiesIpc,
  mapMcpServerCreateResultIpc,
  mapMcpServerDeleteResultIpc,
  mapMcpServerSnapshotIpc,
  mapMcpServerUpdateResultIpc,
} from './mcpServerMapper';

// Loose wire shape so malformed payloads can override enum/nullability fields.
interface WireServer {
  id: string;
  revision: number;
  sortOrder: number;
  name: string;
  description: string | null;
  sourceEntryId: string | null;
  transport: unknown;
  lifecycleStatus: string;
  healthStatus: string;
  createdAt: string;
  updatedAt: string;
  lastStartedAt: unknown;
  lastRestartedAt: unknown;
  lastTest: unknown;
  lastDiagnostics: unknown;
}

interface SnapshotPayload {
  catalogRevision: number;
  capabilities: McpServerCapabilities;
  installedSources: McpServerSourceOption[];
  servers: WireServer[];
}

function createSnapshotPayload(overrides: Partial<SnapshotPayload> = {}): SnapshotPayload {
  const fixture = createMcpServerFixture([
    {
      id: 'schema-lens',
      name: 'Schema Lens',
      publisher: 'Northstar Works',
      installedAt: '2026-07-18T00:00:00.000Z',
    },
  ]);
  return {
    catalogRevision: fixture.snapshot.catalogRevision,
    capabilities: { ...mcpServerTauriCapabilities },
    installedSources: fixture.snapshot.installedSources,
    servers: fixture.snapshot.servers,
    ...overrides,
  };
}

function createCreatePayload(): Record<string, unknown> {
  const snapshot = createSnapshotPayload();
  return {
    action: 'create',
    catalogRevision: 2,
    server: snapshot.servers[0],
  };
}

function createUpdatePayload(): Record<string, unknown> {
  const snapshot = createSnapshotPayload();
  return {
    action: 'update',
    server: snapshot.servers[0],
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

describe('mcpServerMapper', () => {
  it('maps a valid snapshot into a detached domain value with tauri capabilities', () => {
    const payload = createSnapshotPayload();
    const result = mapMcpServerSnapshotIpc(payload);

    expect(result).toEqual(payload);
    expect(result).not.toBe(payload);
    expect(result.capabilities).not.toBe(payload.capabilities);
    expect(result.installedSources).not.toBe(payload.installedSources);
    expect(result.servers).not.toBe(payload.servers);
    expect(result.servers[0]).not.toBe(payload.servers[0]);
    expect(result.capabilities).toMatchObject({
      adapter: 'tauri',
      persistence: 'config',
      mutations: 'real',
      transports: 'stdio-streamable-http-sse',
      lifecycle: 'simulated',
      networkAccess: 'disabled',
    });
    const stdio = result.servers.find((server) => server.transport.kind === 'stdio');
    expect(stdio?.transport.kind).toBe('stdio');
    expect(result.servers.some((server) => server.transport.kind === 'streamable-http')).toBe(true);
    expect(result.servers.some((server) => server.transport.kind === 'sse')).toBe(true);
  });

  it('maps capabilities and mutation results into detached domain values', () => {
    const capabilities = mapMcpServerCapabilitiesIpc({ ...mcpServerTauriCapabilities });
    expect(capabilities).toEqual(mcpServerTauriCapabilities);
    expect(capabilities).not.toBe(mcpServerTauriCapabilities);

    const createPayload = createCreatePayload();
    const created = mapMcpServerCreateResultIpc(createPayload);
    expect(created).toEqual(createPayload);
    expect(created).not.toBe(createPayload);
    expect(created.server).not.toBe(createPayload.server);

    const updated = mapMcpServerUpdateResultIpc(createUpdatePayload());
    expect(updated.action).toBe('update');
    expect(updated.server).toMatchObject({ id: 'local-fixture' });

    const deletePayload = createDeletePayload();
    const deleted = mapMcpServerDeleteResultIpc(deletePayload);
    expect(deleted).toEqual(deletePayload);
    expect(deleted).not.toBe(deletePayload);
  });

  it('rejects malformed snapshot and result fields', () => {
    expectIpcMapperError(
      () => mapMcpServerSnapshotIpc({ ...createSnapshotPayload(), catalogRevision: '1' }),
      { context: { context: 'MCP Server snapshot', field: 'catalogRevision' } },
    );
    expectIpcMapperError(
      () => mapMcpServerSnapshotIpc({ ...createSnapshotPayload(), servers: {} }),
      { context: { context: 'MCP Server snapshot', field: 'servers' } },
    );
    expectIpcMapperError(
      () => mapMcpServerSnapshotIpc({ ...createSnapshotPayload(), installedSources: {} }),
      { context: { context: 'MCP Server snapshot', field: 'installedSources' } },
    );
    expectIpcMapperError(
      () => mapMcpServerCreateResultIpc({ ...createCreatePayload(), catalogRevision: '2' }),
      { context: { context: 'MCP Server create result', field: 'catalogRevision' } },
    );
    expectIpcMapperError(
      () => mapMcpServerDeleteResultIpc({ ...createDeletePayload(), serverRevision: '1' }),
      { context: { context: 'MCP Server delete result', field: 'serverRevision' } },
    );
  });

  it('rejects unsupported capability enums', () => {
    const payload = createSnapshotPayload();
    expectIpcMapperError(
      () => mapMcpServerSnapshotIpc({
        ...payload,
        capabilities: { ...payload.capabilities, adapter: 'mock' },
      }),
    );
    expectIpcMapperError(
      () => mapMcpServerSnapshotIpc({
        ...payload,
        capabilities: { ...payload.capabilities, mutations: 'partial' },
      }),
    );
  });

  it('rejects invalid enum, nullability, and nested server fields', () => {
    const payload = createSnapshotPayload();
    const malformedServer = (patch: (server: WireServer) => WireServer): SnapshotPayload => ({
      ...payload,
      servers: [patch(payload.servers[0])],
    });

    expectIpcMapperError(
      () => mapMcpServerSnapshotIpc(malformedServer((server) => ({
        ...server,
        lifecycleStatus: 'paused',
      }))),
    );
    expectIpcMapperError(
      () => mapMcpServerSnapshotIpc(malformedServer((server) => ({
        ...server,
        lastStartedAt: 42,
      }))),
    );
    expectIpcMapperError(
      () => mapMcpServerSnapshotIpc(malformedServer((server) => ({
        ...server,
        transport: { ...(server.transport as Record<string, unknown>), kind: 'spawn' },
      }))),
    );
    expectIpcMapperError(
      () => mapMcpServerSnapshotIpc(malformedServer((server) => ({
        ...server,
        lastTest: { ...(server.lastTest as Record<string, unknown>), outcome: 'unknown' },
      }))),
    );
  });

  it('rejects a snapshot whose domain invariants are violated', () => {
    const payload = createSnapshotPayload();
    const duplicate = {
      ...payload,
      servers: [...payload.servers, { ...payload.servers[0], sortOrder: 100 }],
    };
    expectIpcMapperError(() => mapMcpServerSnapshotIpc(duplicate));
  });
});
