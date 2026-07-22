import { describe, expect, it } from 'vitest';
import { createProviderModelSettingsFixture } from '../mocks/fixtures/providerModelSettingsFixtures';
import { createStageWorkflowFixture } from '../mocks/fixtures/stageWorkflowFixtures';
import { createSkillLibraryFixture } from '../mocks/fixtures/skillLibraryFixtures';
import { projectStageWorkflowSnapshot } from './stageWorkflow';
import {
  createEmptyStageWorkflowDraft,
  createStageMutation,
  restoreStageWorkflowDefaultsInput,
  stageWorkflowDraftFromStage,
  updateStageSkillBindingMutation,
  updateStageMutation,
} from './stageWorkflowForm';

function createSnapshot() {
  return projectStageWorkflowSnapshot(
    'C:\\mock workspace',
    createStageWorkflowFixture(),
    createProviderModelSettingsFixture(),
    createSkillLibraryFixture().snapshot,
  );
}

describe('stageWorkflowForm', () => {
  it('creates normalized mutation inputs with both current revisions', () => {
    const snapshot = createSnapshot();
    const input = createStageMutation(snapshot, {
      ...createEmptyStageWorkflowDraft(snapshot.defaultModelId),
      id: ' release ',
      label: ' Release ',
      description: ' Prepare release evidence. ',
      skillIds: ['release-notes'],
    });
    expect(input).toEqual({
      action: 'create-stage',
      workspacePath: 'C:\\mock workspace',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
      stage: {
        id: 'release',
        enabled: true,
        required: false,
        label: 'Release',
        description: 'Prepare release evidence.',
        preferredModelId: 'claude-sonnet',
        skillIds: ['release-notes'],
      },
    });
  });

  it('keeps immutable identity outside update fields and creates restore input', () => {
    const snapshot = createSnapshot();
    const stage = snapshot.stages[0];
    const draft = stageWorkflowDraftFromStage(stage);
    draft.id = 'attempted-change';
    draft.label = ' Updated design ';
    draft.skillIds = ['workspace-map'];
    const update = updateStageMutation(snapshot, stage.id, draft);
    expect(update).toMatchObject({
      action: 'update-stage',
      stageId: 'design',
      label: 'Updated design',
      skillIds: ['workspace-map'],
    });
    draft.skillIds.push('release-notes');
    expect(update.skillIds).toEqual(['workspace-map']);
    expect(update).not.toHaveProperty('id');
    expect(restoreStageWorkflowDefaultsInput(snapshot)).toEqual({
      workspacePath: 'C:\\mock workspace',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
    });
  });

  it('binds Skills in canonical catalog order with detached revisioned input', () => {
    const snapshot = createSnapshot();
    const audit = snapshot.stages.find((stage) => stage.id === 'audit');
    expect(audit?.skillIds).toEqual(['long-context-atlas']);

    const input = updateStageSkillBindingMutation(
      snapshot,
      'audit',
      'change-review',
      true,
    );

    expect(input).toMatchObject({
      action: 'update-stage',
      workspacePath: 'C:\\mock workspace',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      expectedSkillCatalogRevision: 1,
      stageId: 'audit',
      label: 'Audit',
      skillIds: ['change-review', 'long-context-atlas'],
    });
    expect(audit?.skillIds).toEqual(['long-context-atlas']);
    input?.skillIds.push('release-notes');
    expect(audit?.skillIds).toEqual(['long-context-atlas']);
  });

  it('unbinds an existing Skill and rejects a missing Stage', () => {
    const snapshot = createSnapshot();

    expect(
      updateStageSkillBindingMutation(snapshot, 'research', 'planning-compass', false),
    ).toMatchObject({
      action: 'update-stage',
      stageId: 'research',
      skillIds: [],
    });
    expect(
      updateStageSkillBindingMutation(snapshot, 'missing-stage', 'planning-compass', true),
    ).toBeNull();
  });
});
