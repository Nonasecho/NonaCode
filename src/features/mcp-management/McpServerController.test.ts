import { describe, expect, it, vi } from 'vitest';
import type { McpServerService } from '../../contracts/McpServerService';
import {
  cloneMcpServer,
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
  type McpServer,
  type McpServerCreateResult,
  type McpServerDiagnoseResult,
  type McpServerDraft,
  type McpServerEnableResult,
  type McpServerSnapshot,
  type McpServerTestResult,
  type McpServerToolsResult,
  type McpServerUpdateInput,
  type McpServerUpdateResult,
} from '../../domain/mcpServer';
import { createMcpHubFixture } from '../../mocks/fixtures/mcpHubFixtures';
import { createMcpServerFixture } from '../../mocks/fixtures/mcpServerFixtures';
import { MockMcpServerStore } from '../../mocks/MockMcpServerStore';
import { ScenarioRuntime } from '../../mocks/scenarioRuntime';
import { MockMcpServerService } from '../../services/MockMcpServerService';
import { McpServerController } from './McpServerController';

const NOW = '2026-07-18T00:00:00.000Z';

function installedSources() {
  return createMcpHubFixture().entries
    .filter((entry) => entry.installationStatus === 'installed' && entry.installedAt !== null)
    .map((entry) => ({
      id: entry.id,
      name: entry.name,
      publisher: entry.publisher,
      installedAt: entry.installedAt as string,
    }));
}

function fixtureSnapshot(): McpServerSnapshot {
  return createMcpServerFixture(installedSources()).snapshot;
}

function draft(name = 'Controller Created Server'): McpServerDraft {
  return {
    name,
    description: 'Controller-authored deterministic fixture.',
    sourceEntryId: null,
    transport: {
      kind: 'stdio',
      command: 'controller-mcp',
      arguments: ['serve'],
      workingDirectory: null,
      environment: [{ name: 'NONA_MODE', action: 'set', value: 'x'.repeat(18) }],
    },
  };
}

function createdServer(inputDraft: McpServerDraft, id = 'controller-created'): McpServer {
  return {
    id,
    revision: 1,
    sortOrder: 40,
    name: inputDraft.name,
    description: inputDraft.description,
    sourceEntryId: inputDraft.sourceEntryId,
    transport: materializeMcpServerTransport(inputDraft.transport, null, NOW, false),
    lifecycleStatus: 'disabled',
    healthStatus: 'untested',
    createdAt: NOW,
    updatedAt: NOW,
    lastStartedAt: null,
    lastRestartedAt: null,
    lastTest: null,
    lastDiagnostics: null,
  };
}

function testedServer(serverId = 'local-fixture', revision = 2): McpServer {
  const current = fixtureSnapshot().servers.find((server) => server.id === serverId);
  if (!current) throw new Error('Expected Server fixture');
  return {
    ...cloneMcpServer(current),
    revision,
    healthStatus: serverId === 'legacy-events' ? 'unhealthy' : 'healthy',
    updatedAt: NOW,
    lastTest: {
      id: `test-${serverId}`,
      outcome: serverId === 'legacy-events' ? 'unhealthy' : 'healthy',
      summary: 'Deterministic controller test receipt.',
      testedAt: NOW,
    },
  };
}

function diagnosedServer(serverId = 'legacy-events', revision = 3): McpServer {
  const current = fixtureSnapshot().servers.find((server) => server.id === serverId);
  if (!current) throw new Error('Expected Server fixture');
  return {
    ...cloneMcpServer(current),
    revision,
    updatedAt: NOW,
    lastDiagnostics: {
      id: `diagnostic-${serverId}`,
      overallSeverity: 'pass',
      generatedAt: NOW,
      checks: [{
        id: 'controller-check',
        sortOrder: 1,
        severity: 'pass',
        summary: 'Controller fixture is valid.',
        detail: 'The result corresponds to the requested Server.',
      }],
    },
  };
}

function enabledResult(): McpServerEnableResult {
  const current = fixtureSnapshot().servers[0];
  return {
    action: 'enable',
    server: {
      ...cloneMcpServer(current),
      revision: current.revision + 1,
      lifecycleStatus: 'running',
      healthStatus: 'untested',
      updatedAt: NOW,
      lastStartedAt: NOW,
      lastTest: null,
      lastDiagnostics: null,
    },
  };
}

function adapter(overrides: Partial<McpServerService> = {}): McpServerService {
  const unused = vi.fn().mockRejectedValue(new Error('Unused MCP Server adapter method'));
  return {
    getCapabilities: () => ({ ...mcpServerCapabilities }),
    load: vi.fn().mockResolvedValue(fixtureSnapshot()),
    create: unused,
    update: unused,
    delete: unused,
    enable: unused,
    disable: unused,
    restart: unused,
    testConnection: unused,
    diagnose: unused,
    listTools: unused,
    ...overrides,
  };
}

describe('McpServerController', () => {
  it('routes every operation, validates correspondence, and returns detached results', async () => {
    const runtime = new ScenarioRuntime();
    vi.spyOn(runtime, 'delay').mockResolvedValue();
    const store = new MockMcpServerStore();
    const controller = new McpServerController(new MockMcpServerService(runtime, store));
    const loaded = await controller.load();
    expect(loaded).not.toBeNull();
    if (!loaded) throw new Error('Expected loaded snapshot');

    const created = await controller.create(createMcpServerCreateInput(draft(), loaded.catalogRevision));
    if (!created) throw new Error('Expected create result');
    const updated = await controller.update(createMcpServerUpdateInput(
      created.server.id,
      created.server.revision,
      {
        ...draft('Controller Updated Server'),
        transport: {
          kind: 'stdio',
          command: 'controller-mcp',
          arguments: ['serve', '--updated'],
          workingDirectory: null,
          environment: [{ name: 'NONA_MODE', action: 'keep' }],
        },
      },
    ));
    if (!updated) throw new Error('Expected update result');
    const tested = await controller.testConnection(createMcpServerTestInput(
      updated.server.id,
      updated.server.revision,
    ));
    if (!tested) throw new Error('Expected test result');
    const diagnosed = await controller.diagnose(createMcpServerDiagnoseInput(
      tested.server.id,
      tested.server.revision,
    ));
    if (!diagnosed) throw new Error('Expected diagnostic result');
    const enabled = await controller.enable(createMcpServerEnableInput(
      diagnosed.server.id,
      diagnosed.server.revision,
    ));
    if (!enabled) throw new Error('Expected enable result');
    expect(await controller.listTools(createMcpServerListToolsInput(
      enabled.server.id,
      enabled.server.revision,
    ))).toMatchObject({ total: 0 });
    const restarted = await controller.restart(createMcpServerRestartInput(
      enabled.server.id,
      enabled.server.revision,
    ));
    if (!restarted) throw new Error('Expected restart result');
    const disabled = await controller.disable(createMcpServerDisableInput(
      restarted.server.id,
      restarted.server.revision,
    ));
    if (!disabled) throw new Error('Expected disable result');
    const deleted = await controller.delete(createMcpServerDeleteInput(
      disabled.server.id,
      created.catalogRevision,
      disabled.server.revision,
    ));
    expect(deleted).toMatchObject({ catalogRevision: created.catalogRevision + 1 });

    created.server.name = 'Changed detached controller result';
    expect(store.read().servers.some((server) => server.name === 'Changed detached controller result')).toBe(false);
  });

  it('rejects malformed snapshots and non-corresponding operation results as IPC errors', async () => {
    const malformedLoad = new McpServerController(adapter({
      load: vi.fn().mockResolvedValue({ ...fixtureSnapshot(), capabilities: { adapter: 'wrong' } }),
    }));
    await expect(malformedLoad.load()).rejects.toMatchObject({ code: 'IPC_ERROR' });

    const inputDraft = draft();
    const wrongCreate: McpServerCreateResult = {
      action: 'create',
      catalogRevision: 9,
      server: createdServer(inputDraft),
    };
    const malformedCreate = new McpServerController(adapter({
      create: vi.fn().mockResolvedValue(wrongCreate),
    }));
    await expect(malformedCreate.create(createMcpServerCreateInput(inputDraft, 1)))
      .rejects.toMatchObject({ code: 'IPC_ERROR' });

    const wrongTools: McpServerToolsResult = {
      action: 'list-tools',
      serverId: 'knowledge-stream',
      serverRevision: 99,
      toolsRevision: 1,
      tools: [],
      total: 0,
      hasMore: false,
      nextCursor: null,
    };
    const malformedTools = new McpServerController(adapter({
      listTools: vi.fn().mockResolvedValue(wrongTools),
    }));
    await expect(malformedTools.listTools(createMcpServerListToolsInput('knowledge-stream', 3)))
      .rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('drops stale load success and failure', async () => {
    const first = deferred<McpServerSnapshot>();
    const second = deferred<McpServerSnapshot>();
    const controller = new McpServerController(adapter({
      load: vi.fn()
        .mockImplementationOnce(() => first.promise)
        .mockImplementationOnce(() => second.promise),
    }));
    const stale = controller.load();
    const current = controller.load();
    first.resolve(fixtureSnapshot());
    await expect(stale).resolves.toBeNull();
    second.resolve(fixtureSnapshot());
    await expect(current).resolves.toEqual(fixtureSnapshot());

    const failure = deferred<McpServerSnapshot>();
    const failing = new McpServerController(adapter({ load: vi.fn(() => failure.promise) }));
    const staleFailure = failing.load();
    failing.cancelLoad();
    failure.reject(new Error('late load failure'));
    await expect(staleFailure).resolves.toBeNull();
  });

  it('keeps different Server epochs independent while replacing same-target work', async () => {
    const firstLocal = deferred<McpServerTestResult>();
    const secondLocal = deferred<McpServerTestResult>();
    const legacy = deferred<McpServerDiagnoseResult>();
    const controller = new McpServerController(adapter({
      testConnection: vi.fn()
        .mockImplementationOnce(() => firstLocal.promise)
        .mockImplementationOnce(() => secondLocal.promise),
      diagnose: vi.fn(() => legacy.promise),
    }));
    const staleLocal = controller.testConnection(createMcpServerTestInput('local-fixture', 1));
    const currentLocal = controller.testConnection(createMcpServerTestInput('local-fixture', 1));
    const currentLegacy = controller.diagnose(createMcpServerDiagnoseInput('legacy-events', 2));
    firstLocal.resolve({ action: 'test-connection', server: testedServer() });
    await expect(staleLocal).resolves.toBeNull();
    legacy.resolve({ action: 'run-diagnostics', server: diagnosedServer() });
    await expect(currentLegacy).resolves.toMatchObject({ server: { id: 'legacy-events', revision: 3 } });
    secondLocal.resolve({ action: 'test-connection', server: testedServer() });
    await expect(currentLocal).resolves.toMatchObject({ server: { id: 'local-fixture', revision: 2 } });
  });

  it('invalidates loads that started before or during a canonical mutation', async () => {
    const olderLoad = deferred<McpServerSnapshot>();
    const enable = deferred<McpServerEnableResult>();
    const first = new McpServerController(adapter({
      load: vi.fn(() => olderLoad.promise),
      enable: vi.fn(() => enable.promise),
    }));
    const staleBefore = first.load();
    const mutation = first.enable(createMcpServerEnableInput('local-fixture', 1));
    olderLoad.resolve(fixtureSnapshot());
    await expect(staleBefore).resolves.toBeNull();
    enable.resolve(enabledResult());
    await expect(mutation).resolves.toEqual(enabledResult());

    const secondEnable = deferred<McpServerEnableResult>();
    const laterLoad = deferred<McpServerSnapshot>();
    const second = new McpServerController(adapter({
      enable: vi.fn(() => secondEnable.promise),
      load: vi.fn(() => laterLoad.promise),
    }));
    const currentMutation = second.enable(createMcpServerEnableInput('local-fixture', 1));
    const staleDuring = second.load();
    secondEnable.resolve(enabledResult());
    await expect(currentMutation).resolves.toEqual(enabledResult());
    laterLoad.resolve(fixtureSnapshot());
    await expect(staleDuring).resolves.toBeNull();
  });

  it('clones authored input before calling the service and suppresses cancelled results', async () => {
    const pending = deferred<McpServerUpdateResult>();
    const update = vi.fn((_input: McpServerUpdateInput) => pending.promise);
    const controller = new McpServerController(adapter({ update }));
    const input = createMcpServerUpdateInput('local-fixture', 1, {
      name: 'Original Controller Draft',
      description: null,
      sourceEntryId: null,
      transport: {
        kind: 'stdio',
        command: 'original-controller-command',
        arguments: [],
        workingDirectory: null,
        environment: [{ name: 'NONA_PROFILE', action: 'keep' }],
      },
    });
    const result = controller.update(input);
    const passedInput = update.mock.calls[0][0];
    expect(passedInput).not.toBe(input);
    input.draft.name = 'Mutated Controller Draft';
    controller.cancelServer('local-fixture');
    const fixtureServer = fixtureSnapshot().servers[0];
    if (fixtureServer.transport.kind !== 'stdio') throw new Error('Expected stdio fixture Server');
    pending.resolve({
      action: 'update',
      server: {
        ...cloneMcpServer(fixtureServer),
        revision: 2,
        name: 'Original Controller Draft',
        description: null,
        sourceEntryId: null,
        transport: {
          kind: 'stdio',
          command: 'original-controller-command',
          arguments: [],
          workingDirectory: null,
          environment: [{
            name: 'NONA_PROFILE',
            status: 'configured',
            updatedAt: fixtureServer.transport.environment[0].updatedAt,
          }],
        },
        lifecycleStatus: 'disabled',
        healthStatus: 'untested',
        updatedAt: NOW,
        lastTest: null,
        lastDiagnostics: null,
      },
    });
    await expect(result).resolves.toBeNull();
  });

  it('invalidates catalog work independently from unrelated Server operations and cancelAll drops all', async () => {
    const createOne = deferred<McpServerCreateResult>();
    const createTwo = deferred<McpServerCreateResult>();
    const tools = deferred<McpServerToolsResult>();
    const inputDraft = draft();
    const createResult: McpServerCreateResult = {
      action: 'create',
      catalogRevision: 2,
      server: createdServer(inputDraft),
    };
    const toolsResult: McpServerToolsResult = {
      action: 'list-tools',
      serverId: 'knowledge-stream',
      serverRevision: 3,
      toolsRevision: 1,
      tools: [],
      total: 0,
      hasMore: false,
      nextCursor: null,
    };
    const controller = new McpServerController(adapter({
      create: vi.fn()
        .mockImplementationOnce(() => createOne.promise)
        .mockImplementationOnce(() => createTwo.promise),
      listTools: vi.fn(() => tools.promise),
    }));
    const staleCreate = controller.create(createMcpServerCreateInput(inputDraft, 1));
    const currentCreate = controller.create(createMcpServerCreateInput(inputDraft, 1));
    const unrelatedTools = controller.listTools(createMcpServerListToolsInput('knowledge-stream', 3));
    createOne.resolve(createResult);
    await expect(staleCreate).resolves.toBeNull();
    tools.resolve(toolsResult);
    await expect(unrelatedTools).resolves.toEqual(toolsResult);
    controller.cancelAll();
    createTwo.resolve(createResult);
    await expect(currentCreate).resolves.toBeNull();
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}
