import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  Bot,
  ChevronRight,
  GitFork,
  LoaderCircle,
  Plus,
  RefreshCw,
  Route,
  Save,
  ShieldCheck,
  Trash2,
  UserCog,
  X,
} from 'lucide-react';
import type {
  AgentSettingsMutationInput,
  AgentSettingsSnapshot,
  AgentTemplate,
  DelegationReceipt,
  DelegationRequestInput,
  DelegationRoute,
} from '../../domain/agentSettings';
import {
  agentSettingsMutationValidationError,
  delegationRequestValidationError,
} from '../../domain/agentSettings';
import {
  agentTemplateDraftFromTemplate,
  agentTemplateDraftWithDefaultModel,
  createAgentTemplateMutation,
  createDelegationRouteMutation,
  createEmptyAgentTemplateDraft,
  createEmptyDelegationRouteDraft,
  delegationRouteDraftFromRoute,
  removeAgentTemplateMutation,
  removeDelegationRouteMutation,
  setAgentTemplateEnabledMutation,
  setDefaultOrchestratorMutation,
  setDelegationRouteEnabledMutation,
  updateAgentTemplateMutation,
  updateDelegationRouteMutation,
  type AgentTemplateDraft,
  type DelegationRouteDraft,
} from '../../domain/agentSettingsForm';
import { useI18n } from '../../i18n';

export interface AgentSettingsViewState {
  snapshot: AgentSettingsSnapshot | null;
  loading: boolean;
  error: string | null;
  mutationPending: boolean;
  mutationError: string | null;
  mutationRetryAvailable: boolean;
  delegationPending: boolean;
  delegationError: string | null;
  delegationReceipt: DelegationReceipt | null;
}

export interface AgentSettingsViewActions {
  onRefresh: () => void;
  onMutate: (input: AgentSettingsMutationInput) => Promise<boolean>;
  onRetryMutation: () => void;
  onTestDelegation: (input: DelegationRequestInput) => Promise<boolean>;
  onClearDelegation: () => void;
}

export interface AgentSettingsViewProps {
  state: AgentSettingsViewState;
  actions: AgentSettingsViewActions;
}

export function AgentSettingsView({ state, actions }: AgentSettingsViewProps) {
  const {
    snapshot,
    loading,
    error,
    mutationPending,
    mutationError,
    mutationRetryAvailable,
    delegationPending,
    delegationError,
    delegationReceipt,
  } = state;
  const {
    onRefresh,
    onMutate,
    onRetryMutation,
    onTestDelegation,
    onClearDelegation,
  } = actions;
  const { t } = useI18n();
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [templateDraft, setTemplateDraft] = useState<AgentTemplateDraft | null>(null);
  const [templateFormError, setTemplateFormError] = useState<string | null>(null);
  const [addingTemplate, setAddingTemplate] = useState(false);
  const [newTemplate, setNewTemplate] = useState<AgentTemplateDraft>(() => createEmptyAgentTemplateDraft());
  const [newTemplateError, setNewTemplateError] = useState<string | null>(null);
  const [confirmTemplateDelete, setConfirmTemplateDelete] = useState(false);
  const [routeEditor, setRouteEditor] = useState<'create' | 'edit' | null>(null);
  const [editingRouteId, setEditingRouteId] = useState<string | null>(null);
  const [routeDraft, setRouteDraft] = useState<DelegationRouteDraft>(() => createEmptyDelegationRouteDraft());
  const [routeFormError, setRouteFormError] = useState<string | null>(null);
  const [confirmRouteDeleteId, setConfirmRouteDeleteId] = useState<string | null>(null);
  const [delegationRouteId, setDelegationRouteId] = useState('');
  const [taskSummary, setTaskSummary] = useState('');
  const [delegationFormError, setDelegationFormError] = useState<string | null>(null);

  const selectedTemplate = useMemo(() => (
    snapshot?.templates.find((template) => template.id === selectedTemplateId)
      ?? snapshot?.templates[0]
      ?? null
  ), [selectedTemplateId, snapshot]);
  const orchestrators = useMemo(
    () => snapshot?.templates.filter((template) => template.kind === 'orchestrator') ?? [],
    [snapshot],
  );
  const subagents = useMemo(
    () => snapshot?.templates.filter((template) => template.kind === 'subagent') ?? [],
    [snapshot],
  );
  const testableRoutes = useMemo(() => {
    if (!snapshot) return [];
    const enabledTemplateIds = new Set(
      snapshot.templates.filter((template) => template.enabled).map((template) => template.id),
    );
    return snapshot.routes.filter((route) => (
      route.enabled
      && enabledTemplateIds.has(route.sourceAgentId)
      && enabledTemplateIds.has(route.targetAgentId)
    ));
  }, [snapshot]);

  useEffect(() => {
    if (!selectedTemplate) {
      setSelectedTemplateId(null);
      setTemplateDraft(null);
      return;
    }
    setSelectedTemplateId(selectedTemplate.id);
    setTemplateDraft(agentTemplateDraftFromTemplate(selectedTemplate));
    setTemplateFormError(null);
    setConfirmTemplateDelete(false);
  }, [selectedTemplate]);

  useEffect(() => {
    setNewTemplate((current) => agentTemplateDraftWithDefaultModel(
      current,
      snapshot?.defaultModelId ?? '',
    ));
  }, [snapshot?.defaultModelId]);

  useEffect(() => {
    if (testableRoutes.some((route) => route.id === delegationRouteId)) return;
    const nextRouteId = testableRoutes[0]?.id ?? '';
    if (nextRouteId === delegationRouteId) return;
    setDelegationRouteId(nextRouteId);
    setDelegationFormError(null);
    onClearDelegation();
  }, [delegationRouteId, onClearDelegation, testableRoutes]);

  const busy = loading || mutationPending || delegationPending;
  const configPersistence = snapshot?.capabilities.persistence === 'config';
  const persistenceBadge = configPersistence
    ? t('settings.agents.persistence.config')
    : t('settings.agents.persistence.session');
  const persistenceDescription = configPersistence
    ? t('settings.agents.persistence.configDescription')
    : t('settings.agents.persistence.sessionDescription');

  async function submitMutation(input: AgentSettingsMutationInput): Promise<boolean> {
    const validationError = agentSettingsMutationValidationError(input);
    if (validationError) return false;
    return onMutate(input);
  }

  async function handleTemplateSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot || !selectedTemplate || !templateDraft) return;
    const input = updateAgentTemplateMutation(snapshot, selectedTemplate.id, templateDraft);
    const validationError = agentSettingsMutationValidationError(input);
    setTemplateFormError(validationError ? t('settings.agents.validation.template') : null);
    if (!validationError) await onMutate(input);
  }

  async function handleTemplateCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot) return;
    const input = createAgentTemplateMutation(snapshot, newTemplate);
    const validationError = agentSettingsMutationValidationError(input);
    setNewTemplateError(validationError ? t('settings.agents.validation.template') : null);
    if (validationError) return;
    if (await onMutate(input)) {
      setAddingTemplate(false);
      setSelectedTemplateId(input.template.id);
      setNewTemplate(createEmptyAgentTemplateDraft(snapshot.defaultModelId));
    }
  }

  async function toggleTemplate(template: AgentTemplate) {
    if (!snapshot) return;
    await submitMutation(setAgentTemplateEnabledMutation(snapshot, template.id, !template.enabled));
  }

  async function setDefaultOrchestrator(templateId: string) {
    if (!snapshot) return;
    await submitMutation(setDefaultOrchestratorMutation(snapshot, templateId));
  }

  async function removeSelectedTemplate() {
    if (!snapshot || !selectedTemplate) return;
    if (!confirmTemplateDelete) {
      setConfirmTemplateDelete(true);
      return;
    }
    if (await submitMutation(removeAgentTemplateMutation(snapshot, selectedTemplate.id))) {
      setConfirmTemplateDelete(false);
    }
  }

  function beginCreateRoute() {
    setRouteEditor('create');
    setEditingRouteId(null);
    setRouteDraft(createEmptyDelegationRouteDraft(orchestrators[0]?.id, subagents[0]?.id));
    setRouteFormError(null);
  }

  function beginEditRoute(route: DelegationRoute) {
    setRouteEditor('edit');
    setEditingRouteId(route.id);
    setRouteDraft(delegationRouteDraftFromRoute(route));
    setRouteFormError(null);
  }

  function closeRouteEditor() {
    setRouteEditor(null);
    setEditingRouteId(null);
    setRouteFormError(null);
  }

  async function handleRouteSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot || !routeEditor) return;
    const input = routeEditor === 'create'
      ? createDelegationRouteMutation(snapshot, routeDraft)
      : updateDelegationRouteMutation(snapshot, editingRouteId ?? '', routeDraft);
    const validationError = agentSettingsMutationValidationError(input);
    setRouteFormError(validationError ? t('settings.agents.validation.route') : null);
    if (validationError) return;
    if (await onMutate(input)) closeRouteEditor();
  }

  async function toggleRoute(route: DelegationRoute) {
    if (!snapshot) return;
    await submitMutation(setDelegationRouteEnabledMutation(snapshot, route.id, !route.enabled));
  }

  async function removeRoute(routeId: string) {
    if (!snapshot) return;
    if (confirmRouteDeleteId !== routeId) {
      setConfirmRouteDeleteId(routeId);
      return;
    }
    if (await submitMutation(removeDelegationRouteMutation(snapshot, routeId))) {
      setConfirmRouteDeleteId(null);
    }
  }

  async function handleDelegationTest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot) return;
    const input: DelegationRequestInput = {
      expectedRevision: snapshot.revision,
      expectedModelCatalogRevision: snapshot.modelCatalogRevision,
      routeId: delegationRouteId,
      taskSummary: taskSummary.trim(),
    };
    const validationError = delegationRequestValidationError(input);
    setDelegationFormError(validationError ? t('settings.agents.validation.delegation') : null);
    if (!validationError) await onTestDelegation(input);
  }

  return (
    <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-surface-block-50" aria-label={t('settings.agents.aria')}>
      <div className="flex shrink-0 items-center justify-between border-b border-line-200 bg-surface px-6 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[16px] font-semibold text-ink-900">{t('settings.agents.title')}</h1>
            <span className="rounded-[6px] border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">{persistenceBadge}</span>
          </div>
          <p className="mt-1 text-[12px] text-ink-muted-500">{persistenceDescription}</p>
        </div>
        <button type="button" className="icon-button" aria-label={t('settings.agents.refresh')} onClick={onRefresh} disabled={busy}>
          <RefreshCw size={17} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      {error ? <ErrorBanner message={error} actionLabel={t('settings.agents.retry')} onAction={onRefresh} disabled={loading} /> : null}
      {mutationError ? (
        <ErrorBanner
          message={mutationError}
          actionLabel={mutationRetryAvailable ? t('settings.agents.retryMutation') : null}
          onAction={mutationRetryAvailable ? onRetryMutation : undefined}
          disabled={busy}
        />
      ) : null}
      {loading && !snapshot ? <LoadingState /> : null}
      {!loading && !snapshot && !error ? <EmptyState onRefresh={onRefresh} /> : null}

      {snapshot && selectedTemplate ? (
        <div className="flex min-h-0 flex-1 overflow-hidden px-5 pb-5 pt-3">
          <aside className="flex w-[220px] shrink-0 flex-col overflow-hidden rounded-l-lg border border-r-0 border-line-200 bg-surface xl:w-[250px]" aria-label={t('settings.agents.templates.aria')}>
            <div className="flex items-center justify-between border-b border-line-100 px-3.5 py-2.5">
              <div>
                <div className="text-[11px] font-bold text-ink-muted-500 uppercase tracking-wider">{t('settings.agents.templates.title')}</div>
                <div className="mt-0.5 font-mono text-[10px] text-ink-muted-400">{t('settings.agents.revision', { revision: snapshot.revision })}</div>
              </div>
              <button
                type="button"
                className="icon-button h-7 w-7"
                aria-label={t('settings.agents.templates.add')}
                onClick={() => setAddingTemplate((current) => !current)}
                disabled={busy}
              >
                {addingTemplate ? <X size={14} /> : <Plus size={14} />}
              </button>
            </div>
            {addingTemplate ? (
              <form className="space-y-2 border-b border-line-100 bg-surface-base p-3" aria-label={t('settings.agents.templates.addForm')} onSubmit={handleTemplateCreate}>
                <Field label={t('settings.agents.field.templateId')}><input className="settings-input" value={newTemplate.id} onChange={(event) => setNewTemplate((current) => ({ ...current, id: event.target.value }))} disabled={busy} /></Field>
                <Field label={t('settings.agents.field.type')}><select className="settings-input" value={newTemplate.kind} onChange={(event) => setNewTemplate((current) => ({ ...current, kind: event.target.value as AgentTemplateDraft['kind'] }))} disabled={busy}><option value="orchestrator">{t('settings.agents.kind.orchestrator')}</option><option value="subagent">{t('settings.agents.kind.subagent')}</option></select></Field>
                <Field label={t('settings.agents.field.displayName')}><input className="settings-input" value={newTemplate.displayName} onChange={(event) => setNewTemplate((current) => ({ ...current, displayName: event.target.value }))} disabled={busy} /></Field>
                <Field label={t('settings.agents.field.role')}><input className="settings-input" value={newTemplate.role} onChange={(event) => setNewTemplate((current) => ({ ...current, role: event.target.value }))} disabled={busy} /></Field>
                <Field label={t('settings.agents.field.instructions')}><textarea className="settings-input min-h-[72px] resize-y" value={newTemplate.instructions} onChange={(event) => setNewTemplate((current) => ({ ...current, instructions: event.target.value }))} disabled={busy} /></Field>
                <Field label={t('settings.agents.field.preferredModel')}><select className="settings-input" value={newTemplate.preferredModelId} onChange={(event) => setNewTemplate((current) => ({ ...current, preferredModelId: event.target.value }))} disabled={busy}>{snapshot.availableModels.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}</select></Field>
                {newTemplateError ? <p className="text-[11px] text-rose-600" role="alert">{newTemplateError}</p> : null}
                <button type="submit" className="settings-primary-button w-full" disabled={busy}>{t('settings.agents.templates.create')}</button>
              </form>
            ) : null}
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {snapshot.templates.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  className={[
                    'mb-1 flex w-full items-center gap-3 rounded-[8px] px-3 py-3 text-left transition',
                    template.id === selectedTemplate.id ? 'bg-sky-50 text-sky-900' : 'text-ink-muted-600 hover:bg-surface-base hover:text-ink-900',
                  ].join(' ')}
                  aria-pressed={template.id === selectedTemplate.id}
                  onClick={() => setSelectedTemplateId(template.id)}
                >
                  <span className={['flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px]', template.enabled ? 'bg-accent text-white' : 'bg-surface-raised text-ink-muted-400'].join(' ')}>{template.kind === 'orchestrator' ? <UserCog size={16} /> : <Bot size={16} />}</span>
                  <span className="min-w-0 flex-1"><span className="block truncate text-[12px] font-semibold">{template.displayName}</span><span className="mt-0.5 block truncate text-[10px] text-ink-muted-400">{t(`settings.agents.kind.${template.kind}`)}{snapshot.defaultOrchestratorId === template.id ? ` · ${t('settings.agents.templates.defaultSuffix')}` : ''}</span></span>
                  <ChevronRight size={14} className="shrink-0 text-ink-faint" />
                </button>
              ))}
            </div>
          </aside>

          <div className="min-w-0 flex-1 overflow-y-auto rounded-r-[8px] border border-line-200 bg-surface">
            <section className="border-b border-line-200 p-5 lg:p-6" aria-label={t('settings.agents.templates.editForm')}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2"><h2 className="break-all text-[15px] font-semibold text-ink-900">{selectedTemplate.displayName}</h2><StatusChip>{t(`settings.agents.kind.${selectedTemplate.kind}`)}</StatusChip><StatusChip>{t(`settings.agents.origin.${selectedTemplate.origin}`)}</StatusChip>{!selectedTemplate.enabled ? <StatusChip tone="muted">{t('settings.agents.templates.disabled')}</StatusChip> : null}{snapshot.defaultOrchestratorId === selectedTemplate.id ? <StatusChip tone="success">{t('settings.agents.templates.defaultOrchestrator')}</StatusChip> : null}</div>
                  <p className="mt-1 break-all font-mono text-[11px] text-ink-muted-400">{selectedTemplate.id}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {selectedTemplate.kind === 'orchestrator' && selectedTemplate.enabled && snapshot.defaultOrchestratorId !== selectedTemplate.id ? <button type="button" className="settings-secondary-button" onClick={() => setDefaultOrchestrator(selectedTemplate.id)} disabled={busy}>{t('settings.agents.templates.setDefault')}</button> : null}
                  <button type="button" className="settings-secondary-button" onClick={() => toggleTemplate(selectedTemplate)} disabled={busy}>{t(selectedTemplate.enabled ? 'settings.agents.action.disable' : 'settings.agents.action.enable')}</button>
                  {selectedTemplate.origin === 'custom' ? <button type="button" className={['settings-secondary-button text-rose-600', confirmTemplateDelete ? 'border-rose-500 bg-rose-50' : ''].join(' ')} onClick={removeSelectedTemplate} disabled={busy}><Trash2 size={13} />{t(confirmTemplateDelete ? 'settings.agents.action.confirmDelete' : 'settings.agents.action.delete')}</button> : null}
                </div>
              </div>
              {templateDraft ? (
                <form className="mt-5 grid gap-4 lg:grid-cols-2" aria-label={t('settings.agents.templates.editForm')} onSubmit={handleTemplateSave}>
                  <Field label={t('settings.agents.field.displayName')}><input className="settings-input" value={templateDraft.displayName} onChange={(event) => setTemplateDraft((current) => current && ({ ...current, displayName: event.target.value }))} disabled={busy} /></Field>
                  <Field label={t('settings.agents.field.role')}><input className="settings-input" value={templateDraft.role} onChange={(event) => setTemplateDraft((current) => current && ({ ...current, role: event.target.value }))} disabled={busy} /></Field>
                  <Field label={t('settings.agents.field.description')} className="lg:col-span-2"><textarea className="settings-input min-h-[64px] resize-y" value={templateDraft.description} onChange={(event) => setTemplateDraft((current) => current && ({ ...current, description: event.target.value }))} disabled={busy} /></Field>
                  <Field label={t('settings.agents.field.instructions')} className="lg:col-span-2"><textarea className="settings-input min-h-[112px] resize-y" value={templateDraft.instructions} onChange={(event) => setTemplateDraft((current) => current && ({ ...current, instructions: event.target.value }))} disabled={busy} /></Field>
                  <Field label={t('settings.agents.field.preferredModel')}><select className="settings-input" value={templateDraft.preferredModelId} onChange={(event) => setTemplateDraft((current) => current && ({ ...current, preferredModelId: event.target.value }))} disabled={busy}>{snapshot.availableModels.map((model) => <option key={model.id} value={model.id}>{model.label} · {model.providerId}</option>)}{selectedTemplate.modelBindingStatus === 'fallback' && !snapshot.availableModels.some((model) => model.id === templateDraft.preferredModelId) ? <option value={templateDraft.preferredModelId}>{t('settings.agents.templates.unavailableModel', { modelId: templateDraft.preferredModelId })}</option> : null}</select></Field>
                  <div className="flex items-end justify-end"><button type="submit" className="settings-primary-button" disabled={busy}>{mutationPending ? <LoaderCircle size={14} className="animate-spin" /> : <Save size={14} />}{t('settings.agents.templates.save')}</button></div>
                  {selectedTemplate.modelBindingStatus === 'fallback' ? <div className="lg:col-span-2 flex gap-2 rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-700" role="status"><AlertTriangle size={14} className="mt-0.5 shrink-0" /><span className="break-words">{t('settings.agents.templates.modelFallback', { preferredModelId: selectedTemplate.preferredModelId, effectiveModelId: selectedTemplate.effectiveModelId })}</span></div> : null}
                  {templateFormError ? <p className="lg:col-span-2 text-[11px] text-rose-600" role="alert">{templateFormError}</p> : null}
                </form>
              ) : null}
            </section>

            <section className="border-b border-line-200 p-5 lg:p-6" aria-label={t('settings.agents.routes.aria')}>
              <div className="flex items-center justify-between gap-3"><div><h2 className="text-[14px] font-semibold text-ink-900">{t('settings.agents.routes.title')}</h2><p className="mt-1 text-[11px] text-ink-muted-500">{t('settings.agents.routes.description')}</p></div><button type="button" className="settings-secondary-button" onClick={beginCreateRoute} disabled={busy || orchestrators.length === 0 || subagents.length === 0}><Plus size={14} />{t('settings.agents.routes.add')}</button></div>
              {snapshot.routes.length === 0 ? <div className="mt-4 border-t border-dashed border-line-200 py-8 text-center text-[12px] text-ink-muted-400">{t('settings.agents.routes.empty')}</div> : <div className="mt-4 space-y-2">{snapshot.routes.map((route) => <DelegationRouteRow key={route.id} route={route} snapshot={snapshot} busy={busy} confirmingDelete={confirmRouteDeleteId === route.id} onEdit={() => beginEditRoute(route)} onToggle={() => toggleRoute(route)} onRemove={() => removeRoute(route.id)} />)}</div>}
              {routeEditor ? (
                <form className="mt-4 grid gap-3 border-t border-line-200 pt-4 lg:grid-cols-2" aria-label={t(routeEditor === 'create' ? 'settings.agents.routes.addForm' : 'settings.agents.routes.editForm')} onSubmit={handleRouteSave}>
                  <Field label={t('settings.agents.field.routeId')}><input className="settings-input" value={routeDraft.id} onChange={(event) => setRouteDraft((current) => ({ ...current, id: event.target.value }))} disabled={busy || routeEditor === 'edit'} /></Field>
                  <Field label={t('settings.agents.field.displayName')}><input className="settings-input" value={routeDraft.label} onChange={(event) => setRouteDraft((current) => ({ ...current, label: event.target.value }))} disabled={busy} /></Field>
                  <Field label={t('settings.agents.field.sourceOrchestrator')}><select className="settings-input" value={routeDraft.sourceAgentId} onChange={(event) => setRouteDraft((current) => ({ ...current, sourceAgentId: event.target.value }))} disabled={busy}>{orchestrators.map((template) => <option key={template.id} value={template.id}>{template.displayName}</option>)}</select></Field>
                  <Field label={t('settings.agents.field.targetSubagent')}><select className="settings-input" value={routeDraft.targetAgentId} onChange={(event) => setRouteDraft((current) => ({ ...current, targetAgentId: event.target.value }))} disabled={busy}>{subagents.map((template) => <option key={template.id} value={template.id}>{template.displayName}</option>)}</select></Field>
                  <Field label={t('settings.agents.field.triggerPolicy')}><select className="settings-input" value={routeDraft.triggerPolicy} onChange={(event) => setRouteDraft((current) => ({ ...current, triggerPolicy: event.target.value as DelegationRouteDraft['triggerPolicy'] }))} disabled={busy}><option value="explicit">{t('settings.agents.trigger.explicit')}</option><option value="confirm">{t('settings.agents.trigger.confirm')}</option></select></Field>
                  {routeEditor === 'create' ? <label className="flex items-center gap-2 self-end pb-2 text-[12px] text-ink-muted-600"><input type="checkbox" checked={routeDraft.enabled} onChange={(event) => setRouteDraft((current) => ({ ...current, enabled: event.target.checked }))} disabled={busy} />{t('settings.agents.routes.enableOnCreate')}</label> : <div />}
                  <div className="flex justify-end gap-2 lg:col-span-2"><button type="button" className="settings-secondary-button" onClick={closeRouteEditor} disabled={busy}>{t('settings.agents.action.cancel')}</button><button type="submit" className="settings-primary-button" disabled={busy}><Route size={14} />{t('settings.agents.routes.save')}</button></div>
                  {routeFormError ? <p className="lg:col-span-2 text-[11px] text-rose-600" role="alert">{routeFormError}</p> : null}
                </form>
              ) : null}
            </section>

            <section className="p-5 lg:p-6" aria-label={t('settings.agents.delegation.aria')}>
              <div className="flex items-start gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-sky-50 text-sky-700"><GitFork size={18} /></span><div><h2 className="text-[14px] font-semibold text-ink-900">{t('settings.agents.delegation.title')}</h2><p className="mt-1 text-[11px] text-ink-muted-500">{t('settings.agents.delegation.description')}</p></div></div>
              {testableRoutes.length === 0 ? <div className="mt-4 border-t border-dashed border-line-200 py-7 text-[12px] text-ink-muted-500">{t('settings.agents.delegation.empty')}</div> : (
                <form className="mt-4 grid gap-3" aria-label={t('settings.agents.delegation.form')} onSubmit={handleDelegationTest}>
                  <Field label={t('settings.agents.field.delegationRoute')}><select className="settings-input" value={delegationRouteId} onChange={(event) => { setDelegationRouteId(event.target.value); onClearDelegation(); }} disabled={busy}>{testableRoutes.map((route) => <option key={route.id} value={route.id}>{route.label}</option>)}</select></Field>
                  <Field label={t('settings.agents.field.taskSummary')}><textarea className="settings-input min-h-[88px] resize-y" value={taskSummary} onChange={(event) => { setTaskSummary(event.target.value); setDelegationFormError(null); onClearDelegation(); }} disabled={busy} /></Field>
                  <div className="flex justify-end"><button type="submit" className="settings-primary-button" disabled={busy || !delegationRouteId || !taskSummary.trim()}>{delegationPending ? <LoaderCircle size={14} className="animate-spin" /> : <ShieldCheck size={14} />}{t('settings.agents.delegation.generateReceipt')}</button></div>
                  {delegationFormError ? <p className="text-[11px] text-rose-600" role="alert">{delegationFormError}</p> : null}
                </form>
              )}
              {delegationError ? <div className="mt-4 rounded-[6px] border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700" role="alert">{delegationError}</div> : null}
              {delegationReceipt ? <DelegationReceiptView receipt={delegationReceipt} /> : null}
            </section>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function DelegationRouteRow({
  route,
  snapshot,
  busy,
  confirmingDelete,
  onEdit,
  onToggle,
  onRemove,
}: {
  route: DelegationRoute;
  snapshot: AgentSettingsSnapshot;
  busy: boolean;
  confirmingDelete: boolean;
  onEdit: () => void;
  onToggle: () => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const source = snapshot.templates.find((template) => template.id === route.sourceAgentId);
  const target = snapshot.templates.find((template) => template.id === route.targetAgentId);
  const available = Boolean(route.enabled && source?.enabled && target?.enabled);
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-[7px] border border-line-200 px-4 py-3">
      <span className={['flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px]', available ? 'bg-emerald-50 text-emerald-700' : 'bg-surface-raised text-ink-muted-400'].join(' ')}><GitFork size={15} /></span>
      <div className="min-w-0 flex-1 basis-[220px]"><div className="flex flex-wrap items-center gap-2"><span className="break-all text-[12px] font-semibold text-ink-800">{route.label}</span><StatusChip tone={available ? 'success' : 'muted'}>{t(available ? 'settings.agents.routes.testable' : 'settings.agents.routes.unavailable')}</StatusChip></div><p className="mt-1 break-all text-[10px] text-ink-muted-400">{source?.displayName ?? route.sourceAgentId} → {target?.displayName ?? route.targetAgentId} · {t(`settings.agents.trigger.${route.triggerPolicy}`)}</p></div>
      <div className="flex flex-wrap items-center gap-1.5"><button type="button" className="settings-mini-button" onClick={onEdit} disabled={busy}>{t('settings.agents.action.edit')}</button><button type="button" className="settings-mini-button" onClick={onToggle} disabled={busy}>{t(route.enabled ? 'settings.agents.action.disable' : 'settings.agents.action.enable')}</button><button type="button" className="settings-mini-button text-rose-600" onClick={onRemove} disabled={busy} aria-label={t('settings.agents.routes.deleteAria', { action: t(confirmingDelete ? 'settings.agents.action.confirmDelete' : 'settings.agents.action.delete'), label: route.label })}>{t(confirmingDelete ? 'settings.agents.action.confirmDelete' : 'settings.agents.action.delete')}</button></div>
    </div>
  );
}

function DelegationReceiptView({ receipt }: { receipt: DelegationReceipt }) {
  const { t } = useI18n();
  return (
    <div className="mt-4 rounded-[7px] border border-emerald-200 bg-emerald-50/60 p-4" role="status" aria-label={t('settings.agents.receipt.aria')}>
      <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2 text-[12px] font-semibold text-emerald-800"><BadgeCheck size={16} />{t('settings.agents.receipt.verified')}</div><span className="font-mono text-[10px] text-emerald-700">{receipt.id}</span></div>
      <dl className="mt-3 grid gap-x-5 gap-y-2 text-[11px] sm:grid-cols-2"><ReceiptField label={t('settings.agents.receipt.source')} value={`${receipt.source.displayName} · ${receipt.source.role}`} /><ReceiptField label={t('settings.agents.receipt.target')} value={`${receipt.target.displayName} · ${receipt.target.role}`} /><ReceiptField label={t('settings.agents.receipt.effectiveModel')} value={`${receipt.effectiveTargetModel.label} · ${receipt.effectiveTargetModel.providerId}`} /><ReceiptField label={t('settings.agents.receipt.execution')} value={t('settings.agents.receipt.notOccurred')} /><ReceiptField label={t('settings.agents.receipt.taskSummary')} value={receipt.taskSummary} wide /></dl>
    </div>
  );
}

function ReceiptField({ label, value, wide = false }: { label: string; value: string; wide?: boolean }) {
  return <div className={wide ? 'sm:col-span-2' : ''}><dt className="font-semibold text-emerald-700">{label}</dt><dd className="mt-0.5 break-words text-ink-700">{value}</dd></div>;
}

function Field({ label, className = '', children }: { label: string; className?: string; children: ReactNode }) {
  return <label className={['block text-[11px] font-semibold text-ink-muted-600', className].join(' ')}><span className="mb-1.5 block">{label}</span>{children}</label>;
}

function StatusChip({ children, tone = 'default' }: { children: ReactNode; tone?: 'default' | 'muted' | 'success' }) {
  const color = tone === 'success'
    ? 'bg-emerald-50 text-emerald-700'
    : tone === 'muted'
      ? 'bg-surface-raised text-ink-muted-500'
      : 'bg-sky-50 text-sky-700';
  return <span className={['rounded-[5px] px-2 py-0.5 text-[10px] font-medium', color].join(' ')}>{children}</span>;
}

function ErrorBanner({
  message,
  actionLabel,
  onAction,
  disabled,
}: {
  message: string;
  actionLabel: string | null;
  onAction?: () => void;
  disabled: boolean;
}) {
  return <div className="mx-6 mt-4 flex items-start justify-between gap-3 rounded-[7px] border border-rose-200 bg-rose-50 px-4 py-3 text-[12px] text-rose-700" role="alert"><span className="min-w-0 break-words">{message}</span>{actionLabel && onAction ? <button type="button" className="shrink-0 font-semibold underline" onClick={onAction} disabled={disabled}>{actionLabel}</button> : null}</div>;
}

function LoadingState() {
  const { t } = useI18n();
  return <div className="flex min-h-0 flex-1 items-center justify-center text-ink-muted-500" role="status"><LoaderCircle size={18} className="mr-2 animate-spin" />{t('settings.agents.loading')}</div>;
}

function EmptyState({ onRefresh }: { onRefresh: () => void }) {
  const { t } = useI18n();
  return <div className="flex min-h-0 flex-1 items-center justify-center px-8"><div className="text-center"><Bot size={30} className="mx-auto text-ink-faint" /><p className="mt-3 text-[13px] font-semibold text-ink-700">{t('settings.agents.empty.title')}</p><button type="button" className="settings-primary-button mx-auto mt-4" onClick={onRefresh}>{t('settings.agents.empty.reload')}</button></div></div>;
}
