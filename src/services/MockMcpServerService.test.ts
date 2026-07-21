import { describe, expect, it, vi } from 'vitest';
import {
  createMcpServerCreateInput,
  createMcpServerDeleteInput,
  createMcpServerDiagnoseInput,
  createMcpServerDisableInput,
  createMcpServerEnableInput,
  createMcpServerListToolsInput,
  createMcpServerRestartInput,
  createMcpServerTestInput,
  createMcpServerUpdateInput,
  type McpServerCreateInput,
  type McpServerDraft,
} from '../domain/mcpServer';
import { cloneMcpHubCatalogState, type McpHubCatalogState } from '../domain/mcpHub';
import { createMcpHubFixture } from '../mocks/fixtures/mcpHubFixtures';
import { MockMcpServerStore } from '../mocks/MockMcpServerStore';
import { ScenarioRuntime, type ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { MockMcpServerService } from './MockMcpServerService';

const NOW = '2026-07-18T00:00:00.000Z';

function createDraft(sourceEntryId: string | null = null): McpServerDraft {
  return {
    name: 'Service Created Server',
    description: 'Created through the Mock MCP Server service.',
    sourceEntryId,
    transport: {
      kind: 'stdio',
      command: 'service-mcp',
      arguments: ['serve'],
      workingDirectory: '/mock/workspace',
      environment: [{ name: 'NONA_MODE', action: 'set', value: 'x'.repeat(24) }],
    },
  };
}

function updateDraft(): McpServerDraft {
  return {
    name: 'Service Updated Server',
    description: 'Updated through the Mock MCP Server service.',
    sourceEntryId: null,
    transport: {
      kind: 'stdio',
      command: 'service-mcp',
      arguments: ['serve', '--updated'],
      workingDirectory: '/mock/workspace',
      environment: [{ name: 'NONA_MODE', action: 'keep' }],
    },
  };
}

describe('MockMcpServerService', () => {
  it('drives every operation through deterministic IDs, timestamps, and operation-only events', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const store = new MockMcpServerStore();
    const service = new MockMcpServerService(runtime, store);

    const loaded = await service.load();
    const created = await service.create(createMcpServerCreateInput(createDraft(null), loaded.catalogRevision));
    const updated = await service.update(createMcpServerUpdateInput(
      created.server.id,
      created.server.revision,
      updateDraft(),
    ));
    const tested = await service.testConnection(createMcpServerTestInput(
      updated.server.id,
      updated.server.revision,
    ));
    const diagnosed = await service.diagnose(createMcpServerDiagnoseInput(
      tested.server.id,
      tested.server.revision,
    ));
    const enabled = await service.enable(createMcpServerEnableInput(
      diagnosed.server.id,
      diagnosed.server.revision,
    ));
    const tools = await service.listTools(createMcpServerListToolsInput(
      enabled.server.id,
      enabled.server.revision,
    ));
    const restarted = await service.restart(createMcpServerRestartInput(
      enabled.server.id,
      enabled.server.revision,
    ));
    const disabled = await service.disable(createMcpServerDisableInput(
      restarted.server.id,
      restarted.server.revision,
    ));
    const deleted = await service.delete(createMcpServerDeleteInput(
      disabled.server.id,
      created.catalogRevision,
      disabled.server.revision,
    ));

    expect(created.server.id).toMatch(/^mcp-server-/);
    expect(created.server.createdAt).toBe(NOW);
    expect(tested.server.lastTest).toMatchObject({ testedAt: NOW, outcome: 'healthy' });
    expect(diagnosed.server.lastDiagnostics).toMatchObject({ generatedAt: NOW });
    expect(tools).toMatchObject({ total: 0, hasMore: false, nextCursor: null });
    expect(deleted.catalogRevision).toBe(created.catalogRevision + 1);
    expect(runtime.getEvents()).toEqual([
      'mcpServer.load',
      'mcpServer.create',
      'mcpServer.update',
      'mcpServer.test',
      'mcpServer.diagnose',
      'mcpServer.enable',
      'mcpServer.listTools',
      'mcpServer.restart',
      'mcpServer.disable',
      'mcpServer.delete',
    ]);
    const events = JSON.stringify(runtime.getEvents());
    expect(events).not.toContain('Service Created Server');
    expect(events).not.toContain('service-mcp');
    expect(events).not.toContain('NONA_MODE');
    expect(events).not.toContain(created.server.id);
  });

  it('logs no event for malformed shape and exactly one for a well-formed business rejection', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const service = new MockMcpServerService(runtime, new MockMcpServerStore());
    const malformed = {
      action: 'create',
      expectedCatalogRevision: 1,
      draft: { ...createDraft(null), name: '' },
    } as McpServerCreateInput;
    await expect(service.create(malformed)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(runtime.getEvents()).toEqual([]);

    await expect(service.enable(createMcpServerEnableInput('local-fixture', 99)))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(runtime.getEvents()).toEqual(['mcpServer.enable']);
  });

  it('makes lifecycle transients observable during delay and returns detached output', async () => {
    const runtime = new DeferredRuntime();
    const store = new MockMcpServerStore();
    const service = new MockMcpServerService(runtime, store);
    const pending = service.enable(createMcpServerEnableInput('local-fixture', 1));
    expect(store.read().servers.find((server) => server.id === 'local-fixture')).toMatchObject({
      revision: 1,
      lifecycleStatus: 'enabling',
    });
    runtime.resolveNext();
    const enabled = await pending;
    enabled.server.name = 'Changed detached result';
    expect(store.read().servers.find((server) => server.id === 'local-fixture')).toMatchObject({
      revision: 2,
      lifecycleStatus: 'running',
      name: 'Local Fixture Server',
    });
  });

  it('clones secret-bearing update input before delay and never returns its authored value', async () => {
    const runtime = new DeferredRuntime();
    const store = new MockMcpServerStore();
    const service = new MockMcpServerService(runtime, store);
    const authoredValue = 'y'.repeat(28);
    const input = createMcpServerUpdateInput('local-fixture', 1, {
      name: 'Original Authored Name',
      description: null,
      sourceEntryId: null,
      transport: {
        kind: 'stdio',
        command: 'original-command',
        arguments: [],
        workingDirectory: null,
        environment: [{ name: 'NONA_MODE', action: 'set', value: authoredValue }],
      },
    });
    const pending = service.update(input);
    input.draft.name = 'Mutated After Call';
    input.draft.transport = {
      kind: 'sse',
      url: 'https://mutated.invalid/events',
      headers: [],
    };
    runtime.resolveNext();
    const result = await pending;
    expect(result.server.name).toBe('Original Authored Name');
    expect(result.server.transport.kind).toBe('stdio');
    expect(JSON.stringify(result)).not.toContain(authoredValue);
    expect(JSON.stringify(runtime.getEvents())).not.toContain(authoredValue);
  });

  it('rolls injected lifecycle failures back and permits an explicit retry', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const store = new MockMcpServerStore();
    const service = new MockMcpServerService(runtime, store);
    runtime.injectError('mcpServer.enable', new Error('simulated lifecycle failure'));
    await expect(service.enable(createMcpServerEnableInput('local-fixture', 1)))
      .rejects.toThrow('simulated lifecycle failure');
    expect(store.read().servers.find((server) => server.id === 'local-fixture')).toMatchObject({
      revision: 1,
      lifecycleStatus: 'disabled',
    });
    expect(store.hasActiveTargetOperation('local-fixture')).toBe(false);

    runtime.clearError('mcpServer.enable');
    await expect(service.enable(createMcpServerEnableInput('local-fixture', 1)))
      .resolves.toMatchObject({ server: { revision: 2, lifecycleStatus: 'running' } });
    expect(runtime.getEvents()).toEqual(['mcpServer.enable', 'mcpServer.enable']);
  });

  it('allows different Servers to progress concurrently and rejects a duplicate target invocation', async () => {
    const runtime = new DeferredRuntime();
    const store = new MockMcpServerStore();
    const service = new MockMcpServerService(runtime, store);
    const local = service.testConnection(createMcpServerTestInput('local-fixture', 1));
    const legacy = service.diagnose(createMcpServerDiagnoseInput('legacy-events', 2));
    expect(store.hasActiveTargetOperation('local-fixture')).toBe(true);
    expect(store.hasActiveTargetOperation('legacy-events')).toBe(true);
    await expect(service.diagnose(createMcpServerDiagnoseInput('local-fixture', 1)))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    runtime.resolveNext();
    await expect(local).resolves.toMatchObject({ server: { revision: 2 } });
    runtime.resolveNext();
    await expect(legacy).resolves.toMatchObject({ server: { revision: 3 } });
    expect(runtime.getEvents()).toEqual([
      'mcpServer.test',
      'mcpServer.diagnose',
      'mcpServer.diagnose',
    ]);
  });

  it('treats unhealthy connection outcomes as accepted data', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const service = new MockMcpServerService(runtime, new MockMcpServerStore());
    await expect(service.testConnection(createMcpServerTestInput('legacy-events', 2)))
      .resolves.toMatchObject({
        server: {
          revision: 3,
          healthStatus: 'unhealthy',
          lastTest: { outcome: 'unhealthy' },
        },
      });
  });

  it('keeps tools discovery non-mutating and detached', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const store = new MockMcpServerStore();
    const service = new MockMcpServerService(runtime, store);
    const before = store.read();
    const result = await service.listTools(createMcpServerListToolsInput('knowledge-stream', 3));
    expect(result.total).toBe(2);
    expect(store.read()).toEqual(before);
    result.tools[0].inputSchema.required[0] = 'detailLevel';
    const second = await service.listTools(createMcpServerListToolsInput('knowledge-stream', 3));
    expect(second.tools[0].inputSchema.required[0]).toBe('path');
  });

  it('rolls back a delayed source race without exposing authored data in errors or events', async () => {
    const runtime = new DeferredRuntime();
    let hubState: McpHubCatalogState = createMcpHubFixture();
    const store = new MockMcpServerStore(() => cloneMcpHubCatalogState(hubState));
    const service = new MockMcpServerService(runtime, store);
    const sourceId = store.read().installedSources[0].id;
    const authoredValue = 'z'.repeat(26);
    const draft = createDraft(sourceId);
    if (draft.transport.kind !== 'stdio') throw new Error('Expected stdio draft');
    draft.transport.environment[0] = { name: 'NONA_MODE', action: 'set', value: authoredValue };
    const pending = service.create(createMcpServerCreateInput(draft, 1));
    const installed = hubState.entries.find((entry) => entry.id === sourceId);
    if (!installed) throw new Error('Expected installed Hub source');
    installed.installationStatus = 'installing';
    installed.installedAt = null;
    runtime.resolveNext();
    await expect(pending).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(JSON.stringify(runtime.getEvents())).not.toContain(authoredValue);
    expect(store.hasActiveMembershipOperation()).toBe(false);
    hubState = createMcpHubFixture();
    expect(store.read().servers).toHaveLength(3);
  });

  it('invalidates delayed load and mutation completion after reset', async () => {
    const loadRuntime = new DeferredRuntime();
    const loadService = new MockMcpServerService(loadRuntime, new MockMcpServerStore());
    const loading = loadService.load();
    loadService.reset();
    loadRuntime.resolveNext();
    await expect(loading).rejects.toThrow('changed during the operation');

    const mutationRuntime = new DeferredRuntime();
    const store = new MockMcpServerStore();
    const service = new MockMcpServerService(mutationRuntime, store);
    const pending = service.enable(createMcpServerEnableInput('local-fixture', 1));
    service.reset();
    mutationRuntime.resolveNext();
    await expect(pending).rejects.toThrow('changed during the operation');
    expect(store.read().servers.find((server) => server.id === 'local-fixture')).toMatchObject({
      revision: 1,
      lifecycleStatus: 'disabled',
    });
  });

  it('returns detached capability metadata', () => {
    const service = new MockMcpServerService(new ScenarioRuntime());
    const first = service.getCapabilities();
    expect(first).toMatchObject({
      adapter: 'mock-scenario',
      transports: 'stdio-streamable-http-sse',
      toolExecution: 'disabled',
      networkAccess: 'disabled',
    });
    expect(service.getCapabilities()).not.toBe(first);
  });
});

class DeferredRuntime implements ScenarioRuntimeLike {
  private readonly resolvers: Array<() => void> = [];
  private readonly errors = new Map<string, Error>();
  private readonly events: string[] = [];
  private id = 0;

  now(): number { return new Date(NOW).getTime(); }
  isoNow(): string { return NOW; }
  nextId(prefix: string): string { this.id += 1; return `${prefix}-${this.id}`; }
  delay(): Promise<void> { return new Promise((resolve) => this.resolvers.push(resolve)); }
  reset(): void {}
  step(): void {}
  injectError(operation: string, error: Error): void { this.errors.set(operation, error); }
  clearError(operation: string): void { this.errors.delete(operation); }
  maybeThrow(operation: string): void { const error = this.errors.get(operation); if (error) throw error; }
  logEvent(event: string): void { this.events.push(event); }
  getEvents(): readonly string[] { return [...this.events]; }
  resolveNext(): void { this.resolvers.shift()?.(); }
}
