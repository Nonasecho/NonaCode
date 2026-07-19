import type {
  ProviderDefinition,
  ProviderModelDefinition,
  ProviderModelMutationInput,
} from './providerModelSettings';

export interface ProviderDraft {
  displayName: string;
  baseUrl: string;
  enabled: boolean;
}

export interface NewProviderDraft extends ProviderDraft {
  id: string;
}

export interface ModelDraft {
  id: string;
  label: string;
  description: string;
  enabled: boolean;
}

export function createEmptyProviderDraft(): NewProviderDraft {
  return { id: '', displayName: '', baseUrl: '', enabled: true };
}

export function createEmptyModelDraft(): ModelDraft {
  return { id: '', label: '', description: '', enabled: true };
}

export function providerDraftFromDefinition(provider: ProviderDefinition): ProviderDraft {
  return {
    displayName: provider.displayName,
    baseUrl: provider.baseUrl,
    enabled: provider.enabled,
  };
}

export function modelDraftFromDefinition(model: ProviderModelDefinition): ModelDraft {
  return {
    id: model.id,
    label: model.label,
    description: model.description,
    enabled: model.enabled,
  };
}

export function createProviderMutation(
  expectedRevision: number,
  draft: NewProviderDraft,
): ProviderModelMutationInput {
  return {
    action: 'create-provider',
    expectedRevision,
    provider: {
      id: draft.id.trim(),
      displayName: draft.displayName.trim(),
      baseUrl: draft.baseUrl.trim(),
      enabled: draft.enabled,
    },
  };
}

export function updateProviderMutation(
  expectedRevision: number,
  providerId: string,
  draft: ProviderDraft,
): ProviderModelMutationInput {
  return {
    action: 'update-provider',
    expectedRevision,
    providerId,
    displayName: draft.displayName.trim(),
    baseUrl: draft.baseUrl.trim(),
    enabled: draft.enabled,
  };
}

export function removeProviderMutation(expectedRevision: number, providerId: string): ProviderModelMutationInput {
  return { action: 'remove-provider', expectedRevision, providerId };
}

export function upsertModelMutation(
  expectedRevision: number,
  providerId: string,
  draft: ModelDraft,
): ProviderModelMutationInput {
  return {
    action: 'upsert-model',
    expectedRevision,
    providerId,
    model: {
      id: draft.id.trim(),
      label: draft.label.trim(),
      description: draft.description.trim(),
      enabled: draft.enabled,
    },
  };
}

export function toggleModelMutation(
  expectedRevision: number,
  providerId: string,
  model: ProviderModelDefinition,
): ProviderModelMutationInput {
  return upsertModelMutation(expectedRevision, providerId, {
    ...modelDraftFromDefinition(model),
    enabled: !model.enabled,
  });
}

export function removeModelMutation(
  expectedRevision: number,
  providerId: string,
  modelId: string,
): ProviderModelMutationInput {
  return { action: 'remove-model', expectedRevision, providerId, modelId };
}

export function setDefaultModelMutation(expectedRevision: number, modelId: string): ProviderModelMutationInput {
  return { action: 'set-default-model', expectedRevision, modelId };
}

export function setCredentialMutation(
  expectedRevision: number,
  providerId: string,
  secret: string,
): ProviderModelMutationInput {
  return { action: 'set-credential', expectedRevision, providerId, secret };
}

export function clearCredentialMutation(expectedRevision: number, providerId: string): ProviderModelMutationInput {
  return { action: 'clear-credential', expectedRevision, providerId };
}
