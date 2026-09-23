import {
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Box,
  CircleOff,
  LoaderCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Workflow,
  X,
} from 'lucide-react';
import type {
  RestoreStageWorkflowDefaultsInput,
  StageSkillOption,
  StageDefinition,
  StageWorkflowMutationInput,
  StageWorkflowSnapshot,
} from '../../domain/stageWorkflow';
import {
  stageWorkflowConfigurationNotice,
  stageWorkflowMutationValidationError,
} from '../../domain/stageWorkflow';
import {
  createEmptyStageWorkflowDraft,
  createStageMutation,
  removeStageMutation,
  reorderStageMutation,
  restoreStageWorkflowDefaultsInput,
  setStageRequiredMutation,
  stageWorkflowDraftFromStage,
  stageWorkflowDraftWithDefaultModel,
  toggleStageMutation,
  updateStageMutation,
  type StageWorkflowDraft,
} from '../../domain/stageWorkflowForm';
import { useI18n } from '../../i18n';

export interface StageWorkflowViewProps {
  workspacePath: string;
  snapshot: StageWorkflowSnapshot | null;
  loading: boolean;
  error: string | null;
  mutationPending: boolean;
  mutationError: string | null;
  mutationRetryAvailable: boolean;
  onRefresh: () => void;
  onMutate: (input: StageWorkflowMutationInput) => Promise<boolean>;
  onRestoreDefaults: (input: RestoreStageWorkflowDefaultsInput) => Promise<boolean>;
  onRetryMutation: () => void;
}

export function StageWorkflowView({
  workspacePath,
  snapshot,
  loading,
  error,
  mutationPending,
  mutationError,
  mutationRetryAvailable,
  onRefresh,
  onMutate,
  onRestoreDefaults,
  onRetryMutation,
}: StageWorkflowViewProps) {
  const { t } = useI18n();
  const [selectedStageId, setSelectedStageId] = useState<string | null>(null);
  const [stageDraft, setStageDraft] = useState<StageWorkflowDraft | null>(null);
  const [stageFormError, setStageFormError] = useState<string | null>(null);
  const [addingStage, setAddingStage] = useState(false);
  const [newStage, setNewStage] = useState<StageWorkflowDraft>(() => createEmptyStageWorkflowDraft());
  const [newStageError, setNewStageError] = useState<string | null>(null);
  const [confirmStageDelete, setConfirmStageDelete] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState(false);

  const selectedStage = useMemo(() => (
    snapshot?.stages.find((stage) => stage.id === selectedStageId)
      ?? snapshot?.stages[0]
      ?? null
  ), [selectedStageId, snapshot]);

  useEffect(() => {
    setSelectedStageId(null);
    setStageDraft(null);
    setStageFormError(null);
    setAddingStage(false);
    setNewStageError(null);
    setConfirmStageDelete(false);
    setConfirmRestore(false);
  }, [workspacePath]);

  useEffect(() => {
    if (!selectedStage) {
      setSelectedStageId(null);
      setStageDraft(null);
      setConfirmStageDelete(false);
      return;
    }
    setSelectedStageId(selectedStage.id);
    setStageDraft(stageWorkflowDraftFromStage(selectedStage));
    setStageFormError(null);
    setConfirmStageDelete(false);
  }, [selectedStage]);

  useEffect(() => {
    setNewStage((current) => stageWorkflowDraftWithDefaultModel(
      current,
      snapshot?.defaultModelId ?? '',
    ));
  }, [snapshot?.defaultModelId]);

  const busy = loading || mutationPending;
  const configurationNotice = snapshot
    ? stageWorkflowConfigurationNotice(snapshot.stages)
    : null;

  function beginCreate() {
    setAddingStage(true);
    setNewStage(createEmptyStageWorkflowDraft(snapshot?.defaultModelId ?? ''));
    setNewStageError(null);
    setConfirmStageDelete(false);
  }

  function cancelCreate() {
    setAddingStage(false);
    setNewStageError(null);
  }

  async function submitMutation(input: StageWorkflowMutationInput): Promise<boolean> {
    const validationError = stageWorkflowMutationValidationError(input);
    if (validationError) return false;
    return onMutate(input);
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot) return;
    const input = createStageMutation(snapshot, newStage);
    const validationError = stageWorkflowMutationValidationError(input);
    setNewStageError(validationError ? t('settings.workflow.validation.create') : null);
    if (validationError) return;
    if (await onMutate(input)) {
      setSelectedStageId(input.stage.id);
      setAddingStage(false);
      setNewStage(createEmptyStageWorkflowDraft(snapshot.defaultModelId));
    }
  }

  async function handleUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot || !selectedStage || !stageDraft) return;
    const input = updateStageMutation(snapshot, selectedStage.id, stageDraft);
    const validationError = stageWorkflowMutationValidationError(input);
    setStageFormError(validationError ? t('settings.workflow.validation.update') : null);
    if (!validationError) await onMutate(input);
  }

  async function toggleStage(stage: StageDefinition) {
    if (!snapshot) return;
    await submitMutation(toggleStageMutation(snapshot, stage.id, !stage.enabled));
  }

  async function setRequired(stage: StageDefinition) {
    if (!snapshot) return;
    await submitMutation(setStageRequiredMutation(snapshot, stage.id, !stage.required));
  }

  async function reorder(stage: StageDefinition, targetIndex: number) {
    if (!snapshot) return;
    await submitMutation(reorderStageMutation(snapshot, stage.id, targetIndex));
  }

  async function removeSelectedStage() {
    if (!snapshot || !selectedStage) return;
    if (!confirmStageDelete) {
      setConfirmStageDelete(true);
      return;
    }
    if (await submitMutation(removeStageMutation(snapshot, selectedStage.id))) {
      setConfirmStageDelete(false);
    }
  }

  async function restoreDefaults() {
    if (!snapshot) return;
    if (!confirmRestore) {
      setConfirmRestore(true);
      return;
    }
    if (await onRestoreDefaults(restoreStageWorkflowDefaultsInput(snapshot))) {
      setConfirmRestore(false);
      setAddingStage(false);
    }
  }

  function cancelWithEscape(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'Escape' || busy) return;
    if (confirmRestore) {
      setConfirmRestore(false);
    } else if (addingStage) {
      cancelCreate();
    } else if (confirmStageDelete) {
      setConfirmStageDelete(false);
    } else if (selectedStage) {
      setStageDraft(stageWorkflowDraftFromStage(selectedStage));
      setStageFormError(null);
    } else {
      return;
    }
    event.preventDefault();
  }

  return (
    <section
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-surface-block-50"
      aria-label={t('settings.workflow.aria')}
      onKeyDown={cancelWithEscape}
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-line-200 bg-surface px-5 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[15px] font-bold text-ink-900">{t('settings.workflow.title')}</h1>
            <StatusChip tone="warning">{t('settings.workflow.capability.mock')}</StatusChip>
            <StatusChip>{t('settings.workflow.capability.sessionOnly')}</StatusChip>
            <StatusChip tone="muted">{t('settings.workflow.capability.executionUnavailable')}</StatusChip>
          </div>
          <p className="mt-0.5 break-all font-mono text-[11px] text-ink-muted-400">{t('settings.workflow.workspace', { path: workspacePath })}</p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {confirmRestore ? (
            <button
              type="button"
              className="settings-secondary-button border-rose-300 bg-rose-50 text-rose-700"
              onClick={restoreDefaults}
              disabled={busy || !snapshot}
            >
              <RotateCcw size={14} />{t('settings.workflow.restore.confirm')}
            </button>
          ) : (
            <button
              type="button"
              className="settings-secondary-button"
              onClick={restoreDefaults}
              disabled={busy || !snapshot}
            >
              <RotateCcw size={14} />{t('settings.workflow.restore.action')}
            </button>
          )}
          {confirmRestore ? (
            <button
              type="button"
              className="settings-secondary-button"
              onClick={() => setConfirmRestore(false)}
              disabled={busy}
            >
              {t('settings.workflow.cancel')}
            </button>
          ) : null}
          <button
            type="button"
            className="icon-button"
            aria-label={t('settings.workflow.refresh')}
            title={t('settings.workflow.refresh')}
            onClick={onRefresh}
            disabled={busy}
          >
            <RefreshCw size={17} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {error ? <ErrorBanner message={error} actionLabel={t('settings.workflow.retry')} onAction={onRefresh} disabled={loading} /> : null}
      {mutationError ? (
        <ErrorBanner
          message={mutationError}
          actionLabel={mutationRetryAvailable ? t('settings.workflow.retryMutation') : null}
          onAction={mutationRetryAvailable ? onRetryMutation : undefined}
          disabled={busy}
        />
      ) : null}
      {configurationNotice ? (
        <div
          className="mx-6 mt-4 flex items-start gap-2 rounded-[7px] border border-amber-200 bg-amber-50 px-4 py-3 text-[11px] text-amber-800"
          role="status"
          aria-label={t(`settings.workflow.notice.${configurationNotice.kind}.title`)}
        >
          <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">
            <strong>{t(`settings.workflow.notice.${configurationNotice.kind}.title`)}</strong> · {t(`settings.workflow.notice.${configurationNotice.kind}.description`)}
          </span>
        </div>
      ) : null}
      {loading && !snapshot ? <LoadingState /> : null}
      {!loading && !snapshot && !error ? <UnavailableState onRefresh={onRefresh} /> : null}

      {snapshot ? (
        <div className="flex min-h-0 flex-1 overflow-hidden px-5 pb-5 pt-4">
          <aside
            className="flex w-[230px] shrink-0 flex-col overflow-hidden rounded-l-[8px] border border-r-0 border-line-200 bg-surface xl:w-[270px]"
            aria-label={t('settings.workflow.orderAria')}
          >
            <div className="flex items-center justify-between border-b border-line-100 px-4 py-3">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-ink-muted-500">{t('settings.workflow.rail.title')}</div>
                <div className="mt-0.5 text-[10px] text-ink-muted-400">{t('settings.workflow.revisionCount', { revision: snapshot.revision, count: snapshot.stages.length })}</div>
              </div>
              <button
                type="button"
                className="icon-button h-8 w-8"
                aria-label={t(addingStage ? 'settings.workflow.add.cancel' : 'settings.workflow.add')}
                title={t(addingStage ? 'settings.workflow.add.cancel' : 'settings.workflow.add')}
                onClick={addingStage ? cancelCreate : beginCreate}
                disabled={busy}
              >
                {addingStage ? <X size={15} /> : <Plus size={15} />}
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {snapshot.stages.length === 0 ? (
                <div className="px-3 py-10 text-center text-[11px] text-ink-muted-500">
                  <CircleOff size={22} className="mx-auto text-ink-faint" />
                  <p className="mt-3">{t('settings.workflow.emptyList')}</p>
                </div>
              ) : snapshot.stages.map((stage, index) => (
                <StageRailRow
                  key={stage.id}
                  stage={stage}
                  index={index}
                  count={snapshot.stages.length}
                  selected={stage.id === selectedStage?.id && !addingStage}
                  busy={busy}
                  onSelect={() => {
                    setAddingStage(false);
                    setSelectedStageId(stage.id);
                  }}
                  onMoveUp={() => reorder(stage, index - 1)}
                  onMoveDown={() => reorder(stage, index + 1)}
                />
              ))}
            </div>
          </aside>

          <div className="min-w-0 flex-1 overflow-y-auto rounded-r-[8px] border border-line-200 bg-surface">
            {addingStage ? (
              <CreateStageForm
                snapshot={snapshot}
                draft={newStage}
                error={newStageError}
                busy={busy}
                onChange={setNewStage}
                onSubmit={handleCreate}
                onCancel={cancelCreate}
              />
            ) : selectedStage && stageDraft ? (
              <StageDetail
                snapshot={snapshot}
                stage={selectedStage}
                draft={stageDraft}
                error={stageFormError}
                busy={busy}
                confirmingDelete={confirmStageDelete}
                onDraftChange={setStageDraft}
                onSubmit={handleUpdate}
                onToggle={() => toggleStage(selectedStage)}
                onSetRequired={() => setRequired(selectedStage)}
                onRemove={removeSelectedStage}
                onCancelRemove={() => setConfirmStageDelete(false)}
              />
            ) : (
              <EmptyWorkflowDetail onCreate={beginCreate} disabled={busy} />
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function StageRailRow({
  stage,
  index,
  count,
  selected,
  busy,
  onSelect,
  onMoveUp,
  onMoveDown,
}: {
  stage: StageDefinition;
  index: number;
  count: number;
  selected: boolean;
  busy: boolean;
  onSelect: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className={[
      'mb-1 grid min-w-0 grid-cols-[minmax(0,1fr)_28px] gap-1 rounded-[8px] p-1 transition',
      selected ? 'bg-sky-50' : 'hover:bg-surface-base',
    ].join(' ')}>
      <button
        type="button"
        className="min-w-0 rounded-[6px] px-2 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
        aria-pressed={selected}
        aria-label={t('settings.workflow.selectStageAria', { label: stage.label })}
        onClick={onSelect}
        disabled={busy}
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className={[
            'flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px]',
            stage.enabled ? 'bg-accent text-white' : 'bg-surface-raised text-ink-muted-400',
          ].join(' ')}>
            <Box size={14} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block min-w-0 whitespace-normal break-all text-[12px] font-semibold text-ink-800">{stage.label}</span>
            <span className="mt-0.5 block min-w-0 whitespace-normal break-all font-mono text-[9px] text-ink-muted-400">{stage.id}</span>
          </span>
        </span>
        <span className="mt-2 flex flex-wrap gap-1 pl-9">
          <StatusChip tone={stage.enabled ? 'success' : 'muted'}>{t(stage.enabled ? 'settings.workflow.status.enabled' : 'settings.workflow.status.disabled')}</StatusChip>
          <StatusChip tone={stage.required ? 'warning' : 'muted'}>{t(stage.required ? 'settings.workflow.required.true' : 'settings.workflow.required.false')}</StatusChip>
          {stage.modelBindingStatus === 'fallback' ? <StatusChip tone="warning">{t('settings.workflow.model.fallbackShort')}</StatusChip> : null}
          {stage.skillIds.length > 0 ? <StatusChip tone="default">{t('settings.workflow.skillCount', { count: stage.skillIds.length })}</StatusChip> : null}
        </span>
      </button>
      <span className="flex flex-col justify-center gap-1">
        <button
          type="button"
          className="icon-button h-7 w-7"
          aria-label={t('settings.workflow.moveUpAria', { label: stage.label })}
          title={t('settings.workflow.moveUp')}
          onClick={onMoveUp}
          disabled={busy || index === 0}
        >
          <ArrowUp size={13} />
        </button>
        <button
          type="button"
          className="icon-button h-7 w-7"
          aria-label={t('settings.workflow.moveDownAria', { label: stage.label })}
          title={t('settings.workflow.moveDown')}
          onClick={onMoveDown}
          disabled={busy || index === count - 1}
        >
          <ArrowDown size={13} />
        </button>
      </span>
    </div>
  );
}

function CreateStageForm({
  snapshot,
  draft,
  error,
  busy,
  onChange,
  onSubmit,
  onCancel,
}: {
  snapshot: StageWorkflowSnapshot;
  draft: StageWorkflowDraft;
  error: string | null;
  busy: boolean;
  onChange: (draft: StageWorkflowDraft) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  return (
    <form className="mx-auto max-w-[760px] space-y-5 p-6" aria-label={t('settings.workflow.create.formAria')} onSubmit={onSubmit}>
      <div className="flex items-start gap-3 border-b border-line-100 pb-5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-sky-50 text-sky-700"><Plus size={17} /></span>
        <div><h2 className="text-[14px] font-semibold text-ink-900">{t('settings.workflow.create.title')}</h2><p className="mt-1 text-[11px] text-ink-muted-500">{t('settings.workflow.create.description')}</p></div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('settings.workflow.field.stageId')}><input className="settings-input" value={draft.id} onChange={(event) => onChange({ ...draft, id: event.target.value })} disabled={busy} autoFocus /></Field>
        <Field label={t('settings.workflow.field.label')}><input className="settings-input" value={draft.label} onChange={(event) => onChange({ ...draft, label: event.target.value })} disabled={busy} /></Field>
        <Field label={t('settings.workflow.field.description')} className="sm:col-span-2"><textarea className="settings-input min-h-[96px] resize-y" value={draft.description} onChange={(event) => onChange({ ...draft, description: event.target.value })} disabled={busy} /></Field>
        <Field label={t('settings.workflow.field.preferredModel')} className="sm:col-span-2"><ModelSelect snapshot={snapshot} value={draft.preferredModelId} onChange={(preferredModelId) => onChange({ ...draft, preferredModelId })} disabled={busy} /></Field>
        <SkillBindingPicker
          availableSkills={snapshot.availableSkills}
          value={draft.skillIds}
          onChange={(skillIds) => onChange({ ...draft, skillIds })}
          disabled={busy}
        />
      </div>
      <div className="flex flex-wrap gap-4 border-y border-line-100 py-4">
        <Checkbox label={t('settings.workflow.create.enabled')} checked={draft.enabled} onChange={(enabled) => onChange({ ...draft, enabled })} disabled={busy} />
        <Checkbox label={t('settings.workflow.create.required')} checked={draft.required} onChange={(required) => onChange({ ...draft, required })} disabled={busy} />
      </div>
      {error ? <p className="text-[11px] text-rose-600" role="alert">{error}</p> : null}
      <div className="flex justify-end gap-2"><button type="button" className="settings-secondary-button" onClick={onCancel} disabled={busy}>{t('settings.workflow.cancel')}</button><button type="submit" className="settings-primary-button" disabled={busy}><Save size={14} />{t('settings.workflow.create.submit')}</button></div>
    </form>
  );
}

function StageDetail({
  snapshot,
  stage,
  draft,
  error,
  busy,
  confirmingDelete,
  onDraftChange,
  onSubmit,
  onToggle,
  onSetRequired,
  onRemove,
  onCancelRemove,
}: {
  snapshot: StageWorkflowSnapshot;
  stage: StageDefinition;
  draft: StageWorkflowDraft;
  error: string | null;
  busy: boolean;
  confirmingDelete: boolean;
  onDraftChange: (draft: StageWorkflowDraft) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onToggle: () => void;
  onSetRequired: () => void;
  onRemove: () => void;
  onCancelRemove: () => void;
}) {
  const { t } = useI18n();
  const preferred = snapshot.availableModels.find((model) => model.id === stage.preferredModelId);
  const effective = snapshot.availableModels.find((model) => model.id === stage.effectiveModelId);
  return (
    <div className="mx-auto max-w-[820px] p-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line-100 pb-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2"><h2 className="min-w-0 max-w-full break-all text-[15px] font-semibold text-ink-900">{stage.label}</h2><StatusChip tone={stage.modelBindingStatus === 'fallback' ? 'warning' : 'success'}>{t(stage.modelBindingStatus === 'fallback' ? 'settings.workflow.model.fallback' : 'settings.workflow.model.available')}</StatusChip></div>
          <p className="mt-1 break-all font-mono text-[10px] text-ink-muted-400">{stage.id}</p>
        </div>
        <div className="flex flex-wrap gap-4">
          <Checkbox label={t('settings.workflow.detail.enabled')} checked={stage.enabled} onChange={onToggle} disabled={busy} />
          <Checkbox label={t('settings.workflow.detail.required')} checked={stage.required} onChange={onSetRequired} disabled={busy} />
        </div>
      </div>

      {stage.modelBindingStatus === 'fallback' ? (
        <div className="mt-5 flex items-start gap-2 rounded-[7px] border border-amber-200 bg-amber-50 px-4 py-3 text-[11px] text-amber-800" role="status">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{t('settings.workflow.detail.fallbackNotice', { preferred: preferred?.label ?? stage.preferredModelId, effective: effective?.label ?? stage.effectiveModelId })}</span>
        </div>
      ) : null}

      <form className="mt-6 space-y-5" aria-label={t('settings.workflow.detail.formAria')} onSubmit={onSubmit}>
        <Field label={t('settings.workflow.field.stageIdReadonly')}><input className="settings-input font-mono" value={stage.id} readOnly disabled /></Field>
        <Field label={t('settings.workflow.field.label')}><input className="settings-input" value={draft.label} onChange={(event) => onDraftChange({ ...draft, label: event.target.value })} disabled={busy} /></Field>
        <Field label={t('settings.workflow.field.description')}><textarea className="settings-input min-h-[104px] resize-y" value={draft.description} onChange={(event) => onDraftChange({ ...draft, description: event.target.value })} disabled={busy} /></Field>
        <Field label={t('settings.workflow.field.preferredModel')}><ModelSelect snapshot={snapshot} value={draft.preferredModelId} onChange={(preferredModelId) => onDraftChange({ ...draft, preferredModelId })} disabled={busy} /></Field>
        <SkillBindingPicker
          availableSkills={stage.availableSkills}
          value={draft.skillIds}
          onChange={(skillIds) => onDraftChange({ ...draft, skillIds })}
          disabled={busy}
        />
        {error ? <p className="text-[11px] text-rose-600" role="alert">{error}</p> : null}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-100 pt-5">
          <div className="flex items-center gap-2">
            <button type="button" className={['settings-secondary-button text-rose-600', confirmingDelete ? 'border-rose-300 bg-rose-50' : ''].join(' ')} onClick={onRemove} disabled={busy}><Trash2 size={14} />{t(confirmingDelete ? 'settings.workflow.delete.confirm' : 'settings.workflow.delete')}</button>
            {confirmingDelete ? <button type="button" className="settings-secondary-button" onClick={onCancelRemove} disabled={busy}>{t('settings.workflow.cancel')}</button> : null}
          </div>
          <button type="submit" className="settings-primary-button" disabled={busy}><Save size={14} />{t('settings.workflow.save')}</button>
        </div>
      </form>
    </div>
  );
}

function ModelSelect({
  snapshot,
  value,
  onChange,
  disabled,
}: {
  snapshot: StageWorkflowSnapshot;
  value: string;
  onChange: (modelId: string) => void;
  disabled: boolean;
}) {
  const { t } = useI18n();
  const selectedAvailable = snapshot.availableModels.some((model) => model.id === value);
  return (
    <select className="settings-input" value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled}>
      {!selectedAvailable && value ? <option value={value}>{t('settings.workflow.modelUnavailable', { modelId: value })}</option> : null}
      {snapshot.availableModels.map((model) => <option key={model.id} value={model.id}>{model.label} · {model.providerId}</option>)}
    </select>
  );
}

function SkillBindingPicker({
  availableSkills,
  value,
  onChange,
  disabled,
}: {
  availableSkills: readonly StageSkillOption[];
  value: readonly string[];
  onChange: (skillIds: string[]) => void;
  disabled: boolean;
}) {
  const { t } = useI18n();
  const selected = new Set(value);
  return (
    <fieldset className="min-w-0 sm:col-span-2">
      <legend className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-ink-muted-600"><Sparkles size={13} className="text-sky-600" />{t('settings.workflow.skills.legend')}</legend>
      <div className="rounded-[7px] border border-line-200 bg-surface-block-50 p-2.5">
        {availableSkills.length === 0 ? (
          <p className="px-2 py-3 text-[10px] text-ink-muted-500">{t('settings.workflow.skills.empty')}</p>
        ) : (
          <div className="grid min-w-0 gap-2 sm:grid-cols-2">
            {availableSkills.map((skill) => (
              <label key={skill.id} className="flex min-w-0 items-start gap-2 rounded-[6px] border border-line-200 bg-surface px-2.5 py-2 text-[10px] text-ink-muted-600">
                <input
                  type="checkbox"
                  checked={selected.has(skill.id)}
                  onChange={(event) => {
                    const next = new Set(selected);
                    if (event.target.checked) next.add(skill.id);
                    else next.delete(skill.id);
                    onChange(availableSkills.map((candidate) => candidate.id).filter((id) => next.has(id)));
                  }}
                  disabled={disabled}
                />
                <span className="min-w-0">
                  <span className="block break-words text-[11px] font-medium text-ink-800">{skill.name}</span>
                  <span className="mt-0.5 block break-all font-mono text-[9px] text-ink-muted-400">{skill.id}</span>
                  <span className="mt-1 flex flex-wrap gap-1"><StatusChip tone={skill.enabled ? 'success' : 'muted'}>{t(skill.enabled ? 'settings.workflow.skills.enabled' : 'settings.workflow.skills.disabled')}</StatusChip><StatusChip tone={skill.health === 'invalid' ? 'warning' : 'default'}>{t(`settings.workflow.skills.health.${skill.health}`)}</StatusChip></span>
                </span>
              </label>
            ))}
          </div>
        )}
      </div>
      <p className="mt-1.5 text-[10px] leading-4 text-ink-muted-400">{t('settings.workflow.skills.note')}</p>
    </fieldset>
  );
}

function EmptyWorkflowDetail({ onCreate, disabled }: { onCreate: () => void; disabled: boolean }) {
  const { t } = useI18n();
  return (
    <div className="flex min-h-full items-center justify-center px-8 py-12">
      <div className="max-w-[420px] text-center">
        <Workflow size={32} className="mx-auto text-ink-faint" />
        <h2 className="mt-4 text-[14px] font-semibold text-ink-800">{t('settings.workflow.empty.title')}</h2>
        <p className="mt-2 text-[11px] leading-5 text-ink-muted-500">{t('settings.workflow.empty.description')}</p>
        <button type="button" className="settings-primary-button mx-auto mt-5" onClick={onCreate} disabled={disabled}><Plus size={14} />{t('settings.workflow.add')}</button>
      </div>
    </div>
  );
}

function Field({ label, className = '', children }: { label: string; className?: string; children: ReactNode }) {
  return <label className={['block text-[11px] font-semibold text-ink-muted-600', className].join(' ')}><span className="mb-1.5 block">{label}</span>{children}</label>;
}

function Checkbox({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled: boolean }) {
  return <label className="inline-flex items-center gap-2 text-[11px] font-semibold text-ink-muted-600"><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} disabled={disabled} />{label}</label>;
}

function StatusChip({ children, tone = 'default' }: { children: ReactNode; tone?: 'default' | 'muted' | 'success' | 'warning' }) {
  const color = tone === 'success'
    ? 'bg-emerald-50 text-emerald-700'
    : tone === 'warning'
      ? 'bg-amber-50 text-amber-700'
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
  return <div className="flex min-h-0 flex-1 items-center justify-center text-ink-muted-500" role="status" aria-live="polite"><LoaderCircle size={18} className="mr-2 animate-spin" />{t('settings.workflow.loading')}</div>;
}

function UnavailableState({ onRefresh }: { onRefresh: () => void }) {
  const { t } = useI18n();
  return <div className="flex min-h-0 items-center justify-center px-8" role="status"><div className="text-center"><Workflow size={30} className="mx-auto text-ink-faint" /><p className="mt-3 text-[13px] font-semibold text-ink-700">{t('settings.workflow.unavailable')}</p><button type="button" className="settings-primary-button mx-auto mt-4" onClick={onRefresh}>{t('settings.workflow.reload')}</button></div></div>;
}
