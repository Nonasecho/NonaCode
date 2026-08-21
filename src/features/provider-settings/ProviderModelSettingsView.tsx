import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  Check,
  ChevronDown,
  ChevronRight,
  CircleOff,
  Download,
  KeyRound,
  LoaderCircle,
  Plus,
  RefreshCw,
  Save,
  Search,
  ServerCog,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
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
  clearCredentialMutation,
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
  formatModelCapacity,
  modelDraftFromDiscoveryCandidate,
} from '../../domain/providerModelSettingsForm';
import { formatI18nDateTime, useI18n } from '../../i18n';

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
  const { locale, t } = useI18n();
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState<string | null>(null);
  const [providerDraft, setProviderDraft] = useState<ProviderDraft | null>(null);
  const [providerFormError, setProviderFormError] = useState<string | null>(null);
  const [addingProvider, setAddingProvider] = useState(false);
  const [newProvider, setNewProvider] = useState<NewProviderDraft>(createEmptyProviderDraft);
  const [newProviderError, setNewProviderError] = useState<string | null>(null);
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
  }, [selectedProvider?.baseUrl, selectedProvider?.displayName, selectedProvider?.enabled, selectedProvider?.id]);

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
    const validationError = providerModelMutationValidationError(input);
    setProviderFormError(validationError ? t('settings.providers.validation.provider') : null);
    if (validationError) return;
    await onMutate(input);
  }

  async function handleCreateProvider(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot) return;
    const input = createProviderMutation(snapshot.revision, newProvider);
    const validationError = providerModelMutationValidationError(input);
    setNewProviderError(validationError ? t('settings.providers.validation.provider') : null);
    if (validationError) return;
    if (await onMutate(input)) {
      setSelectedProviderId(newProvider.id.trim());
      setNewProvider(createEmptyProviderDraft());
      setAddingProvider(false);
    }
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
    const input = upsertModelMutation(snapshot.revision, selectedProvider.id, modelDraft);
    const validationError = providerModelMutationValidationError(input);
    setModelFormError(validationError ? t('settings.providers.validation.model') : null);
    if (validationError) return;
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

  async function handleCredential(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot || !selectedProvider) return;
    const input = setCredentialMutation(snapshot.revision, selectedProvider.id, credential);
    const validationError = providerModelMutationValidationError(input);
    setCredentialError(validationError ? t('settings.providers.validation.credential') : null);
    if (validationError) return;
    if (await onMutate(input)) setCredential('');
  }

  async function clearCredential() {
    if (!snapshot || !selectedProvider) return;
    if (await submitMutation(clearCredentialMutation(snapshot.revision, selectedProvider.id))) {
      setCredential('');
      setCredentialError(null);
    }
  }

  async function handleDiscoverModels() {
    if (!snapshot || !selectedProvider) return;
    const epoch = ++discoveryEpochRef.current;
    setDiscoveryPending(true);
    setDiscoveryError(null);
    try {
      const result = onDiscoverModels ? await onDiscoverModels({
        providerId: selectedProvider.id,
        baseUrl: providerDraft?.baseUrl.trim() || selectedProvider.baseUrl,
        ...(credential.trim() ? { credential: credential.trim() } : {}),
      }) : { models: [] };
      if (epoch !== discoveryEpochRef.current) return;
      const known = new Set(selectedProvider.models.map((model) => model.id));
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
      setDiscoveryCandidates(candidates);
      setDiscoveryPicked(new Set(candidates.filter((candidate) => !known.has(candidate.id)).map((candidate) => candidate.id)));
      if (candidates.length === 0) setDiscoveryError(t('settings.providers.models.discovery.empty'));
    } catch (cause) {
      if (epoch !== discoveryEpochRef.current) return;
      setDiscoveryError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (epoch === discoveryEpochRef.current) setDiscoveryPending(false);
    }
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
      {snapshot && snapshot.providers.length === 0 ? <EmptyState onRefresh={onRefresh} /> : null}

      {snapshot && selectedProvider ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-4">
          <div className="mx-auto max-w-[980px] overflow-hidden rounded-2xl border border-slate-200 bg-white" aria-label={t('settings.providers.list.aria')}>
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <div><div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">{t('settings.providers.list.title')}</div><div className="mt-0.5 text-[11px] text-slate-500">{t('settings.providers.revision', { revision: snapshot.revision })}</div></div>
              <button type="button" className="icon-button h-8 w-8" aria-label={t('settings.providers.add.aria')} onClick={() => setAddingProvider((current) => !current)} disabled={busy}>{addingProvider ? <X size={15} /> : <Plus size={15} />}</button>
            </div>
            {addingProvider ? (
              <form className="space-y-2 border-b border-slate-100 bg-slate-50 p-3" aria-label={t('settings.providers.add.formAria')} onSubmit={handleCreateProvider}>
                <Field label={t('settings.providers.field.providerId')}><input className="settings-input" value={newProvider.id} onChange={(event) => setNewProvider((current) => ({ ...current, id: event.target.value }))} disabled={busy} /></Field>
                <Field label={t('settings.providers.field.displayName')}><input className="settings-input" value={newProvider.displayName} onChange={(event) => setNewProvider((current) => ({ ...current, displayName: event.target.value }))} disabled={busy} /></Field>
                <Field label={t('settings.providers.field.baseUrl')}><input className="settings-input" value={newProvider.baseUrl} onChange={(event) => setNewProvider((current) => ({ ...current, baseUrl: event.target.value }))} disabled={busy} /></Field>
                {newProviderError ? <p className="text-[11px] text-rose-600" role="alert">{newProviderError}</p> : null}
                <button type="submit" className="settings-primary-button w-full" disabled={busy}>{t('settings.providers.create')}</button>
              </form>
            ) : null}
            <div className="p-2">
              {snapshot.providers.map((provider) => (
                <button key={provider.id} type="button" className={['mb-1 flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition', provider.id === selectedProvider.id && editorOpen === provider.id ? 'bg-sky-50 text-sky-900' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'].join(' ')} aria-expanded={editorOpen === provider.id} onClick={() => { setSelectedProviderId(provider.id); setEditorOpen((current) => current === provider.id ? null : provider.id); }}>
                  <span className={['flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', provider.enabled ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-400'].join(' ')}><ServerCog size={16} /></span>
                  <span className="min-w-0 flex-1"><span className="block truncate text-[12px] font-semibold">{provider.displayName}</span><span className="mt-0.5 block truncate text-[10px] text-slate-400">{t(`settings.providers.credential.${provider.credential.status}`)} · {t('settings.providers.modelCount', { count: provider.models.length })}</span></span>
                  <ChevronRight size={14} className={['shrink-0 text-slate-300 transition-transform', editorOpen === provider.id ? 'rotate-90' : ''].join(' ')} />
                </button>
              ))}
            </div>
          </div>

          {editorOpen === selectedProvider.id ? <div className="mx-auto mt-3 max-w-[980px] rounded-2xl border border-slate-200 bg-white">
            <div className="mx-auto max-w-[980px] space-y-5 p-5 lg:p-6">
              <section className="rounded-2xl border border-slate-200 p-5" aria-label={t('settings.providers.basic.aria')}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h2 className="break-all text-[15px] font-semibold text-slate-900">{selectedProvider.displayName}</h2><span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500">{t(`settings.providers.kind.${selectedProvider.kind}`)}</span>{!selectedProvider.enabled ? <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-medium text-rose-600">{t('settings.providers.status.disabled')}</span> : null}</div><p className="mt-1 break-all font-mono text-[11px] text-slate-400">{selectedProvider.id}</p></div>
                  {selectedProvider.kind === 'custom' ? <button type="button" className={['inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[11px] font-semibold', confirmProviderDelete ? 'bg-rose-600 text-white' : 'border border-rose-200 text-rose-600 hover:bg-rose-50'].join(' ')} onClick={handleRemoveProvider} disabled={busy}><Trash2 size={13} />{t(confirmProviderDelete ? 'settings.providers.delete.confirm' : 'settings.providers.delete.action')}</button> : null}
                </div>
                {providerDraft ? (
                  <form className="mt-5 grid gap-4 lg:grid-cols-2" aria-label={t('settings.providers.form.aria')} onSubmit={handleProviderSave}>
                    <Field label={t('settings.providers.field.displayName')}><input className="settings-input" value={providerDraft.displayName} onChange={(event) => setProviderDraft((current) => current && ({ ...current, displayName: event.target.value }))} disabled={busy} /></Field>
                    <Field label={t('settings.providers.field.baseUrl')}><input className="settings-input" value={providerDraft.baseUrl} onChange={(event) => setProviderDraft((current) => current && ({ ...current, baseUrl: event.target.value }))} disabled={busy} /></Field>
                    <label className="flex items-center gap-2 text-[12px] text-slate-600"><input type="checkbox" checked={providerDraft.enabled} onChange={(event) => setProviderDraft((current) => current && ({ ...current, enabled: event.target.checked }))} disabled={busy} />{t('settings.providers.enable')}</label>
                    <div className="flex items-center justify-end"><button type="submit" className="settings-primary-button" disabled={busy}>{mutationPending ? <LoaderCircle size={14} className="animate-spin" /> : <Save size={14} />}{t('settings.providers.save')}</button></div>
                    {providerFormError ? <p className="lg:col-span-2 text-[11px] text-rose-600" role="alert">{providerFormError}</p> : null}
                  </form>
                ) : null}
              </section>

              <section className="rounded-2xl border border-slate-200 p-5" aria-label={t('settings.providers.credential.aria')}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3"><CredentialIcon status={selectedProvider.credential.status} /><div><h2 className="text-[14px] font-semibold text-slate-900">{t('settings.providers.credential.heading', { status: t(`settings.providers.credential.${selectedProvider.credential.status}`) })}</h2><p className="mt-1 text-[11px] text-slate-500">{selectedProvider.credential.updatedAt ? t('settings.providers.credential.updated', { time: formatI18nDateTime(selectedProvider.credential.updatedAt, locale) }) : t('settings.providers.credential.notRecorded')}</p></div></div>
                  {selectedProvider.credential.status !== 'missing' ? <button type="button" className="settings-secondary-button" onClick={clearCredential} disabled={busy}>{t('settings.providers.credential.clear')}</button> : null}
                </div>
                <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-5 text-amber-700">{t('settings.providers.credential.notice')}</div>
                <form className="mt-4 flex flex-col gap-2 sm:flex-row" aria-label={t('settings.providers.credential.formAria')} onSubmit={handleCredential}>
                  <input type="password" autoComplete="off" className="settings-input min-w-0 flex-1" aria-label={t('settings.providers.credential.inputAria')} value={credential} onChange={(event) => setCredential(event.target.value)} placeholder={t('settings.providers.credential.placeholder')} disabled={busy} />
                  <button type="submit" className="settings-primary-button shrink-0" disabled={busy}><KeyRound size={14} />{t('settings.providers.credential.update')}</button>
                </form>
                {credentialError ? <p className="mt-2 text-[11px] text-rose-600" role="alert">{credentialError}</p> : null}
              </section>

              <section className="rounded-2xl border border-slate-200 p-5" aria-label={t('settings.providers.models.aria')}>
                <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-[14px] font-semibold text-slate-900">{t('settings.providers.models.title')}</h2><p className="mt-1 text-[11px] text-slate-500">{t('settings.providers.models.description')}</p></div><div className="flex items-center gap-2"><button type="button" className="settings-secondary-button" onClick={handleDiscoverModels} disabled={busy}><Search size={14} />{discoveryPending ? t('settings.providers.models.discovery.loading') : t('settings.providers.models.discovery.action')}</button><button type="button" className="settings-secondary-button" onClick={() => { setEditingModelId(''); setModelDraft(createEmptyModelDraft()); setModelFormError(null); }} disabled={busy}><Plus size={14} />{t('settings.providers.models.add')}</button></div></div>
                {discoveryError ? <p className="mt-3 text-[11px] text-rose-600" role="alert">{discoveryError}</p> : null}
                {selectedProvider.models.length === 0 ? <div className="mt-4 rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-[12px] text-slate-400">{t('settings.providers.models.empty')}</div> : (
                  <div className="mt-4 space-y-2">{selectedProvider.models.map((model) => {
                    const isDefault = snapshot.defaultModelId === model.id;
                    return <div key={model.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 px-4 py-3"><div className="min-w-[180px] flex-1"><div className="flex flex-wrap items-center gap-2"><span className="break-all text-[12px] font-semibold text-slate-800">{model.label}</span>{isDefault ? <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">{t('settings.providers.models.default')}</span> : null}{!model.enabled ? <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500">{t('settings.providers.models.disabled')}</span> : null}</div><p className="mt-1 break-all font-mono text-[10px] text-slate-400">{model.id}</p><div className="mt-1 flex flex-wrap gap-2 text-[10px] text-slate-500">{model.contextWindow ? <span>{t('settings.providers.models.contextWindow')}: {formatModelCapacity(model.contextWindow)}</span> : null}{model.maxTokens ? <span>{t('settings.providers.models.maxTokens')}: {formatModelCapacity(model.maxTokens)}</span> : null}</div><p className="mt-1 break-words text-[11px] text-slate-500">{model.description || t('settings.providers.models.noDescription')}</p></div><div className="flex flex-wrap items-center gap-1.5">{!isDefault && selectedProvider.enabled && model.enabled ? <button type="button" className="settings-mini-button" onClick={() => setDefaultModel(model.id)} disabled={busy}>{t('settings.providers.models.setDefault')}</button> : null}<button type="button" className="settings-mini-button" onClick={() => toggleModel(model)} disabled={busy}>{t(model.enabled ? 'settings.providers.models.disable' : 'settings.providers.models.enable')}</button><button type="button" className="settings-mini-button" onClick={() => editModel(model)} disabled={busy}>{t('settings.providers.models.edit')}</button><button type="button" className="settings-mini-button text-rose-600" onClick={() => removeModel(model.id)} disabled={busy} aria-label={t('settings.providers.models.deleteAria', { label: model.label })}>{t('settings.providers.models.delete')}</button></div></div>;
                  })}</div>
                )}
                {editingModelId !== null ? (
                  <form className="mt-4 grid gap-3 rounded-xl bg-slate-50 p-4 lg:grid-cols-2" aria-label={t(editingModelId ? 'settings.providers.models.editForm' : 'settings.providers.models.addForm')} onSubmit={handleModelSave}>
                    <Field label={t('settings.providers.field.modelId')}><input className="settings-input" value={modelDraft.id} onChange={(event) => setModelDraft((current) => ({ ...current, id: event.target.value }))} disabled={busy || Boolean(editingModelId)} /></Field>
                    <Field label={t('settings.providers.field.displayName')}><input className="settings-input" value={modelDraft.label} onChange={(event) => setModelDraft((current) => ({ ...current, label: event.target.value }))} disabled={busy} /></Field>
                    <Field label={t('settings.providers.field.description')} className="lg:col-span-2"><textarea className="settings-input min-h-[72px] resize-y" value={modelDraft.description} onChange={(event) => setModelDraft((current) => ({ ...current, description: event.target.value }))} disabled={busy} /></Field>
                    <details className="lg:col-span-2 rounded-lg border border-slate-200 bg-white p-3">
                      <summary className="flex cursor-pointer list-none items-center gap-2 text-[11px] font-semibold text-slate-600"><ChevronDown size={14} />{t('settings.providers.models.advanced')}</summary>
                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        <Field label={t('settings.providers.models.contextWindow')}><input className="settings-input" inputMode="decimal" value={modelDraft.contextWindow} placeholder="128K" onChange={(event) => setModelDraft((current) => ({ ...current, contextWindow: event.target.value }))} disabled={busy} /></Field>
                        <Field label={t('settings.providers.models.maxTokens')}><input className="settings-input" inputMode="decimal" value={modelDraft.maxTokens} placeholder="16K" onChange={(event) => setModelDraft((current) => ({ ...current, maxTokens: event.target.value }))} disabled={busy} /></Field>
                      </div>
                    </details>
                    <label className="flex items-center gap-2 text-[12px] text-slate-600"><input type="checkbox" checked={modelDraft.enabled} onChange={(event) => setModelDraft((current) => ({ ...current, enabled: event.target.checked }))} disabled={busy} />{t('settings.providers.models.enableModel')}</label>
                    <div className="flex justify-end gap-2"><button type="button" className="settings-secondary-button" onClick={() => setEditingModelId(null)} disabled={busy}>{t('settings.providers.cancel')}</button><button type="submit" className="settings-primary-button" disabled={busy}>{t('settings.providers.models.save')}</button></div>
                    {modelFormError ? <p className="lg:col-span-2 text-[11px] text-rose-600" role="alert">{modelFormError}</p> : null}
                  </form>
                ) : null}
              </section>
            </div>
          </div> : null}
        </div>
      ) : null}

      {importOpen ? (
        <div className="absolute inset-4 z-20 flex min-h-0 items-center justify-center rounded-2xl bg-slate-950/25 p-4" role="dialog" aria-modal="true" aria-label={t('settings.providers.import.dialogAria')}>
          <div className="flex max-h-full w-full max-w-[760px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4"><div><h2 className="text-[15px] font-semibold text-slate-900">{t('settings.providers.import.title')}</h2><p className="mt-1 text-[11px] text-slate-500">{t('settings.providers.import.description')}</p></div><button type="button" className="icon-button" aria-label={t('settings.providers.import.closeAria')} onClick={closeImport} disabled={importPending !== null}><X size={17} /></button></div>
            <div className="min-h-0 flex-1 overflow-y-auto p-5">
              <form onSubmit={handleImportPreview} aria-label={t('settings.providers.import.formAria')}>
                <label className="block text-[11px] font-semibold text-slate-600" htmlFor="provider-import-source">{t('settings.providers.import.versionJson')}</label>
                <textarea id="provider-import-source" className="mt-2 min-h-[180px] w-full resize-y rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 font-mono text-[11px] leading-5 text-slate-700 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100" aria-label={t('settings.providers.import.jsonAria')} value={importSource} onChange={(event) => { setImportSource(event.target.value); if (importPreview) onClearImport(); }} placeholder={'{"version":1,"providers":[]}'} disabled={importPending !== null} />
                <div className="mt-3 flex justify-end"><button type="submit" className="settings-primary-button" disabled={!importSource.trim() || importPending !== null}>{importPending === 'preview' ? <LoaderCircle size={14} className="animate-spin" /> : <Download size={14} />}{t('settings.providers.import.preview')}</button></div>
              </form>
              {importError ? <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[12px] text-rose-700" role="alert">{importError}</div> : null}
              {importPreview ? (
                <section className="mt-5 rounded-2xl border border-slate-200 p-4" aria-label={t('settings.providers.import.resultAria')}>
                  <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-[13px] font-semibold text-slate-900">{t('settings.providers.import.resultTitle')}</h3><p className="mt-1 text-[10px] text-slate-400">{t('settings.providers.import.resultDescription')}</p></div><span className={['rounded-full px-2 py-1 text-[10px] font-semibold', importPreview.canApply ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'].join(' ')}>{importPreview.canApply ? (importPreview.hasChanges ? t('settings.providers.import.status.applyable') : t('settings.providers.import.status.noChanges')) : t('settings.providers.import.status.conflicts')}</span></div>
                  <div className="mt-4 grid grid-cols-2 gap-2 text-[11px] text-slate-600 sm:grid-cols-3"><ImportCount label={t('settings.providers.import.count.providersCreated')} value={importPreview.counts.providersCreated} /><ImportCount label={t('settings.providers.import.count.providersUpdated')} value={importPreview.counts.providersUpdated} /><ImportCount label={t('settings.providers.import.count.modelsCreated')} value={importPreview.counts.modelsCreated} /><ImportCount label={t('settings.providers.import.count.modelsUpdated')} value={importPreview.counts.modelsUpdated} /><ImportCount label={t('settings.providers.import.count.credentialChanges')} value={importPreview.counts.credentialChanges} /><ImportCount label={t('settings.providers.import.count.unchanged')} value={importPreview.counts.unchanged} /></div>
                  {importPreview.conflicts.length > 0 ? <div className="mt-4 space-y-2" role="alert">{importPreview.conflicts.map((item) => <div key={`${item.code}-${item.providerId}-${item.modelId}`} className="flex gap-2 rounded-xl bg-rose-50 px-3 py-2 text-[11px] text-rose-700"><AlertTriangle size={14} className="mt-0.5 shrink-0" /><span className="min-w-0 break-words">{item.message}</span></div>)}</div> : null}
                  {importPreview.warnings.length > 0 ? <div className="mt-4 space-y-2">{importPreview.warnings.map((item) => <div key={`${item.code}-${item.providerId}-${item.modelId}`} className="rounded-xl bg-amber-50 px-3 py-2 text-[11px] text-amber-700">{item.message}</div>)}</div> : null}
                  <div className="mt-4 flex justify-end gap-2"><button type="button" className="settings-secondary-button" onClick={closeImport} disabled={importPending !== null}>{t('settings.providers.cancel')}</button><button type="button" className="settings-primary-button" onClick={() => onApplyImport(importPreview.id)} disabled={!importPreview.canApply || importPending !== null}>{importPending === 'apply' ? <LoaderCircle size={14} className="animate-spin" /> : <BadgeCheck size={14} />}{importPreview.hasChanges ? t('settings.providers.import.apply') : t('settings.providers.import.confirmNoChanges')}</button></div>
                </section>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
      {discoveryCandidates ? (
        <div className="absolute inset-4 z-20 flex min-h-0 items-center justify-center rounded-2xl bg-slate-950/25 p-4" role="dialog" aria-modal="true" aria-label={t('settings.providers.models.discovery.dialogAria')}>
          <div className="flex max-h-full w-full max-w-[620px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4"><div><h2 className="text-[15px] font-semibold text-slate-900">{t('settings.providers.models.discovery.title')}</h2><p className="mt-1 text-[11px] text-slate-500">{t('settings.providers.models.discovery.description')}</p></div><button type="button" className="icon-button" aria-label={t('settings.providers.models.discovery.close')} onClick={() => setDiscoveryCandidates(null)}><X size={17} /></button></div>
            <div className="min-h-0 flex-1 overflow-y-auto p-5">
              <div className="space-y-2">{discoveryCandidates.map((candidate) => <label key={candidate.id} className="flex cursor-pointer items-center gap-3 rounded-xl border border-slate-200 px-3 py-3 hover:bg-slate-50"><input type="checkbox" checked={discoveryPicked.has(candidate.id)} onChange={() => setDiscoveryPicked((current) => { const next = new Set(current); if (next.has(candidate.id)) next.delete(candidate.id); else next.add(candidate.id); return next; })} /><span className="min-w-0 flex-1"><span className="block break-all font-mono text-[12px] font-semibold text-slate-800">{candidate.id}</span>{candidate.label && candidate.label !== candidate.id ? <span className="mt-0.5 block text-[11px] text-slate-500">{candidate.label}</span> : null}</span><span className="shrink-0 text-[10px] text-slate-400">{candidate.contextWindow ? formatModelCapacity(candidate.contextWindow) : ''}</span></label>)}</div>
              <div className="mt-5 flex justify-end gap-2"><button type="button" className="settings-secondary-button" onClick={() => setDiscoveryCandidates(null)}>{t('settings.providers.cancel')}</button><button type="button" className="settings-primary-button" onClick={() => void adoptDiscoveredModels()} disabled={discoveryPicked.size === 0}><Check size={14} />{t('settings.providers.models.discovery.addSelected')}</button></div>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function Field({ label, className = '', children }: { label: string; className?: string; children: ReactNode }) {
  return <label className={['block text-[11px] font-semibold text-slate-600', className].join(' ')}><span className="mb-1.5 block">{label}</span>{children}</label>;
}

function CredentialIcon({ status }: { status: ProviderDefinition['credential']['status'] }) {
  if (status === 'configured') return <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600"><BadgeCheck size={18} /></span>;
  if (status === 'needs-attention') return <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-600"><ShieldAlert size={18} /></span>;
  return <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-400"><CircleOff size={18} /></span>;
}

function ImportCount({ label, value }: { label: string; value: number }) {
  return <div className="rounded-xl bg-slate-50 px-3 py-2"><div className="text-[10px] text-slate-400">{label}</div><div className="mt-1 text-[14px] font-semibold text-slate-800">{value}</div></div>;
}

function LoadingState() {
  const { t } = useI18n();
  return <div className="flex min-h-0 flex-1 items-center justify-center" role="status"><div className="flex items-center gap-2 rounded-xl bg-white px-4 py-3 text-[12px] text-slate-500 shadow-sm"><LoaderCircle size={16} className="animate-spin" />{t('settings.providers.loading')}</div></div>;
}

function EmptyState({ onRefresh }: { onRefresh: () => void }) {
  const { t } = useI18n();
  return <div className="flex min-h-0 flex-1 items-center justify-center p-6"><div className="max-w-[360px] rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-8 text-center"><ServerCog size={28} className="mx-auto text-slate-300" /><h2 className="mt-3 text-[14px] font-semibold text-slate-800">{t('settings.providers.empty.title')}</h2><p className="mt-2 text-[11px] leading-5 text-slate-500">{t('settings.providers.empty.description')}</p><button type="button" className="settings-primary-button mx-auto mt-4" onClick={onRefresh}>{t('settings.providers.empty.reload')}</button></div></div>;
}
