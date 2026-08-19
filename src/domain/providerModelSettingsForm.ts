import type {
  ProviderDefinition,
  ProviderModelDiscoveryCandidate,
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
  contextWindow: string;
  maxTokens: string;
  enabled: boolean;
}

export function createEmptyProviderDraft(): NewProviderDraft {
  return { id: '', displayName: '', baseUrl: '', enabled: true };
}

export function createEmptyModelDraft(): ModelDraft {
  return { id: '', label: '', description: '', contextWindow: '', maxTokens: '', enabled: true };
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
    contextWindow: formatModelCapacity(model.contextWindow),
    maxTokens: formatModelCapacity(model.maxTokens),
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
      contextWindow: parseModelCapacity(draft.contextWindow),
      maxTokens: parseModelCapacity(draft.maxTokens),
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

export function modelDraftFromDiscoveryCandidate(candidate: ProviderModelDiscoveryCandidate): ModelDraft {
  return {
    id: candidate.id,
    label: candidate.label?.trim() || candidate.id,
    description: '',
    contextWindow: formatModelCapacity(candidate.contextWindow),
    maxTokens: formatModelCapacity(candidate.maxTokens),
    enabled: true,
  };
}

export function parseModelCapacity(value: string): number | null {
  const normalized = value.trim().toUpperCase();
  if (!normalized) return null;
  const match = /^(\d+(?:\.\d+)?)\s*([KM])?$/.exec(normalized);
  if (!match) return Number.NaN;
  const scale = match[2] === 'M' ? 1_000_000 : match[2] === 'K' ? 1_000 : 1;
  const parsed = Number(match[1]) * scale;
  return Number.isSafeInteger(parsed) ? parsed : Number.NaN;
}

export function formatModelCapacity(value: number | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (value % 1_000_000 === 0) return `${value / 1_000_000}M`;
  if (value % 1_000 === 0) return `${value / 1_000}K`;
  return String(value);
}
