export type ProviderKind = 'built-in' | 'custom';

/**
 * The wire protocol a Model speaks. Protocol belongs to the Model: the owning
 * Provider only shares the connection (API root address + credential), so a
 * single Provider can host Models with different protocols.
 */
export type ModelProtocol =
  | 'openai-completions'
  | 'openai-responses'
  | 'anthropic-messages'
  | 'claude-code-cli'
  | 'codex-cli';

export const MODEL_PROTOCOLS: readonly ModelProtocol[] = [
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
  'claude-code-cli',
  'codex-cli',
];

export function isCliModelProtocol(protocol: ModelProtocol): boolean {
  return protocol === 'claude-code-cli' || protocol === 'codex-cli';
}

export interface CliAgentDetection {
  id: string;
  displayName: string;
  protocol: ModelProtocol;
  defaultBaseUrl: string;
  installed: boolean;
  executablePath: string | null;
  version: string | null;
}

export interface RemoteDaemonHealth {
  ok: boolean;
  service: string;
  version: string;
  hostname: string;
  os: string;
  defaultWorkspace: string | null;
  clis: CliAgentDetection[];
}

export type ModelProtocolSuggestionSource =
  | 'provider-model-exact'
  | 'provider-catalog-uniform'
  | 'global-model-consensus';

export const MODEL_PROTOCOL_SUGGESTION_SOURCES: readonly ModelProtocolSuggestionSource[] = [
  'provider-model-exact',
  'provider-catalog-uniform',
  'global-model-consensus',
];

/**
 * Catalog-derived protocol prefill for a Model form or discovery candidate.
 * Always advisory: the user can override it, and the value saved on the Model
 * is what actually runs.
 */
export interface ModelProtocolSuggestion {
  protocol: ModelProtocol;
  source: ModelProtocolSuggestionSource;
  catalogVersion: string;
}

export type ProviderCredentialStatus = 'missing' | 'configured' | 'needs-attention';

export type ProviderCredentialSource = 'fixture' | 'mock-entry' | 'mock-import' | 'keystore';

export const MODEL_ROLE_KEYS = [
  'judge',
  'direct',
  'plan',
  'execute',
  'review',
  'search',
] as const;

export type ModelRole = typeof MODEL_ROLE_KEYS[number];

export type ModelRoles = Record<ModelRole, string | null>;

/**
 * Roles a user may route explicitly. `search` always follows the default model,
 * so the routing editor exposes this strict subset of the role catalog.
 */
export const CONFIGURABLE_MODEL_ROLE_KEYS = [
  'judge',
  'direct',
  'plan',
  'execute',
  'review',
] as const satisfies readonly ModelRole[];

export type ConfigurableModelRole = typeof CONFIGURABLE_MODEL_ROLE_KEYS[number];

/**
 * Named role groupings behind the routing editor's simplified controls and the
 * explanation previews. They live beside the role catalog so the view renders
 * typed data instead of re-declaring which roles a task shape touches.
 */
export const MODEL_ROLE_GROUPS = {
  answer: ['judge', 'direct'],
  reasoning: ['judge', 'plan'],
  complex: ['judge', 'plan', 'execute', 'review'],
  execute: ['execute'],
  review: ['review'],
} as const satisfies Record<string, readonly ConfigurableModelRole[]>;

export type ModelRoleGroupKey = keyof typeof MODEL_ROLE_GROUPS;

export interface ProviderCredentialState {
  status: ProviderCredentialStatus;
  source: ProviderCredentialSource | null;
  updatedAt: string | null;
}

export interface ProviderModelSettingsCapabilities {
  mutations: 'simulated' | 'real';
  credentials: 'status-only' | 'keystore';
  import: 'simulated' | 'real';
}

export interface ProviderModelDefinition {
  id: string;
  providerId: string;
  label: string;
  description: string;
  contextWindow?: number | null;
  maxTokens?: number | null;
  /** Optional sampling default; `null`/`undefined` never sends the key. */
  temperature?: number | null;
  topP?: number | null;
  enabled: boolean;
  /** Required: the wire protocol this Model speaks. */
  protocol: ModelProtocol;
}

export interface ProviderModelDiscoveryInput {
  providerId: string;
  baseUrl: string;
  credential?: string;
}

export interface ProviderModelDiscoveryCandidate {
  id: string;
  label: string | null;
  contextWindow?: number | null;
  maxTokens?: number | null;
  /** Local catalog prefill; `null` means the model must be classified by hand. */
  protocolSuggestion: ModelProtocolSuggestion | null;
}

export interface ProviderModelDiscoveryResult {
  models: ProviderModelDiscoveryCandidate[];
}

export interface ProviderDefinition {
  id: string;
  kind: ProviderKind;
  displayName: string;
  /** API ROOT address: each Model's protocol adapter appends its own endpoint. */
  baseUrl: string;
  credential: ProviderCredentialState;
  models: ProviderModelDefinition[];
}

export interface ProviderModelSettingsSnapshot {
  revision: number;
  capabilities: ProviderModelSettingsCapabilities;
  defaultModelId: string;
  modelRoles: ModelRoles;
  providers: ProviderDefinition[];
}

export interface CreateProviderMutationInput {
  action: 'create-provider';
  expectedRevision: number;
  provider: {
    id: string;
    displayName: string;
    baseUrl: string;
    /** @deprecated accepted for legacy callers and ignored */
    enabled?: boolean;
  };
}

export interface UpdateProviderMutationInput {
  action: 'update-provider';
  expectedRevision: number;
  providerId: string;
  displayName: string;
  baseUrl: string;
  /** @deprecated accepted for legacy callers and ignored */
  enabled?: boolean;
}

export interface RemoveProviderMutationInput {
  action: 'remove-provider';
  expectedRevision: number;
  providerId: string;
}

export interface UpsertModelMutationInput {
  action: 'upsert-model';
  expectedRevision: number;
  providerId: string;
  model: {
    id: string;
    label: string;
    description: string;
    contextWindow?: number | null;
    maxTokens?: number | null;
    temperature?: number | null;
    topP?: number | null;
    enabled: boolean;
    protocol: ModelProtocol;
  };
}

export interface RemoveModelMutationInput {
  action: 'remove-model';
  expectedRevision: number;
  providerId: string;
  modelId: string;
}

export interface SetDefaultModelMutationInput {
  action: 'set-default-model';
  expectedRevision: number;
  modelId: string;
}

export interface SetModelRolesMutationInput {
  action: 'set-model-roles';
  expectedRevision: number;
  roles: ModelRoles;
}

export interface SetCredentialMutationInput {
  action: 'set-credential';
  expectedRevision: number;
  providerId: string;
  secret: string;
}

export interface ClearCredentialMutationInput {
  action: 'clear-credential';
  expectedRevision: number;
  providerId: string;
}

export type ProviderModelMutationInput =
  | CreateProviderMutationInput
  | UpdateProviderMutationInput
  | RemoveProviderMutationInput
  | UpsertModelMutationInput
  | RemoveModelMutationInput
  | SetDefaultModelMutationInput
  | SetModelRolesMutationInput
  | SetCredentialMutationInput
  | ClearCredentialMutationInput;

export type RetriableProviderModelMutationInput = Exclude<
  ProviderModelMutationInput,
  SetCredentialMutationInput
>;

export interface ProviderModelImportInput {
  sourceText: string;
}

export interface ApplyProviderModelImportInput {
  previewId: string;
  expectedRevision: number;
}

export interface ProviderModelImportCounts {
  providersCreated: number;
  providersUpdated: number;
  modelsCreated: number;
  modelsUpdated: number;
  unchanged: number;
  credentialChanges: number;
}

export interface ProviderModelImportIssue {
  code: string;
  message: string;
  providerId: string | null;
  modelId: string | null;
}

export interface ProviderModelImportPreview {
  id: string;
  baseRevision: number;
  canApply: boolean;
  hasChanges: boolean;
  counts: ProviderModelImportCounts;
  conflicts: ProviderModelImportIssue[];
  warnings: ProviderModelImportIssue[];
  clearedRoles: ModelRole[];
}

export interface ApplyProviderModelImportResult {
  snapshot: ProviderModelSettingsSnapshot;
  clearedRoles: ModelRole[];
}

export type ProviderModelImportPending = 'preview' | 'apply';

export const MAX_PROVIDER_ID_LENGTH = 64;
export const MAX_PROVIDER_NAME_LENGTH = 80;
export const MAX_PROVIDER_BASE_URL_LENGTH = 512;
export const MAX_PROVIDER_MODEL_ID_LENGTH = 96;
export const MAX_PROVIDER_MODEL_LABEL_LENGTH = 80;
export const MAX_PROVIDER_MODEL_DESCRIPTION_LENGTH = 240;
export const MAX_PROVIDER_MODEL_CAPACITY = 10_000_000_000;
export const MIN_PROVIDER_CREDENTIAL_LENGTH = 8;
export const MAX_PROVIDER_CREDENTIAL_LENGTH = 4_096;
export const MAX_PROVIDER_IMPORT_LENGTH = 100_000;

const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/;

export function cloneProviderCredentialState(state: ProviderCredentialState): ProviderCredentialState {
  return { ...state };
}

export function cloneProviderModelDefinition(model: ProviderModelDefinition): ProviderModelDefinition {
  return { ...model };
}

export function cloneProviderDefinition(provider: ProviderDefinition): ProviderDefinition {
  return {
    ...provider,
    credential: cloneProviderCredentialState(provider.credential),
    models: provider.models.map(cloneProviderModelDefinition),
  };
}

export function cloneProviderModelSettingsSnapshot(
  snapshot: ProviderModelSettingsSnapshot,
): ProviderModelSettingsSnapshot {
  return {
    revision: snapshot.revision,
    capabilities: { ...snapshot.capabilities },
    defaultModelId: snapshot.defaultModelId,
    modelRoles: { ...snapshot.modelRoles },
    providers: snapshot.providers.map(cloneProviderDefinition),
  };
}

export function cloneProviderModelImportPreview(
  preview: ProviderModelImportPreview,
): ProviderModelImportPreview {
  return {
    ...preview,
    counts: { ...preview.counts },
    conflicts: preview.conflicts.map((issue) => ({ ...issue })),
    warnings: preview.warnings.map((issue) => ({ ...issue })),
    clearedRoles: [...preview.clearedRoles],
  };
}

export function projectProviderModelComposerCatalog(
  snapshot: ProviderModelSettingsSnapshot,
): ChatComposerModelCatalog {
  const models = snapshot.providers.flatMap((provider) => provider.models
    .filter((model) => model.enabled)
    .map((model) => ({
      id: model.id,
      providerId: provider.id,
      label: model.label,
      description: model.description,
      credentialReady: isCliModelProtocol(model.protocol) || provider.credential.status === 'configured',
    })));
  // Empty configurations are legitimate: the user has not added a Provider or
  // Model yet. Fall back to the first available Model when the recorded default
  // no longer resolves, mirroring the backend catalog projection.
  const defaultModelId = models.some((model) => model.id === snapshot.defaultModelId)
    ? snapshot.defaultModelId
    : models.at(0)?.id ?? '';
  return {
    models: models.map((model) => ({ ...model })),
    defaultModelId,
  };
}

export function cloneRetriableProviderModelMutation(
  input: ProviderModelMutationInput,
): RetriableProviderModelMutationInput | null {
  switch (input.action) {
    case 'create-provider':
      return { ...input, provider: { ...input.provider } };
    case 'update-provider':
    case 'remove-provider':
    case 'remove-model':
    case 'set-default-model':
    case 'clear-credential':
      return { ...input };
    case 'set-model-roles':
      return { ...input, roles: { ...input.roles } };
    case 'upsert-model':
      return { ...input, model: { ...input.model } };
    case 'set-credential':
      return null;
    default:
      return assertNever(input);
  }
}

export function providerModelMutationValidationError(input: ProviderModelMutationInput): string | null {
  if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 1) {
    return 'Provider settings expected revision must be positive';
  }
  switch (input.action) {
    case 'create-provider':
      return providerDraftValidationError(input.provider);
    case 'update-provider':
      return providerIdValidationError(input.providerId)
        ?? displayNameValidationError(input.displayName)
        ?? baseUrlValidationError(input.baseUrl);
    case 'remove-provider':
    case 'clear-credential':
      return providerIdValidationError(input.providerId);
    case 'upsert-model':
      return providerIdValidationError(input.providerId)
        ?? modelDraftValidationError(input.model);
    case 'remove-model':
      return providerIdValidationError(input.providerId)
        ?? modelIdValidationError(input.modelId);
    case 'set-default-model':
      return modelIdValidationError(input.modelId);
    case 'set-model-roles':
      return modelRolesValidationError(input.roles);
    case 'set-credential': {
      const providerError = providerIdValidationError(input.providerId);
      if (providerError) return providerError;
      if (
        typeof input.secret !== 'string'
        || input.secret.trim().length < MIN_PROVIDER_CREDENTIAL_LENGTH
        || input.secret.length > MAX_PROVIDER_CREDENTIAL_LENGTH
      ) {
        return 'Provider credential must satisfy the configured length bounds';
      }
      return null;
    }
    default:
      return assertNever(input);
  }
}

export function providerModelSettingsSnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Provider settings snapshot must be an object';
  if (!Number.isInteger(value.revision) || (value.revision as number) < 1) {
    return 'Provider settings revision must be positive';
  }
  if (!isRecord(value.capabilities)) return 'Provider settings capabilities must be an object';
  if (
    !['simulated', 'real'].includes(value.capabilities.mutations as string)
    || !['status-only', 'keystore'].includes(value.capabilities.credentials as string)
    || !['simulated', 'real'].includes(value.capabilities.import as string)
  ) {
    return 'Provider settings capabilities are invalid';
  }
  // An empty catalog is a valid state: Providers and Models are user supplied,
  // and `defaultModelId` is '' until one exists.
  if (typeof value.defaultModelId !== 'string' || !Array.isArray(value.providers)) {
    return 'Provider settings require Providers and a default Model';
  }
  if (value.defaultModelId !== '' && !canonicalText(value.defaultModelId)) {
    return 'Provider settings require Providers and a default Model';
  }

  const providerIds = new Set<string>();
  const modelIds = new Set<string>();
  const enabledModelIds = new Set<string>();
  let defaultModelEnabled = false;
  for (const providerValue of value.providers) {
    if (!isRecord(providerValue)) return 'Provider settings contain an invalid Provider';
    const providerIdError = providerIdValidationError(providerValue.id);
    if (providerIdError) return providerIdError;
    const providerId = providerValue.id as string;
    if (providerIds.has(providerId)) return 'Provider settings Provider IDs must be unique';
    providerIds.add(providerId);
    if (providerValue.kind !== 'built-in' && providerValue.kind !== 'custom') {
      return 'Provider settings Provider kind is invalid';
    }
    const displayNameError = displayNameValidationError(providerValue.displayName);
    if (displayNameError) return displayNameError;
    const urlError = baseUrlValidationError(providerValue.baseUrl);
    if (urlError) return urlError;
    const credentialError = credentialValidationError(providerValue.credential);
    if (credentialError) return credentialError;
    if (!Array.isArray(providerValue.models)) return 'Provider models must be an array';
    for (const modelValue of providerValue.models) {
      if (!isRecord(modelValue)) return 'Provider settings contain an invalid Model';
      const modelIdError = modelIdValidationError(modelValue.id);
      if (modelIdError) return modelIdError;
      const modelId = modelValue.id as string;
      if (modelIds.has(modelId)) return 'Provider settings Model IDs must be unique';
      modelIds.add(modelId);
      if (modelValue.providerId !== providerId) return 'Provider settings Model owner is invalid';
      const labelError = modelLabelValidationError(modelValue.label);
      if (labelError) return labelError;
      const descriptionError = modelDescriptionValidationError(modelValue.description);
      if (descriptionError) return descriptionError;
      const capacityError = modelCapacityValidationError(modelValue.contextWindow)
        ?? modelCapacityValidationError(modelValue.maxTokens);
      if (capacityError) return capacityError;
      const samplingError = modelSamplingValidationError(modelValue.temperature, MAX_PROVIDER_MODEL_TEMPERATURE)
        ?? modelSamplingValidationError(modelValue.topP, MAX_PROVIDER_MODEL_TOP_P);
      if (samplingError) return samplingError;
      if (typeof modelValue.enabled !== 'boolean') return 'Model enabled state must be boolean';
      // Every persisted Model must carry an explicit, supported protocol:
      // there is no provider default to inherit and no runtime fallback.
      const modelProtocolError = modelProtocolValidationError(modelValue.protocol);
      if (modelProtocolError) return modelProtocolError;
      if (
        modelValue.id === value.defaultModelId
        && modelValue.enabled
      ) {
        defaultModelEnabled = true;
      }
      if (modelValue.enabled) enabledModelIds.add(modelId);
    }
  }
  if (value.defaultModelId !== '' && !defaultModelEnabled) return 'Provider settings default Model must be enabled';
  const rolesError = modelRolesValidationError(value.modelRoles, enabledModelIds);
  if (rolesError) return rolesError;
  return null;
}

export function providerModelImportPreviewValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Provider import preview must be an object';
  if (!canonicalText(value.id)) return 'Provider import preview ID is invalid';
  if (!Number.isInteger(value.baseRevision) || (value.baseRevision as number) < 1) {
    return 'Provider import preview revision must be positive';
  }
  if (typeof value.canApply !== 'boolean' || typeof value.hasChanges !== 'boolean') {
    return 'Provider import preview flags are invalid';
  }
  if (!isRecord(value.counts)) return 'Provider import preview counts are invalid';
  for (const key of [
    'providersCreated',
    'providersUpdated',
    'modelsCreated',
    'modelsUpdated',
    'unchanged',
    'credentialChanges',
  ]) {
    const count = value.counts[key];
    if (!Number.isInteger(count) || (count as number) < 0) {
      return 'Provider import preview counts must be non-negative integers';
    }
  }
  if (!Array.isArray(value.conflicts) || !Array.isArray(value.warnings)) {
    return 'Provider import preview issues must be arrays';
  }
  if (
    !Array.isArray(value.clearedRoles)
    || value.clearedRoles.some((role) => !MODEL_ROLE_KEYS.includes(role as ModelRole))
    || new Set(value.clearedRoles).size !== value.clearedRoles.length
  ) {
    return 'Provider import preview cleared roles are invalid';
  }
  for (const issue of [...value.conflicts, ...value.warnings]) {
    const issueError = importIssueValidationError(issue);
    if (issueError) return issueError;
  }
  if (value.conflicts.length > 0 && value.canApply) {
    return 'Provider import preview with conflicts cannot be applied';
  }
  return null;
}

export function providerCredentialStatusLabel(status: ProviderCredentialStatus): string {
  switch (status) {
    case 'missing':
      return '未配置';
    case 'configured':
      return '已配置';
    case 'needs-attention':
      return '需要处理';
    default:
      return assertNever(status);
  }
}

export function providerKindLabel(kind: ProviderKind): string {
  return kind === 'built-in' ? '内置 Provider' : '自定义 Provider';
}

function providerDraftValidationError(value: {
  id: string;
  displayName: string;
  baseUrl: string;
}): string | null {
  return providerIdValidationError(value.id)
    ?? displayNameValidationError(value.displayName)
    ?? baseUrlValidationError(value.baseUrl);
}

function modelProtocolValidationError(value: unknown): string | null {
  if (!MODEL_PROTOCOLS.includes(value as ModelProtocol)) {
    return 'Model protocol is invalid';
  }
  return null;
}

export function modelRolesValidationError(
  value: unknown,
  enabledModelIds?: ReadonlySet<string>,
): string | null {
  if (!isRecord(value)) return 'Provider settings Model roles must be an object';
  const keys = Object.keys(value);
  if (
    keys.length !== MODEL_ROLE_KEYS.length
    || keys.some((key) => !MODEL_ROLE_KEYS.includes(key as ModelRole))
  ) {
    return 'Provider settings Model roles must contain the canonical role set';
  }
  for (const role of MODEL_ROLE_KEYS) {
    const modelId = value[role];
    if (modelId === null) continue;
    const idError = modelIdValidationError(modelId);
    if (idError) return `Provider settings Model role ${role} is invalid`;
    if (enabledModelIds && !enabledModelIds.has(modelId as string)) {
      return `Provider settings Model role ${role} must target an enabled Model`;
    }
  }
  return null;
}

function modelDraftValidationError(value: {
  id: string;
  label: string;
  description: string;
  contextWindow?: number | null;
  maxTokens?: number | null;
  temperature?: number | null;
  topP?: number | null;
  protocol: ModelProtocol;
}): string | null {
  return modelIdValidationError(value.id)
    ?? modelLabelValidationError(value.label)
    ?? modelDescriptionValidationError(value.description)
    ?? modelCapacityValidationError(value.contextWindow)
    ?? modelCapacityValidationError(value.maxTokens)
    ?? modelSamplingValidationError(value.temperature, MAX_PROVIDER_MODEL_TEMPERATURE)
    ?? modelSamplingValidationError(value.topP, MAX_PROVIDER_MODEL_TOP_P)
    ?? modelProtocolValidationError(value.protocol);
}

function providerIdValidationError(value: unknown): string | null {
  if (
    !canonicalText(value)
    || (value as string).length > MAX_PROVIDER_ID_LENGTH
    || !PROVIDER_ID_PATTERN.test(value as string)
  ) {
    return 'Provider ID is invalid';
  }
  return null;
}

function modelIdValidationError(value: unknown): string | null {
  if (
    !canonicalText(value)
    || (value as string).length > MAX_PROVIDER_MODEL_ID_LENGTH
    || !MODEL_ID_PATTERN.test(value as string)
  ) {
    return 'Model ID is invalid';
  }
  return null;
}

function displayNameValidationError(value: unknown): string | null {
  if (!canonicalText(value) || (value as string).length > MAX_PROVIDER_NAME_LENGTH) {
    return 'Provider display name is invalid';
  }
  return null;
}

/** Base URLs are API ROOT addresses: each protocol adapter appends its own
 * endpoint (`/chat/completions`, `/responses`, `/v1/messages`), so the known
 * full-endpoint suffixes are rejected up front. */
const BASE_URL_ENDPOINT_SUFFIXES = ['/chat/completions', '/responses', '/messages'] as const;

function baseUrlValidationError(value: unknown): string | null {
  if (!canonicalText(value) || (value as string).length > MAX_PROVIDER_BASE_URL_LENGTH) {
    return 'Provider Base URL is invalid';
  }
  let isCliScheme = false;
  try {
    const url = new URL(value as string);
    if (url.protocol === 'cli:') {
      const cliHost = url.hostname || url.pathname.replace(/^\/+/, '').split('/')[0] || '';
      if (!cliHost.trim()) return 'Provider Base URL is invalid';
      isCliScheme = true;
    } else if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return 'Provider Base URL must use HTTP, HTTPS, or CLI';
    }
  } catch {
    return 'Provider Base URL is invalid';
  }
  if (!isCliScheme && BASE_URL_ENDPOINT_SUFFIXES.some((suffix) => (value as string).replace(/\/+$/, '').endsWith(suffix))) {
    return 'Provider Base URL must be an API root, not a full endpoint';
  }
  return null;
}

function modelLabelValidationError(value: unknown): string | null {
  if (!canonicalText(value) || (value as string).length > MAX_PROVIDER_MODEL_LABEL_LENGTH) {
    return 'Model label is invalid';
  }
  return null;
}

function modelDescriptionValidationError(value: unknown): string | null {
  if (
    typeof value !== 'string'
    || value !== value.trim()
    || value.length > MAX_PROVIDER_MODEL_DESCRIPTION_LENGTH
  ) {
    return 'Model description is invalid';
  }
  return null;
}

function modelCapacityValidationError(value: unknown): string | null {
  if (
    value !== null
    && value !== undefined
    && (!Number.isSafeInteger(value) || (value as number) <= 0 || (value as number) > MAX_PROVIDER_MODEL_CAPACITY)
  ) {
    return 'Model capacity must be a positive safe integer';
  }
  return null;
}

/** Sampling bounds shared with the backend validator: temperature (0, 2] and
 * top_p (0, 1]. `null`/`undefined` mean "field never sent". Zero is rejected
 * like the Rust side. */
export const MAX_PROVIDER_MODEL_TEMPERATURE = 2;
export const MAX_PROVIDER_MODEL_TOP_P = 1;

function modelSamplingValidationError(value: unknown, max: number): string | null {
  if (
    value !== null
    && value !== undefined
    && (typeof value !== 'number' || !Number.isFinite(value) || (value as number) <= 0 || (value as number) > max)
  ) {
    return 'Model sampling value must be a positive decimal within its range';
  }
  return null;
}

function credentialValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'Provider credential state is invalid';
  if (value.status !== 'missing' && value.status !== 'configured' && value.status !== 'needs-attention') {
    return 'Provider credential status is invalid';
  }
  if (value.status === 'missing') {
    if (value.source !== null || value.updatedAt !== null) {
      return 'Missing Provider credential cannot have source metadata';
    }
    return null;
  }
  if (
    value.source !== 'fixture'
    && value.source !== 'mock-entry'
    && value.source !== 'mock-import'
    && value.source !== 'keystore'
  ) {
    return 'Provider credential source is invalid';
  }
  if (!validTimestamp(value.updatedAt)) return 'Provider credential timestamp is invalid';
  return null;
}

function importIssueValidationError(value: unknown): string | null {
  if (!isRecord(value) || !canonicalText(value.code) || !canonicalText(value.message)) {
    return 'Provider import issue is invalid';
  }
  if (value.providerId !== null && !canonicalText(value.providerId)) {
    return 'Provider import issue Provider ID is invalid';
  }
  if (value.modelId !== null && !canonicalText(value.modelId)) {
    return 'Provider import issue Model ID is invalid';
  }
  return null;
}

function canonicalText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value === value.trim();
}

function validTimestamp(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(new Date(value).getTime());
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertNever(value: never): never {
  throw new Error(`Unhandled Provider settings value: ${String(value)}`);
}
import type { ChatComposerModelCatalog } from './chatComposer';
