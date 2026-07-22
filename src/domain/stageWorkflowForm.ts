import type {
  CreateStageMutationInput,
  RemoveStageMutationInput,
  ReorderStageMutationInput,
  RestoreStageWorkflowDefaultsInput,
  SetStageRequiredMutationInput,
  StageDefinition,
  StageWorkflowSnapshot,
  ToggleStageMutationInput,
  UpdateStageMutationInput,
} from './stageWorkflow';

export interface StageWorkflowDraft {
  id: string;
  enabled: boolean;
  required: boolean;
  label: string;
  description: string;
  preferredModelId: string;
  skillIds: string[];
}

export function createEmptyStageWorkflowDraft(defaultModelId = ''): StageWorkflowDraft {
  return {
    id: '',
    enabled: true,
    required: false,
    label: '',
    description: '',
    preferredModelId: defaultModelId,
    skillIds: [],
  };
}

export function stageWorkflowDraftFromStage(stage: StageDefinition): StageWorkflowDraft {
  return {
    id: stage.id,
    enabled: stage.enabled,
    required: stage.required,
    label: stage.label,
    description: stage.description,
    preferredModelId: stage.preferredModelId,
    skillIds: [...stage.skillIds],
  };
}

export function stageWorkflowDraftWithDefaultModel(
  draft: StageWorkflowDraft,
  defaultModelId: string,
): StageWorkflowDraft {
  return draft.preferredModelId ? draft : { ...draft, preferredModelId: defaultModelId };
}

export function createStageMutation(
  snapshot: StageWorkflowSnapshot,
  draft: StageWorkflowDraft,
): CreateStageMutationInput {
  return {
    action: 'create-stage',
    ...revisionedStageWorkflowInput(snapshot),
    stage: normalizedStageWorkflowDraft(draft),
  };
}

export function updateStageMutation(
  snapshot: StageWorkflowSnapshot,
  stageId: string,
  draft: StageWorkflowDraft,
): UpdateStageMutationInput {
  const normalized = normalizedStageWorkflowDraft(draft);
  return {
    action: 'update-stage',
    ...revisionedStageWorkflowInput(snapshot),
    stageId,
    label: normalized.label,
    description: normalized.description,
    preferredModelId: normalized.preferredModelId,
    skillIds: [...normalized.skillIds],
  };
}

export function updateStageSkillBindingMutation(
  snapshot: StageWorkflowSnapshot,
  stageId: string,
  skillId: string,
  bound: boolean,
): UpdateStageMutationInput | null {
  const stage = snapshot.stages.find((candidate) => candidate.id === stageId);
  if (!stage) return null;
  const selected = new Set(stage.skillIds);
  if (bound) selected.add(skillId);
  else selected.delete(skillId);
  return updateStageMutation(snapshot, stage.id, {
    ...stageWorkflowDraftFromStage(stage),
    skillIds: snapshot.availableSkills
      .map((candidate) => candidate.id)
      .filter((candidateId) => selected.has(candidateId)),
  });
}

export function removeStageMutation(
  snapshot: StageWorkflowSnapshot,
  stageId: string,
): RemoveStageMutationInput {
  return { action: 'remove-stage', ...revisionedStageWorkflowInput(snapshot), stageId };
}

export function toggleStageMutation(
  snapshot: StageWorkflowSnapshot,
  stageId: string,
  enabled: boolean,
): ToggleStageMutationInput {
  return { action: 'toggle-stage', ...revisionedStageWorkflowInput(snapshot), stageId, enabled };
}

export function setStageRequiredMutation(
  snapshot: StageWorkflowSnapshot,
  stageId: string,
  required: boolean,
): SetStageRequiredMutationInput {
  return {
    action: 'set-stage-required',
    ...revisionedStageWorkflowInput(snapshot),
    stageId,
    required,
  };
}

export function reorderStageMutation(
  snapshot: StageWorkflowSnapshot,
  stageId: string,
  targetIndex: number,
): ReorderStageMutationInput {
  return {
    action: 'reorder-stage',
    ...revisionedStageWorkflowInput(snapshot),
    stageId,
    targetIndex,
  };
}

export function restoreStageWorkflowDefaultsInput(
  snapshot: StageWorkflowSnapshot,
): RestoreStageWorkflowDefaultsInput {
  return revisionedStageWorkflowInput(snapshot);
}

function normalizedStageWorkflowDraft(draft: StageWorkflowDraft): StageWorkflowDraft {
  return {
    ...draft,
    id: draft.id.trim(),
    label: draft.label.trim(),
    description: draft.description.trim(),
    preferredModelId: draft.preferredModelId.trim(),
    skillIds: [...draft.skillIds],
  };
}

function revisionedStageWorkflowInput(snapshot: StageWorkflowSnapshot) {
  return {
    workspacePath: snapshot.workspacePath,
    expectedRevision: snapshot.revision,
    expectedModelCatalogRevision: snapshot.modelCatalogRevision,
    expectedSkillCatalogRevision: snapshot.skillCatalogRevision,
  };
}
