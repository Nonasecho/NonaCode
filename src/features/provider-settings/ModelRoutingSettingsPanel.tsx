import { ChevronDown, GitBranch, RotateCcw, Save, SlidersHorizontal, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type {
  ModelRole,
  ModelRoles,
  ProviderModelDefinition,
  ProviderModelSettingsSnapshot,
} from '../../domain/providerModelSettings';
import { MODEL_ROLE_KEYS } from '../../domain/providerModelSettings';
import { formatModelCapacity, setModelRolesMutation } from '../../domain/providerModelSettingsForm';
import { useI18n } from '../../i18n';

type ConfigurableRole = Exclude<ModelRole, 'search'>;

const CONFIGURABLE_ROLES: readonly ConfigurableRole[] = ['judge', 'direct', 'plan', 'execute', 'review'];
const MULTIPLE_MODELS_VALUE = '__multiple_models__';

interface ModelChoice extends ProviderModelDefinition {
  providerName: string;
  credentialStatus: 'missing' | 'configured' | 'needs-attention';
}

export interface ModelRoutingSettingsPanelProps {
  snapshot: ProviderModelSettingsSnapshot;
  busy: boolean;
  onMutate: (input: ReturnType<typeof setModelRolesMutation>) => Promise<boolean>;
}

/**
 * Cross-provider role routing stays in one canonical draft. Provider-local
 * editors may advance the revision independently, so a dirty draft is never
 * silently replaced when a newer snapshot arrives.
 */
export function ModelRoutingSettingsPanel({ snapshot, busy, onMutate }: ModelRoutingSettingsPanelProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [clearConfirmation, setClearConfirmation] = useState(false);
  const [baseRevision, setBaseRevision] = useState(snapshot.revision);
  const [baseRoles, setBaseRoles] = useState<ModelRoles>(() => cloneRoles(snapshot.modelRoles));
  const [draft, setDraft] = useState<ModelRoles>(() => cloneRoles(snapshot.modelRoles));
  const [conflict, setConflict] = useState(false);

  const dirty = !rolesEqual(draft, baseRoles);
  const models = useMemo<ModelChoice[]>(() => snapshot.providers.flatMap((provider) => provider.models.map((model) => ({
    ...model,
    providerName: provider.displayName,
    credentialStatus: provider.credential.status,
  }))), [snapshot.providers]);
  const enabledModels = useMemo(() => models.filter((model) => model.enabled), [models]);
  const selectableModels = useMemo(() => enabledModels.filter((model) => model.credentialStatus === 'configured'), [enabledModels]);
  const modelById = useMemo(() => new Map(models.map((model) => [model.id, model])), [models]);
  const configuredRoleCount = CONFIGURABLE_ROLES.filter((role) => draft[role] !== null).length;
  const distinctConfiguredModelCount = new Set(
    CONFIGURABLE_ROLES.map((role) => draft[role]).filter((modelId): modelId is string => modelId !== null),
  ).size;
  const hasRoleOverrides = MODEL_ROLE_KEYS.some((role) => draft[role] !== null);

  const [reasoningTemplateModel, setReasoningTemplateModel] = useState('');
  const [executionTemplateModel, setExecutionTemplateModel] = useState('');

  useEffect(() => {
    if (snapshot.revision === baseRevision) return;
    // A successful mutation may resolve just before React commits the new
    // parent snapshot. Ignore that briefly stale prop instead of undoing the
    // locally committed draft.
    if (snapshot.revision < baseRevision) return;
    if (dirty) {
      setConflict(true);
      return;
    }
    setBaseRevision(snapshot.revision);
    setBaseRoles(cloneRoles(snapshot.modelRoles));
    setDraft(cloneRoles(snapshot.modelRoles));
    setConflict(false);
  }, [baseRevision, dirty, snapshot.revision, snapshot.modelRoles]);

  useEffect(() => {
    if (reasoningTemplateModel && selectableModels.some((model) => model.id === reasoningTemplateModel)) return;
    setReasoningTemplateModel(selectableModels[0]?.id ?? '');
  }, [reasoningTemplateModel, selectableModels]);

  useEffect(() => {
    if (executionTemplateModel && selectableModels.some((model) => model.id === executionTemplateModel)) return;
    setExecutionTemplateModel(selectableModels[1]?.id ?? selectableModels[0]?.id ?? '');
  }, [executionTemplateModel, selectableModels]);

  useEffect(() => {
    if (!dirty) return undefined;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [dirty]);

  function changeRole(role: ConfigurableRole, modelId: string | null) {
    setDraft((current) => ({ ...current, [role]: modelId }));
    setClearConfirmation(false);
  }

  function changeSimpleGroup(group: 'reasoning' | 'execute' | 'review', modelId: string | null) {
    setDraft((current) => {
      switch (group) {
        case 'reasoning':
          return { ...current, judge: modelId, plan: modelId };
        case 'execute':
          return { ...current, execute: modelId };
        case 'review':
          return { ...current, review: modelId };
        default:
          return current;
      }
    });
    setClearConfirmation(false);
  }

  function requestClearAll() {
    if (!hasRoleOverrides) return;
    if (!clearConfirmation) {
      setClearConfirmation(true);
      return;
    }
    setDraft(emptyRoles());
    setClearConfirmation(false);
  }

  function applyTwoModelTemplate() {
    if (!reasoningTemplateModel || !executionTemplateModel) return;
    setDraft((current) => ({
      ...current,
      judge: reasoningTemplateModel,
      plan: reasoningTemplateModel,
      review: reasoningTemplateModel,
      direct: executionTemplateModel,
      execute: executionTemplateModel,
    }));
    setTemplateOpen(false);
    setClearConfirmation(false);
  }

  function cancelDraft() {
    setDraft(cloneRoles(snapshot.modelRoles));
    setBaseRoles(cloneRoles(snapshot.modelRoles));
    setBaseRevision(snapshot.revision);
    setConflict(false);
    setClearConfirmation(false);
  }

  function reloadDraft() {
    cancelDraft();
  }

  async function saveDraft() {
    if (!dirty || conflict || hasInvalidTargets(draft, modelById) || busy) return;
    const expectedRevision = baseRevision;
    if (await onMutate(setModelRolesMutation(expectedRevision, draft))) {
      setBaseRoles(cloneRoles(draft));
      setBaseRevision(expectedRevision + 1);
      setConflict(false);
      setClearConfirmation(false);
    }
  }

  return (
    <section className="mb-4 rounded-[8px] border border-slate-200 bg-white" aria-label={t('settings.providers.routing.aria')}>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] bg-sky-50 text-sky-700"><GitBranch size={14} /></span>
            <h2 className="text-[13px] font-semibold text-slate-900">{t('settings.providers.routing.title')}</h2>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            {configuredRoleCount === 0
              ? t('settings.providers.routing.summary.none')
              : t('settings.providers.routing.summary.configured', { count: configuredRoleCount, models: distinctConfiguredModelCount })}
          </p>
          <p className="text-[11px] text-slate-400">{t('settings.providers.routing.summary.inherits')}</p>
        </div>
        <button
          type="button"
          className="settings-secondary-button shrink-0"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
        >
          <SlidersHorizontal size={14} />
          {t(expanded ? 'settings.providers.routing.close' : 'settings.providers.routing.configure')}
        </button>
      </div>

      {expanded ? (
        <div className="border-t border-slate-100 px-4 py-4 sm:px-5">
          <p className="max-w-3xl text-[11.5px] leading-5 text-slate-600">{t('settings.providers.routing.description')}</p>

          {selectableModels.length >= 2 ? (
            <div className="mt-3 flex items-start gap-2 rounded-[8px] border border-sky-100 bg-sky-50/60 px-3 py-2.5 text-[11px] text-sky-800" role="status">
              <Sparkles className="mt-0.5 shrink-0" size={14} />
              <span>{t('settings.providers.routing.guidance')}</span>
            </div>
          ) : null}

          {conflict ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] text-amber-800" role="alert">
              <span>{t('settings.providers.routing.conflict')}</span>
              <button type="button" className="settings-mini-button border-amber-200 bg-white text-amber-900" onClick={reloadDraft} disabled={busy}>
                <RotateCcw size={12} />{t('settings.providers.routing.reload')}
              </button>
            </div>
          ) : null}

          {hasInvalidTargets(draft, modelById) ? (
            <p className="mt-3 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700" role="alert">
              {t('settings.providers.routing.tombstone')}
            </p>
          ) : null}

          <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1.08fr)_minmax(280px,0.92fr)]">
            <div className="min-w-0 space-y-3">
              <div className="rounded-[8px] border border-slate-200 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[12px] font-semibold text-slate-800">{t('settings.providers.routing.templates.title')}</h3>
                  <button
                    type="button"
                    className={clearConfirmation ? 'settings-mini-button border-rose-200 bg-rose-50 text-rose-700' : 'settings-mini-button'}
                    onClick={requestClearAll}
                    disabled={busy || !hasRoleOverrides}
                  >
                    {clearConfirmation ? t('settings.providers.routing.templates.confirmClear') : t('settings.providers.routing.templates.clear')}
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="settings-secondary-button"
                    onClick={() => setTemplateOpen((current) => !current)}
                    disabled={busy || selectableModels.length === 0}
                    aria-expanded={templateOpen}
                  >
                    {t('settings.providers.routing.templates.twoModels')}
                  </button>
                  <button type="button" className="settings-secondary-button" onClick={() => setAdvancedOpen(true)} disabled={busy}>
                    {t('settings.providers.routing.templates.perRole')}
                  </button>
                </div>
                {templateOpen ? (
                  <div className="mt-3 grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2">
                    <RoleSelect
                      id="routing-template-reasoning"
                      label={t('settings.providers.routing.templates.reasoning')}
                      value={reasoningTemplateModel}
                      models={selectableModels}
                      modelById={modelById}
                      includeCurrent={false}
                      onChange={setReasoningTemplateModel}
                      disabled={busy}
                    />
                    <RoleSelect
                      id="routing-template-execution"
                      label={t('settings.providers.routing.templates.execution')}
                      value={executionTemplateModel}
                      models={selectableModels}
                      modelById={modelById}
                      includeCurrent={false}
                      onChange={setExecutionTemplateModel}
                      disabled={busy}
                    />
                    <div className="sm:col-span-2 flex justify-end">
                      <button type="button" className="settings-primary-button" onClick={applyTwoModelTemplate} disabled={busy || !reasoningTemplateModel || !executionTemplateModel}>
                        {t('settings.providers.routing.templates.apply')}
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="rounded-[8px] border border-slate-200 p-3">
                <h3 className="text-[12px] font-semibold text-slate-800">{t('settings.providers.routing.simple.title')}</h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  <RoleSelect
                    id="routing-reasoning"
                    label={t('settings.providers.routing.role.reasoning')}
                    value={simpleRoleValue(draft.judge, draft.plan)}
                    models={enabledModels}
                    modelById={modelById}
                    includeCurrent
                    multipleLabel={t('settings.providers.routing.multiple')}
                    inheritLabel={t('settings.providers.routing.inherit')}
                    onChange={(value) => changeSimpleGroup('reasoning', value || null)}
                    disabled={busy || conflict}
                  />
                  <RoleSelect
                    id="routing-execute"
                    label={t('settings.providers.routing.role.execute')}
                    value={draft.execute ?? ''}
                    models={enabledModels}
                    modelById={modelById}
                    includeCurrent
                    inheritLabel={t('settings.providers.routing.inherit')}
                    onChange={(value) => changeSimpleGroup('execute', value || null)}
                    disabled={busy || conflict}
                  />
                  <RoleSelect
                    id="routing-review"
                    label={t('settings.providers.routing.role.review')}
                    value={draft.review ?? ''}
                    models={enabledModels}
                    modelById={modelById}
                    includeCurrent
                    inheritLabel={t('settings.providers.routing.inherit')}
                    onChange={(value) => changeSimpleGroup('review', value || null)}
                    disabled={busy || conflict}
                  />
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-[10.5px] text-slate-400">
                  <span>{t('settings.providers.routing.directHint')}</span>
                  {draft.direct !== null ? (
                    <span className="rounded-full bg-sky-50 px-2 py-0.5 font-semibold text-sky-700">
                      {t('settings.providers.routing.directOverride')}
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="rounded-[8px] border border-slate-200">
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left text-[12px] font-semibold text-slate-700"
                  onClick={() => setAdvancedOpen((current) => !current)}
                  aria-expanded={advancedOpen}
                >
                  <span>{t('settings.providers.routing.advanced.title')}</span>
                  <ChevronDown size={15} className={advancedOpen ? 'rotate-180 transition-transform' : 'transition-transform'} />
                </button>
                {advancedOpen ? (
                  <div className="grid gap-3 border-t border-slate-100 p-3 sm:grid-cols-2 lg:grid-cols-3">
                    {CONFIGURABLE_ROLES.map((role) => (
                      <RoleSelect
                        key={role}
                        id={`routing-${role}`}
                        label={t(`settings.providers.routing.role.${role}`)}
                        value={draft[role] ?? ''}
                        models={enabledModels}
                        modelById={modelById}
                        includeCurrent
                        inheritLabel={t('settings.providers.routing.inherit')}
                        onChange={(value) => changeRole(role, value || null)}
                        disabled={busy || conflict}
                      />
                    ))}
                    <div className="rounded-[7px] border border-dashed border-slate-200 px-3 py-2.5 text-[11px] text-slate-400">
                      <span className="font-semibold text-slate-500">{t('settings.providers.routing.role.search')}</span>
                      <span className="mt-0.5 block">{t('settings.providers.routing.searchUnavailable')}</span>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>

            <RoutePreview draft={draft} modelById={modelById} />
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
            <button type="button" className="settings-secondary-button" onClick={cancelDraft} disabled={busy || (!dirty && !conflict)}>
              {t('settings.providers.routing.cancel')}
            </button>
            <button type="button" className="settings-primary-button" onClick={() => void saveDraft()} disabled={busy || !dirty || conflict || hasInvalidTargets(draft, modelById)}>
              <Save size={14} />{t('settings.providers.routing.save')}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function RoleSelect({
  id,
  label,
  value,
  models,
  modelById,
  includeCurrent,
  inheritLabel,
  multipleLabel,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  models: readonly ModelChoice[];
  modelById: ReadonlyMap<string, ModelChoice>;
  includeCurrent: boolean;
  inheritLabel?: string;
  multipleLabel?: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  const current = value && value !== MULTIPLE_MODELS_VALUE ? modelById.get(value) : undefined;
  const currentSelectable = Boolean(current?.enabled && current.credentialStatus === 'configured');
  return (
    <label className="block min-w-0 text-[11px] font-medium text-slate-600" htmlFor={id}>
      <span>{label}</span>
      <select
        id={id}
        className="settings-input mt-1 w-full text-[11px]"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      >
        {inheritLabel ? <option value="">{inheritLabel}</option> : null}
        {multipleLabel && value === MULTIPLE_MODELS_VALUE ? <option value={MULTIPLE_MODELS_VALUE} disabled>{multipleLabel}</option> : null}
        {includeCurrent && current && !currentSelectable ? (
          <option value={current.id}>{modelOptionLabel(current, t(`settings.providers.credential.${current.credentialStatus}`), t(current.enabled ? 'settings.providers.models.enable' : 'settings.providers.models.disable'), t('settings.providers.routing.currentUnavailable'))}</option>
        ) : null}
        {includeCurrent && value && value !== MULTIPLE_MODELS_VALUE && !current ? (
          <option value={value}>{`${value} ${t('settings.providers.routing.currentUnavailable')}`}</option>
        ) : null}
        {models.filter((model) => !(includeCurrent && current && !currentSelectable && model.id === current.id)).map((model) => (
          <option
            key={model.id}
            value={model.id}
            disabled={model.credentialStatus !== 'configured'}
          >
            {modelOptionLabel(model, t(`settings.providers.credential.${model.credentialStatus}`), t(model.enabled ? 'settings.providers.models.enable' : 'settings.providers.models.disable'))}
          </option>
        ))}
      </select>
    </label>
  );
}

function RoutePreview({ draft, modelById }: { draft: ModelRoles; modelById: ReadonlyMap<string, ModelChoice> }) {
  const { t } = useI18n();
  return (
    <aside className="min-w-0 rounded-[8px] border border-slate-200 bg-slate-50/70 p-3" aria-label={t('settings.providers.routing.preview.aria')}>
      <div className="flex items-center gap-2">
        <GitBranch size={14} className="text-sky-700" />
        <h3 className="text-[12px] font-semibold text-slate-800">{t('settings.providers.routing.preview.title')}</h3>
      </div>
      <p className="mt-1 text-[10.5px] leading-4 text-slate-500">{t('settings.providers.routing.preview.note')}</p>
      <div className="mt-3 space-y-3">
        <PreviewExample title={t('settings.providers.routing.preview.answer')} steps={['judge', 'direct']} draft={draft} modelById={modelById} />
        <PreviewExample title={t('settings.providers.routing.preview.plan')} steps={['judge', 'plan']} draft={draft} modelById={modelById} />
        <PreviewExample title={t('settings.providers.routing.preview.complex')} steps={['judge', 'plan', 'execute', 'review']} draft={draft} modelById={modelById} showCompletion />
      </div>
    </aside>
  );
}

function PreviewExample({
  title,
  steps,
  draft,
  modelById,
  showCompletion = false,
}: {
  title: string;
  steps: readonly ConfigurableRole[];
  draft: ModelRoles;
  modelById: ReadonlyMap<string, ModelChoice>;
  showCompletion?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div>
      <p className="text-[11px] font-semibold text-slate-700">{title}</p>
      <ol className="mt-1.5 space-y-1 border-l border-slate-200 pl-2.5">
        {steps.map((role) => (
          <li key={role} className="text-[10.5px] leading-4 text-slate-600">
            <span className="font-medium text-slate-700">{t(`settings.providers.routing.role.${role}`)}</span>
            <span className="text-slate-400"> {' / '} </span>
            {previewModelLabel(draft[role], modelById, t('settings.providers.routing.preview.conversationModel'))}
          </li>
        ))}
      </ol>
      {showCompletion ? (
        <p className="mt-1.5 pl-2.5 text-[10.5px] font-semibold text-emerald-700">{t('settings.providers.routing.preview.pass')}</p>
      ) : null}
    </div>
  );
}

function previewModelLabel(modelId: string | null, modelById: ReadonlyMap<string, ModelChoice>, inheritedLabel: string): string {
  if (modelId === null) return inheritedLabel;
  const model = modelById.get(modelId);
  return model ? `${model.label} (${model.providerName})` : modelId;
}

function modelOptionLabel(model: ModelChoice, credentialLabel: string, enabledLabel: string, suffix = ''): string {
  const context = model.contextWindow ? `, ${formatModelCapacity(model.contextWindow)}` : '';
  return `${model.label} - ${model.providerName} - ${credentialLabel} - ${enabledLabel} - ${model.protocol}${context}${suffix ? ` ${suffix}` : ''}`;
}

function simpleRoleValue(judge: string | null, plan: string | null): string {
  return judge === plan ? judge ?? '' : MULTIPLE_MODELS_VALUE;
}

function cloneRoles(roles: ModelRoles): ModelRoles {
  return { ...roles };
}

function emptyRoles(): ModelRoles {
  return {
    judge: null,
    direct: null,
    plan: null,
    execute: null,
    review: null,
    search: null,
  };
}

function rolesEqual(left: ModelRoles, right: ModelRoles): boolean {
  return MODEL_ROLE_KEYS.every((role) => left[role] === right[role]);
}

function hasInvalidTargets(roles: ModelRoles, modelById: ReadonlyMap<string, ModelChoice>): boolean {
  return MODEL_ROLE_KEYS.some((role) => {
    const modelId = roles[role];
    if (modelId === null) return false;
    return modelById.get(modelId)?.enabled !== true;
  });
}
