import { describe, expect, it, vi } from 'vitest';
import type { AgentCatalogService } from '../../contracts/AgentCatalogService';
import type { DelegationService } from '../../contracts/DelegationService';
import type {
  AgentSettingsSnapshot,
  DelegationReceipt,
  DelegationRequestInput,
} from '../../domain/agentSettings';
import { createAgentSettingsFixture } from '../../mocks/fixtures/agentSettingsFixtures';
import { createProviderModelSettingsFixture } from '../../mocks/fixtures/providerModelSettingsFixtures';
import { projectAgentSettingsSnapshot } from '../../domain/agentSettings';
import { AgentSettingsController } from './AgentSettingsController';

function createSnapshot(): AgentSettingsSnapshot {
  return projectAgentSettingsSnapshot(
    createAgentSettingsFixture(),
    createProviderModelSettingsFixture(),
  );
}

function createReceipt(input: DelegationRequestInput): DelegationReceipt {
  const snapshot = createSnapshot();
  const route = snapshot.routes.find((candidate) => candidate.id === input.routeId);
  if (!route) throw new Error('Route fixture missing');
  const source = snapshot.templates.find((template) => template.id === route.sourceAgentId);
  const target = snapshot.templates.find((template) => template.id === route.targetAgentId);
  const model = snapshot.availableModels.find((candidate) => candidate.id === target?.effectiveModelId);
  if (!source || !target || !model) throw new Error('Delegation fixture missing');
  return {
    id: 'delegation-receipt-1',
    createdAt: '2026-07-18T00:00:00.000Z',
    outcome: 'simulated',
    executionOccurred: false,
    agentRevision: input.expectedRevision,
    modelCatalogRevision: input.expectedModelCatalogRevision,
    route: { ...route },
    source: {
      id: source.id,
      kind: source.kind,
      displayName: source.displayName,
      role: source.role,
    },
    target: {
      id: target.id,
      kind: target.kind,
      displayName: target.displayName,
      role: target.role,
    },
    effectiveTargetModel: { ...model },
    taskSummary: input.taskSummary,
  };
}

describe('AgentSettingsController', () => {
  it('validates and detaches current snapshots and receipts', async () => {
    const snapshot = createSnapshot();
    const input: DelegationRequestInput = {
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-research',
      taskSummary: 'Inspect current behavior.',
    };
    const catalog: AgentCatalogService = {
      loadCatalog: vi.fn().mockResolvedValue(snapshot),
      mutateCatalog: vi.fn().mockResolvedValue({ ...snapshot, revision: 2 }),
    };
    const delegation: DelegationService = {
      testDelegation: vi.fn().mockResolvedValue(createReceipt(input)),
    };
    const controller = new AgentSettingsController(catalog, delegation);

    const loaded = await controller.refresh();
    if (!loaded) throw new Error('Expected snapshot');
    loaded.templates[0].displayName = 'Changed';
    expect(snapshot.templates[0].displayName).toBe('Nona Orchestrator');
    const receipt = await controller.testDelegation(input);
    if (!receipt) throw new Error('Expected receipt');
    receipt.target.displayName = 'Changed';
    expect((await delegation.testDelegation(input)).target.displayName).toBe('Research Specialist');
  });

  it('rejects malformed current service output and mismatched receipts', async () => {
    const snapshot = createSnapshot();
    const input: DelegationRequestInput = {
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-research',
      taskSummary: 'Inspect current behavior.',
    };
    const catalog: AgentCatalogService = {
      loadCatalog: vi.fn().mockResolvedValue({ ...snapshot, templates: [] }),
      mutateCatalog: vi.fn().mockResolvedValue({ ...snapshot, revision: 4 }),
    };
    const delegation: DelegationService = {
      testDelegation: vi.fn().mockResolvedValue({ ...createReceipt(input), taskSummary: 'Changed' }),
    };
    const controller = new AgentSettingsController(catalog, delegation);

    await expect(controller.refresh()).rejects.toMatchObject({ code: 'IPC_ERROR' });
    await expect(controller.mutate({
      action: 'remove-route',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-review',
    })).rejects.toMatchObject({ code: 'IPC_ERROR' });
    await expect(controller.testDelegation(input)).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('keeps read, mutation, and delegation replacement epochs independent', async () => {
    const snapshot = createSnapshot();
    const firstRead = deferred<AgentSettingsSnapshot>();
    const secondRead = deferred<AgentSettingsSnapshot>();
    const firstDelegation = deferred<DelegationReceipt>();
    const secondDelegation = deferred<DelegationReceipt>();
    const input: DelegationRequestInput = {
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-research',
      taskSummary: 'Inspect current behavior.',
    };
    const catalog: AgentCatalogService = {
      loadCatalog: vi.fn()
        .mockImplementationOnce(() => firstRead.promise)
        .mockImplementationOnce(() => secondRead.promise),
      mutateCatalog: vi.fn().mockResolvedValue({ ...snapshot, revision: 2 }),
    };
    const delegation: DelegationService = {
      testDelegation: vi.fn()
        .mockImplementationOnce(() => firstDelegation.promise)
        .mockImplementationOnce(() => secondDelegation.promise),
    };
    const controller = new AgentSettingsController(catalog, delegation);

    const staleRead = controller.refresh();
    const currentRead = controller.refresh();
    const staleDelegation = controller.testDelegation(input);
    const currentDelegation = controller.testDelegation(input);
    firstRead.resolve(snapshot);
    firstDelegation.resolve(createReceipt(input));
    secondRead.resolve(snapshot);
    secondDelegation.resolve(createReceipt(input));

    await expect(staleRead).resolves.toBeNull();
    await expect(staleDelegation).resolves.toBeNull();
    await expect(currentRead).resolves.toMatchObject({ revision: 1 });
    await expect(currentDelegation).resolves.toMatchObject({ outcome: 'simulated' });
  });

  it('drops stale success and failure after mutation or cancellation', async () => {
    const snapshot = createSnapshot();
    const delegationResult = deferred<DelegationReceipt>();
    const readResult = deferred<AgentSettingsSnapshot>();
    const input: DelegationRequestInput = {
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-research',
      taskSummary: 'Inspect current behavior.',
    };
    const catalog: AgentCatalogService = {
      loadCatalog: vi.fn().mockImplementation(() => readResult.promise),
      mutateCatalog: vi.fn().mockResolvedValue({ ...snapshot, revision: 2 }),
    };
    const delegation: DelegationService = {
      testDelegation: vi.fn().mockImplementation(() => delegationResult.promise),
    };
    const controller = new AgentSettingsController(catalog, delegation);

    const staleDelegation = controller.testDelegation(input);
    await controller.mutate({
      action: 'remove-route',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-review',
    });
    delegationResult.reject(new Error('late delegation failure'));
    await expect(staleDelegation).resolves.toBeNull();

    const staleRead = controller.refresh();
    controller.cancelAll();
    readResult.reject(new Error('late read failure'));
    await expect(staleRead).resolves.toBeNull();
  });

  it('rejects invalid input before calling a service', async () => {
    const snapshot = createSnapshot();
    const catalog: AgentCatalogService = {
      loadCatalog: vi.fn().mockResolvedValue(snapshot),
      mutateCatalog: vi.fn().mockResolvedValue(snapshot),
    };
    const delegation: DelegationService = {
      testDelegation: vi.fn().mockResolvedValue({}),
    };
    const controller = new AgentSettingsController(catalog, delegation);

    await expect(controller.testDelegation({
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      routeId: 'route-research',
      taskSummary: ' untrimmed',
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(delegation.testDelegation).not.toHaveBeenCalled();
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
