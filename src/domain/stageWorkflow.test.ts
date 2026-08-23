import { describe, expect, it } from 'vitest';
import { createProviderModelSettingsFixture } from '../mocks/fixtures/providerModelSettingsFixtures';
import { createStageWorkflowFixture } from '../mocks/fixtures/stageWorkflowFixtures';
import { createSkillLibraryFixture } from '../mocks/fixtures/skillLibraryFixtures';
import {
  MAX_STAGE_DESCRIPTION_LENGTH,
  MAX_STAGE_WORKFLOW_STAGES,
  cloneRetriableStageWorkflowMutation,
  cloneStageWorkflowSnapshot,
  projectStageWorkflowSnapshot,
  stageWorkflowConfigurationNotice,
  stageWorkflowMutationValidationError,
  stageWorkflowSnapshotValidationError,
  stageWorkflowStateValidationError,
} from './stageWorkflow';

describe('stageWorkflow domain', () => {
  it('projects the canonical Model catalog and returns detached four-Stage snapshots', () => {
    const state = createStageWorkflowFixture();
    const providers = createProviderModelSettingsFixture();
    const snapshot = projectSnapshot('/mock/workspace', state, providers);

    expect(snapshot.stages.map((stage) => stage.id)).toEqual([
      'design',
      'research',
      'coding',
      'audit',
    ]);
    expect(snapshot.stages.map((stage) => [stage.enabled, stage.required])).toEqual([
      [true, true],
      [true, false],
      [true, true],
      [false, false],
    ]);
    expect(snapshot).toMatchObject({
      workspacePath: '/mock/workspace',
      revision: 1,
      modelCatalogRevision: 1,
      skillCatalogRevision: 1,
      defaultModelId: 'claude-sonnet',
      capabilities: {
        configuration: 'simulated',
        skillBinding: 'simulated',
        execution: 'unavailable',
        persistence: 'session-only',
        scope: 'workspace',
      },
    });
    snapshot.stages[0].label = 'Changed';
    snapshot.availableModels[0].label = 'Changed';
    snapshot.availableSkills[0].name = 'Changed';
    snapshot.stages[1].skillIds[0] = 'changed';
    expect(state.stages[0].label).toBe('Design');
    expect(providers.providers[0].models[0].label).toBe('Claude Sonnet');
    expect(state.stages[1].skillIds).toEqual(['planning-compass']);
    expect(snapshot.stages.find((stage) => stage.id === 'research')?.availableSkills.map((skill) => skill.id))
      .toContain('planning-compass');
    expect(snapshot.stages.find((stage) => stage.id === 'design')?.availableSkills.map((skill) => skill.id))
      .not.toContain('planning-compass');
    expect(snapshot.stages.find((stage) => stage.id === 'design')?.availableSkills.map((skill) => skill.id))
      .toContain('workspace-map');
  });

  it('projects fallback and restores a preserved preferred Model without changing workflow state', () => {
    const state = createStageWorkflowFixture();
    const providers = createProviderModelSettingsFixture();
    providers.revision = 2;
    const gptModel = providers.providers
      .find((provider) => provider.id === 'openai')
      ?.models.find((model) => model.id === 'gpt-5-codex');
    if (!gptModel) throw new Error('GPT-5 Codex fixture missing');
    gptModel.enabled = false;
    const fallback = projectSnapshot('/mock/workspace', state, providers);
    expect(fallback.stages.find((stage) => stage.id === 'coding')).toMatchObject({
      preferredModelId: 'gpt-5-codex',
      effectiveModelId: 'claude-sonnet',
      modelBindingStatus: 'fallback',
    });

    providers.revision = 3;
    gptModel.enabled = true;
    const restored = projectSnapshot('/mock/workspace', state, providers);
    expect(restored.stages.find((stage) => stage.id === 'coding')).toMatchObject({
      preferredModelId: 'gpt-5-codex',
      effectiveModelId: 'gpt-5-codex',
      modelBindingStatus: 'available',
    });
    expect(state.revision).toBe(1);
  });

  it('accepts empty, all-disabled, and all-optional workflow configuration', () => {
    const providers = createProviderModelSettingsFixture();
    const empty = projectSnapshot(
      '/empty',
      { revision: 1, stages: [] },
      providers,
    );
    expect(stageWorkflowSnapshotValidationError(empty)).toBeNull();
    expect(stageWorkflowConfigurationNotice(empty.stages)).toBeNull();
    const allDisabled = createStageWorkflowFixture();
    allDisabled.stages.forEach((stage) => { stage.enabled = false; });
    const disabled = projectSnapshot(
      '/disabled',
      allDisabled,
      providers,
    );
    expect(stageWorkflowSnapshotValidationError(disabled)).toBeNull();
    expect(stageWorkflowConfigurationNotice(disabled.stages)).toMatchObject({
      kind: 'no-enabled-stages',
      title: '所有 Stage 已停用',
    });
    const allOptional = createStageWorkflowFixture();
    allOptional.stages.forEach((stage) => { stage.required = false; });
    const optional = projectSnapshot(
      '/optional',
      allOptional,
      providers,
    );
    expect(stageWorkflowSnapshotValidationError(optional)).toBeNull();
    expect(stageWorkflowConfigurationNotice(optional.stages)).toMatchObject({
      kind: 'no-required-stages',
      title: '所有 Stage 均为可选',
    });
  });

  it('validates bounds, stable IDs, duplicate identity, revisions, and unknown actions', () => {
    const state = createStageWorkflowFixture();
    state.stages.push({ ...state.stages[0] });
    expect(stageWorkflowStateValidationError(state)).toContain('unique');
    state.stages.at(-1)!.id = 'extra';
    state.stages.at(-1)!.description = 'x'.repeat(MAX_STAGE_DESCRIPTION_LENGTH + 1);
    expect(stageWorkflowStateValidationError(state)).toContain('too long');
    expect(stageWorkflowStateValidationError({
      revision: 1,
      stages: Array.from({ length: MAX_STAGE_WORKFLOW_STAGES + 1 }, (_, index) => ({
        id: `stage-${index}`,
        enabled: true,
        required: false,
        label: 'Stage',
        description: '',
        preferredModelId: 'claude-sonnet',
        skillIds: [],
      })),
    })).toContain('count');
    expect(stageWorkflowMutationValidationError({
      action: 'unknown-stage-action',
      workspacePath: '/mock/workspace',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
    })).toContain('action');
    expect(stageWorkflowMutationValidationError({
      action: 'reorder-stage',
      workspacePath: '/mock/workspace',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
      stageId: 'design',
      targetIndex: -1,
    })).toContain('index');
  });

  it('validates complete projected binding consistency and clone detachment', () => {
    const snapshot = projectStageWorkflowSnapshot(
      '/mock/workspace',
      createStageWorkflowFixture(),
      createProviderModelSettingsFixture(),
      createSkillLibraryFixture().snapshot,
    );
    const clone = cloneStageWorkflowSnapshot(snapshot);
    clone.stages[0].label = 'Changed';
    clone.availableModels[0].label = 'Changed';
    clone.availableSkills[0].name = 'Changed';
    clone.stages[1].skillIds[0] = 'changed';
    const stageSkillName = snapshot.stages[0].availableSkills[0].name;
    clone.stages[0].availableSkills[0].name = 'Changed';
    expect(snapshot.stages[0].label).toBe('Design');
    expect(snapshot.availableModels[0].label).toBe('Claude Sonnet');
    expect(snapshot.availableSkills[0].name).toBe('Planning Compass');
    expect(snapshot.stages[1].skillIds).toEqual(['planning-compass']);
    expect(snapshot.stages[0].availableSkills[0].name).toBe(stageSkillName);

    expect(stageWorkflowSnapshotValidationError({
      ...snapshot,
      stages: [{ ...snapshot.stages[0], effectiveModelId: 'gpt-5-codex' }],
    })).toContain('inconsistent');
    expect(stageWorkflowSnapshotValidationError({
      ...snapshot,
      capabilities: { ...snapshot.capabilities, execution: 'simulated' },
    })).toContain('capabilities');
  });

  it('excludes authored create/update fields from generic retry', () => {
    const base = {
      workspacePath: '/mock/workspace',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
    };
    expect(cloneRetriableStageWorkflowMutation({
      action: 'create-stage',
      ...base,
      stage: {
        id: 'release',
        enabled: true,
        required: false,
        label: 'Sensitive authored label',
        description: 'Sensitive authored description',
        preferredModelId: 'claude-sonnet',
        skillIds: [],
      },
    })).toBeNull();
    expect(cloneRetriableStageWorkflowMutation({
      action: 'update-stage',
      ...base,
      stageId: 'design',
      label: 'Sensitive authored label',
      description: 'Sensitive authored description',
      preferredModelId: 'claude-sonnet',
      skillIds: [],
    })).toBeNull();
    const retry = cloneRetriableStageWorkflowMutation({
      action: 'toggle-stage',
      ...base,
      stageId: 'design',
      enabled: false,
    });
    expect(retry).toEqual({
      action: 'toggle-stage',
      ...base,
      stageId: 'design',
      enabled: false,
    });
  });
});

function projectSnapshot(
  workspacePath: string,
  state: ReturnType<typeof createStageWorkflowFixture>,
  providers: ReturnType<typeof createProviderModelSettingsFixture>,
) {
  return projectStageWorkflowSnapshot(
    workspacePath,
    state,
    providers,
    createSkillLibraryFixture().snapshot,
  );
}
