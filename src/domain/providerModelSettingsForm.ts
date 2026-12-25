import type {
  ModelProtocol,
  ProviderDefinition,
  ProviderModelDiscoveryCandidate,
  ProviderModelDefinition,
  ModelRoles,
  ProviderModelMutationInput,
} from './providerModelSettings';
import { MAX_PROVIDER_ID_LENGTH } from './providerModelSettings';

export interface ProviderDraft {
  displayName: string;
  baseUrl: string;
}

/**
 * A Provider being created. The id is not part of the draft: the settings
 * surface derives it from the display name (see {@link deriveProviderId}) so
 * the user never has to invent an identifier that only the request layer and
 * the credential store ever read.
 */
export type NewProviderDraft = ProviderDraft;

export interface ModelDraft {
  id: string;
  label: string;
  description: string;
  contextWindow: string;
  maxTokens: string;
  /** Raw form text for the optional sampling defaults; '' = not configured. */
  temperature: string;
  topP: string;
  enabled: boolean;
  /**
   * The form-state protocol slot. `''` means "not chosen yet": the empty
   * value is the required initial state for unknown models and blocks saving
   * until the user picks one (or accepts a catalog prefill). It is never a
   * default protocol.
   */
  protocol: ModelProtocol | '';
}

export function createEmptyProviderDraft(): NewProviderDraft {
  return { displayName: '', baseUrl: '' };
}

/**
 * Derive a Provider id from its display name, so the create form can ask for a
 * name alone. The result satisfies the Provider id grammar
 * (`/^[a-z0-9][a-z0-9._-]*$/`) and is made unique against `taken` by appending
 * a counter — ids are permanent and address stored credentials, so silently
 * colliding with an existing Provider would rebind its key.
 *
 * A name with nothing usable in it (only punctuation, or only non-ASCII such as
 * Chinese) still has to yield a legal id, hence the `provider` fallback.
 */
export function deriveProviderId(displayName: string, taken: readonly string[] = []): string {
  const slug = displayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_PROVIDER_ID_LENGTH);
  const base = slug.length > 0 ? slug : 'provider';
  if (!taken.includes(base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    // Trim the stem rather than the counter so the result stays within the id
    // bound and stays unique.
    const tail = `-${suffix}`;
    const candidate = `${base.slice(0, MAX_PROVIDER_ID_LENGTH - tail.length)}${tail}`;
    if (!taken.includes(candidate)) return candidate;
  }
}

export function createEmptyModelDraft(): ModelDraft {
  // The protocol starts empty: it is a required, user-visible choice, and
  // preselecting Completions would silently misroute unknown models.
  return {
    id: '',
    label: '',
    description: '',
    contextWindow: '',
    maxTokens: '',
    temperature: '',
    topP: '',
    enabled: true,
    protocol: '',
  };
}

export function providerDraftFromDefinition(provider: ProviderDefinition): ProviderDraft {
  return {
    displayName: provider.displayName,
    baseUrl: provider.baseUrl,
  };
}

export function modelDraftFromDefinition(model: ProviderModelDefinition): ModelDraft {
  return {
    id: model.id,
    label: model.label,
    description: model.description,
    contextWindow: formatModelCapacity(model.contextWindow),
    maxTokens: formatModelCapacity(model.maxTokens),
    temperature: formatModelSampling(model.temperature),
    topP: formatModelSampling(model.topP),
    enabled: model.enabled,
    protocol: model.protocol,
  };
}

export function createProviderMutation(
  expectedRevision: number,
  draft: NewProviderDraft,
  takenIds: readonly string[] = [],
): ProviderModelMutationInput {
  return {
    action: 'create-provider',
    expectedRevision,
    provider: {
      id: deriveProviderId(draft.displayName.trim(), takenIds),
      displayName: draft.displayName.trim(),
      baseUrl: draft.baseUrl.trim(),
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
      label: draft.label.trim() || draft.id.trim(),
      description: draft.description.trim(),
      contextWindow: parseModelCapacity(draft.contextWindow),
      maxTokens: parseModelCapacity(draft.maxTokens),
      temperature: parseModelSampling(draft.temperature),
      topP: parseModelSampling(draft.topP),
      enabled: draft.enabled,
      // The empty form value rides along so callers can validate the built
      // mutation (domain validation rejects it before any dispatch); the
      // backend additionally fails closed during deserialization. It is
      // never a default.
      protocol: draft.protocol as ModelProtocol,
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

export function setModelRolesMutation(
  expectedRevision: number,
  roles: ModelRoles,
): ProviderModelMutationInput {
  return { action: 'set-model-roles', expectedRevision, roles: { ...roles } };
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
    temperature: '',
    topP: '',
    enabled: true,
    // Catalog prefill: present and overridable, not a silent default. Models
    // without a suggestion keep the empty value so adoption is blocked until
    // the user chooses a protocol.
    protocol: candidate.protocolSuggestion?.protocol ?? '',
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

/** Decimal sampling text → number. `''` → null (never send); anything not a
 * plain finite decimal → NaN so the domain validator rejects the mutation. */
export function parseModelSampling(value: string): number | null {
  const normalized = value.trim();
  if (!normalized) return null;
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) return Number.NaN;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

/** Sampling number → editable decimal text. Trimmed so `0.70` round-trips as
 * `0.7`; null/undefined (never send) back to the empty form value. */
export function formatModelSampling(value: number | null | undefined): string {
  if (value === null || value === undefined) return '';
  return String(value);
}

/** Draft for the optional one-step initial model created with a new Provider. */
export function createQuickModelDraft(modelId: string, protocol: ModelProtocol): ModelDraft {
  return {
    ...createEmptyModelDraft(),
    id: modelId,
    label: modelId,
    protocol,
  };
}
