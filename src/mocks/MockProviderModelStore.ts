import type { ChatComposerModelCatalog } from '../domain/chatComposer';
import type {
  ApplyProviderModelImportInput,
  ApplyProviderModelImportResult,
  ModelRole,
  ModelRoles,
  ModelProtocol,
  ProviderDefinition,
  ProviderKind,
  ProviderModelDefinition,
  ProviderModelImportCounts,
  ProviderModelImportIssue,
  ProviderModelImportPreview,
  ProviderModelMutationInput,
  ProviderModelSettingsSnapshot,
} from '../domain/providerModelSettings';
import {
  MAX_PROVIDER_IMPORT_LENGTH,
  MODEL_PROTOCOLS,
  MODEL_ROLE_KEYS,
  cloneProviderModelImportPreview,
  cloneProviderModelSettingsSnapshot,
  providerModelImportPreviewValidationError,
  providerModelMutationValidationError,
  providerModelSettingsSnapshotValidationError,
  projectProviderModelComposerCatalog,
} from '../domain/providerModelSettings';
import { suggestModelProtocolFromCurrentCatalog } from '../domain/modelProtocolCatalog';
import { createProviderModelSettingsFixture } from './fixtures/providerModelSettingsFixtures';
import type { ScenarioRuntimeLike } from './scenarioRuntime';
import { AppError } from '../shared/types';

interface StoredImportPreview {
  preview: ProviderModelImportPreview;
  staged: ProviderModelSettingsSnapshot | null;
}

interface ImportedModel {
  id: string;
  label: string;
  description: string;
  contextWindow: number | null;
  maxTokens: number | null;
  temperature: number | null;
  topP: number | null;
  enabled: boolean;
  /** Optional in the document; missing values are materialized from the catalog. */
  protocol: ModelProtocol | null;
}

interface ImportedProvider {
  id: string;
  kind: ProviderKind;
  displayName: string;
  baseUrl: string;
  credentialPresent: boolean;
  models: ImportedModel[];
}

interface ImportedDocument {
  providers: ImportedProvider[];
  defaultModelId: string | null;
  modelRoles: ModelRoles | null;
}

export interface ProviderModelCatalogSource {
  getComposerCatalog(): ChatComposerModelCatalog;
}

export interface ProviderModelStoreCapture {
  snapshot: ProviderModelSettingsSnapshot;
  revision: number;
  generation: number;
}

export class MockProviderModelStore implements ProviderModelCatalogSource {
  private snapshot: ProviderModelSettingsSnapshot;
  private previews = new Map<string, StoredImportPreview>();
  private generation = 0;

  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    initialSnapshot: ProviderModelSettingsSnapshot = createProviderModelSettingsFixture(),
  ) {
    const validationError = providerModelSettingsSnapshotValidationError(initialSnapshot);
    if (validationError) throw new Error(validationError);
    this.snapshot = cloneProviderModelSettingsSnapshot(initialSnapshot);
  }

  getGeneration(): number {
    return this.generation;
  }

  assertGeneration(expected: number): void {
    if (expected !== this.generation) {
      throw new AppError('VALIDATION_ERROR', 'Provider settings changed during the operation');
    }
  }

  read(): ProviderModelSettingsSnapshot {
    return cloneProviderModelSettingsSnapshot(this.snapshot);
  }

  captureVersionedSnapshot(): ProviderModelStoreCapture {
    return {
      snapshot: this.read(),
      revision: this.snapshot.revision,
      generation: this.generation,
    };
  }

  assertVersionedSnapshotCurrent(capture: ProviderModelStoreCapture): void {
    if (
      capture.generation !== this.generation
      || capture.revision !== this.snapshot.revision
      || capture.snapshot.revision !== capture.revision
    ) {
      throw new AppError('VALIDATION_ERROR', 'Provider Model catalog changed during the operation');
    }
  }

  getComposerCatalog(): ChatComposerModelCatalog {
    return projectProviderModelComposerCatalog(this.snapshot);
  }

  mutate(input: ProviderModelMutationInput): ProviderModelSettingsSnapshot {
    const inputError = providerModelMutationValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertRevision(input.expectedRevision);

    const next = cloneProviderModelSettingsSnapshot(this.snapshot);
    switch (input.action) {
      case 'create-provider':
        this.createProvider(next, input.provider);
        break;
      case 'update-provider':
        this.updateProvider(next, input);
        break;
      case 'remove-provider':
        this.removeProvider(next, input.providerId);
        break;
      case 'upsert-model':
        this.upsertModel(next, input.providerId, input.model);
        break;
      case 'remove-model':
        this.removeModel(next, input.providerId, input.modelId);
        break;
      case 'set-default-model':
        this.setDefaultModel(next, input.modelId);
        break;
      case 'set-model-roles':
        validateRoleTargets(next, input.roles);
        next.modelRoles = { ...input.roles };
        break;
      case 'set-credential':
        this.setCredential(next, input.providerId, 'mock-entry');
        break;
      case 'clear-credential':
        this.clearCredential(next, input.providerId);
        break;
      default:
        assertNever(input);
    }

    normalizeDefaultModel(next);
    normalizeModelRoles(next);
    const validationError = providerModelSettingsSnapshotValidationError(next);
    if (validationError) throw new AppError('VALIDATION_ERROR', validationError);
    if (settingsEqual(next, this.snapshot)) return this.read();
    next.revision = this.snapshot.revision + 1;
    this.snapshot = cloneProviderModelSettingsSnapshot(next);
    this.previews.clear();
    return this.read();
  }

  previewImport(sourceText: string): ProviderModelImportPreview {
    const document = parseImportDocument(sourceText);
    const staged = cloneProviderModelSettingsSnapshot(this.snapshot);
    const counts = emptyImportCounts();
    const conflicts: ProviderModelImportIssue[] = [];
    const warnings: ProviderModelImportIssue[] = [
      issue('non-destructive', '未在导入文档中出现的 Provider 与 Model 将被保留。'),
    ];

    for (const importedProvider of document.providers) {
      const existingProvider = staged.providers.find((provider) => provider.id === importedProvider.id) ?? null;
      if (existingProvider && existingProvider.kind !== importedProvider.kind) {
        conflicts.push(issue(
          'provider-kind-conflict',
          '导入项不能改变现有 Provider 的内置/自定义类型。',
          importedProvider.id,
        ));
        continue;
      }
      if (!existingProvider && importedProvider.kind !== 'custom') {
        conflicts.push(issue(
          'unknown-built-in-provider',
          '导入不能创建新的内置 Provider。',
          importedProvider.id,
        ));
        continue;
      }

      const provider = existingProvider ?? createImportedProvider(importedProvider);
      let providerChanged = !existingProvider;
      if (!existingProvider) {
        staged.providers.push(provider);
        counts.providersCreated += 1;
      } else {
        providerChanged = assignIfChanged(provider, 'displayName', importedProvider.displayName) || providerChanged;
        if (!credentialOriginsMatch(provider.baseUrl, importedProvider.baseUrl)) {
          provider.credential = { status: 'missing', source: null, updatedAt: null };
          providerChanged = true;
        }
        providerChanged = assignIfChanged(provider, 'baseUrl', importedProvider.baseUrl) || providerChanged;
      }

      if (importedProvider.credentialPresent && provider.credential.status !== 'configured') {
        provider.credential = {
          status: 'configured',
          source: 'mock-import',
          updatedAt: this.runtime.isoNow(),
        };
        counts.credentialChanges += 1;
        providerChanged = true;
      }

      for (const importedModel of importedProvider.models) {
        const modelOwner = findModelOwner(staged, importedModel.id);
        if (modelOwner && modelOwner.id !== provider.id) {
          throw new AppError('VALIDATION_ERROR', `Imported Model belongs to another Provider: ${importedModel.id}`);
        }
        // Missing model protocols are materialized from the same catalog the
        // real backend uses; unresolvable ones block the import.
        const protocol = importedModel.protocol
          ?? suggestModelProtocolFromCurrentCatalog(provider.id, importedModel.id)?.protocol
          ?? null;
        if (!protocol) {
          conflicts.push(issue(
            'model-protocol-unresolved',
            'The model has no protocol and the catalog cannot suggest one; set protocol explicitly.',
            provider.id,
            importedModel.id,
          ));
          continue;
        }
        const existingModel = provider.models.find((model) => model.id === importedModel.id) ?? null;
        if (!existingModel) {
          provider.models.push({ ...importedModel, protocol, providerId: provider.id });
          counts.modelsCreated += 1;
          providerChanged = true;
          continue;
        }
        let modelChanged = false;
        modelChanged = assignIfChanged(existingModel, 'label', importedModel.label) || modelChanged;
        modelChanged = assignIfChanged(existingModel, 'description', importedModel.description) || modelChanged;
        modelChanged = assignIfChanged(existingModel, 'contextWindow', importedModel.contextWindow) || modelChanged;
        modelChanged = assignIfChanged(existingModel, 'maxTokens', importedModel.maxTokens) || modelChanged;
        modelChanged = assignIfChanged(existingModel, 'temperature', importedModel.temperature) || modelChanged;
        modelChanged = assignIfChanged(existingModel, 'topP', importedModel.topP) || modelChanged;
        modelChanged = assignIfChanged(existingModel, 'enabled', importedModel.enabled) || modelChanged;
        modelChanged = assignIfChanged(existingModel, 'protocol', protocol) || modelChanged;
        if (modelChanged) {
          counts.modelsUpdated += 1;
          providerChanged = true;
        } else {
          counts.unchanged += 1;
        }
      }

      if (existingProvider) {
        if (providerChanged) counts.providersUpdated += 1;
        else counts.unchanged += 1;
      }
    }

    if (document.defaultModelId !== null) {
      const importedDefault = findModel(staged, document.defaultModelId);
      if (!importedDefault?.model.enabled) {
        throw new AppError('VALIDATION_ERROR', 'Imported default Model must be enabled');
      }
      staged.defaultModelId = document.defaultModelId;
    }
    const previousRoles = { ...staged.modelRoles };
    const clearedRoles = document.modelRoles === null
      ? unavailableModelRoles(staged)
      : MODEL_ROLE_KEYS.filter((role) => previousRoles[role] !== null && document.modelRoles?.[role] === null);
    if (document.modelRoles !== null) {
      validateRoleTargets(staged, document.modelRoles, previousRoles);
      staged.modelRoles = { ...document.modelRoles };
    }
    normalizeDefaultModel(staged);
    normalizeModelRoles(staged);
    const stagedError = providerModelSettingsSnapshotValidationError(staged);
    if (stagedError) throw new AppError('VALIDATION_ERROR', stagedError);

    const hasChanges = !settingsEqual(staged, this.snapshot);
    const preview: ProviderModelImportPreview = {
      id: this.runtime.nextId('provider-import'),
      baseRevision: this.snapshot.revision,
      canApply: conflicts.length === 0,
      hasChanges,
      counts,
      conflicts,
      warnings,
      clearedRoles,
    };
    const previewError = providerModelImportPreviewValidationError(preview);
    if (previewError) throw new AppError('VALIDATION_ERROR', previewError);
    this.previews.set(preview.id, {
      preview: cloneProviderModelImportPreview(preview),
      staged: conflicts.length === 0 ? cloneProviderModelSettingsSnapshot(staged) : null,
    });
    return cloneProviderModelImportPreview(preview);
  }

  applyImport(input: ApplyProviderModelImportInput): ApplyProviderModelImportResult {
    if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 1 || !input.previewId.trim()) {
      throw new AppError('VALIDATION_ERROR', 'Provider import apply input is invalid');
    }
    this.assertRevision(input.expectedRevision);
    const stored = this.previews.get(input.previewId);
    if (!stored || stored.preview.baseRevision !== this.snapshot.revision) {
      throw new AppError('VALIDATION_ERROR', 'Provider import preview is missing or stale');
    }
    if (!stored.preview.canApply || !stored.staged) {
      throw new AppError('VALIDATION_ERROR', 'Provider import preview contains blocking conflicts');
    }
    this.previews.delete(input.previewId);
    if (!stored.preview.hasChanges || settingsEqual(stored.staged, this.snapshot)) {
      return { snapshot: this.read(), clearedRoles: [...stored.preview.clearedRoles] };
    }
    const next = cloneProviderModelSettingsSnapshot(stored.staged);
    next.revision = this.snapshot.revision + 1;
    const validationError = providerModelSettingsSnapshotValidationError(next);
    if (validationError) throw new AppError('VALIDATION_ERROR', validationError);
    this.snapshot = next;
    this.previews.clear();
    return { snapshot: this.read(), clearedRoles: [...stored.preview.clearedRoles] };
  }

  reset(): void {
    this.generation += 1;
    this.snapshot = createProviderModelSettingsFixture();
    this.previews.clear();
  }

  private assertRevision(expectedRevision: number): void {
    if (this.snapshot.revision !== expectedRevision) {
      throw new AppError('VALIDATION_ERROR', 'Provider settings revision is stale');
    }
  }

  private createProvider(
    snapshot: ProviderModelSettingsSnapshot,
    input: CreateProviderMutationInputShape,
  ): void {
    if (snapshot.providers.some((provider) => provider.id === input.id)) {
      throw new AppError('VALIDATION_ERROR', `Provider already exists: ${input.id}`);
    }
    snapshot.providers.push({
      id: input.id,
      kind: 'custom',
      displayName: input.displayName,
      baseUrl: input.baseUrl,
      credential: { status: 'missing', source: null, updatedAt: null },
      models: [],
    });
  }

  private updateProvider(
    snapshot: ProviderModelSettingsSnapshot,
    input: Extract<ProviderModelMutationInput, { action: 'update-provider' }>,
  ): void {
    const provider = requireProvider(snapshot, input.providerId);
    if (!credentialOriginsMatch(provider.baseUrl, input.baseUrl)) {
      provider.credential = { status: 'missing', source: null, updatedAt: null };
    }
    provider.displayName = input.displayName;
    provider.baseUrl = input.baseUrl;
  }

  private removeProvider(snapshot: ProviderModelSettingsSnapshot, providerId: string): void {
    const provider = requireProvider(snapshot, providerId);
    if (provider.kind !== 'custom') {
      throw new AppError('VALIDATION_ERROR', 'Built-in Providers cannot be removed');
    }
    snapshot.providers = snapshot.providers.filter((candidate) => candidate.id !== providerId);
  }

  private upsertModel(
    snapshot: ProviderModelSettingsSnapshot,
    providerId: string,
    input: Extract<ProviderModelMutationInput, { action: 'upsert-model' }>['model'],
  ): void {
    const provider = requireProvider(snapshot, providerId);
    const owner = findModelOwner(snapshot, input.id);
    if (owner && owner.id !== providerId) {
      throw new AppError('VALIDATION_ERROR', `Model already belongs to another Provider: ${input.id}`);
    }
    const model = provider.models.find((candidate) => candidate.id === input.id);
    if (model) {
      model.label = input.label;
      model.description = input.description;
      model.contextWindow = input.contextWindow;
      model.maxTokens = input.maxTokens;
      model.temperature = input.temperature ?? null;
      model.topP = input.topP ?? null;
      model.enabled = input.enabled;
      model.protocol = input.protocol;
      return;
    }
    provider.models.push({
      ...input,
      temperature: input.temperature ?? null,
      topP: input.topP ?? null,
      providerId,
    });
  }

  private removeModel(snapshot: ProviderModelSettingsSnapshot, providerId: string, modelId: string): void {
    const provider = requireProvider(snapshot, providerId);
    if (!provider.models.some((model) => model.id === modelId)) {
      throw new AppError('NOT_FOUND', `Model not found: ${modelId}`);
    }
    provider.models = provider.models.filter((model) => model.id !== modelId);
  }

  private setDefaultModel(snapshot: ProviderModelSettingsSnapshot, modelId: string): void {
    const provider = findModelOwner(snapshot, modelId);
    const model = provider?.models.find((candidate) => candidate.id === modelId);
    if (!provider || !model || !model.enabled) {
      throw new AppError('VALIDATION_ERROR', 'Default Model must be enabled');
    }
    snapshot.defaultModelId = modelId;
  }

  private setCredential(
    snapshot: ProviderModelSettingsSnapshot,
    providerId: string,
    source: 'mock-entry' | 'mock-import',
  ): void {
    const provider = requireProvider(snapshot, providerId);
    provider.credential = {
      status: 'configured',
      source,
      updatedAt: this.runtime.isoNow(),
    };
  }

  private clearCredential(snapshot: ProviderModelSettingsSnapshot, providerId: string): void {
    const provider = requireProvider(snapshot, providerId);
    provider.credential = { status: 'missing', source: null, updatedAt: null };
  }
}

function credentialOriginsMatch(left: string, right: string): boolean {
  const leftUrl = new URL(left);
  const rightUrl = new URL(right);
  if (leftUrl.protocol === 'cli:' || rightUrl.protocol === 'cli:') {
    const leftHost = leftUrl.hostname || leftUrl.pathname.replace(/^\/+/, '').split('/')[0] || '';
    const rightHost = rightUrl.hostname || rightUrl.pathname.replace(/^\/+/, '').split('/')[0] || '';
    return leftUrl.protocol === rightUrl.protocol && leftHost === rightHost;
  }
  return leftUrl.origin === rightUrl.origin;
}

type CreateProviderMutationInputShape = Extract<
  ProviderModelMutationInput,
  { action: 'create-provider' }
>['provider'];

function normalizeDefaultModel(snapshot: ProviderModelSettingsSnapshot): void {
  const current = findModel(snapshot, snapshot.defaultModelId);
  if (current?.model.enabled) return;
  const fallback = snapshot.providers.flatMap((provider) => provider.models
    .filter((model) => model.enabled)
    .map((model) => model.id)).at(0);
  // '' records "no default Model"; the catalog may legitimately be empty.
  snapshot.defaultModelId = fallback ?? '';
}

function normalizeModelRoles(snapshot: ProviderModelSettingsSnapshot): void {
  const enabledIds = new Set(snapshot.providers.flatMap((provider) =>
    provider.models.filter((model) => model.enabled).map((model) => model.id)));
  for (const role of MODEL_ROLE_KEYS) {
    const modelId = snapshot.modelRoles[role];
    if (modelId !== null && !enabledIds.has(modelId)) snapshot.modelRoles[role] = null;
  }
}

function unavailableModelRoles(snapshot: ProviderModelSettingsSnapshot): ModelRole[] {
  const enabledIds = new Set(snapshot.providers.flatMap((provider) =>
    provider.models.filter((model) => model.enabled).map((model) => model.id)));
  return MODEL_ROLE_KEYS.filter((role) => {
    const modelId = snapshot.modelRoles[role];
    return modelId !== null && !enabledIds.has(modelId);
  });
}

function validateRoleTargets(
  snapshot: ProviderModelSettingsSnapshot,
  roles: ModelRoles,
  previousRoles: ModelRoles = snapshot.modelRoles,
): void {
  if (MODEL_ROLE_KEYS.some((role) => {
    const modelId = roles[role];
    if (modelId === null) return false;
    const target = findModel(snapshot, modelId);
    return !target
      || !target.model.enabled
      || (previousRoles[role] !== modelId && target.provider.credential.status !== 'configured');
  })) {
    throw new AppError('VALIDATION_ERROR', 'Model roles must target enabled Models with configured credentials');
  }
}

function findModel(
  snapshot: ProviderModelSettingsSnapshot,
  modelId: string,
): { provider: ProviderDefinition; model: ProviderModelDefinition } | null {
  for (const provider of snapshot.providers) {
    const model = provider.models.find((candidate) => candidate.id === modelId);
    if (model) return { provider, model };
  }
  return null;
}

function findModelOwner(
  snapshot: ProviderModelSettingsSnapshot,
  modelId: string,
): ProviderDefinition | null {
  return findModel(snapshot, modelId)?.provider ?? null;
}

function requireProvider(snapshot: ProviderModelSettingsSnapshot, providerId: string): ProviderDefinition {
  const provider = snapshot.providers.find((candidate) => candidate.id === providerId);
  if (!provider) throw new AppError('NOT_FOUND', `Provider not found: ${providerId}`);
  return provider;
}

function parseImportDocument(sourceText: string): ImportedDocument {
  if (!sourceText.trim() || sourceText.length > MAX_PROVIDER_IMPORT_LENGTH) {
    throw new AppError('VALIDATION_ERROR', 'Provider import document is empty or too large');
  }
  let value: unknown;
  try {
    value = JSON.parse(sourceText);
  } catch {
    throw new AppError('VALIDATION_ERROR', 'Provider import document is not valid JSON');
  }
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.providers)) {
    throw new AppError('VALIDATION_ERROR', 'Provider import schema version is unsupported');
  }
  const providerIds = new Set<string>();
  const modelIds = new Set<string>();
  const providers = value.providers.map((providerValue): ImportedProvider => {
    if (!isRecord(providerValue)) throw new AppError('VALIDATION_ERROR', 'Imported Provider is invalid');
    const id = requireCanonicalString(providerValue.id, 'Imported Provider ID');
    if (providerIds.has(id)) throw new AppError('VALIDATION_ERROR', `Duplicate imported Provider ID: ${id}`);
    providerIds.add(id);
    if (providerValue.kind !== 'built-in' && providerValue.kind !== 'custom') {
      throw new AppError('VALIDATION_ERROR', `Imported Provider kind is invalid: ${id}`);
    }
    const displayName = requireCanonicalString(providerValue.displayName, 'Imported Provider display name');
    const baseUrl = requireCanonicalString(providerValue.baseUrl, 'Imported Provider Base URL');
    if (!Array.isArray(providerValue.models)) {
      throw new AppError('VALIDATION_ERROR', `Imported Provider fields are invalid: ${id}`);
    }
    // The import contract no longer has a Provider-level protocol: a document
    // carrying one is rejected instead of being aliased or migrated.
    if (Object.prototype.hasOwnProperty.call(providerValue, 'protocol')) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Imported Provider protocol has been removed; set protocol on each model: ${id}`,
      );
    }
    const credentialPresent = Object.prototype.hasOwnProperty.call(providerValue, 'credential')
      && typeof providerValue.credential === 'string'
      && providerValue.credential.trim().length > 0
      && providerValue.credential.length <= 4_096;
    if (
      Object.prototype.hasOwnProperty.call(providerValue, 'credential')
      && !credentialPresent
    ) {
      throw new AppError('VALIDATION_ERROR', `Imported Provider credential is invalid: ${id}`);
    }
    const models = providerValue.models.map((modelValue): ImportedModel => {
      if (!isRecord(modelValue)) throw new AppError('VALIDATION_ERROR', `Imported Model is invalid: ${id}`);
      const modelId = requireCanonicalString(modelValue.id, 'Imported Model ID');
      if (modelIds.has(modelId)) throw new AppError('VALIDATION_ERROR', `Duplicate imported Model ID: ${modelId}`);
      modelIds.add(modelId);
      const label = requireCanonicalString(modelValue.label, 'Imported Model label');
      if (typeof modelValue.description !== 'string' || modelValue.description !== modelValue.description.trim()) {
        throw new AppError('VALIDATION_ERROR', `Imported Model description is invalid: ${modelId}`);
      }
      if (typeof modelValue.enabled !== 'boolean') {
        throw new AppError('VALIDATION_ERROR', `Imported Model enabled state is invalid: ${modelId}`);
      }
      const contextWindow = optionalCapacity(modelValue.contextWindow, 'Imported Model context window');
      const maxTokens = optionalCapacity(modelValue.maxTokens, 'Imported Model max tokens');
      const temperature = optionalSampling(modelValue.temperature, 'Imported Model temperature', 2);
      const topP = optionalSampling(modelValue.topP, 'Imported Model top_p', 1);
      // Optional but must be supported when present; missing values are
      // resolved against the catalog during staging.
      const protocol = modelValue.protocol === undefined
        ? null
        : parseModelProtocol(modelValue.protocol, modelId);
      return {
        id: modelId,
        label,
        description: modelValue.description,
        contextWindow,
        maxTokens,
        temperature,
        topP,
        enabled: modelValue.enabled,
        protocol,
      };
    });
    return {
      id,
      kind: providerValue.kind,
      displayName,
      baseUrl,
      credentialPresent,
      models,
    };
  });
  const defaultModelId = value.defaultModelId === undefined
    ? null
    : requireCanonicalString(value.defaultModelId, 'Imported default Model ID');
  const modelRoles = value.modelRoles === undefined ? null : parseImportedModelRoles(value.modelRoles);
  return { providers, defaultModelId, modelRoles };
}

function parseImportedModelRoles(value: unknown): ModelRoles {
  if (!isRecord(value)) throw new AppError('VALIDATION_ERROR', 'Imported Model roles are invalid');
  const keys = Object.keys(value);
  if (keys.length !== MODEL_ROLE_KEYS.length || keys.some((key) => !MODEL_ROLE_KEYS.includes(key as ModelRole))) {
    throw new AppError('VALIDATION_ERROR', 'Imported Model roles are invalid');
  }
  const result = {} as ModelRoles;
  for (const role of MODEL_ROLE_KEYS) {
    const modelId = value[role];
    if (modelId !== null && typeof modelId !== 'string') {
      throw new AppError('VALIDATION_ERROR', `Imported Model role is invalid: ${role}`);
    }
    if (typeof modelId === 'string') requireCanonicalString(modelId, `Imported Model role ${role}`);
    result[role] = modelId as string | null;
  }
  return result;
}

function createImportedProvider(input: ImportedProvider): ProviderDefinition {
  return {
    id: input.id,
    kind: 'custom',
    displayName: input.displayName,
    baseUrl: input.baseUrl,
    credential: { status: 'missing', source: null, updatedAt: null },
    models: [],
  };
}

function parseModelProtocol(value: unknown, modelId: string): ModelProtocol {
  if (typeof value !== 'string' || !MODEL_PROTOCOLS.includes(value as ModelProtocol)) {
    throw new AppError('VALIDATION_ERROR', `Imported Model protocol is invalid: ${modelId}`);
  }
  return value as ModelProtocol;
}

function emptyImportCounts(): ProviderModelImportCounts {
  return {
    providersCreated: 0,
    providersUpdated: 0,
    modelsCreated: 0,
    modelsUpdated: 0,
    unchanged: 0,
    credentialChanges: 0,
  };
}

function issue(
  code: string,
  message: string,
  providerId: string | null = null,
  modelId: string | null = null,
): ProviderModelImportIssue {
  return { code, message, providerId, modelId };
}

function settingsEqual(
  left: ProviderModelSettingsSnapshot,
  right: ProviderModelSettingsSnapshot,
): boolean {
  return JSON.stringify({ ...left, revision: 0 }) === JSON.stringify({ ...right, revision: 0 });
}

function assignIfChanged<T extends object, K extends keyof T>(target: T, key: K, value: T[K]): boolean {
  if (target[key] === value) return false;
  target[key] = value;
  return true;
}

function requireCanonicalString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim()) {
    throw new AppError('VALIDATION_ERROR', `${field} is invalid`);
  }
  return value;
}

function optionalCapacity(value: unknown, field: string): number | null {
  if (value === undefined || value === null) return null;
  if (!Number.isSafeInteger(value) || (value as number) <= 0) {
    throw new AppError('VALIDATION_ERROR', `${field} is invalid`);
  }
  return value as number;
}

/** Import-side sampling: optional plain decimal in (0, max]. Mirrors the Rust
 * `import_sampling`: a present `null` is rejected (omit the key instead). */
function optionalSampling(value: unknown, field: string, max: number): number | null {
  if (value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || (value as number) <= 0 || (value as number) > max) {
    throw new AppError('VALIDATION_ERROR', `${field} is invalid`);
  }
  return value as number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertNever(value: never): never {
  throw new AppError('VALIDATION_ERROR', `Unknown Provider settings action: ${String(value)}`);
}
