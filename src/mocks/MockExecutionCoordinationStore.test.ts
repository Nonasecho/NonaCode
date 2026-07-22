import { describe, expect, it } from 'vitest';
import type { StageWorkflowMutationInput, StageWorkflowSnapshot } from '../domain/stageWorkflow';
import { MockAgentSettingsStore } from './MockAgentSettingsStore';
import { MockExecutionCoordinationStore } from './MockExecutionCoordinationStore';
import { MockProviderModelStore } from './MockProviderModelStore';
import { MockStageWorkflowStore } from './MockStageWorkflowStore';
import { ScenarioRuntime } from './scenarioRuntime';

function createStores() {
  const runtime = new ScenarioRuntime();
  const providerStore = new MockProviderModelStore(runtime);
  const agentStore = new MockAgentSettingsStore(providerStore);
  const stageStore = new MockStageWorkflowStore(providerStore);
  const store = new MockExecutionCoordinationStore();
  return { runtime, providerStore, agentStore, stageStore, store };
}

type UnrevisionedStageMutation<T = StageWorkflowMutationInput> = T extends StageWorkflowMutationInput
  ? Omit<
      T,
      'workspacePath' | 'expectedRevision' | 'expectedModelCatalogRevision' | 'expectedSkillCatalogRevision'
    >
  : never;

function mutateStage(
  stageStore: MockStageWorkflowStore,
  snapshot: StageWorkflowSnapshot,
  input: UnrevisionedStageMutation,
) {
  return stageStore.mutate({
    ...input,
    workspacePath: snapshot.workspacePath,
    expectedRevision: snapshot.revision,
    expectedModelCatalogRevision: snapshot.modelCatalogRevision,
    expectedSkillCatalogRevision: snapshot.skillCatalogRevision,
  } as StageWorkflowMutationInput);
}

describe('MockExecutionCoordinationStore', () => {
  it('returns detached workspace-isolated fixtures with independent domain revisions', () => {
    const { store, stageStore, agentStore } = createStores();
    const stageCapture = stageStore.captureIdentityCatalog('/one');
    const agentCapture = agentStore.captureIdentityCatalog();
    const policy = store.loadPolicy('/one', stageCapture);
    const messages = store.loadMessages('/one', agentCapture);
    const todos = store.loadTodos('/one');
    policy.stages[2].allowedOutputPaths[0] = 'changed/**';
    messages.messages[0].source.displayName = 'Changed';
    todos.items[0].title = 'Changed';

    expect(store.loadPolicy('/one', stageCapture).stages[2].allowedOutputPaths[0]).toBe('src/**');
    expect(store.loadMessages('/one', agentCapture).messages[0].source.displayName).toBe(
      'Nona Orchestrator',
    );
    expect(store.loadTodos('/one').items[0].title).toContain('execution policy');
    expect(store.loadPolicy('/two', stageStore.captureIdentityCatalog('/two')).revision).toBe(1);
    expect(store.loadMessages('/two', agentCapture).revision).toBe(1);
    expect(store.loadTodos('/two').revision).toBe(1);
  });

  it('updates legal Stage policies atomically and preserves no-op revisions', () => {
    const { store, stageStore } = createStores();
    const capture = stageStore.captureIdentityCatalog('/workspace');
    const initial = store.loadPolicy('/workspace', capture);
    const updated = store.updateStagePolicy({
      workspacePath: '/workspace',
      expectedRevision: initial.revision,
      expectedStageWorkflowRevision: capture.revision,
      stageId: 'coding',
      mode: 'worktree',
      applyPolicy: 'auto',
      allowedOutputPaths: ['src/**'],
    }, capture);
    expect(updated.revision).toBe(2);
    expect(updated.stages.find((stage) => stage.stageId === 'coding')).toMatchObject({
      applyPolicy: 'auto',
      allowedOutputPaths: ['src/**'],
    });
    const noOp = store.updateStagePolicy({
      workspacePath: '/workspace',
      expectedRevision: updated.revision,
      expectedStageWorkflowRevision: capture.revision,
      stageId: 'coding',
      mode: 'worktree',
      applyPolicy: 'auto',
      allowedOutputPaths: ['src/**'],
    }, capture);
    expect(noOp.revision).toBe(2);

    expect(() => store.updateStagePolicy({
      workspacePath: '/workspace',
      expectedRevision: 1,
      expectedStageWorkflowRevision: capture.revision,
      stageId: 'coding',
      mode: 'worktree',
      applyPolicy: 'explicit',
      allowedOutputPaths: ['tests/**'],
    }, capture)).toThrow('revision is stale');
    expect(store.loadPolicy('/workspace', capture)).toEqual(noOp);
    expect(() => store.updateStagePolicy({
      workspacePath: '/workspace',
      expectedRevision: noOp.revision,
      expectedStageWorkflowRevision: capture.revision,
      stageId: 'coding',
      mode: 'readonly',
      applyPolicy: 'auto',
      allowedOutputPaths: ['src/**'],
    }, capture)).toThrow('Readonly policy');
    expect(store.loadPolicy('/workspace', capture)).toEqual(noOp);
  });

  it('projects Stage edits without changing policy revision and restores dormant preferences by stable ID', () => {
    const { store, stageStore } = createStores();
    let stageSnapshot = stageStore.read('/workspace');
    let capture = stageStore.captureIdentityCatalog('/workspace');
    let policy = store.loadPolicy('/workspace', capture);
    policy = store.updateStagePolicy({
      workspacePath: '/workspace',
      expectedRevision: policy.revision,
      expectedStageWorkflowRevision: capture.revision,
      stageId: 'coding',
      mode: 'worktree',
      applyPolicy: 'auto',
      allowedOutputPaths: ['src/**'],
    }, capture);

    stageSnapshot = mutateStage(stageStore, stageSnapshot, {
      action: 'update-stage',
      stageId: 'coding',
      label: 'Implementation',
      description: 'Implement the approved scope and its focused tests.',
      preferredModelId: 'gpt-5-codex',
      skillIds: [],
    });
    capture = stageStore.captureIdentityCatalog('/workspace');
    const renamed = store.loadPolicy('/workspace', capture);
    expect(renamed.revision).toBe(policy.revision);
    expect(renamed.stages.find((stage) => stage.stageId === 'coding')?.stageLabel).toBe('Implementation');

    stageSnapshot = mutateStage(stageStore, stageSnapshot, { action: 'remove-stage', stageId: 'coding' });
    capture = stageStore.captureIdentityCatalog('/workspace');
    expect(store.loadPolicy('/workspace', capture).stages.some((stage) => stage.stageId === 'coding')).toBe(false);
    stageSnapshot = mutateStage(stageStore, stageSnapshot, {
      action: 'create-stage',
      stage: {
        id: 'coding',
        enabled: true,
        required: false,
        label: 'Coding restored',
        description: '',
        preferredModelId: 'gpt-5-codex',
        skillIds: [],
      },
    });
    capture = stageStore.captureIdentityCatalog('/workspace');
    expect(store.loadPolicy('/workspace', capture).stages.find(
      (stage) => stage.stageId === 'coding',
    )).toMatchObject({
      stageLabel: 'Coding restored',
      applyPolicy: 'auto',
      allowedOutputPaths: ['src/**'],
    });
  });

  it('defaults new Stage IDs and restores visible policy defaults once', () => {
    const { store, stageStore } = createStores();
    let stageSnapshot = stageStore.read('/workspace');
    stageSnapshot = mutateStage(stageStore, stageSnapshot, {
      action: 'create-stage',
      stage: {
        id: 'release',
        enabled: true,
        required: false,
        label: 'Release',
        description: '',
        preferredModelId: 'claude-sonnet',
        skillIds: [],
      },
    });
    const capture = stageStore.captureIdentityCatalog('/workspace');
    let policy = store.loadPolicy('/workspace', capture);
    expect(policy.stages.find((stage) => stage.stageId === 'release')).toMatchObject({
      mode: 'readonly', applyPolicy: 'none', allowedOutputPaths: [],
    });
    policy = store.updateStagePolicy({
      workspacePath: '/workspace',
      expectedRevision: policy.revision,
      expectedStageWorkflowRevision: capture.revision,
      stageId: 'release',
      mode: 'worktree',
      applyPolicy: 'explicit',
      allowedOutputPaths: ['release/**'],
    }, capture);
    const restored = store.restorePolicyDefaults({
      workspacePath: '/workspace',
      expectedRevision: policy.revision,
      expectedStageWorkflowRevision: capture.revision,
    }, capture);
    expect(restored.revision).toBe(policy.revision + 1);
    expect(restored.stages.find((stage) => stage.stageId === 'release')).toMatchObject({
      mode: 'readonly', applyPolicy: 'none', allowedOutputPaths: [],
    });
    expect(store.restorePolicyDefaults({
      workspacePath: '/workspace',
      expectedRevision: restored.revision,
      expectedStageWorkflowRevision: capture.revision,
    }, capture).revision).toBe(restored.revision);
  });

  it('does not change policy revision when Stage-only reorder precedes a default restore', () => {
    const { store, stageStore } = createStores();
    const initial = store.loadPolicy('/workspace', stageStore.captureIdentityCatalog('/workspace'));
    mutateStage(stageStore, stageStore.read('/workspace'), {
      action: 'reorder-stage',
      stageId: 'coding',
      targetIndex: 0,
    });
    const capture = stageStore.captureIdentityCatalog('/workspace');
    const reordered = store.loadPolicy('/workspace', capture);
    expect(reordered.stages[0].stageId).toBe('coding');
    const restored = store.restorePolicyDefaults({
      workspacePath: '/workspace',
      expectedRevision: initial.revision,
      expectedStageWorkflowRevision: capture.revision,
    }, capture);
    expect(restored.revision).toBe(initial.revision);
    expect(restored.stages[0].stageId).toBe('coding');
  });

  it('sends immutable simulated messages and keeps history stable across Agent changes', () => {
    const { store, agentStore } = createStores();
    let agentCapture = agentStore.captureIdentityCatalog();
    const initial = store.loadMessages('/workspace', agentCapture);
    const sent = store.sendMessage({
      workspacePath: '/workspace',
      expectedRevision: initial.revision,
      expectedAgentCatalogRevision: agentCapture.revision,
      sourceAgentId: 'orchestrator-main',
      targetAgentId: 'research-specialist',
      body: 'Inspect the policy boundary.',
    }, agentCapture, 'message-1', '2026-07-18T00:00:00.000Z');
    expect(sent.revision).toBe(2);
    expect(sent.messages.at(-1)).toMatchObject({
      id: 'message-1',
      outcome: 'simulated',
      target: { displayName: 'Research Specialist' },
    });

    agentStore.mutate({
      action: 'update-template',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      templateId: 'research-specialist',
      displayName: 'Research Lead',
      role: 'Collects source-backed technical evidence',
      description: 'A read-only Mock specialist for focused investigation.',
      instructions: 'Return concise findings with precise source locations and separate facts from inferences.',
      preferredModelId: 'gemini-pro',
    });
    agentCapture = agentStore.captureIdentityCatalog();
    const renamed = store.loadMessages('/workspace', agentCapture);
    expect(renamed.revision).toBe(sent.revision);
    expect(renamed.participants.find((agent) => agent.id === 'research-specialist')?.displayName).toBe(
      'Research Lead',
    );
    expect(renamed.messages.at(-1)?.target.displayName).toBe('Research Specialist');

    agentStore.mutate({
      action: 'set-template-enabled',
      expectedRevision: 2,
      expectedModelCatalogRevision: 1,
      templateId: 'research-specialist',
      enabled: false,
    });
    agentCapture = agentStore.captureIdentityCatalog();
    const disabled = store.loadMessages('/workspace', agentCapture);
    expect(disabled.participants.some((agent) => agent.id === 'research-specialist')).toBe(false);
    expect(disabled.messages.at(-1)?.target.displayName).toBe('Research Specialist');
    expect(() => store.sendMessage({
      workspacePath: '/workspace',
      expectedRevision: disabled.revision,
      expectedAgentCatalogRevision: agentCapture.revision,
      sourceAgentId: 'orchestrator-main',
      targetAgentId: 'research-specialist',
      body: 'This must not send.',
    }, agentCapture, 'message-2', '2026-07-18T00:00:00.000Z')).toThrow('enabled current Agents');
    expect(store.loadMessages('/workspace', agentCapture)).toEqual(disabled);
  });

  it('rejects stale Message Bus and Agent revisions atomically and supports unavailable compose state', () => {
    const { store, agentStore } = createStores();
    let capture = agentStore.captureIdentityCatalog();
    const initial = store.loadMessages('/workspace', capture);
    expect(() => store.sendMessage({
      workspacePath: '/workspace', expectedRevision: 99,
      expectedAgentCatalogRevision: capture.revision,
      sourceAgentId: 'orchestrator-main', targetAgentId: 'research-specialist', body: 'Body',
    }, capture, 'message-1', '2026-07-18T00:00:00.000Z')).toThrow('revision is stale');
    expect(() => store.sendMessage({
      workspacePath: '/workspace', expectedRevision: initial.revision,
      expectedAgentCatalogRevision: 99,
      sourceAgentId: 'orchestrator-main', targetAgentId: 'research-specialist', body: 'Body',
    }, capture, 'message-1', '2026-07-18T00:00:00.000Z')).toThrow('Agent catalog revision is stale');
    expect(store.loadMessages('/workspace', capture)).toEqual(initial);

    for (const templateId of [
      'research-specialist',
      'implementation-specialist',
      'release-notes-specialist',
    ]) {
      const snapshot = agentStore.read();
      agentStore.mutate({
        action: 'set-template-enabled',
        expectedRevision: snapshot.revision,
        expectedModelCatalogRevision: snapshot.modelCatalogRevision,
        templateId,
        enabled: false,
      });
    }
    capture = agentStore.captureIdentityCatalog();
    const unavailable = store.loadMessages('/unavailable', capture);
    expect(unavailable.participants.map((participant) => participant.id)).toEqual(['orchestrator-main']);
    expect(unavailable.messages).toHaveLength(2);
  });

  it('supports Todo CRUD and every legal transition while rejecting invalid transitions atomically', () => {
    const { store } = createStores();
    let snapshot = store.loadTodos('/workspace');
    snapshot = store.mutateTodo({
      action: 'set-status', workspacePath: '/workspace', expectedRevision: 1,
      todoId: 'todo-fixture-1', status: 'in-progress',
    }, { id: null, timestamp: '2026-07-18T00:00:00.000Z' });
    snapshot = store.mutateTodo({
      action: 'set-status', workspacePath: '/workspace', expectedRevision: 2,
      todoId: 'todo-fixture-1', status: 'completed',
    }, { id: null, timestamp: '2026-07-18T00:00:01.000Z' });
    const noOp = store.mutateTodo({
      action: 'set-status', workspacePath: '/workspace', expectedRevision: 3,
      todoId: 'todo-fixture-1', status: 'completed',
    }, { id: null, timestamp: '2026-07-18T00:00:02.000Z' });
    expect(noOp.revision).toBe(3);
    expect(() => store.mutateTodo({
      action: 'set-status', workspacePath: '/workspace', expectedRevision: 3,
      todoId: 'todo-fixture-1', status: 'cancelled',
    }, { id: null, timestamp: '2026-07-18T00:00:02.000Z' })).toThrow('transition is invalid');
    expect(store.loadTodos('/workspace')).toEqual(noOp);

    snapshot = store.mutateTodo({
      action: 'set-status', workspacePath: '/workspace', expectedRevision: 3,
      todoId: 'todo-fixture-1', status: 'pending',
    }, { id: null, timestamp: '2026-07-18T00:00:03.000Z' });
    snapshot = store.mutateTodo({
      action: 'update-todo', workspacePath: '/workspace', expectedRevision: 4,
      todoId: 'todo-fixture-1', title: 'Updated Todo', description: '',
    }, { id: null, timestamp: '2026-07-18T00:00:04.000Z' });
    snapshot = store.mutateTodo({
      action: 'create-todo', workspacePath: '/workspace', expectedRevision: 5,
      title: 'New Todo', description: 'Session-only.',
    }, { id: 'todo-1', timestamp: '2026-07-18T00:00:05.000Z' });
    expect(snapshot.items.at(-1)).toMatchObject({ id: 'todo-1', status: 'pending' });
    snapshot = store.mutateTodo({
      action: 'remove-todo', workspacePath: '/workspace', expectedRevision: 6, todoId: 'todo-1',
    }, { id: null, timestamp: '2026-07-18T00:00:06.000Z' });
    expect(snapshot.revision).toBe(7);
    expect(snapshot.items.some((item) => item.id === 'todo-1')).toBe(false);
  });

  it('covers cancelled and in-progress Todo transitions plus stale and missing-target failures', () => {
    const { store } = createStores();
    let snapshot = store.loadTodos('/workspace');
    snapshot = store.mutateTodo({
      action: 'set-status', workspacePath: '/workspace', expectedRevision: snapshot.revision,
      todoId: 'todo-fixture-1', status: 'cancelled',
    }, { id: null, timestamp: '2026-07-18T00:00:00.000Z' });
    snapshot = store.mutateTodo({
      action: 'set-status', workspacePath: '/workspace', expectedRevision: snapshot.revision,
      todoId: 'todo-fixture-1', status: 'pending',
    }, { id: null, timestamp: '2026-07-18T00:00:01.000Z' });
    snapshot = store.mutateTodo({
      action: 'set-status', workspacePath: '/workspace', expectedRevision: snapshot.revision,
      todoId: 'todo-fixture-2', status: 'pending',
    }, { id: null, timestamp: '2026-07-18T00:00:02.000Z' });
    snapshot = store.mutateTodo({
      action: 'set-status', workspacePath: '/workspace', expectedRevision: snapshot.revision,
      todoId: 'todo-fixture-2', status: 'in-progress',
    }, { id: null, timestamp: '2026-07-18T00:00:03.000Z' });
    snapshot = store.mutateTodo({
      action: 'set-status', workspacePath: '/workspace', expectedRevision: snapshot.revision,
      todoId: 'todo-fixture-2', status: 'cancelled',
    }, { id: null, timestamp: '2026-07-18T00:00:04.000Z' });
    expect(snapshot.items.find((item) => item.id === 'todo-fixture-2')?.status).toBe('cancelled');
    const beforeFailure = snapshot;
    expect(() => store.mutateTodo({
      action: 'remove-todo', workspacePath: '/workspace', expectedRevision: 1,
      todoId: 'todo-fixture-1',
    }, { id: null, timestamp: '2026-07-18T00:00:05.000Z' })).toThrow('revision is stale');
    expect(() => store.mutateTodo({
      action: 'remove-todo', workspacePath: '/workspace', expectedRevision: snapshot.revision,
      todoId: 'missing-todo',
    }, { id: null, timestamp: '2026-07-18T00:00:05.000Z' })).toThrow('not found');
    expect(store.loadTodos('/workspace')).toEqual(beforeFailure);
  });

  it('keeps policy, Message Bus, and Todo revisions independent and isolates instances/reset', () => {
    const { store, stageStore, agentStore } = createStores();
    const stageCapture = stageStore.captureIdentityCatalog('/workspace');
    const agentCapture = agentStore.captureIdentityCatalog();
    const policy = store.loadPolicy('/workspace', stageCapture);
    store.updateStagePolicy({
      workspacePath: '/workspace', expectedRevision: policy.revision,
      expectedStageWorkflowRevision: stageCapture.revision, stageId: 'coding',
      mode: 'worktree', applyPolicy: 'auto', allowedOutputPaths: ['src/**'],
    }, stageCapture);
    store.mutateTodo({
      action: 'remove-todo', workspacePath: '/workspace', expectedRevision: 1,
      todoId: 'todo-fixture-2',
    }, { id: null, timestamp: '2026-07-18T00:00:00.000Z' });
    expect(store.loadPolicy('/workspace', stageCapture).revision).toBe(2);
    expect(store.loadMessages('/workspace', agentCapture).revision).toBe(1);
    expect(store.loadTodos('/workspace').revision).toBe(2);

    const second = new MockExecutionCoordinationStore();
    expect(second.loadPolicy('/workspace', stageCapture).revision).toBe(1);
    expect(second.loadTodos('/workspace').items).toHaveLength(2);
    const generation = store.getGeneration();
    store.reset();
    expect(() => store.assertGeneration(generation)).toThrow('changed during the operation');
    expect(store.loadPolicy('/workspace', stageCapture).revision).toBe(1);
    expect(store.loadTodos('/workspace').items).toHaveLength(2);
  });
});
