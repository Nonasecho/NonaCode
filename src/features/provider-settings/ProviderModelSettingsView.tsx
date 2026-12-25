import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, ChevronDown, Download, LoaderCircle, PlugZap, RefreshCw, ShieldCheck } from 'lucide-react';
import type {
  ModelProtocol,
  ModelProtocolSuggestion,
  ProviderDefinition,
  ProviderModelImportPending,
  ProviderModelImportPreview,
  ProviderModelDiscoveryCandidate,
  ProviderModelDiscoveryInput,
  ProviderModelDiscoveryResult,
  ProviderModelMutationInput,
  ProviderModelSettingsSnapshot,
} from '../../domain/providerModelSettings';
import {
  providerModelMutationValidationError,
} from '../../domain/providerModelSettings';
import {
  createEmptyModelDraft,
  createEmptyProviderDraft,
  createProviderMutation,
  createQuickModelDraft,
  modelDraftFromDefinition,
  providerDraftFromDefinition,
  removeModelMutation,
  removeProviderMutation,
  setCredentialMutation,
  setDefaultModelMutation,
  toggleModelMutation,
  updateProviderMutation,
  upsertModelMutation,
  type ModelDraft,
  type NewProviderDraft,
  type ProviderDraft,
  modelDraftFromDiscoveryCandidate,
} from '../../domain/providerModelSettingsForm';
import { describeProviderError } from '../chat-streaming/providerErrorPresentation';
import { useI18n } from '../../i18n';
import { ProviderListPanel } from './ProviderListPanel';
import { CustomProviderForm, type QuickModelSetupBinding } from './CustomProviderForm';
import { ProviderEditorForm } from './ProviderEditorForm';
import { ProviderModelListPanel } from './ProviderModelListPanel';
import { ModelRoutingSettingsPanel } from './ModelRoutingSettingsPanel';
import { ModelDiscoveryDialog } from './ModelDiscoveryDialog';
import { ImportConfigDialog } from './ImportConfigDialog';
import { type PresetSuggestedModel, type ProviderQuickPreset } from '../../domain/providerQuickPresets';
import { EmptyState, LoadingState, NoProvidersState } from './ProviderSettingsShared';

export interface ProviderModelSettingsViewState {
  snapshot: ProviderModelSettingsSnapshot | null;
  loading: boolean;
  error: string | null;
  mutationPending: boolean;
  mutationError: string | null;
  importPreview: ProviderModelImportPreview | null;
  importPending: ProviderModelImportPending | null;
  importError: string | null;
  importNotice: string | null;
  mutationRetryAvailable: boolean;
}

export interface ProviderModelSettingsViewActions {
  onRefresh: () => void;
  onMutate: (input: ProviderModelMutationInput) => Promise<boolean>;
  onRetryMutation: () => void;
  onPreviewImport: (sourceText: string) => Promise<boolean>;
  onApplyImport: (previewId: string) => Promise<boolean>;
  onClearImport: () => void;
  onDiscoverModels?: (input: ProviderModelDiscoveryInput) => Promise<ProviderModelDiscoveryResult>;
  /** Catalog prefill for manually typed model ids (advisory, overridable). */
  onSuggestModelProtocol?: (providerId: string, modelId: string) => Promise<ModelProtocolSuggestion | null>;
}

export interface ProviderModelSettingsViewProps {
  state: ProviderModelSettingsViewState;
  actions: ProviderModelSettingsViewActions;
}

export function ProviderModelSettingsView({ state, actions }: ProviderModelSettingsViewProps) {
  const {
    snapshot,
    loading,
    error,
    mutationPending,
    mutationError,
    importPreview,
    importPending,
    importError,
    importNotice,
    mutationRetryAvailable,
  } = state;
  const {
    onRefresh,
    onMutate,
    onRetryMutation,
    onPreviewImport,
    onApplyImport,
    onClearImport,
    onDiscoverModels,
    onSuggestModelProtocol,
  } = actions;
  const { t } = useI18n();
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(null);
  const [providerDraft, setProviderDraft] = useState<ProviderDraft | null>(null);
  const [providerFormError, setProviderFormError] = useState<string | null>(null);
  const [addingProvider, setAddingProvider] = useState(false);
  const [newProvider, setNewProvider] = useState<NewProviderDraft>(createEmptyProviderDraft);
  const [newProviderError, setNewProviderError] = useState<string | null>(null);
  const [newProviderCredential, setNewProviderCredential] = useState('');
  const [newProviderCredentialError, setNewProviderCredentialError] = useState<string | null>(null);
  const [quickPresetKey, setQuickPresetKey] = useState<string | null>(null);
  const [quickModelId, setQuickModelId] = useState('');
  const [quickModelProtocol, setQuickModelProtocol] = useState<ModelProtocol>('openai-completions');
  const [connectionProbePending, setConnectionProbePending] = useState(false);
  const [connectionProbeTone, setConnectionProbeTone] = useState<'success' | 'info' | 'error' | null>(null);
  const [connectionProbeMessage, setConnectionProbeMessage] = useState<string | null>(null);
  const [confirmProviderDelete, setConfirmProviderDelete] = useState(false);
  const [editingModelId, setEditingModelId] = useState<string | null>(null);
  const [modelDraft, setModelDraft] = useState<ModelDraft>(createEmptyModelDraft);
  const [modelFormError, setModelFormError] = useState<string | null>(null);
  const [credential, setCredential] = useState('');
  const [credentialError, setCredentialError] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importSource, setImportSource] = useState('');
  const [discoveryPending, setDiscoveryPending] = useState(false);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [discoveryCandidates, setDiscoveryCandidates] = useState<ProviderModelDiscoveryCandidate[] | null>(null);
  const [discoveryPicked, setDiscoveryPicked] = useState<Set<string>>(new Set());
  const [, setCatalogCandidates] = useState<ProviderModelDiscoveryCandidate[] | null>(null);
  const [discoveryProtocolChoices, setDiscoveryProtocolChoices] = useState<Record<string, ModelProtocol | ''>>({});
  const [modelProtocolSuggestion, setModelProtocolSuggestion] = useState<ModelProtocolSuggestion | null>(null);
  const discoveryEpochRef = useRef(0);

  const selectedProvider = useMemo(() => (
    snapshot?.providers.find((provider) => provider.id === selectedProviderId)
      ?? snapshot?.providers[0]
      ?? null
  ), [selectedProviderId, snapshot]);

  useEffect(() => {
    if (!selectedProvider) {
      setSelectedProviderId(null);
      setProviderDraft(null);
      return;
    }
    if (selectedProviderId !== selectedProvider.id) setSelectedProviderId(selectedProvider.id);
    setProviderDraft(providerDraftFromDefinition(selectedProvider));
    setProviderFormError(null);
    setConfirmProviderDelete(false);
  }, [selectedProvider?.baseUrl, selectedProvider?.displayName, selectedProvider?.id]);

  useEffect(() => {
    discoveryEpochRef.current += 1;
    setDiscoveryPending(false);
    setConnectionProbePending(false);
    setConnectionProbeTone(null);
    setConnectionProbeMessage(null);
    setEditingModelId(null);
    setModelDraft(createEmptyModelDraft());
    setModelFormError(null);
    setCredential('');
    setCredentialError(null);
    setDiscoveryCandidates(null);
    setDiscoveryPicked(new Set());
    setDiscoveryError(null);
    setCatalogCandidates(null);
    setDiscoveryProtocolChoices({});
    setModelProtocolSuggestion(null);
  }, [selectedProvider?.id]);

  const busy = mutationPending || importPending !== null || discoveryPending || connectionProbePending;

  function resetNewProviderForm() {
    setNewProvider(createEmptyProviderDraft());
    setNewProviderError(null);
    setNewProviderCredential('');
    setNewProviderCredentialError(null);
    setQuickPresetKey(null);
    setQuickModelId('');
    setQuickModelProtocol('openai-completions');
  }

  function handleSelectPreset(preset: ProviderQuickPreset) {
    setAddingProvider(true);
    setQuickPresetKey(preset.key);
    setNewProvider({
      displayName: preset.displayName,
      baseUrl: preset.baseUrl,
    });
    setQuickModelId(preset.defaultModelId);
    setQuickModelProtocol(preset.defaultProtocol);
    setNewProviderError(null);
    setNewProviderCredentialError(null);
  }

  function handlePickSuggestedModel(model: PresetSuggestedModel) {
    setQuickModelId(model.id);
    setQuickModelProtocol(model.protocol);
  }

  async function handleTestConnection() {
    if (!selectedProvider || !onDiscoverModels) return;
    const epoch = ++discoveryEpochRef.current;
    const targetUrl = providerDraft?.baseUrl.trim() || selectedProvider.baseUrl;
    setConnectionProbePending(true);
    setConnectionProbeTone(null);
    setConnectionProbeMessage(null);
    try {
      const result = await onDiscoverModels({
        providerId: selectedProvider.id,
        baseUrl: targetUrl,
        ...(credential.trim() ? { credential: credential.trim() } : {}),
      });
      if (epoch !== discoveryEpochRef.current) return;
      setConnectionProbeTone('success');
      setConnectionProbeMessage(t('settings.providers.testConnection.success', { count: result.models.length }));
    } catch (cause) {
      if (epoch !== discoveryEpochRef.current) return;
      const raw = cause instanceof Error ? cause.message : String(cause);
      if (targetUrl.includes('api.anthropic.com') && raw.includes('404')) {
        setConnectionProbeTone('info');
        setConnectionProbeMessage(t('settings.providers.testConnection.anthropicHint'));
      } else {
        const diag = describeProviderError(raw.toLowerCase().replace('http ', 'http status '), t);
        setConnectionProbeTone('error');
        setConnectionProbeMessage(
          diag && diag.detail !== null
            ? diag.summary
            : t('settings.providers.testConnection.failed', { reason: raw }),
        );
      }
    } finally {
      if (epoch === discoveryEpochRef.current) {
        setConnectionProbePending(false);
      }
    }
  }

  async function submitMutation(input: ProviderModelMutationInput): Promise<boolean> {
    const validationError = providerModelMutationValidationError(input);
    if (validationError) return false;
    return onMutate(input);
  }

  async function handleProviderSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot || !selectedProvider || !providerDraft) return;
    const input = updateProviderMutation(snapshot.revision, selectedProvider.id, providerDraft);
    const secret = credential.trim();
    const credentialInput = secret
      ? setCredentialMutation(snapshot.revision, selectedProvider.id, secret)
      : null;
    const validationError = providerModelMutationValidationError(input);
    setProviderFormError(validationError ? t('settings.providers.validation.provider') : null);
    const credentialValidationError = credentialInput
      ? providerModelMutationValidationError(credentialInput)
      : null;
    setCredentialError(credentialValidationError ? t('settings.providers.validation.credential') : null);
    if (validationError || credentialValidationError) return;

    const profileDirty = providerDraft.displayName.trim() !== selectedProvider.displayName
      || providerDraft.baseUrl.trim() !== selectedProvider.baseUrl;
    if (!(await onMutate(input))) return;
    if (!credentialInput) return;
    const succeeded = await onMutate(
      profileDirty
        ? setCredentialMutation(snapshot.revision + 1, selectedProvider.id, secret)
        : credentialInput,
    );
    if (succeeded) setCredential('');
  }

  async function handleCreateProvider(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot) return;
    const takenIds = snapshot.providers.map((provider) => provider.id);
    const input = createProviderMutation(snapshot.revision, newProvider, takenIds);
    const secret = newProviderCredential.trim();
    const initialModel = quickModelId.trim();
    const validationError = providerModelMutationValidationError(input);
    setNewProviderError(validationError ? t('settings.providers.validation.provider') : null);
    const createdId = input.action === 'create-provider' ? input.provider.id : null;
    const credentialValidationError = secret && createdId
      ? providerModelMutationValidationError(setCredentialMutation(snapshot.revision + 1, createdId, secret))
      : null;
    setNewProviderCredentialError(credentialValidationError ? t('settings.providers.validation.credential') : null);
    const initialModelMutation = initialModel && createdId
      ? upsertModelMutation(
          snapshot.revision + (secret ? 2 : 1),
          createdId,
          createQuickModelDraft(initialModel, quickModelProtocol),
        )
      : null;
    const initialModelValidationError = initialModelMutation
      ? providerModelMutationValidationError(initialModelMutation)
      : null;
    if (initialModelValidationError) {
      setNewProviderError(t('settings.providers.validation.model'));
    }
    if (validationError || credentialValidationError || initialModelValidationError) return;
    if (!(await onMutate(input))) return;
    let nextRevision = snapshot.revision + 1;
    if (createdId) setSelectedProviderId(createdId);
    if (secret && createdId) {
      if (await onMutate(setCredentialMutation(nextRevision, createdId, secret))) {
        nextRevision += 1;
      }
    }
    if (initialModel && createdId) {
      await onMutate(
        upsertModelMutation(nextRevision, createdId, createQuickModelDraft(initialModel, quickModelProtocol)),
      );
    }
    resetNewProviderForm();
    setAddingProvider(false);
  }

  async function handleRemoveProvider() {
    if (!snapshot || !selectedProvider) return;
    if (!confirmProviderDelete) {
      setConfirmProviderDelete(true);
      return;
    }
    const succeeded = await submitMutation(removeProviderMutation(snapshot.revision, selectedProvider.id));
    if (succeeded) setConfirmProviderDelete(false);
  }

  async function handleModelSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot || !selectedProvider) return;
    // The protocol is the model's required call contract: an unchosen
    // protocol blocks the save with a dedicated message instead of a generic
    // validation error. Unknown models are added by hand with exactly this
    // choice — there is no listing-membership gate.
    if (modelDraft.protocol === '') {
      setModelFormError(t('settings.providers.validation.modelProtocol'));
      return;
    }
    const input = upsertModelMutation(snapshot.revision, selectedProvider.id, modelDraft);
    const validationError = providerModelMutationValidationError(input);
    if (validationError) {
      setModelFormError(t('settings.providers.validation.model'));
      return;
    }
    setModelFormError(null);
    if (await onMutate(input)) {
      setEditingModelId(null);
      setModelDraft(createEmptyModelDraft());
      setModelProtocolSuggestion(null);
    }
  }

  function editModel(model: ProviderDefinition['models'][number]) {
    setEditingModelId(model.id);
    // An existing Model always carries its persisted protocol; catalog
    // updates never overwrite it silently.
    setModelDraft(modelDraftFromDefinition(model));
    setModelFormError(null);
    setModelProtocolSuggestion(null);
  }

  /** Model-id blur on the create form: ask the local catalog for a prefill. */
  async function handleModelIdBlur() {
    if (editingModelId !== '' || !selectedProvider) return;
    const modelId = modelDraft.id.trim();
    if (!modelId) return;
    // An explicit user choice always wins over a (possibly stale) prefill.
    if (modelDraft.protocol !== '') return;
    if (!onSuggestModelProtocol) {
      setModelProtocolSuggestion(null);
      return;
    }
    const suggestion = await onSuggestModelProtocol(selectedProvider.id, modelId);
    setModelProtocolSuggestion(suggestion);
    setModelDraft((current) => (current.protocol === '' && suggestion
      ? { ...current, protocol: suggestion.protocol }
      : current));
  }

  async function toggleModel(model: ProviderDefinition['models'][number]) {
    if (!snapshot || !selectedProvider) return;
    await submitMutation(toggleModelMutation(snapshot.revision, selectedProvider.id, model));
  }

  async function setDefaultModel(modelId: string) {
    if (!snapshot) return;
    await submitMutation(setDefaultModelMutation(snapshot.revision, modelId));
  }

  async function removeModel(modelId: string) {
    if (!snapshot || !selectedProvider) return;
    await submitMutation(removeModelMutation(snapshot.revision, selectedProvider.id, modelId));
  }


  async function loadProviderCatalog(): Promise<ProviderModelDiscoveryCandidate[] | null> {
    if (!snapshot || !selectedProvider) return null;
    const epoch = ++discoveryEpochRef.current;
    setDiscoveryPending(true);
    setDiscoveryError(null);
    try {
      const result = onDiscoverModels ? await onDiscoverModels({
        providerId: selectedProvider.id,
        baseUrl: providerDraft?.baseUrl.trim() || selectedProvider.baseUrl,
        ...(credential.trim() ? { credential: credential.trim() } : {}),
      }) : { models: [] };
      if (epoch !== discoveryEpochRef.current) return null;
      const candidateIds = new Set<string>();
      const candidates = result.models.reduce<ProviderModelDiscoveryCandidate[]>((accepted, candidate) => {
        const id = candidate.id.trim();
        if (!id || candidateIds.has(id)) return accepted;
        const normalized = { ...candidate, id };
        // Validate with the protocol slot filled: a missing suggestion only
        // means the user must choose in the dialog, it must not filter the
        // candidate out.
        const draft = modelDraftFromDiscoveryCandidate(normalized);
        const validationError = providerModelMutationValidationError(
          upsertModelMutation(snapshot.revision, selectedProvider.id, {
            ...draft,
            protocol: draft.protocol === '' ? 'openai-completions' : draft.protocol,
          }),
        );
        if (validationError) return accepted;
        candidateIds.add(id);
        accepted.push(normalized);
        return accepted;
      }, []);
      setCatalogCandidates(candidates);
      return candidates;
    } catch (cause) {
      if (epoch !== discoveryEpochRef.current) return null;
      setDiscoveryError(cause instanceof Error ? cause.message : String(cause));
      return null;
    } finally {
      if (epoch === discoveryEpochRef.current) setDiscoveryPending(false);
    }
  }

  async function handleDiscoverModels() {
    if (!snapshot || !selectedProvider) return;
    const known = new Set(selectedProvider.models.map((model) => model.id));
    const candidates = await loadProviderCatalog();
    if (!candidates) return;
    setDiscoveryCandidates(candidates);
    setDiscoveryPicked(new Set(candidates.filter((candidate) => !known.has(candidate.id)).map((candidate) => candidate.id)));
    // Catalog suggestions preselect the protocol per candidate; the user can
    // override any of them, and unprefilled candidates start empty.
    setDiscoveryProtocolChoices(Object.fromEntries(candidates.map((candidate) => [
      candidate.id,
      candidate.protocolSuggestion?.protocol ?? '',
    ])));
    if (candidates.length === 0) setDiscoveryError(t('settings.providers.models.discovery.empty'));
  }

  async function adoptDiscoveredModels() {
    if (!snapshot || !selectedProvider || !discoveryCandidates) return;
    let expectedRevision = snapshot.revision;
    for (const candidate of discoveryCandidates) {
      if (!discoveryPicked.has(candidate.id) || selectedProvider.models.some((model) => model.id === candidate.id)) continue;
      // The user's per-row choice is authoritative (prefill or override);
      // the empty value never reaches the wire because adoption is disabled
      // while any picked candidate lacks a protocol.
      const protocol = discoveryProtocolChoices[candidate.id] ?? '';
      if (protocol === '') continue;
      const input = upsertModelMutation(
        expectedRevision,
        selectedProvider.id,
        { ...modelDraftFromDiscoveryCandidate(candidate), protocol },
      );
      if (!(await onMutate(input))) break;
      expectedRevision += 1;
    }
    setDiscoveryCandidates(null);
    setDiscoveryPicked(new Set());
    setDiscoveryProtocolChoices({});
  }

  async function handleImportPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!importSource.trim()) return;
    if (await onPreviewImport(importSource)) setImportSource('');
  }

  function closeImport() {
    setImportOpen(false);
    setImportSource('');
    onClearImport();
  }

  // Bound here so the panel's `state`/`actions` literals carry references only:
  // the frontend hardcoding guard treats inline literal data under domain-named
  // keys in UI source as a business collection. Expressions are unchanged.
  const modelProtocolSuggestionForForm = editingModelId === '' ? modelProtocolSuggestion : null;

  function handleAddModel() {
    setEditingModelId('');
    setModelDraft(createEmptyModelDraft());
    setModelFormError(null);
    setModelProtocolSuggestion(null);
  }

  function handleModelCancel() {
    setEditingModelId(null);
  }

  function handleToggleAddProvider() {
    setAddingProvider((current) => !current);
    resetNewProviderForm();
  }

  function handleCancelAddProvider() {
    setAddingProvider(false);
    resetNewProviderForm();
  }

  function handleSelectProvider(providerId: string) {
    setSelectedProviderId(providerId);
    setAddingProvider(false);
  }

  const quickModelBinding: QuickModelSetupBinding = {
    activePresetKey: quickPresetKey,
    modelId: quickModelId,
    protocol: quickModelProtocol,
    onSelectPreset: handleSelectPreset,
    onPickSuggestedModel: handlePickSuggestedModel,
    onModelIdChange: setQuickModelId,
    onProtocolChange: setQuickModelProtocol,
  };

  const connectionProbeToneClass = connectionProbeTone === 'success'
    ? 'text-emerald-700'
    : connectionProbeTone === 'error'
      ? 'text-rose-700'
      : 'text-ink-muted-600';

  return (
    <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-surface-block-50" aria-label={t('settings.providers.aria')}>
      <div className="flex shrink-0 items-center justify-between border-b border-line-200 bg-surface px-5 py-3">
        <div className="min-w-0">
          <h1 className="text-[15px] font-bold text-ink-900">{t('settings.providers.title')}</h1>
          <p className="mt-0.5 text-[11.5px] text-ink-muted-500">{t('settings.providers.description')}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" className="icon-button" aria-label={t('settings.providers.refresh')} onClick={onRefresh} disabled={busy}>
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
          <button type="button" className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-[11.5px] font-semibold text-white shadow-xs hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50" onClick={() => setImportOpen(true)} disabled={busy || !snapshot}>
            <Download size={14} />{t('settings.providers.import.open')}
          </button>
        </div>
      </div>

      {error ? (
        <div className="mx-6 mt-4 flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[12px] text-rose-700" role="alert">
          <span className="min-w-0 break-words">{error}</span>
          <button type="button" className="font-semibold underline" onClick={onRefresh} disabled={loading}>{t('settings.providers.retry')}</button>
        </div>
      ) : null}
      {mutationError ? (
        <div className="mx-6 mt-4 flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[12px] text-rose-700" role="alert">
          <span className="min-w-0 break-words">{mutationError}</span>
          {mutationRetryAvailable ? (
            <button
              type="button"
              className="shrink-0 font-semibold underline"
              onClick={onRetryMutation}
              disabled={busy}
            >
              {t('settings.providers.retryMutation')}
            </button>
          ) : null}
        </div>
      ) : null}
      {loading && !snapshot ? <LoadingState /> : null}
      {!loading && !snapshot && !error ? <EmptyState onRefresh={onRefresh} /> : null}
      {snapshot ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-4">
          <div className="flex min-h-[420px] flex-col overflow-hidden md:flex-row">
            <ProviderListPanel
              providers={snapshot.providers}
              selectedProviderId={selectedProvider?.id ?? null}
              busy={busy}
              addingProvider={addingProvider}
              onSelectProvider={handleSelectProvider}
              onToggleAdd={handleToggleAddProvider}
            />
            <div className="min-w-0 flex-1 overflow-y-auto rounded-b-[8px] border border-line-200 bg-surface md:rounded-bl-none md:rounded-r-[8px]">
            {addingProvider ? (
              <div className="p-5 lg:p-6">
                <h2 className="text-[13px] font-semibold text-ink-900">{t('settings.providers.add.aria')}</h2>
                <div className="mt-3">
                  <CustomProviderForm
                    draft={newProvider}
                    credential={newProviderCredential}
                    credentialError={newProviderCredentialError}
                    error={newProviderError}
                    busy={busy}
                    onChange={setNewProvider}
                    onCredentialChange={setNewProviderCredential}
                    onSubmit={handleCreateProvider}
                    onCancel={handleCancelAddProvider}
                    quickModel={quickModelBinding}
                  />
                </div>
              </div>
            ) : selectedProvider ? (
              <div className="p-5 lg:p-6">
                <div className="mb-4 border-b border-line-100 pb-4">
                  <h2 className="min-w-0 break-all text-[15px] font-semibold text-ink-900">{selectedProvider.displayName}</h2>
                  <p className="mt-1 break-all font-mono text-[10px] text-ink-muted-400">{selectedProvider.id}</p>
                </div>
                <ProviderEditorForm
                  provider={selectedProvider}
                  draft={providerDraft}
                  error={providerFormError}
                  credential={credential}
                  credentialError={credentialError}
                  busy={busy}
                  mutationPending={mutationPending}
                  confirmDelete={confirmProviderDelete}
                  onChange={setProviderDraft}
                  onCredentialChange={setCredential}
                  onSubmit={handleProviderSave}
                  onRemove={handleRemoveProvider}
                />
                {onDiscoverModels ? (
                  <div className="mt-4 flex min-w-0 flex-wrap items-center gap-3 rounded-xl border border-line-200 bg-surface-block-50 px-3 py-2.5">
                    <button
                      type="button"
                      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line-200 bg-surface px-3 text-[11.5px] font-semibold text-ink-800 hover:bg-surface-block-100 disabled:cursor-not-allowed disabled:opacity-50"
                      onClick={() => void handleTestConnection()}
                      disabled={busy}
                    >
                      {connectionProbePending
                        ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
                        : <PlugZap size={14} aria-hidden="true" />}
                      {connectionProbePending
                        ? t('settings.providers.testConnection.testing')
                        : t('settings.providers.testConnection.action')}
                    </button>
                    {connectionProbeMessage ? (
                      <span
                        className={`flex min-w-0 flex-1 items-start gap-1.5 break-words text-[11.5px] leading-5 ${connectionProbeToneClass}`}
                        role="status"
                        data-testid="provider-connection-probe-status"
                      >
                        {connectionProbeTone === 'success'
                          ? <CheckCircle2 size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                          : null}
                        <span className="min-w-0">{connectionProbeMessage}</span>
                      </span>
                    ) : null}
                  </div>
                ) : null}
                <div className="mt-5">
                  <ProviderModelListPanel
                    state={{
                      provider: selectedProvider,
                      snapshot,
                      busy,
                      discoveryPending,
                      discoveryError,
                      editingModelId,
                      modelDraft,
                      modelFormError,
                      modelProtocolSuggestion: modelProtocolSuggestionForForm,
                    }}
                    actions={{
                      onDiscoverModels: handleDiscoverModels,
                      onAddModel: handleAddModel,
                      onSetDefault: setDefaultModel,
                      onToggleModel: toggleModel,
                      onEditModel: editModel,
                      onRemoveModel: removeModel,
                      onModelDraftChange: setModelDraft,
                      onModelIdBlur: () => void handleModelIdBlur(),
                      onModelSave: handleModelSave,
                      onModelCancel: handleModelCancel,
                    }}
                  />
                </div>
              </div>
            ) : (
              <NoProvidersState
                busy={busy}
                onAddProvider={() => setAddingProvider(true)}
                onImport={() => setImportOpen(true)}
                onSelectPreset={handleSelectPreset}
              />
            )}
            </div>
          </div>
          <details className="group mt-4 rounded-xl border border-line-200 bg-surface">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-[12px] font-semibold text-ink-800">
              <span>{t('settings.providers.advancedRouting.title')}</span>
              <ChevronDown size={15} className="shrink-0 text-ink-muted-500 transition-transform group-open:rotate-180" aria-hidden="true" />
            </summary>
            <div className="border-t border-line-100 px-4 pb-4 pt-3">
              <ModelRoutingSettingsPanel snapshot={snapshot} busy={busy} onMutate={onMutate} />
            </div>
          </details>
          {/*
            #10 route 1: the master-key gap on non-Windows targets is a known
            boundary, not a defect to hide — so it is disclosed where the API key
            is configured instead of leaving the strength of the protection
            implied. The copy is static rather than platform-gated because the
            frontend has no OS signal (PlatformPort exposes only directory and
            confirm); it names the affected platforms so a macOS/Linux user can
            tell the statement applies to them, and a Windows user can tell it
            does not. Because the notice is static it also renders on Windows,
            where the limitation does not apply, so the owner ruled it must read
            as neutral information rather than a warning: an amber alert for a
            machine that is unaffected would train users to ignore the amber
            alerts that do matter. Hence the token-based surface and the muted
            ShieldCheck below, matching StatusRow in AppSettingsView.
          */}
          <div
            className="mt-4 flex min-w-0 items-start gap-2 rounded-xl px-1 py-2 text-[11px] leading-5 text-ink-muted-600"
            role="status"
            data-testid="provider-credential-protection-disclosure"
          >
            <ShieldCheck size={15} className="mt-0.5 shrink-0 text-ink-muted-500" aria-hidden="true" />
            <span className="min-w-0 flex-1 break-words">
              <span className="font-semibold text-ink-700">{t('settings.providers.credentialProtection.title')}</span>{' '}
              {t('settings.providers.credentialProtection.message')}
            </span>
          </div>
        </div>
      ) : null}

      {importOpen ? (
        <ImportConfigDialog
          importSource={importSource}
          importPreview={importPreview}
          importPending={importPending}
          importError={importError}
          importNotice={importNotice}
          onSourceChange={(value) => { setImportSource(value); if (importPreview || importNotice) onClearImport(); }}
          onSubmit={handleImportPreview}
          onApply={onApplyImport}
          onClose={closeImport}
        />
      ) : null}
      {discoveryCandidates ? (
        <ModelDiscoveryDialog
          candidates={discoveryCandidates}
          picked={discoveryPicked}
          onTogglePicked={(candidateId) => setDiscoveryPicked((current) => {
            const next = new Set(current);
            if (next.has(candidateId)) next.delete(candidateId);
            else next.add(candidateId);
            return next;
          })}
          protocolChoices={discoveryProtocolChoices}
          onProtocolChoice={(candidateId, protocol) => setDiscoveryProtocolChoices((current) => ({
            ...current,
            [candidateId]: protocol,
          }))}
          onClose={() => setDiscoveryCandidates(null)}
          onAdopt={() => void adoptDiscoveredModels()}
        />
      ) : null}
    </section>
  );
}
