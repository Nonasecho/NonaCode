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
  stageAvailabilityLabel,
  stageModelBindingStatusLabel,
  stageRequirementLabel,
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
    setNewStageError(validationError);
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
    setStageFormError(validationError);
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
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-slate-50/60"
      aria-label="Stage 与工作流设置"
      onKeyDown={cancelWithEscape}
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-slate-200 bg-white px-6 py-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[16px] font-semibold text-slate-900">Stage 与工作流</h1>
            <StatusChip tone="warning">Mock 配置</StatusChip>
            <StatusChip>仅当前会话</StatusChip>
            <StatusChip tone="muted">不执行</StatusChip>
          </div>
          <p className="mt-1 break-all text-[12px] text-slate-500">工作空间：{workspacePath}</p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {confirmRestore ? (
            <button
              type="button"
              className="settings-secondary-button border-rose-300 bg-rose-50 text-rose-700"
              onClick={restoreDefaults}
              disabled={busy || !snapshot}
            >
              <RotateCcw size={14} />确认恢复默认
            </button>
          ) : (
            <button
              type="button"
              className="settings-secondary-button"
              onClick={restoreDefaults}
              disabled={busy || !snapshot}
            >
              <RotateCcw size={14} />恢复默认
            </button>
          )}
          {confirmRestore ? (
            <button
              type="button"
              className="settings-secondary-button"
              onClick={() => setConfirmRestore(false)}
              disabled={busy}
            >
              取消
            </button>
          ) : null}
          <button
            type="button"
            className="icon-button"
            aria-label="刷新 Stage 工作流"
            title="刷新 Stage 工作流"
            onClick={onRefresh}
            disabled={busy}
          >
            <RefreshCw size={17} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {error ? <ErrorBanner message={error} actionLabel="重试" onAction={onRefresh} disabled={loading} /> : null}
      {mutationError ? (
        <ErrorBanner
          message={mutationError}
          actionLabel={mutationRetryAvailable ? '重试变更' : null}
          onAction={mutationRetryAvailable ? onRetryMutation : undefined}
          disabled={busy}
        />
      ) : null}
      {configurationNotice ? (
        <div
          className="mx-6 mt-4 flex items-start gap-2 rounded-[7px] border border-amber-200 bg-amber-50 px-4 py-3 text-[11px] text-amber-800"
          role="status"
          aria-label={configurationNotice.title}
        >
          <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">
            <strong>{configurationNotice.title}</strong> · {configurationNotice.description}
          </span>
        </div>
      ) : null}
      {loading && !snapshot ? <LoadingState /> : null}
      {!loading && !snapshot && !error ? <UnavailableState onRefresh={onRefresh} /> : null}

      {snapshot ? (
        <div className="flex min-h-0 flex-1 overflow-hidden px-5 pb-5 pt-4">
          <aside
            className="flex w-[230px] shrink-0 flex-col overflow-hidden rounded-l-[8px] border border-r-0 border-slate-200 bg-white xl:w-[270px]"
            aria-label="Stage 工作流顺序"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-slate-500">Workflow Stages</div>
                <div className="mt-0.5 text-[10px] text-slate-400">revision {snapshot.revision} · {snapshot.stages.length} 项</div>
              </div>
              <button
                type="button"
                className="icon-button h-8 w-8"
                aria-label={addingStage ? '取消添加 Stage' : '添加 Stage'}
                title={addingStage ? '取消添加 Stage' : '添加 Stage'}
                onClick={addingStage ? cancelCreate : beginCreate}
                disabled={busy}
              >
                {addingStage ? <X size={15} /> : <Plus size={15} />}
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {snapshot.stages.length === 0 ? (
                <div className="px-3 py-10 text-center text-[11px] text-slate-500">
                  <CircleOff size={22} className="mx-auto text-slate-300" />
                  <p className="mt-3">当前工作流没有 Stage。</p>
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

          <div className="min-w-0 flex-1 overflow-y-auto rounded-r-[8px] border border-slate-200 bg-white">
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
  return (
    <div className={[
      'mb-1 grid min-w-0 grid-cols-[minmax(0,1fr)_28px] gap-1 rounded-[8px] p-1 transition',
      selected ? 'bg-sky-50' : 'hover:bg-slate-50',
    ].join(' ')}>
      <button
        type="button"
        className="min-w-0 rounded-[6px] px-2 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
        aria-pressed={selected}
        aria-label={`选择 Stage ${stage.label}`}
        onClick={onSelect}
        disabled={busy}
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className={[
            'flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px]',
            stage.enabled ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-400',
          ].join(' ')}>
            <Box size={14} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block min-w-0 whitespace-normal break-all text-[12px] font-semibold text-slate-800">{stage.label}</span>
            <span className="mt-0.5 block min-w-0 whitespace-normal break-all font-mono text-[9px] text-slate-400">{stage.id}</span>
          </span>
        </span>
        <span className="mt-2 flex flex-wrap gap-1 pl-9">
          <StatusChip tone={stage.enabled ? 'success' : 'muted'}>{stageAvailabilityLabel(stage.enabled)}</StatusChip>
          <StatusChip tone={stage.required ? 'warning' : 'muted'}>{stageRequirementLabel(stage.required)}</StatusChip>
          {stage.modelBindingStatus === 'fallback' ? <StatusChip tone="warning">Model 回退</StatusChip> : null}
          {stage.skillIds.length > 0 ? <StatusChip tone="default">{stage.skillIds.length} 个 Skill</StatusChip> : null}
        </span>
      </button>
      <span className="flex flex-col justify-center gap-1">
        <button
          type="button"
          className="icon-button h-7 w-7"
          aria-label={`上移 Stage ${stage.label}`}
          title="上移"
          onClick={onMoveUp}
          disabled={busy || index === 0}
        >
          <ArrowUp size={13} />
        </button>
        <button
          type="button"
          className="icon-button h-7 w-7"
          aria-label={`下移 Stage ${stage.label}`}
          title="下移"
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
  return (
    <form className="mx-auto max-w-[760px] space-y-5 p-6" aria-label="添加 Stage 表单" onSubmit={onSubmit}>
      <div className="flex items-start gap-3 border-b border-slate-100 pb-5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-sky-50 text-sky-700"><Plus size={17} /></span>
        <div><h2 className="text-[14px] font-semibold text-slate-900">添加 Stage</h2><p className="mt-1 text-[11px] text-slate-500">创建只更新当前工作空间的会话配置，不会启动执行。</p></div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Stage ID"><input className="settings-input" value={draft.id} onChange={(event) => onChange({ ...draft, id: event.target.value })} disabled={busy} autoFocus /></Field>
        <Field label="显示名称"><input className="settings-input" value={draft.label} onChange={(event) => onChange({ ...draft, label: event.target.value })} disabled={busy} /></Field>
        <Field label="描述" className="sm:col-span-2"><textarea className="settings-input min-h-[96px] resize-y" value={draft.description} onChange={(event) => onChange({ ...draft, description: event.target.value })} disabled={busy} /></Field>
        <Field label="首选 Model" className="sm:col-span-2"><ModelSelect snapshot={snapshot} value={draft.preferredModelId} onChange={(preferredModelId) => onChange({ ...draft, preferredModelId })} disabled={busy} /></Field>
        <SkillBindingPicker
          availableSkills={snapshot.availableSkills}
          value={draft.skillIds}
          onChange={(skillIds) => onChange({ ...draft, skillIds })}
          disabled={busy}
        />
      </div>
      <div className="flex flex-wrap gap-4 border-y border-slate-100 py-4">
        <Checkbox label="创建后启用" checked={draft.enabled} onChange={(enabled) => onChange({ ...draft, enabled })} disabled={busy} />
        <Checkbox label="设为必经阶段" checked={draft.required} onChange={(required) => onChange({ ...draft, required })} disabled={busy} />
      </div>
      {error ? <p className="text-[11px] text-rose-600" role="alert">{error}</p> : null}
      <div className="flex justify-end gap-2"><button type="button" className="settings-secondary-button" onClick={onCancel} disabled={busy}>取消</button><button type="submit" className="settings-primary-button" disabled={busy}><Save size={14} />创建 Stage</button></div>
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
  const preferred = snapshot.availableModels.find((model) => model.id === stage.preferredModelId);
  const effective = snapshot.availableModels.find((model) => model.id === stage.effectiveModelId);
  return (
    <div className="mx-auto max-w-[820px] p-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2"><h2 className="min-w-0 max-w-full break-all text-[15px] font-semibold text-slate-900">{stage.label}</h2><StatusChip tone={stage.modelBindingStatus === 'fallback' ? 'warning' : 'success'}>{stageModelBindingStatusLabel(stage.modelBindingStatus)}</StatusChip></div>
          <p className="mt-1 break-all font-mono text-[10px] text-slate-400">{stage.id}</p>
        </div>
        <div className="flex flex-wrap gap-4">
          <Checkbox label="启用" checked={stage.enabled} onChange={onToggle} disabled={busy} />
          <Checkbox label="必经" checked={stage.required} onChange={onSetRequired} disabled={busy} />
        </div>
      </div>

      {stage.modelBindingStatus === 'fallback' ? (
        <div className="mt-5 flex items-start gap-2 rounded-[7px] border border-amber-200 bg-amber-50 px-4 py-3 text-[11px] text-amber-800" role="status">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">首选 Model {preferred?.label ?? stage.preferredModelId} 当前不可用；此快照回退到 {effective?.label ?? stage.effectiveModelId}，首选值仍会保留。</span>
        </div>
      ) : null}

      <form className="mt-6 space-y-5" aria-label="Stage 设置表单" onSubmit={onSubmit}>
        <Field label="Stage ID（创建后不可修改）"><input className="settings-input font-mono" value={stage.id} readOnly disabled /></Field>
        <Field label="显示名称"><input className="settings-input" value={draft.label} onChange={(event) => onDraftChange({ ...draft, label: event.target.value })} disabled={busy} /></Field>
        <Field label="描述"><textarea className="settings-input min-h-[104px] resize-y" value={draft.description} onChange={(event) => onDraftChange({ ...draft, description: event.target.value })} disabled={busy} /></Field>
        <Field label="首选 Model"><ModelSelect snapshot={snapshot} value={draft.preferredModelId} onChange={(preferredModelId) => onDraftChange({ ...draft, preferredModelId })} disabled={busy} /></Field>
        <SkillBindingPicker
          availableSkills={stage.availableSkills}
          value={draft.skillIds}
          onChange={(skillIds) => onDraftChange({ ...draft, skillIds })}
          disabled={busy}
        />
        {error ? <p className="text-[11px] text-rose-600" role="alert">{error}</p> : null}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
          <div className="flex items-center gap-2">
            <button type="button" className={['settings-secondary-button text-rose-600', confirmingDelete ? 'border-rose-300 bg-rose-50' : ''].join(' ')} onClick={onRemove} disabled={busy}><Trash2 size={14} />{confirmingDelete ? '确认删除' : '删除 Stage'}</button>
            {confirmingDelete ? <button type="button" className="settings-secondary-button" onClick={onCancelRemove} disabled={busy}>取消</button> : null}
          </div>
          <button type="submit" className="settings-primary-button" disabled={busy}><Save size={14} />保存 Stage</button>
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
  const selectedAvailable = snapshot.availableModels.some((model) => model.id === value);
  return (
    <select className="settings-input" value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled}>
      {!selectedAvailable && value ? <option value={value}>{value}（当前不可用）</option> : null}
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
  const selected = new Set(value);
  return (
    <fieldset className="min-w-0 sm:col-span-2">
      <legend className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-slate-600"><Sparkles size={13} className="text-sky-600" />绑定 Skill（配置预览）</legend>
      <div className="rounded-[7px] border border-slate-200 bg-slate-50/70 p-2.5">
        {availableSkills.length === 0 ? (
          <p className="px-2 py-3 text-[10px] text-slate-500">当前 Skill catalog 为空；未绑定时 Stage 仍保持有效。</p>
        ) : (
          <div className="grid min-w-0 gap-2 sm:grid-cols-2">
            {availableSkills.map((skill) => (
              <label key={skill.id} className="flex min-w-0 items-start gap-2 rounded-[6px] border border-slate-200 bg-white px-2.5 py-2 text-[10px] text-slate-600">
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
                  <span className="block break-words text-[11px] font-medium text-slate-800">{skill.name}</span>
                  <span className="mt-0.5 block break-all font-mono text-[9px] text-slate-400">{skill.id}</span>
                  <span className="mt-1 flex flex-wrap gap-1"><StatusChip tone={skill.enabled ? 'success' : 'muted'}>{skill.enabled ? '已启用' : '已停用'}</StatusChip><StatusChip tone={skill.health === 'invalid' ? 'warning' : 'default'}>{skill.health}</StatusChip></span>
                </span>
              </label>
            ))}
          </div>
        )}
      </div>
      <p className="mt-1.5 text-[10px] leading-4 text-slate-400">未绑定的 Skill 对工作空间内所有 Stage 全局可见；绑定后仅投影到所选 Stage。此处不会执行 Skill。</p>
    </fieldset>
  );
}

function EmptyWorkflowDetail({ onCreate, disabled }: { onCreate: () => void; disabled: boolean }) {
  return (
    <div className="flex min-h-full items-center justify-center px-8 py-12">
      <div className="max-w-[420px] text-center">
        <Workflow size={32} className="mx-auto text-slate-300" />
        <h2 className="mt-4 text-[14px] font-semibold text-slate-800">当前工作流为空</h2>
        <p className="mt-2 text-[11px] leading-5 text-slate-500">空配置在 A06 中有效，但不会被判断为可执行。添加 Stage 只会更新当前会话。</p>
        <button type="button" className="settings-primary-button mx-auto mt-5" onClick={onCreate} disabled={disabled}><Plus size={14} />添加 Stage</button>
      </div>
    </div>
  );
}

function Field({ label, className = '', children }: { label: string; className?: string; children: ReactNode }) {
  return <label className={['block text-[11px] font-semibold text-slate-600', className].join(' ')}><span className="mb-1.5 block">{label}</span>{children}</label>;
}

function Checkbox({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled: boolean }) {
  return <label className="inline-flex items-center gap-2 text-[11px] font-semibold text-slate-600"><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} disabled={disabled} />{label}</label>;
}

function StatusChip({ children, tone = 'default' }: { children: ReactNode; tone?: 'default' | 'muted' | 'success' | 'warning' }) {
  const color = tone === 'success'
    ? 'bg-emerald-50 text-emerald-700'
    : tone === 'warning'
      ? 'bg-amber-50 text-amber-700'
      : tone === 'muted'
        ? 'bg-slate-100 text-slate-500'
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
  return <div className="flex min-h-0 flex-1 items-center justify-center text-slate-500" role="status" aria-live="polite"><LoaderCircle size={18} className="mr-2 animate-spin" />正在读取 Stage 工作流</div>;
}

function UnavailableState({ onRefresh }: { onRefresh: () => void }) {
  return <div className="flex min-h-0 flex-1 items-center justify-center px-8" role="status"><div className="text-center"><Workflow size={30} className="mx-auto text-slate-300" /><p className="mt-3 text-[13px] font-semibold text-slate-700">Stage workflow unavailable</p><button type="button" className="settings-primary-button mx-auto mt-4" onClick={onRefresh}>重新加载</button></div></div>;
}
