import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import type {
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
import { useI18n } from '../../i18n';
import { ProviderListPanel } from './ProviderListPanel';
import { CustomProviderForm } from './CustomProviderForm';
import { ProviderEditorForm } from './ProviderEditorForm';
import { ProviderModelListPanel } from './ProviderModelListPanel';
import { ModelDiscoveryDialog } from './ModelDiscoveryDialog';
import { ImportConfigDialog } from './ImportConfigDialog';
import { EmptyState, LoadingState, NoProvidersState } from './ProviderSettingsShared';

export interface ProviderModelSettingsViewProps {
  snapshot: ProviderModelSettingsSnapshot | null;
  loading: boolean;
  error: string | null;
  mutationPending: boolean;
  mutationError: string | null;
  importPreview: ProviderModelImportPreview | null;
  importPending: ProviderModelImportPending | null;
  importError: string | null;
  mutationRetryAvailable: boolean;
  onRefresh: () => void;
  onMutate: (input: ProviderModelMutationInput) => Promise<boolean>;
  onRetryMutation: () => void;
  onPreviewImport: (sourceText: string) => Promise<boolean>;
  onApplyImport: (previewId: string) => Promise<boolean>;
  onClearImport: () => void;
  onDiscoverModels?: (input: ProviderModelDiscoveryInput) => Promise<ProviderModelDiscoveryResult>;
}

export function ProviderModelSettingsView({
  snapshot,
  loading,
  error,
  mutationPending,
  mutationError,
  importPreview,
  importPending,
  importError,
  mutationRetryAvailable,
  onRefresh,
  onMutate,
  onRetryMutation,
  onPreviewImport,
  onApplyImport,
  onClearImport,
  onDiscoverModels,
}: ProviderModelSettingsViewProps) {
  const { t } = useI18n();
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(null);
  const [providerDraft, setProviderDraft] = useState<ProviderDraft | null>(null);
  const [providerFormError, setProviderFormError] = useState<string | null>(null);
  const [addingProvider, setAddingProvider] = useState(false);
  const [newProvider, setNewProvider] = useState<NewProviderDraft>(createEmptyProviderDraft);
  const [newProviderError, setNewProviderError] = useState<string | null>(null);
  const [newProviderCredential, setNewProviderCredential] = useState('');
  const [newProviderCredentialError, setNewProviderCredentialError] = useState<string | null>(null);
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
  const [catalogCandidates, setCatalogCandidates] = useState<ProviderModelDiscoveryCandidate[] | null>(null);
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
  }, [selectedProvider?.baseUrl, selectedProvider?.displayName, selectedProvider?.protocol, selectedProvider?.id]);

  useEffect(() => {
    discoveryEpochRef.current += 1;
    setDiscoveryPending(false);
    setEditingModelId(null);
    setModelDraft(createEmptyModelDraft());
    setModelFormError(null);
    setCredential('');
    setCredentialError(null);
    setDiscoveryCandidates(null);
    setDiscoveryPicked(new Set());
    setDiscoveryError(null);
    setCatalogCandidates(null);
  }, [selectedProvider?.id]);

  const busy = mutationPending || importPending !== null || discoveryPending;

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

    // The card commits as one edit, but the two facts travel as separate
    // mutations. The profile write always goes out — a semantically unchanged
    // one is a no-op the backend answers with the same revision — so the
    // credential's expected revision is stepped only when the profile actually
    // differs from what is stored.
    const profileDirty = providerDraft.displayName.trim() !== selectedProvider.displayName
      || providerDraft.baseUrl.trim() !== selectedProvider.baseUrl
      || providerDraft.protocol !== selectedProvider.protocol;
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
    const validationError = providerModelMutationValidationError(input);
    setNewProviderError(validationError ? t('settings.providers.validation.provider') : null);
    const createdId = input.action === 'create-provider' ? input.provider.id : null;
    const credentialValidationError = secret && createdId
      ? providerModelMutationValidationError(setCredentialMutation(snapshot.revision + 1, createdId, secret))
      : null;
    setNewProviderCredentialError(credentialValidationError ? t('settings.providers.validation.credential') : null);
    if (validationError || credentialValidationError) return;
    if (!(await onMutate(input))) return;
    if (createdId) setSelectedProviderId(createdId);
    if (secret && createdId) {
      await onMutate(setCredentialMutation(snapshot.revision + 1, createdId, secret));
    }
    setNewProvider(createEmptyProviderDraft());
    setNewProviderCredential('');
    setNewProviderCredentialError(null);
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
    const creating = editingModelId === '';
    const input = upsertModelMutation(snapshot.revision, selectedProvider.id, modelDraft);
    const validationError = providerModelMutationValidationError(input);
    if (validationError) {
      setModelFormError(t('settings.providers.validation.model'));
      return;
    }
    if (creating) {
      const catalog = catalogCandidates ?? await loadProviderCatalog();
      if (!catalog) return;
      if (!catalog.some((candidate) => candidate.id === modelDraft.id.trim())) {
        setModelFormError(t('settings.providers.validation.modelUnknown'));
        return;
      }
    }
    setModelFormError(null);
    if (await onMutate(input)) {
      setEditingModelId(null);
      setModelDraft(createEmptyModelDraft());
    }
  }

  function editModel(model: ProviderDefinition['models'][number]) {
    setEditingModelId(model.id);
    setModelDraft(modelDraftFromDefinition(model));
    setModelFormError(null);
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
        const validationError = providerModelMutationValidationError(
          upsertModelMutation(snapshot.revision, selectedProvider.id, modelDraftFromDiscoveryCandidate(normalized)),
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
    if (candidates.length === 0) setDiscoveryError(t('settings.providers.models.discovery.empty'));
  }

  async function adoptDiscoveredModels() {
    if (!snapshot || !selectedProvider || !discoveryCandidates) return;
    let expectedRevision = snapshot.revision;
    for (const candidate of discoveryCandidates) {
      if (!discoveryPicked.has(candidate.id) || selectedProvider.models.some((model) => model.id === candidate.id)) continue;
      const input = upsertModelMutation(
        expectedRevision,
        selectedProvider.id,
        modelDraftFromDiscoveryCandidate(candidate),
      );
      if (!(await onMutate(input))) break;
      expectedRevision += 1;
    }
    setDiscoveryCandidates(null);
    setDiscoveryPicked(new Set());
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

  return (
    <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-slate-50/60" aria-label={t('settings.providers.aria')}>
      <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-white px-5 py-3">
        <div className="min-w-0">
          <h1 className="text-[15px] font-bold text-slate-900">{t('settings.providers.title')}</h1>
          <p className="mt-0.5 text-[11.5px] text-slate-500">{t('settings.providers.description')}</p>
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
        <div className="flex min-h-0 flex-1 overflow-hidden px-5 pb-5 pt-4">
          <ProviderListPanel
            providers={snapshot.providers}
            selectedProviderId={selectedProvider?.id ?? null}
            busy={busy}
            addingProvider={addingProvider}
            onSelectProvider={(providerId) => {
              setSelectedProviderId(providerId);
              setAddingProvider(false);
            }}
            onToggleAdd={() => {
              setAddingProvider((current) => !current);
              setNewProviderError(null);
              setNewProviderCredential('');
              setNewProviderCredentialError(null);
            }}
          />
          <div className="min-w-0 flex-1 overflow-y-auto rounded-r-[8px] border border-slate-200 bg-white">
            {addingProvider ? (
              <div className="p-5 lg:p-6">
                <h2 className="text-[13px] font-semibold text-slate-900">{t('settings.providers.add.aria')}</h2>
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
                    onCancel={() => {
                      setAddingProvider(false);
                      setNewProviderError(null);
                      setNewProviderCredential('');
                      setNewProviderCredentialError(null);
                    }}
                  />
                </div>
              </div>
            ) : selectedProvider ? (
              <div className="p-5 lg:p-6">
                <div className="mb-4 border-b border-slate-100 pb-4">
                  <h2 className="min-w-0 break-all text-[15px] font-semibold text-slate-900">{selectedProvider.displayName}</h2>
                  <p className="mt-1 break-all font-mono text-[10px] text-slate-400">{selectedProvider.id}</p>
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
                <div className="mt-5">
                  <ProviderModelListPanel
                    provider={selectedProvider}
                    snapshot={snapshot}
                    busy={busy}
                    discoveryPending={discoveryPending}
                    discoveryError={discoveryError}
                    editingModelId={editingModelId}
                    modelDraft={modelDraft}
                    modelFormError={modelFormError}
                    onDiscoverModels={handleDiscoverModels}
                    onAddModel={() => { setEditingModelId(''); setModelDraft(createEmptyModelDraft()); setModelFormError(null); }}
                    onSetDefault={setDefaultModel}
                    onToggleModel={toggleModel}
                    onEditModel={editModel}
                    onRemoveModel={removeModel}
                    onModelDraftChange={setModelDraft}
                    onModelSave={handleModelSave}
                    onModelCancel={() => setEditingModelId(null)}
                  />
                </div>
              </div>
            ) : (
              <NoProvidersState
                busy={busy}
                onAddProvider={() => setAddingProvider(true)}
                onImport={() => setImportOpen(true)}
              />
            )}
          </div>
        </div>
      ) : null}

      {importOpen ? (
        <ImportConfigDialog
          importSource={importSource}
          importPreview={importPreview}
          importPending={importPending}
          importError={importError}
          onSourceChange={(value) => { setImportSource(value); if (importPreview) onClearImport(); }}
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
          onClose={() => setDiscoveryCandidates(null)}
          onAdopt={() => void adoptDiscoveredModels()}
        />
      ) : null}
    </section>
  );
}
