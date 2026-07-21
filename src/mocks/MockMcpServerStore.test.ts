import { describe, expect, it } from 'vitest';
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
  type McpServerDraft,
} from '../domain/mcpServer';
import { cloneMcpHubCatalogState, type McpHubCatalogState } from '../domain/mcpHub';
import { AppError, type AppErrorCode } from '../shared/types';
import { createEmptyMcpServerFixture } from './fixtures/mcpServerFixtures';
import { createMcpHubFixture } from './fixtures/mcpHubFixtures';
import { MockMcpServerStore } from './MockMcpServerStore';

const NOW = '2026-07-18T00:00:00.000Z';

interface HubHarness {
  get(): McpHubCatalogState;
  set(state: McpHubCatalogState): void;
  reader(): McpHubCatalogState;
}

function hubHarness(): HubHarness {
  let state = createMcpHubFixture();
  return {
    get: () => cloneMcpHubCatalogState(state),
    set: (next) => { state = cloneMcpHubCatalogState(next); },
    reader: () => cloneMcpHubCatalogState(state),
  };
}

function installedSourceId(store: MockMcpServerStore): string {
  const source = store.read().installedSources[0];
  if (!source) throw new Error('Expected installed source fixture');
  return source.id;
}

function createDraft(sourceEntryId: string | null = null): McpServerDraft {
  return {
    name: 'Created Fixture Server',
    description: 'Created through the deterministic Mock store.',
    sourceEntryId,
    transport: {
      kind: 'stdio',
      command: 'created-mcp',
      arguments: ['serve'],
      workingDirectory: '/mock/workspace',
      environment: [{ name: 'NONA_MODE', action: 'set', value: 'x'.repeat(20) }],
    },
  };
}

function localUpdateDraft(store: MockMcpServerStore): McpServerDraft {
  return {
    name: 'Updated Local Fixture',
    description: 'Updated while disabled.',
    sourceEntryId: installedSourceId(store),
    transport: {
      kind: 'stdio',
      command: 'nona-mcp-fixture',
      arguments: ['serve', '--profile', 'updated'],
      workingDirectory: '/mock/workspace',
      environment: [
        { name: 'NONA_PROFILE', action: 'keep' },
        { name: 'NONA_REGION', action: 'set', value: 'y'.repeat(16) },
      ],
    },
  };
}

function expectAppError(operation: () => unknown, code: AppErrorCode): AppError {
  try {
    operation();
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
    return error as AppError;
  }
  throw new Error('Expected AppError');
}

function setInstalledSourceStatus(
  harness: HubHarness,
  installationStatus: 'available' | 'installing' | 'installed',
  installedAt: string | null,
): void {
  const state = harness.get();
  const entry = state.entries.find((candidate) => candidate.installationStatus === 'installed')
    ?? state.entries.find((candidate) => candidate.id === 'schema-lens');
  if (!entry) throw new Error('Expected Hub source fixture');
  entry.installationStatus = installationStatus;
  entry.installedAt = installedAt;
  harness.set(state);
}

describe('MockMcpServerStore', () => {
  it('reads current installed Hub sources and returns detached application-scoped state', () => {
    const hub = hubHarness();
    const firstStore = new MockMcpServerStore(() => hub.reader());
    const secondStore = new MockMcpServerStore(() => hub.reader());
    const first = firstStore.read();
    const second = firstStore.read();
    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.servers[0]).not.toBe(second.servers[0]);
    first.servers[0].name = 'Changed detached snapshot';
    expect(firstStore.read().servers[0].name).toBe('Local Fixture Server');
    expect(secondStore.read().servers[0].name).toBe('Local Fixture Server');

    const nextHubState = hub.get();
    const available = nextHubState.entries.find((entry) => entry.installationStatus === 'available');
    if (!available) throw new Error('Expected available Hub entry');
    available.installationStatus = 'installed';
    available.installedAt = NOW;
    hub.set(nextHubState);
    expect(firstStore.read().installedSources).toHaveLength(2);
  });

  it('creates a disabled Server, advances only catalog revision, and redacts authored values', () => {
    const store = new MockMcpServerStore();
    const initial = store.read();
    const authoredValue = 'x'.repeat(20);
    const input = createMcpServerCreateInput(createDraft(installedSourceId(store)), initial.catalogRevision);
    const transaction = store.beginCreate(input, 'create-op-1');
    expect(store.hasActiveMembershipOperation()).toBe(true);
    expect(store.read().servers).toHaveLength(initial.servers.length);
    expect(JSON.stringify(transaction.input)).toContain(authoredValue);

    const result = store.completeCreate(transaction, 'created-server', NOW);
    expect(result.catalogRevision).toBe(initial.catalogRevision + 1);
    expect(result.server).toMatchObject({
      id: 'created-server',
      revision: 1,
      lifecycleStatus: 'disabled',
      healthStatus: 'untested',
      sourceEntryId: installedSourceId(store),
    });
    expect(result.server.transport.kind).toBe('stdio');
    expect(JSON.stringify(result)).not.toContain(authoredValue);
    expect(JSON.stringify(result)).not.toContain('"value"');
    expect(store.read().servers.slice(0, initial.servers.length)).toEqual(initial.servers);
    expect(store.hasActiveMembershipOperation()).toBe(false);
  });

  it('rejects duplicate names, missing sources, stale catalog revisions, and changed source captures atomically', () => {
    const hub = hubHarness();
    const store = new MockMcpServerStore(() => hub.reader());
    const snapshot = store.read();
    expectAppError(() => store.beginCreate(createMcpServerCreateInput({
      ...createDraft(null),
      name: 'local fixture server',
    }, snapshot.catalogRevision), 'create-duplicate'), 'VALIDATION_ERROR');
    expectAppError(() => store.beginCreate(createMcpServerCreateInput(
      createDraft('missing-source'),
      snapshot.catalogRevision,
    ), 'create-missing-source'), 'VALIDATION_ERROR');
    expectAppError(() => store.beginCreate(createMcpServerCreateInput(
      createDraft(null),
      snapshot.catalogRevision + 1,
    ), 'create-stale'), 'VALIDATION_ERROR');

    const transaction = store.beginCreate(createMcpServerCreateInput(
      createDraft(installedSourceId(store)),
      snapshot.catalogRevision,
    ), 'create-source-race');
    setInstalledSourceStatus(hub, 'installing', null);
    expectAppError(() => store.completeCreate(transaction, 'source-race-server', NOW), 'VALIDATION_ERROR');
    store.rollback(transaction);
    hub.set(createMcpHubFixture());
    expect(store.read().servers).toHaveLength(snapshot.servers.length);
    expect(store.hasActiveMembershipOperation()).toBe(false);
  });

  it('updates only a disabled target revision, applies keep/set metadata, and clears stale health data', () => {
    const store = new MockMcpServerStore();
    const tested = store.completeTest(
      store.beginTest(createMcpServerTestInput('local-fixture', 1), 'test-before-update'),
      'connection-updated-1',
      NOW,
    );
    const diagnosed = store.completeDiagnostics(
      store.beginDiagnostics(
        createMcpServerDiagnoseInput('local-fixture', tested.server.revision),
        'diagnose-before-update',
      ),
      'diagnostic-updated-1',
      NOW,
    );
    const before = store.read();
    const transaction = store.beginUpdate(createMcpServerUpdateInput(
      'local-fixture',
      diagnosed.server.revision,
      localUpdateDraft(store),
    ), 'update-op-1');
    const result = store.completeUpdate(transaction, NOW);
    expect(result.server.revision).toBe(diagnosed.server.revision + 1);
    expect(result.server.healthStatus).toBe('untested');
    expect(result.server.lastTest).toBeNull();
    expect(result.server.lastDiagnostics).toBeNull();
    expect(result.server.transport).toMatchObject({
      kind: 'stdio',
      environment: [
        { name: 'NONA_PROFILE', status: 'configured' },
        { name: 'NONA_REGION', status: 'configured' },
      ],
    });
    const after = store.read();
    expect(after.catalogRevision).toBe(before.catalogRevision);
    expect(after.servers.find((server) => server.id === 'knowledge-stream')).toEqual(
      before.servers.find((server) => server.id === 'knowledge-stream'),
    );
    expectAppError(() => store.beginUpdate(createMcpServerUpdateInput(
      'knowledge-stream',
      3,
      { ...localUpdateDraft(store), name: 'Cannot Update Running' },
    ), 'update-running'), 'VALIDATION_ERROR');
  });

  it('rejects an update when its installed source changes during the delay', () => {
    const hub = hubHarness();
    const store = new MockMcpServerStore(() => hub.reader());
    const transaction = store.beginUpdate(createMcpServerUpdateInput(
      'local-fixture',
      1,
      localUpdateDraft(store),
    ), 'update-source-race');
    const hubState = hub.get();
    const installed = hubState.entries.find((entry) => entry.installationStatus === 'installed');
    if (!installed) throw new Error('Expected installed source');
    installed.name = 'Changed Source Name';
    hub.set(hubState);
    expectAppError(() => store.completeUpdate(transaction, NOW), 'VALIDATION_ERROR');
    store.rollback(transaction);
    expect(store.read().servers.find((server) => server.id === 'local-fixture')?.revision).toBe(1);
  });

  it('allows operations on different Servers concurrently while rejecting a second target operation', () => {
    const store = new MockMcpServerStore();
    const localTest = store.beginTest(createMcpServerTestInput('local-fixture', 1), 'parallel-local-test');
    const legacyDiagnostics = store.beginDiagnostics(
      createMcpServerDiagnoseInput('legacy-events', 2),
      'parallel-legacy-diagnostics',
    );
    expect(store.hasActiveTargetOperation('local-fixture')).toBe(true);
    expect(store.hasActiveTargetOperation('legacy-events')).toBe(true);
    expectAppError(() => store.beginDiagnostics(
      createMcpServerDiagnoseInput('local-fixture', 1),
      'duplicate-local-op',
    ), 'VALIDATION_ERROR');

    const tested = store.completeTest(localTest, 'connection-parallel-1', NOW);
    const diagnosed = store.completeDiagnostics(legacyDiagnostics, 'diagnostic-parallel-1', NOW);
    expect(tested.server.revision).toBe(2);
    expect(diagnosed.server.revision).toBe(3);
    expect(store.read().catalogRevision).toBe(1);
  });

  it('serializes membership operations without blocking an unrelated target operation', () => {
    const store = new MockMcpServerStore();
    const create = store.beginCreate(createMcpServerCreateInput(createDraft(null), 1), 'membership-create-1');
    expectAppError(() => store.beginCreate(
      createMcpServerCreateInput({ ...createDraft(null), name: 'Second Created Server' }, 1),
      'membership-create-2',
    ), 'VALIDATION_ERROR');
    const unrelated = store.beginDiagnostics(
      createMcpServerDiagnoseInput('legacy-events', 2),
      'membership-unrelated-diagnostics',
    );
    store.rollback(unrelated);
    store.rollback(create);
    expect(store.hasActiveMembershipOperation()).toBe(false);
  });

  it('makes delete share both the membership lock and target lock', () => {
    const store = new MockMcpServerStore();
    const test = store.beginTest(createMcpServerTestInput('local-fixture', 1), 'delete-race-test');
    expectAppError(() => store.beginDelete(
      createMcpServerDeleteInput('local-fixture', 1, 1),
      'delete-after-test',
    ), 'VALIDATION_ERROR');
    store.rollback(test);

    const deletion = store.beginDelete(
      createMcpServerDeleteInput('local-fixture', 1, 1),
      'delete-op-1',
    );
    expect(store.hasActiveMembershipOperation()).toBe(true);
    expect(store.hasActiveTargetOperation('local-fixture')).toBe(true);
    expectAppError(() => store.beginTest(
      createMcpServerTestInput('local-fixture', 1),
      'test-after-delete',
    ), 'VALIDATION_ERROR');
    const result = store.completeDelete(deletion);
    expect(result).toMatchObject({
      action: 'delete',
      catalogRevision: 2,
      serverId: 'local-fixture',
      serverRevision: 1,
    });
    expect(store.read().servers.some((server) => server.id === 'local-fixture')).toBe(false);
  });

  it('exposes lifecycle transients without revision changes and advances exactly once on success', () => {
    const store = new MockMcpServerStore();
    const enabling = store.beginLifecycle(
      createMcpServerEnableInput('local-fixture', 1),
      'lifecycle-enable-1',
    );
    expect(store.read().servers.find((server) => server.id === 'local-fixture')).toMatchObject({
      revision: 1,
      lifecycleStatus: 'enabling',
    });
    const enabled = store.completeLifecycle(enabling, NOW);
    expect(enabled).toMatchObject({
      action: 'enable',
      server: { revision: 2, lifecycleStatus: 'running', lastStartedAt: NOW },
    });

    const restarting = store.beginLifecycle(
      createMcpServerRestartInput('local-fixture', 2),
      'lifecycle-restart-1',
    );
    expect(store.read().servers.find((server) => server.id === 'local-fixture')).toMatchObject({
      revision: 2,
      lifecycleStatus: 'restarting',
    });
    store.rollback(restarting);
    expect(store.read().servers.find((server) => server.id === 'local-fixture')).toMatchObject({
      revision: 2,
      lifecycleStatus: 'running',
    });

    const disabling = store.beginLifecycle(
      createMcpServerDisableInput('local-fixture', 2),
      'lifecycle-disable-1',
    );
    const disabled = store.completeLifecycle(disabling, NOW);
    expect(disabled).toMatchObject({ action: 'disable', server: { revision: 3, lifecycleStatus: 'disabled' } });
  });

  it('can begin and roll back disable from an error state without requiring a prior start', () => {
    const store = new MockMcpServerStore();
    const transaction = store.beginLifecycle(
      createMcpServerDisableInput('legacy-events', 2),
      'disable-error-state',
    );
    expect(store.read().servers.find((server) => server.id === 'legacy-events')).toMatchObject({
      revision: 2,
      lifecycleStatus: 'disabling',
      lastStartedAt: null,
    });
    store.rollback(transaction);
    expect(store.read().servers.find((server) => server.id === 'legacy-events')).toMatchObject({
      revision: 2,
      lifecycleStatus: 'error',
    });
  });

  it('stores healthy or unhealthy connection outcomes as data and retains diagnostics independently', () => {
    const store = new MockMcpServerStore();
    const tested = store.completeTest(
      store.beginTest(createMcpServerTestInput('local-fixture', 1), 'connection-local'),
      'connection-runtime-1',
      NOW,
    );
    expect(tested.server).toMatchObject({
      revision: 2,
      healthStatus: 'healthy',
      lastTest: { id: 'connection-runtime-1', outcome: 'healthy', testedAt: NOW },
    });
    const diagnosed = store.completeDiagnostics(
      store.beginDiagnostics(
        createMcpServerDiagnoseInput('local-fixture', tested.server.revision),
        'diagnostics-local',
      ),
      'diagnostic-runtime-1',
      NOW,
    );
    expect(diagnosed.server.revision).toBe(3);
    expect(diagnosed.server.lastTest).toEqual(tested.server.lastTest);
    expect(diagnosed.server.lastDiagnostics).toMatchObject({ id: 'diagnostic-runtime-1', generatedAt: NOW });

    const unhealthy = store.completeTest(
      store.beginTest(createMcpServerTestInput('legacy-events', 2), 'connection-legacy'),
      'connection-runtime-2',
      NOW,
    );
    expect(unhealthy.server.healthStatus).toBe('unhealthy');
    expect(unhealthy.server.lastTest?.outcome).toBe('unhealthy');
  });

  it('returns bounded complete tools without mutating canonical state or unrelated Chat data', () => {
    const store = new MockMcpServerStore();
    const before = store.read();
    const transaction = store.beginListTools(
      createMcpServerListToolsInput('knowledge-stream', 3),
      'tools-list-1',
    );
    const result = store.completeListTools(transaction);
    expect(result).toMatchObject({
      serverId: 'knowledge-stream',
      serverRevision: 3,
      toolsRevision: 2,
      total: 2,
      hasMore: false,
      nextCursor: null,
    });
    expect(store.read()).toEqual(before);
    result.tools[0].name = 'changed.detached';
    const second = store.completeListTools(store.beginListTools(
      createMcpServerListToolsInput('knowledge-stream', 3),
      'tools-list-2',
    ));
    expect(second.tools[0].name).toBe('repository.inspect');
    expectAppError(() => store.beginListTools(
      createMcpServerListToolsInput('local-fixture', 1),
      'tools-disabled',
    ), 'VALIDATION_ERROR');
  });

  it('allows unrelated work during tools discovery but rejects reset-stale completion', () => {
    const store = new MockMcpServerStore();
    const tools = store.beginListTools(
      createMcpServerListToolsInput('knowledge-stream', 3),
      'tools-parallel',
    );
    const tested = store.completeTest(
      store.beginTest(createMcpServerTestInput('local-fixture', 1), 'tools-unrelated-test'),
      'tools-unrelated-receipt',
      NOW,
    );
    expect(tested.server.revision).toBe(2);
    expect(store.completeListTools(tools).total).toBe(2);

    const stale = store.beginListTools(
      createMcpServerListToolsInput('knowledge-stream', 3),
      'tools-reset-stale',
    );
    store.reset();
    expectAppError(() => store.completeListTools(stale), 'VALIDATION_ERROR');
    expect(store.read().servers.find((server) => server.id === 'knowledge-stream')?.revision).toBe(3);
  });

  it('invalidates delayed lifecycle work on reset and preserves the replacement fixture', () => {
    const store = new MockMcpServerStore();
    const transaction = store.beginLifecycle(
      createMcpServerEnableInput('local-fixture', 1),
      'reset-lifecycle',
    );
    expect(store.read().servers[0].lifecycleStatus).toBe('enabling');
    store.reset();
    expect(store.read().servers[0].lifecycleStatus).toBe('disabled');
    expectAppError(() => store.completeLifecycle(transaction, NOW), 'VALIDATION_ERROR');
    store.rollback(transaction);
    expect(store.read().servers[0]).toMatchObject({ revision: 1, lifecycleStatus: 'disabled' });
  });

  it('supports create, test, diagnostics, enable, and empty tools from an explicit empty fixture', () => {
    const store = new MockMcpServerStore(createMcpHubFixture, createEmptyMcpServerFixture);
    expect(store.read().servers).toEqual([]);
    const created = store.completeCreate(
      store.beginCreate(createMcpServerCreateInput(createDraft(null), 1), 'empty-create'),
      'empty-created-server',
      NOW,
    );
    const tested = store.completeTest(
      store.beginTest(createMcpServerTestInput(created.server.id, created.server.revision), 'empty-test'),
      'empty-test-receipt',
      NOW,
    );
    const diagnosed = store.completeDiagnostics(
      store.beginDiagnostics(
        createMcpServerDiagnoseInput(tested.server.id, tested.server.revision),
        'empty-diagnostics',
      ),
      'empty-diagnostic-report',
      NOW,
    );
    const enabled = store.completeLifecycle(
      store.beginLifecycle(
        createMcpServerEnableInput(diagnosed.server.id, diagnosed.server.revision),
        'empty-enable',
      ),
      NOW,
    );
    const tools = store.completeListTools(store.beginListTools(
      createMcpServerListToolsInput(enabled.server.id, enabled.server.revision),
      'empty-tools',
    ));
    expect(tools.tools).toEqual([]);
    expect(tools.total).toBe(0);
  });

  it('rejects invalid shapes and stale target revisions without changing canonical state', () => {
    const store = new MockMcpServerStore();
    const before = store.read();
    expectAppError(() => store.beginTest({
      action: 'test-connection',
      serverId: 'bad id',
      expectedServerRevision: 1,
    }, 'invalid-shape'), 'VALIDATION_ERROR');
    expectAppError(() => store.beginTest(
      createMcpServerTestInput('local-fixture', 99),
      'stale-target',
    ), 'VALIDATION_ERROR');
    expect(store.read()).toEqual(before);
  });
});
