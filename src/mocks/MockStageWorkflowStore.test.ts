import { describe, expect, it } from 'vitest';
import { createSkillLibraryImportInput } from '../domain/skillLibrary';
import type { StageWorkflowMutationInput, StageWorkflowSnapshot } from '../domain/stageWorkflow';
import { MockProviderModelStore } from './MockProviderModelStore';
import { MockStageWorkflowStore } from './MockStageWorkflowStore';
import { ScenarioRuntime } from './scenarioRuntime';

function createStores() {
  const runtime = new ScenarioRuntime();
  const providerStore = new MockProviderModelStore(runtime);
  const stageStore = new MockStageWorkflowStore(providerStore);
  return { runtime, providerStore, stageStore };
}

type UnrevisionedStageMutation<T = StageWorkflowMutationInput> = T extends StageWorkflowMutationInput
  ? Omit<T, 'workspacePath' | 'expectedRevision' | 'expectedModelCatalogRevision' | 'expectedSkillCatalogRevision'>
  : never;

function mutate(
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

describe('MockStageWorkflowStore', () => {
  it('returns detached workspace-isolated fixture snapshots', () => {
    const { stageStore } = createStores();
    const first = stageStore.read('/workspace/one');
    first.stages[0].label = 'Changed';
    first.availableModels[0].label = 'Changed';
    expect(stageStore.read('/workspace/one').stages[0].label).toBe('Design');
    expect(stageStore.read('/workspace/one').availableModels[0].label).toBe('Claude Sonnet');

    const rebound = mutate(stageStore, stageStore.read('/workspace/one'), {
      action: 'update-stage',
      stageId: 'research',
      label: 'Research',
      description: 'Collect source-backed evidence for uncertain technical choices.',
      preferredModelId: 'gemini-pro',
      skillIds: ['workspace-map'],
    });
    const otherWorkspace = stageStore.read('/workspace/two');
    expect(rebound.stages.find((stage) => stage.id === 'research')?.skillIds).toEqual(['workspace-map']);
    expect(rebound.stages.find((stage) => stage.id === 'design')?.availableSkills.map((skill) => skill.id))
      .not.toContain('workspace-map');
    expect(otherWorkspace.stages.find((stage) => stage.id === 'research')?.skillIds)
      .toEqual(['planning-compass']);
    expect(otherWorkspace.stages.find((stage) => stage.id === 'design')?.availableSkills.map((skill) => skill.id))
      .toContain('workspace-map');

    const removed = mutate(stageStore, stageStore.read('/workspace/one'), {
      action: 'remove-stage',
      stageId: 'audit',
    });
    expect(removed.stages).toHaveLength(3);
    expect(stageStore.read('/workspace/two').stages).toHaveLength(4);
    expect(() => stageStore.read(' /workspace/invalid ')).toThrow('trimmed');
  });

  it('applies every CRUD, toggle, required, and reorder action with stable identity', () => {
    const { stageStore } = createStores();
    let snapshot = stageStore.read('/workspace');
    snapshot = mutate(stageStore, snapshot, {
      action: 'create-stage',
      stage: {
        id: 'release',
        enabled: true,
        required: false,
        label: 'Release',
        description: 'Prepare release evidence.',
        preferredModelId: 'claude-sonnet',
        skillIds: [],
      },
    });
    snapshot = mutate(stageStore, snapshot, {
      action: 'update-stage',
      stageId: 'release',
      label: 'Release audit',
      description: 'Prepare final release evidence.',
      preferredModelId: 'gpt-5-codex',
      skillIds: ['release-notes'],
    });
    snapshot = mutate(stageStore, snapshot, {
      action: 'toggle-stage',
      stageId: 'release',
      enabled: false,
    });
    snapshot = mutate(stageStore, snapshot, {
      action: 'set-stage-required',
      stageId: 'release',
      required: true,
    });
    snapshot = mutate(stageStore, snapshot, {
      action: 'reorder-stage',
      stageId: 'release',
      targetIndex: 0,
    });
    expect(snapshot.stages[0]).toMatchObject({
      id: 'release',
      label: 'Release audit',
      enabled: false,
      required: true,
      preferredModelId: 'gpt-5-codex',
    });
    expect(snapshot.revision).toBe(6);

    snapshot = mutate(stageStore, snapshot, { action: 'remove-stage', stageId: 'release' });
    expect(snapshot.stages.some((stage) => stage.id === 'release')).toBe(false);
    expect(snapshot.revision).toBe(7);
  });

  it('preserves revision for authored-state no-ops and allows an empty workflow', () => {
    const { stageStore } = createStores();
    let snapshot = stageStore.read('/workspace');
    const noToggle = mutate(stageStore, snapshot, {
      action: 'toggle-stage',
      stageId: 'design',
      enabled: true,
    });
    expect(noToggle.revision).toBe(1);
    const noReorder = mutate(stageStore, noToggle, {
      action: 'reorder-stage',
      stageId: 'design',
      targetIndex: 0,
    });
    expect(noReorder.revision).toBe(1);

    snapshot = noReorder;
    for (const stageId of ['design', 'research', 'coding', 'audit']) {
      snapshot = mutate(stageStore, snapshot, { action: 'remove-stage', stageId });
    }
    expect(snapshot.stages).toEqual([]);
    expect(snapshot.revision).toBe(5);
  });

  it('rejects stale revisions, invalid targets, duplicates, and unavailable preferred Models atomically', () => {
    const { stageStore, providerStore } = createStores();
    const before = stageStore.read('/workspace');
    expect(() => stageStore.mutate({
      action: 'remove-stage',
      workspacePath: '/workspace',
      expectedRevision: 99,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
      stageId: 'audit',
    })).toThrow('revision is stale');
    expect(() => mutate(stageStore, before, {
      action: 'create-stage',
      stage: { ...before.stages[0] },
    })).toThrow('already exists');
    expect(() => mutate(stageStore, before, {
      action: 'update-stage',
      stageId: 'design',
      label: 'Design',
      description: '',
      preferredModelId: 'claude-opus',
      skillIds: [],
    })).toThrow('unavailable');
    expect(() => mutate(stageStore, before, {
      action: 'update-stage',
      stageId: 'design',
      label: 'Design',
      description: '',
      preferredModelId: 'claude-sonnet',
      skillIds: ['missing-skill'],
    })).toThrow('Skill is unavailable');
    expect(() => mutate(stageStore, before, {
      action: 'reorder-stage',
      stageId: 'design',
      targetIndex: 4,
    })).toThrow('outside');
    expect(() => mutate(stageStore, before, {
      action: 'remove-stage',
      stageId: 'missing-stage',
    })).toThrow('not found');
    expect(stageStore.read('/workspace')).toEqual(before);

    const geminiModel = providerStore.read().providers
      .find((provider) => provider.id === 'google')?.models
      .find((model) => model.id === 'gemini-pro');
    providerStore.mutate({
      action: 'upsert-model',
      expectedRevision: 1,
      providerId: 'google',
      model: { ...geminiModel!, enabled: false },
    });
    expect(() => stageStore.mutate({
      action: 'remove-stage',
      workspacePath: '/workspace',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
      stageId: 'audit',
    })).toThrow('Model catalog revision is stale');
    expect(stageStore.read('/workspace').revision).toBe(1);
  });

  it('rejects stale or reset Skill catalog captures without mutating the workflow', () => {
    const { stageStore, providerStore } = createStores();
    const skillStore = stageStore.getSkillLibraryStore();
    const before = stageStore.read('/workspace');
    const membership = skillStore.beginImport(
      createSkillLibraryImportInput('C:/private/dependency-notes', before.skillCatalogRevision),
      'stage-skill-import',
      'stage-skill-runtime',
    );
    skillStore.completeImport(membership, '2026-07-21T00:00:00.000Z');
    expect(() => stageStore.mutate({
      action: 'remove-stage',
      workspacePath: '/workspace',
      expectedRevision: before.revision,
      expectedModelCatalogRevision: before.modelCatalogRevision,
      expectedSkillCatalogRevision: before.skillCatalogRevision,
      stageId: 'audit',
    })).toThrow('Skill catalog revision is stale');
    expect(stageStore.read('/workspace').revision).toBe(before.revision);

    const providerCapture = providerStore.captureVersionedSnapshot();
    const skillCapture = skillStore.captureVersionedSnapshot();
    skillStore.reset();
    expect(() => stageStore.mutate({
      action: 'remove-stage',
      workspacePath: '/workspace',
      expectedRevision: before.revision,
      expectedModelCatalogRevision: providerCapture.revision,
      expectedSkillCatalogRevision: skillCapture.catalogRevision,
      stageId: 'audit',
    }, providerCapture, skillCapture)).toThrow('changed during the operation');
    expect(stageStore.read('/workspace').revision).toBe(before.revision);
  });

  it('projects fallback and restore without changing authored workflow revision', () => {
    const { stageStore, providerStore } = createStores();
    const geminiModel = providerStore.read().providers
      .find((provider) => provider.id === 'google')?.models
      .find((model) => model.id === 'gemini-pro');
    providerStore.mutate({
      action: 'upsert-model',
      expectedRevision: 1,
      providerId: 'google',
      model: { ...geminiModel!, enabled: false },
    });
    expect(stageStore.read('/workspace').stages.find((stage) => stage.id === 'research')).toMatchObject({
      preferredModelId: 'gemini-pro',
      effectiveModelId: 'claude-sonnet',
      modelBindingStatus: 'fallback',
    });
    providerStore.mutate({
      action: 'upsert-model',
      expectedRevision: 2,
      providerId: 'google',
      model: { ...geminiModel!, enabled: true },
    });
    const restored = stageStore.read('/workspace');
    expect(restored.stages.find((stage) => stage.id === 'research')).toMatchObject({
      effectiveModelId: 'gemini-pro',
      modelBindingStatus: 'available',
    });
    expect(restored.revision).toBe(1);
  });

  it('rejects changed Provider revision or reset generation before commit', () => {
    const { stageStore, providerStore } = createStores();
    const snapshot = stageStore.read('/workspace');
    const changedCapture = providerStore.captureVersionedSnapshot();
    providerStore.mutate({
      action: 'update-provider',
      expectedRevision: 1,
      providerId: 'google',
      displayName: 'Google AI',
      baseUrl: 'https://generativelanguage.googleapis.com',
      protocol: 'openai-completions',
    });
    expect(() => stageStore.mutate({
      action: 'remove-stage',
      workspacePath: '/workspace',
      expectedRevision: snapshot.revision,
      expectedModelCatalogRevision: snapshot.modelCatalogRevision,
      expectedSkillCatalogRevision: snapshot.skillCatalogRevision,
      stageId: 'audit',
    }, changedCapture)).toThrow('changed during the operation');
    expect(stageStore.read('/workspace').revision).toBe(1);

    const resetCapture = providerStore.captureVersionedSnapshot();
    providerStore.reset();
    expect(() => stageStore.mutate({
      action: 'remove-stage',
      workspacePath: '/workspace',
      expectedRevision: 1,
      expectedModelCatalogRevision: resetCapture.revision,
      expectedSkillCatalogRevision: snapshot.skillCatalogRevision,
      stageId: 'audit',
    }, resetCapture)).toThrow('changed during the operation');
    expect(stageStore.read('/workspace').revision).toBe(1);
  });

  it('captures detached workspace Stage identities and validates authored revisions', () => {
    const { stageStore, providerStore } = createStores();
    const capture = stageStore.captureIdentityCatalog('/workspace');
    capture.stages[0].label = 'Changed outside the store';
    expect(stageStore.captureIdentityCatalog('/workspace').stages[0].label).toBe('Design');

    providerStore.mutate({
      action: 'update-provider',
      expectedRevision: 1,
      providerId: 'google',
      displayName: 'Google AI',
      baseUrl: 'https://generativelanguage.googleapis.com',
      protocol: 'openai-completions',
    });
    expect(() => stageStore.assertIdentityCatalogCurrent(capture, '/workspace')).not.toThrow();
    expect(() => stageStore.assertIdentityCatalogCurrent(capture, '/other')).toThrow(
      'changed during the operation',
    );

    mutate(stageStore, stageStore.read('/workspace'), {
      action: 'toggle-stage',
      stageId: 'audit',
      enabled: true,
    });
    expect(() => stageStore.assertIdentityCatalogCurrent(capture, '/workspace')).toThrow(
      'changed during the operation',
    );
  });

  it('invalidates Stage identity captures across reset even when the revision repeats', () => {
    const { stageStore } = createStores();
    const capture = stageStore.captureIdentityCatalog('/workspace');
    stageStore.reset();
    expect(stageStore.captureIdentityCatalog('/workspace').revision).toBe(capture.revision);
    expect(() => stageStore.assertIdentityCatalogCurrent(capture, '/workspace')).toThrow(
      'changed during the operation',
    );
  });

  it('captures detached, ordered Skill binding references and invalidates them on mutation or reset', () => {
    const { stageStore } = createStores();
    stageStore.read('/workspace/z');
    stageStore.read('/workspace/a');
    const capture = stageStore.captureSkillBindings('planning-compass');
    expect(capture.workspaceRevisions).toEqual([
      { workspacePath: '/workspace/a', revision: 1 },
      { workspacePath: '/workspace/z', revision: 1 },
    ]);
    expect(capture.references).toEqual([
      { workspacePath: '/workspace/a', stageId: 'research', stageLabel: 'Research' },
      { workspacePath: '/workspace/z', stageId: 'research', stageLabel: 'Research' },
    ]);

    capture.workspaceRevisions[0].revision = 99;
    capture.references[0].stageLabel = 'Changed outside the store';
    const detached = stageStore.captureSkillBindings('planning-compass');
    expect(detached.workspaceRevisions[0].revision).toBe(1);
    expect(detached.references[0].stageLabel).toBe('Research');

    const beforeMutation = stageStore.captureSkillBindings('planning-compass');
    mutate(stageStore, stageStore.read('/workspace/a'), {
      action: 'toggle-stage',
      stageId: 'audit',
      enabled: true,
    });
    expect(() => stageStore.assertSkillBindingCaptureCurrent(beforeMutation)).toThrow(
      'Stage Skill bindings changed during the operation',
    );

    const beforeReset = stageStore.captureSkillBindings('planning-compass');
    stageStore.reset();
    expect(() => stageStore.assertSkillBindingCaptureCurrent(beforeReset)).toThrow(
      'Stage Skill bindings changed during the operation',
    );
  });

  it('restores only one workspace, preserves a default no-op, and isolates reset and instances', () => {
    const runtime = new ScenarioRuntime();
    const providerStore = new MockProviderModelStore(runtime);
    const first = new MockStageWorkflowStore(providerStore);
    const second = new MockStageWorkflowStore(providerStore);
    const initial = first.read('/one');
    expect(first.restoreDefaults({
      workspacePath: '/one',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
    }).revision).toBe(1);
    const removed = mutate(first, initial, { action: 'remove-stage', stageId: 'audit' });
    expect(removed.revision).toBe(2);
    const restored = first.restoreDefaults({
      workspacePath: '/one',
      expectedRevision: 2,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
    });
    expect(restored.revision).toBe(3);
    expect(restored.stages).toHaveLength(4);
    expect(first.read('/two').revision).toBe(1);
    expect(second.read('/one').revision).toBe(1);

    first.reset();
    expect(first.read('/one')).toMatchObject({ revision: 1 });
    expect(first.read('/one').stages).toHaveLength(4);
  });
});
