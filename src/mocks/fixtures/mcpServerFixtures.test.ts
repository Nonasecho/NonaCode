import { describe, expect, it } from 'vitest';
import { mcpServerSnapshotValidationError, type McpServerSourceOption } from '../../domain/mcpServer';
import { createMcpHubFixture } from './mcpHubFixtures';
import {
  createEmptyMcpServerFixture,
  createMcpServerFixture,
} from './mcpServerFixtures';

function installedSources(): McpServerSourceOption[] {
  return createMcpHubFixture().entries
    .filter((entry) => entry.installationStatus === 'installed' && entry.installedAt !== null)
    .map((entry) => ({
      id: entry.id,
      name: entry.name,
      publisher: entry.publisher,
      installedAt: entry.installedAt as string,
    }));
}

describe('MCP Server fixtures', () => {
  it('returns valid deterministic coverage for every transport, lifecycle, and health state', () => {
    const fixture = createMcpServerFixture(installedSources());
    expect(mcpServerSnapshotValidationError(fixture.snapshot)).toBeNull();
    expect(fixture.snapshot.servers.map((server) => server.id)).toEqual([
      'local-fixture',
      'knowledge-stream',
      'legacy-events',
    ]);
    expect(fixture.snapshot.servers.map((server) => server.sortOrder)).toEqual([10, 20, 30]);
    expect(new Set(fixture.snapshot.servers.map((server) => server.id)).size).toBe(3);
    expect(new Set(fixture.snapshot.servers.map((server) => server.name)).size).toBe(3);
    expect(fixture.snapshot.servers.map((server) => server.transport.kind)).toEqual([
      'stdio',
      'streamable-http',
      'sse',
    ]);
    expect(new Set(fixture.snapshot.servers.map((server) => server.lifecycleStatus))).toEqual(
      new Set(['disabled', 'running', 'error']),
    );
    expect(new Set(fixture.snapshot.servers.map((server) => server.healthStatus))).toEqual(
      new Set(['untested', 'healthy', 'unhealthy']),
    );
  });

  it('derives its optional source reference from the current installed Hub projection', () => {
    const currentSources = installedSources();
    expect(currentSources).toHaveLength(1);
    const fixture = createMcpServerFixture(currentSources);
    expect(fixture.snapshot.servers[0].sourceEntryId).toBe(currentSources[0].id);
    expect(fixture.snapshot.installedSources).toEqual(currentSources);

    const replacementSources: McpServerSourceOption[] = [{
      id: 'replacement-source',
      name: 'Replacement Source',
      publisher: 'Fixture Publisher',
      installedAt: '2026-07-20T01:00:00.000Z',
    }];
    expect(createMcpServerFixture(replacementSources).snapshot.servers[0].sourceEntryId)
      .toBe('replacement-source');
    expect(createMcpServerFixture([]).snapshot.servers[0].sourceEntryId).toBeNull();
  });

  it('provides an explicit valid empty state without losing installed source options', () => {
    const sources = installedSources();
    const fixture = createEmptyMcpServerFixture(sources);
    expect(mcpServerSnapshotValidationError(fixture.snapshot)).toBeNull();
    expect(fixture.snapshot.servers).toEqual([]);
    expect(fixture.snapshot.installedSources).toEqual(sources);
    expect(fixture.defaults.connectionTest.outcome).toBe('healthy');
    expect(fixture.defaults.diagnostics.overallSeverity).toBe('pass');
    expect(fixture.defaults.tools).toEqual([]);
    expect(fixture.connectionTests).toEqual([]);
    expect(fixture.diagnostics).toEqual([]);
    expect(fixture.toolCatalogs).toEqual([]);
  });

  it('returns detached values across nested transport, diagnostics, and tool schemas', () => {
    const first = createMcpServerFixture(installedSources());
    const second = createMcpServerFixture(installedSources());
    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.snapshot).not.toBe(second.snapshot);
    expect(first.snapshot.servers[0]).not.toBe(second.snapshot.servers[0]);
    expect(first.diagnostics[1].report.checks[0]).not.toBe(second.diagnostics[1].report.checks[0]);
    expect(first.toolCatalogs[1].tools[0].inputSchema).not.toBe(
      second.toolCatalogs[1].tools[0].inputSchema,
    );

    first.snapshot.servers[0].name = 'Changed fixture clone';
    first.diagnostics[1].report.checks[0].detail = 'Changed detail';
    first.toolCatalogs[1].tools[0].inputSchema.required[0] = 'detailLevel';
    expect(second.snapshot.servers[0].name).toBe('Local Fixture Server');
    expect(second.diagnostics[1].report.checks[0].detail).not.toBe('Changed detail');
    expect(second.toolCatalogs[1].tools[0].inputSchema.required[0]).toBe('path');
  });

  it('covers zero and multiple tools plus bounded long-content cases', () => {
    const fixture = createMcpServerFixture(installedSources());
    expect(fixture.toolCatalogs.some((catalog) => catalog.tools.length === 0)).toBe(true);
    expect(fixture.toolCatalogs.some((catalog) => catalog.tools.length > 1)).toBe(true);
    expect(fixture.diagnostics.some((entry) => entry.report.checks.some(
      (check) => check.detail.length > 300,
    ))).toBe(true);
    expect(fixture.toolCatalogs.some((catalog) => catalog.tools.some(
      (tool) => tool.description.length > 200,
    ))).toBe(true);
    for (const catalog of fixture.toolCatalogs) {
      expect(new Set(catalog.tools.map((tool) => tool.id)).size).toBe(catalog.tools.length);
      expect(new Set(catalog.tools.map((tool) => tool.sortOrder)).size).toBe(catalog.tools.length);
    }
  });

  it('contains status-only configured entries and no persisted authored-value keys', () => {
    const fixture = createMcpServerFixture(installedSources());
    expect(JSON.stringify(fixture)).not.toMatch(/"(?:value|secret|password|token|apiKey)"\s*:/i);
    for (const server of fixture.snapshot.servers) {
      const configuredValues = server.transport.kind === 'stdio'
        ? server.transport.environment
        : server.transport.headers;
      for (const configuredValue of configuredValues) {
        expect(Object.keys(configuredValue).sort()).toEqual(['name', 'status', 'updatedAt']);
      }
    }
  });
});
