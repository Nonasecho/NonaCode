import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  ChevronRight,
  CircleOff,
  Download,
  KeyRound,
  LoaderCircle,
  Plus,
  RefreshCw,
  Save,
  ServerCog,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ProviderDefinition,
  ProviderModelImportPending,
  ProviderModelImportPreview,
  ProviderModelMutationInput,
  ProviderModelSettingsSnapshot,
} from '../../domain/providerModelSettings';
import {
  providerCredentialStatusLabel,
  providerKindLabel,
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
} from '../../domain/providerModelSettingsForm';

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
}: ProviderModelSettingsViewProps) {
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(null);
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
    setEditingModelId(null);
    setModelDraft(createEmptyModelDraft());
    setModelFormError(null);
    setCredential('');
    setCredentialError(null);
  }, [selectedProvider?.id]);

  const busy = mutationPending || importPending !== null;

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
    setProviderFormError(validationError);
    if (validationError) return;
    await onMutate(input);
  }

  async function handleCreateProvider(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot) return;
    const input = createProviderMutation(snapshot.revision, newProvider);
    const validationError = providerModelMutationValidationError(input);
    setNewProviderError(validationError);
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
    setModelFormError(validationError);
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
    setCredentialError(validationError);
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
    <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-slate-50/60" aria-label="Provider 与 Model 设置">
      <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[16px] font-semibold text-slate-900">Provider 与 Model</h1>
            <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">Mock 状态模拟</span>
          </div>
          <p className="mt-1 text-[12px] text-slate-500">配置只保存在当前内存会话；不会连接 Provider、写入密钥链或修改后端配置。</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" className="icon-button" aria-label="刷新 Provider 设置" onClick={onRefresh} disabled={busy}>
            <RefreshCw size={17} className={loading ? 'animate-spin' : ''} />
          </button>
          <button type="button" className="inline-flex h-9 items-center gap-2 rounded-xl bg-slate-900 px-3 text-[12px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50" onClick={() => setImportOpen(true)} disabled={busy || !snapshot}>
            <Download size={15} />导入配置
          </button>
        </div>
      </div>

      {error ? (
        <div className="mx-6 mt-4 flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[12px] text-rose-700" role="alert">
          <span className="min-w-0 break-words">{error}</span>
          <button type="button" className="font-semibold underline" onClick={onRefresh} disabled={loading}>重试</button>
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
              重试变更
            </button>
          ) : null}
        </div>
      ) : null}
      {loading && !snapshot ? <LoadingState /> : null}
      {!loading && !snapshot && !error ? <EmptyState onRefresh={onRefresh} /> : null}
      {snapshot && snapshot.providers.length === 0 ? <EmptyState onRefresh={onRefresh} /> : null}

      {snapshot && selectedProvider ? (
        <div className="flex min-h-0 flex-1 overflow-hidden px-5 pb-5 pt-4">
          <aside className="flex w-[220px] shrink-0 flex-col overflow-hidden rounded-l-2xl border border-r-0 border-slate-200 bg-white xl:w-[260px]" aria-label="Provider 列表">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <div><div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">Providers</div><div className="mt-0.5 text-[11px] text-slate-500">revision {snapshot.revision}</div></div>
              <button type="button" className="icon-button h-8 w-8" aria-label="添加自定义 Provider" onClick={() => setAddingProvider((current) => !current)} disabled={busy}>{addingProvider ? <X size={15} /> : <Plus size={15} />}</button>
            </div>
            {addingProvider ? (
              <form className="space-y-2 border-b border-slate-100 bg-slate-50 p-3" aria-label="添加自定义 Provider 表单" onSubmit={handleCreateProvider}>
                <Field label="Provider ID"><input className="settings-input" value={newProvider.id} onChange={(event) => setNewProvider((current) => ({ ...current, id: event.target.value }))} disabled={busy} /></Field>
                <Field label="显示名称"><input className="settings-input" value={newProvider.displayName} onChange={(event) => setNewProvider((current) => ({ ...current, displayName: event.target.value }))} disabled={busy} /></Field>
                <Field label="Base URL"><input className="settings-input" value={newProvider.baseUrl} onChange={(event) => setNewProvider((current) => ({ ...current, baseUrl: event.target.value }))} disabled={busy} /></Field>
                {newProviderError ? <p className="text-[11px] text-rose-600" role="alert">{newProviderError}</p> : null}
                <button type="submit" className="settings-primary-button w-full" disabled={busy}>创建 Provider</button>
              </form>
            ) : null}
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {snapshot.providers.map((provider) => (
                <button key={provider.id} type="button" className={['mb-1 flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition', provider.id === selectedProvider.id ? 'bg-sky-50 text-sky-900' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'].join(' ')} aria-pressed={provider.id === selectedProvider.id} onClick={() => setSelectedProviderId(provider.id)}>
                  <span className={['flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', provider.enabled ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-400'].join(' ')}><ServerCog size={16} /></span>
                  <span className="min-w-0 flex-1"><span className="block truncate text-[12px] font-semibold">{provider.displayName}</span><span className="mt-0.5 block truncate text-[10px] text-slate-400">{providerCredentialStatusLabel(provider.credential.status)} · {provider.models.length} Models</span></span>
                  <ChevronRight size={14} className="shrink-0 text-slate-300" />
                </button>
              ))}
            </div>
          </aside>

          <div className="min-w-0 flex-1 overflow-y-auto rounded-r-2xl border border-slate-200 bg-white">
            <div className="mx-auto max-w-[980px] space-y-5 p-5 lg:p-6">
              <section className="rounded-2xl border border-slate-200 p-5" aria-label="Provider 基本设置">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h2 className="break-all text-[15px] font-semibold text-slate-900">{selectedProvider.displayName}</h2><span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500">{providerKindLabel(selectedProvider.kind)}</span>{!selectedProvider.enabled ? <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-medium text-rose-600">已停用</span> : null}</div><p className="mt-1 break-all font-mono text-[11px] text-slate-400">{selectedProvider.id}</p></div>
                  {selectedProvider.kind === 'custom' ? <button type="button" className={['inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[11px] font-semibold', confirmProviderDelete ? 'bg-rose-600 text-white' : 'border border-rose-200 text-rose-600 hover:bg-rose-50'].join(' ')} onClick={handleRemoveProvider} disabled={busy}><Trash2 size={13} />{confirmProviderDelete ? '确认删除' : '删除 Provider'}</button> : null}
                </div>
                {providerDraft ? (
                  <form className="mt-5 grid gap-4 lg:grid-cols-2" aria-label="Provider 设置表单" onSubmit={handleProviderSave}>
                    <Field label="显示名称"><input className="settings-input" value={providerDraft.displayName} onChange={(event) => setProviderDraft((current) => current && ({ ...current, displayName: event.target.value }))} disabled={busy} /></Field>
                    <Field label="Base URL"><input className="settings-input" value={providerDraft.baseUrl} onChange={(event) => setProviderDraft((current) => current && ({ ...current, baseUrl: event.target.value }))} disabled={busy} /></Field>
                    <label className="flex items-center gap-2 text-[12px] text-slate-600"><input type="checkbox" checked={providerDraft.enabled} onChange={(event) => setProviderDraft((current) => current && ({ ...current, enabled: event.target.checked }))} disabled={busy} />在 Mock Catalog 中启用</label>
                    <div className="flex items-center justify-end"><button type="submit" className="settings-primary-button" disabled={busy}>{mutationPending ? <LoaderCircle size={14} className="animate-spin" /> : <Save size={14} />}保存 Provider</button></div>
                    {providerFormError ? <p className="lg:col-span-2 text-[11px] text-rose-600" role="alert">{providerFormError}</p> : null}
                  </form>
                ) : null}
              </section>

              <section className="rounded-2xl border border-slate-200 p-5" aria-label="Provider 凭据状态">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3"><CredentialIcon status={selectedProvider.credential.status} /><div><h2 className="text-[14px] font-semibold text-slate-900">凭据状态：{providerCredentialStatusLabel(selectedProvider.credential.status)}</h2><p className="mt-1 text-[11px] text-slate-500">{selectedProvider.credential.updatedAt ? `状态更新时间 ${formatTimestamp(selectedProvider.credential.updatedAt)}` : '尚未记录凭据状态'}</p></div></div>
                  {selectedProvider.credential.status !== 'missing' ? <button type="button" className="settings-secondary-button" onClick={clearCredential} disabled={busy}>清除状态</button> : null}
                </div>
                <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-5 text-amber-700">这里仅模拟“已配置/未配置”状态。输入内容不会进入返回快照、事件、通知、文件、数据库或系统密钥链。</div>
                <form className="mt-4 flex flex-col gap-2 sm:flex-row" aria-label="设置 Provider 凭据表单" onSubmit={handleCredential}>
                  <input type="password" autoComplete="off" className="settings-input min-w-0 flex-1" aria-label="Provider 凭据" value={credential} onChange={(event) => setCredential(event.target.value)} placeholder="输入临时 Mock 凭据" disabled={busy} />
                  <button type="submit" className="settings-primary-button shrink-0" disabled={busy}><KeyRound size={14} />更新状态</button>
                </form>
                {credentialError ? <p className="mt-2 text-[11px] text-rose-600" role="alert">{credentialError}</p> : null}
              </section>

              <section className="rounded-2xl border border-slate-200 p-5" aria-label="Model 设置">
                <div className="flex items-center justify-between gap-3"><div><h2 className="text-[14px] font-semibold text-slate-900">Models</h2><p className="mt-1 text-[11px] text-slate-500">启用的 Model 会进入 Composer 与发送队列。</p></div><button type="button" className="settings-secondary-button" onClick={() => { setEditingModelId(''); setModelDraft(createEmptyModelDraft()); setModelFormError(null); }} disabled={busy}><Plus size={14} />添加 Model</button></div>
                {selectedProvider.models.length === 0 ? <div className="mt-4 rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-[12px] text-slate-400">当前 Provider 还没有 Model。</div> : (
                  <div className="mt-4 space-y-2">{selectedProvider.models.map((model) => {
                    const isDefault = snapshot.defaultModelId === model.id;
                    return <div key={model.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 px-4 py-3"><div className="min-w-[180px] flex-1"><div className="flex flex-wrap items-center gap-2"><span className="break-all text-[12px] font-semibold text-slate-800">{model.label}</span>{isDefault ? <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">默认</span> : null}{!model.enabled ? <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500">停用</span> : null}</div><p className="mt-1 break-all font-mono text-[10px] text-slate-400">{model.id}</p><p className="mt-1 break-words text-[11px] text-slate-500">{model.description || '无描述'}</p></div><div className="flex flex-wrap items-center gap-1.5">{!isDefault && selectedProvider.enabled && model.enabled ? <button type="button" className="settings-mini-button" onClick={() => setDefaultModel(model.id)} disabled={busy}>设为默认</button> : null}<button type="button" className="settings-mini-button" onClick={() => toggleModel(model)} disabled={busy}>{model.enabled ? '停用' : '启用'}</button><button type="button" className="settings-mini-button" onClick={() => editModel(model)} disabled={busy}>编辑</button><button type="button" className="settings-mini-button text-rose-600" onClick={() => removeModel(model.id)} disabled={busy} aria-label={`删除 Model ${model.label}`}>删除</button></div></div>;
                  })}</div>
                )}
                {editingModelId !== null ? (
                  <form className="mt-4 grid gap-3 rounded-xl bg-slate-50 p-4 lg:grid-cols-2" aria-label={editingModelId ? '编辑 Model 表单' : '添加 Model 表单'} onSubmit={handleModelSave}>
                    <Field label="Model ID"><input className="settings-input" value={modelDraft.id} onChange={(event) => setModelDraft((current) => ({ ...current, id: event.target.value }))} disabled={busy || Boolean(editingModelId)} /></Field>
                    <Field label="显示名称"><input className="settings-input" value={modelDraft.label} onChange={(event) => setModelDraft((current) => ({ ...current, label: event.target.value }))} disabled={busy} /></Field>
                    <Field label="描述" className="lg:col-span-2"><textarea className="settings-input min-h-[72px] resize-y" value={modelDraft.description} onChange={(event) => setModelDraft((current) => ({ ...current, description: event.target.value }))} disabled={busy} /></Field>
                    <label className="flex items-center gap-2 text-[12px] text-slate-600"><input type="checkbox" checked={modelDraft.enabled} onChange={(event) => setModelDraft((current) => ({ ...current, enabled: event.target.checked }))} disabled={busy} />启用 Model</label>
                    <div className="flex justify-end gap-2"><button type="button" className="settings-secondary-button" onClick={() => setEditingModelId(null)} disabled={busy}>取消</button><button type="submit" className="settings-primary-button" disabled={busy}>保存 Model</button></div>
                    {modelFormError ? <p className="lg:col-span-2 text-[11px] text-rose-600" role="alert">{modelFormError}</p> : null}
                  </form>
                ) : null}
              </section>
            </div>
          </div>
        </div>
      ) : null}

      {importOpen ? (
        <div className="absolute inset-4 z-20 flex min-h-0 items-center justify-center rounded-2xl bg-slate-950/25 p-4" role="dialog" aria-modal="true" aria-label="导入 Provider 配置">
          <div className="flex max-h-full w-full max-w-[760px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4"><div><h2 className="text-[15px] font-semibold text-slate-900">导入 Provider 配置</h2><p className="mt-1 text-[11px] text-slate-500">先预览，再按稳定 ID 非破坏性合并。未出现的条目不会删除。</p></div><button type="button" className="icon-button" aria-label="关闭导入配置" onClick={closeImport} disabled={importPending !== null}><X size={17} /></button></div>
            <div className="min-h-0 flex-1 overflow-y-auto p-5">
              <form onSubmit={handleImportPreview} aria-label="Provider 配置导入表单">
                <label className="block text-[11px] font-semibold text-slate-600" htmlFor="provider-import-source">版本 1 JSON</label>
                <textarea id="provider-import-source" className="mt-2 min-h-[180px] w-full resize-y rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 font-mono text-[11px] leading-5 text-slate-700 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100" aria-label="导入 Provider JSON" value={importSource} onChange={(event) => { setImportSource(event.target.value); if (importPreview) onClearImport(); }} placeholder={'{"version":1,"providers":[]}'} disabled={importPending !== null} />
                <div className="mt-3 flex justify-end"><button type="submit" className="settings-primary-button" disabled={!importSource.trim() || importPending !== null}>{importPending === 'preview' ? <LoaderCircle size={14} className="animate-spin" /> : <Download size={14} />}生成安全预览</button></div>
              </form>
              {importError ? <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[12px] text-rose-700" role="alert">{importError}</div> : null}
              {importPreview ? (
                <section className="mt-5 rounded-2xl border border-slate-200 p-4" aria-label="导入预览结果">
                  <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-[13px] font-semibold text-slate-900">预览结果</h3><p className="mt-1 text-[10px] text-slate-400">原始 JSON 已从输入框清除；预览不包含凭据值。</p></div><span className={['rounded-full px-2 py-1 text-[10px] font-semibold', importPreview.canApply ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'].join(' ')}>{importPreview.canApply ? (importPreview.hasChanges ? '可应用' : '无变更') : '存在冲突'}</span></div>
                  <div className="mt-4 grid grid-cols-2 gap-2 text-[11px] text-slate-600 sm:grid-cols-3"><ImportCount label="新增 Provider" value={importPreview.counts.providersCreated} /><ImportCount label="更新 Provider" value={importPreview.counts.providersUpdated} /><ImportCount label="新增 Model" value={importPreview.counts.modelsCreated} /><ImportCount label="更新 Model" value={importPreview.counts.modelsUpdated} /><ImportCount label="凭据状态" value={importPreview.counts.credentialChanges} /><ImportCount label="无变化" value={importPreview.counts.unchanged} /></div>
                  {importPreview.conflicts.length > 0 ? <div className="mt-4 space-y-2" role="alert">{importPreview.conflicts.map((item) => <div key={`${item.code}-${item.providerId}-${item.modelId}`} className="flex gap-2 rounded-xl bg-rose-50 px-3 py-2 text-[11px] text-rose-700"><AlertTriangle size={14} className="mt-0.5 shrink-0" /><span className="min-w-0 break-words">{item.message}</span></div>)}</div> : null}
                  {importPreview.warnings.length > 0 ? <div className="mt-4 space-y-2">{importPreview.warnings.map((item) => <div key={`${item.code}-${item.providerId}-${item.modelId}`} className="rounded-xl bg-amber-50 px-3 py-2 text-[11px] text-amber-700">{item.message}</div>)}</div> : null}
                  <div className="mt-4 flex justify-end gap-2"><button type="button" className="settings-secondary-button" onClick={closeImport} disabled={importPending !== null}>取消</button><button type="button" className="settings-primary-button" onClick={() => onApplyImport(importPreview.id)} disabled={!importPreview.canApply || importPending !== null}>{importPending === 'apply' ? <LoaderCircle size={14} className="animate-spin" /> : <BadgeCheck size={14} />}{importPreview.hasChanges ? '应用导入' : '确认无变更'}</button></div>
                </section>
              ) : null}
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
  return <div className="flex min-h-0 flex-1 items-center justify-center" role="status"><div className="flex items-center gap-2 rounded-xl bg-white px-4 py-3 text-[12px] text-slate-500 shadow-sm"><LoaderCircle size={16} className="animate-spin" />正在读取 Provider 设置</div></div>;
}

function EmptyState({ onRefresh }: { onRefresh: () => void }) {
  return <div className="flex min-h-0 flex-1 items-center justify-center p-6"><div className="max-w-[360px] rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-8 text-center"><ServerCog size={28} className="mx-auto text-slate-300" /><h2 className="mt-3 text-[14px] font-semibold text-slate-800">没有可用的 Provider 设置</h2><p className="mt-2 text-[11px] leading-5 text-slate-500">刷新 Mock fixture 后再试；当前状态不会触发真实 Provider 发现。</p><button type="button" className="settings-primary-button mx-auto mt-4" onClick={onRefresh}>重新加载</button></div></div>;
}

function formatTimestamp(value: string): string {
  return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value));
}
