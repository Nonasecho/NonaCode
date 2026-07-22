import { describe, expect, it, vi } from 'vitest';
import type { StageWorkflowService } from '../../contracts/StageWorkflowService';
import type { StageWorkflowSnapshot } from '../../domain/stageWorkflow';
import { projectStageWorkflowSnapshot } from '../../domain/stageWorkflow';
import { createProviderModelSettingsFixture } from '../../mocks/fixtures/providerModelSettingsFixtures';
import { createSkillLibraryFixture } from '../../mocks/fixtures/skillLibraryFixtures';
import { createStageWorkflowFixture } from '../../mocks/fixtures/stageWorkflowFixtures';
import { StageWorkflowController } from './StageWorkflowController';

function createSnapshot(workspacePath = '/workspace'): StageWorkflowSnapshot {
  return projectStageWorkflowSnapshot(
    workspacePath,
    createStageWorkflowFixture(),
    createProviderModelSettingsFixture(),
    createSkillLibraryFixture().snapshot,
  );
}

function createService(snapshot = createSnapshot()): StageWorkflowService {
  return {
    loadWorkflow: vi.fn().mockResolvedValue(snapshot),
    mutateWorkflow: vi.fn().mockResolvedValue({ ...snapshot, revision: 2 }),
    restoreDefaults: vi.fn().mockResolvedValue({ ...snapshot, revision: 2 }),
  };
}

const removeAuditInput = {
  action: 'remove-stage',
  workspacePath: '/workspace',
  expectedRevision: 1,
  expectedModelCatalogRevision: 1,
  expectedSkillCatalogRevision: 1,
  stageId: 'audit',
} as const;

describe('StageWorkflowController', () => {
  it('owns an active workspace and validates detached current snapshots', async () => {
    const snapshot = createSnapshot();
    const service = createService(snapshot);
    const controller = new StageWorkflowController(service);
    await expect(controller.refresh()).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    controller.setActiveWorkspace(' /workspace ');
    const loaded = await controller.refresh();
    if (!loaded) throw new Error('Expected current snapshot');
    loaded.stages[0].label = 'Changed';
    loaded.availableModels[0].label = 'Changed';
    expect(snapshot.stages[0].label).toBe('Design');
    expect(snapshot.availableModels[0].label).toBe('Claude Sonnet');
    expect(service.loadWorkflow).toHaveBeenCalledWith({ workspacePath: '/workspace' });
  });

  it('rejects malformed or mismatched current service output', async () => {
    const snapshot = createSnapshot();
    const service: StageWorkflowService = {
      loadWorkflow: vi.fn().mockResolvedValue({ ...snapshot, stages: [{ ...snapshot.stages[0], id: '' }] }),
      mutateWorkflow: vi.fn().mockResolvedValue({ ...snapshot, revision: 4 }),
      restoreDefaults: vi.fn().mockResolvedValue({ ...snapshot, modelCatalogRevision: 3 }),
    };
    const controller = new StageWorkflowController(service);
    controller.setActiveWorkspace('/workspace');
    await expect(controller.refresh()).rejects.toMatchObject({ code: 'IPC_ERROR' });
    await expect(controller.mutate(removeAuditInput)).rejects.toMatchObject({ code: 'IPC_ERROR' });
    await expect(controller.restoreDefaults({
      workspacePath: '/workspace',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
    })).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('keeps replacement epochs independent while mutation invalidates an older read', async () => {
    const snapshot = createSnapshot();
    const firstRead = deferred<StageWorkflowSnapshot>();
    const secondRead = deferred<StageWorkflowSnapshot>();
    const thirdRead = deferred<StageWorkflowSnapshot>();
    const firstMutation = deferred<StageWorkflowSnapshot>();
    const secondMutation = deferred<StageWorkflowSnapshot>();
    const service: StageWorkflowService = {
      loadWorkflow: vi.fn()
        .mockImplementationOnce(() => firstRead.promise)
        .mockImplementationOnce(() => secondRead.promise)
        .mockImplementationOnce(() => thirdRead.promise),
      mutateWorkflow: vi.fn()
        .mockImplementationOnce(() => firstMutation.promise)
        .mockImplementationOnce(() => secondMutation.promise),
      restoreDefaults: vi.fn(),
    };
    const controller = new StageWorkflowController(service);
    controller.setActiveWorkspace('/workspace');

    const staleRead = controller.refresh();
    const currentRead = controller.refresh();
    firstRead.resolve(snapshot);
    secondRead.resolve(snapshot);
    await expect(staleRead).resolves.toBeNull();
    await expect(currentRead).resolves.toMatchObject({ revision: 1 });

    const readInvalidatedByMutation = controller.refresh();
    const staleMutation = controller.mutate(removeAuditInput);
    const currentMutation = controller.mutate(removeAuditInput);
    firstMutation.resolve({ ...snapshot, revision: 2 });
    secondMutation.resolve({ ...snapshot, revision: 2 });
    thirdRead.resolve(snapshot);
    await expect(staleMutation).resolves.toBeNull();
    await expect(currentMutation).resolves.toMatchObject({ revision: 2 });
    await expect(readInvalidatedByMutation).resolves.toBeNull();
  });

  it('drops stale success and failure after workspace changes or cancellation', async () => {
    const oldRead = deferred<StageWorkflowSnapshot>();
    const oldMutation = deferred<StageWorkflowSnapshot>();
    const service: StageWorkflowService = {
      loadWorkflow: vi.fn().mockImplementation(() => oldRead.promise),
      mutateWorkflow: vi.fn().mockImplementation(() => oldMutation.promise),
      restoreDefaults: vi.fn(),
    };
    const controller = new StageWorkflowController(service);
    controller.setActiveWorkspace('/workspace');
    const staleRead = controller.refresh();
    controller.setActiveWorkspace('/workspace/two');
    oldRead.reject(new Error('late read failure'));
    await expect(staleRead).resolves.toBeNull();

    controller.setActiveWorkspace('/workspace');
    const staleMutation = controller.mutate(removeAuditInput);
    controller.cancelAll();
    oldMutation.resolve({ ...createSnapshot(), revision: 2 });
    await expect(staleMutation).resolves.toBeNull();
  });

  it('rejects wrong-scope input before service calls', async () => {
    const service = createService();
    const controller = new StageWorkflowController(service);
    controller.setActiveWorkspace('/workspace/two');
    await expect(controller.mutate(removeAuditInput)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(service.mutateWorkflow).not.toHaveBeenCalled();
  });

  it('projects generic retry only for content-free mutations and restore', () => {
    const controller = new StageWorkflowController(createService());
    controller.setActiveWorkspace('/workspace');
    expect(controller.retriableMutation(removeAuditInput)).toEqual({
      operation: 'mutation',
      input: removeAuditInput,
    });
    expect(controller.retriableMutation({
      action: 'update-stage',
      workspacePath: '/workspace',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
      stageId: 'design',
      label: 'Authored label',
      description: 'Authored description',
      preferredModelId: 'claude-sonnet',
      skillIds: [],
    })).toBeNull();
    expect(controller.retriableRestore({
      workspacePath: '/workspace',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
    })).toEqual({
      operation: 'restore-defaults',
      input: {
        workspacePath: '/workspace',
        expectedRevision: 1,
        expectedModelCatalogRevision: 1,
        expectedSkillCatalogRevision: 1,
      },
    });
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
