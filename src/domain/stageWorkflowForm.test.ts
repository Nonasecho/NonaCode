import { describe, expect, it } from 'vitest';
import { createProviderModelSettingsFixture } from '../mocks/fixtures/providerModelSettingsFixtures';
import { createStageWorkflowFixture } from '../mocks/fixtures/stageWorkflowFixtures';
import { projectStageWorkflowSnapshot } from './stageWorkflow';
import {
  createEmptyStageWorkflowDraft,
  createStageMutation,
  restoreStageWorkflowDefaultsInput,
  stageWorkflowDraftFromStage,
  updateStageMutation,
} from './stageWorkflowForm';

function createSnapshot() {
  return projectStageWorkflowSnapshot(
    'C:\\mock workspace',
    createStageWorkflowFixture(),
    createProviderModelSettingsFixture(),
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
    });
    expect(input).toEqual({
      action: 'create-stage',
      workspacePath: 'C:\\mock workspace',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
      stage: {
        id: 'release',
        enabled: true,
        required: false,
        label: 'Release',
        description: 'Prepare release evidence.',
        preferredModelId: 'claude-sonnet',
      },
    });
  });

  it('keeps immutable identity outside update fields and creates restore input', () => {
    const snapshot = createSnapshot();
    const stage = snapshot.stages[0];
    const draft = stageWorkflowDraftFromStage(stage);
    draft.id = 'attempted-change';
    draft.label = ' Updated design ';
    const update = updateStageMutation(snapshot, stage.id, draft);
    expect(update).toMatchObject({
      action: 'update-stage',
      stageId: 'design',
      label: 'Updated design',
    });
    expect(update).not.toHaveProperty('id');
    expect(restoreStageWorkflowDefaultsInput(snapshot)).toEqual({
      workspacePath: 'C:\\mock workspace',
      expectedRevision: 1,
      expectedModelCatalogRevision: 1,
    });
  });
});
