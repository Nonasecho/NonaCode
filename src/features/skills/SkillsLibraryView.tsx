import {
  AlertTriangle,
  BookOpenText,
  CheckCircle2,
  FolderInput,
  LoaderCircle,
  PackageOpen,
  Plus,
  Power,
  PowerOff,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Tags,
  Trash2,
  X,
} from 'lucide-react';
import { useState, type FormEvent, type KeyboardEvent } from 'react';
import type {
  SkillLibraryEnablementAction,
  SkillLibraryFilterOption,
  SkillLibraryHealth,
  SkillLibraryItem,
} from '../../domain/skillLibrary';
import {
  SKILL_LIBRARY_ENABLEMENT_FILTER_OPTIONS,
  SKILL_LIBRARY_HEALTH_FILTER_OPTIONS,
  SKILL_LIBRARY_QUERY_MAX_LENGTH,
  SKILL_LIBRARY_SOURCE_FILTER_OPTIONS,
  skillLibraryAdapterLabel,
  skillLibraryEmptyDescription,
  skillLibraryEnablementLabel,
  skillLibraryHealthLabel,
  skillLibraryPackagingPresentation,
  skillLibraryPersistenceLabel,
  skillLibraryScopeDescription,
  skillLibrarySourceLabel,
} from '../../domain/skillLibrary';
import type {
  StageWorkflowMutationInput,
  StageWorkflowSnapshot,
} from '../../domain/stageWorkflow';
import {
  stageWorkflowMutationValidationError,
} from '../../domain/stageWorkflow';
import {
  updateStageSkillBindingMutation,
} from '../../domain/stageWorkflowForm';
import {
  createEmptySkillAuthoringFormDraft,
  skillLibraryCreateDraftFromForm,
  type SkillAuthoringFormDraft,
} from '../../domain/skillAuthoringForm';
import type { SkillLibraryState, SkillLibraryTargetOperationState } from '../../shared/skillLibraryState';
import type {
  SkillPackageArtifact,
  SkillValidationReport,
} from '../../domain/skillAuthoring';
import { skillPackageArtifactPresentation } from '../../domain/skillAuthoring';

export interface SkillsLibraryViewProps {
  state: SkillLibraryState;
  stageBinding?: SkillLibraryStageBindingProps;
}

export interface SkillLibraryStageBindingProps {
  snapshot: StageWorkflowSnapshot | null;
  loading: boolean;
  mutationPending: boolean;
  error: string | null;
  onRefresh: () => void;
  onMutate: (input: StageWorkflowMutationInput) => Promise<boolean>;
}

export function SkillsLibraryView({ state, stageBinding }: SkillsLibraryViewProps) {
  const [authoringOpen, setAuthoringOpen] = useState(false);
  const [authoringDraft, setAuthoringDraft] = useState<SkillAuthoringFormDraft>(
    createEmptySkillAuthoringFormDraft,
  );
  const surfaces = state.surfaces;
  const hasFilters = state.query.length > 0
    || state.sourceFilter !== 'all'
    || state.enablementFilter !== 'all'
    || state.healthFilter !== 'all';
  const importBusy = state.directorySelecting || state.importPending;
  const authoringBusy = state.createPending;
  const deletionBusy = Object.values(state.targetOperations).some(
    (operation) => operation.pendingAction === 'delete',
  );
  const membershipBusy = importBusy || authoringBusy || deletionBusy;

  async function submitAuthoring(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const created = await state.createSkill(skillLibraryCreateDraftFromForm(authoringDraft));
    if (created) {
      setAuthoringOpen(false);
      setAuthoringDraft(createEmptySkillAuthoringFormDraft());
    }
  }

  function cancelAuthoring() {
    if (authoringBusy) return;
    setAuthoringOpen(false);
    state.clearCreateError();
  }

  function handleAuthoringKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancelAuthoring();
    }
  }

  function openAuthoring() {
    state.clearCreateError();
    setAuthoringOpen(true);
  }

  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-slate-50/70"
      data-testid="skills-library-view"
    >
      <header className="shrink-0 border-b border-slate-200 bg-white px-5 py-4">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <BookOpenText size={19} className="shrink-0 text-sky-600" aria-hidden="true" />
              <h1 className="text-[18px] font-semibold text-slate-900">Skills</h1>
              <StatusChip tone="sky">{skillLibraryAdapterLabel(state.capabilities)}</StatusChip>
              <StatusChip tone="slate">{skillLibraryPersistenceLabel(state.capabilities)}</StatusChip>
            </div>
            <p className="mt-1.5 max-w-3xl break-words text-[11px] leading-5 text-slate-500">
              {skillLibraryScopeDescription(state.capabilities)}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              className="inline-flex h-9 items-center gap-2 rounded-[7px] border border-slate-200 bg-white px-3 text-[12px] font-medium text-slate-700 shadow-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
              onClick={() => void state.refresh()}
              disabled={state.loading}
            >
              {state.loading ? <LoaderCircle size={15} className="animate-spin" /> : <RefreshCw size={15} />}
              刷新
            </button>
            {surfaces.import ? (
              <button
                type="button"
                className="inline-flex h-9 items-center gap-2 rounded-[7px] bg-slate-900 px-3 text-[12px] font-medium text-white shadow-sm hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
                onClick={() => void state.importFromDirectory()}
                disabled={state.snapshot === null || state.loading || membershipBusy}
              >
                {importBusy ? <LoaderCircle size={15} className="animate-spin" /> : <FolderInput size={15} />}
                {state.directorySelecting ? '选择目录中' : state.importPending ? '导入中' : '从目录导入'}
              </button>
            ) : null}
            {surfaces.authoring ? (
              <button
                type="button"
                className="inline-flex h-9 items-center gap-2 rounded-[7px] bg-sky-600 px-3 text-[12px] font-medium text-white shadow-sm hover:bg-sky-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
                onClick={() => {
                  state.clearCreateError();
                  setAuthoringOpen(!authoringOpen);
                }}
                disabled={membershipBusy}
              >
                {authoringBusy ? <LoaderCircle size={15} className="animate-spin" /> : <Plus size={15} />}
                {authoringOpen ? '关闭创建' : '创建 Skill'}
              </button>
            ) : null}
          </div>
        </div>
      </header>

      {surfaces.authoring && authoringOpen ? (
        <SkillAuthoringForm
          draft={authoringDraft}
          busy={authoringBusy}
          error={state.createError}
          retryAvailable={state.createRetryAvailable}
          onChange={setAuthoringDraft}
          onSubmit={submitAuthoring}
          onCancel={cancelAuthoring}
          onRetry={() => void state.retryCreate()}
          onKeyDown={handleAuthoringKeyDown}
        />
      ) : null}

      <div className="shrink-0 border-b border-slate-200 bg-white px-5 py-3">
        <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(180px,1.4fr)_repeat(3,minmax(128px,0.7fr))_auto]">
          <label className="relative min-w-0">
            <span className="sr-only">搜索 Skill</span>
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={state.query}
              maxLength={SKILL_LIBRARY_QUERY_MAX_LENGTH}
              onChange={(event) => state.setQuery(event.target.value)}
              placeholder="搜索名称、描述、版本或标签"
              className="h-9 w-full min-w-0 rounded-[7px] border border-slate-200 bg-slate-50 pl-9 pr-3 text-[12px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-sky-300 focus:bg-white focus:ring-2 focus:ring-sky-100"
            />
          </label>
          <FilterSelect
            ariaLabel="按来源筛选 Skill"
            value={state.sourceFilter}
            options={SKILL_LIBRARY_SOURCE_FILTER_OPTIONS}
            onChange={state.setSourceFilter}
          />
          <FilterSelect
            ariaLabel="按启用状态筛选 Skill"
            value={state.enablementFilter}
            options={SKILL_LIBRARY_ENABLEMENT_FILTER_OPTIONS}
            onChange={state.setEnablementFilter}
          />
          <FilterSelect
            ariaLabel="按健康状态筛选 Skill"
            value={state.healthFilter}
            options={SKILL_LIBRARY_HEALTH_FILTER_OPTIONS}
            onChange={state.setHealthFilter}
          />
          <button
            type="button"
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-[7px] border border-slate-200 bg-white px-3 text-[11px] font-medium text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
            onClick={state.clearFilters}
            disabled={!hasFilters}
          >
            <RotateCcw size={14} aria-hidden="true" />
            清除筛选
          </button>
        </div>
      </div>

      <FeedbackStrip state={state} />

      {!state.snapshot && state.loading ? (
        <CenteredState
          icon={<LoaderCircle size={26} className="animate-spin text-sky-600" />}
          title="正在读取 Skill 库"
        />
      ) : !state.snapshot ? (
        <CenteredState
          icon={<AlertTriangle size={28} className="text-rose-400" />}
          title="无法读取 Skill 库"
          description={state.loadError ?? '当前没有可用的 Skill 库数据。'}
          actionLabel="重试"
          onAction={() => void state.refresh()}
        />
      ) : state.snapshot.skills.length === 0 ? (
        <CenteredState
          icon={<PackageOpen size={30} className="text-slate-300" />}
          title="Skill 库为空"
          description={skillLibraryEmptyDescription(state.capabilities)}
          actionLabel={surfaces.authoring ? '创建 Skill' : '刷新'}
          onAction={surfaces.authoring ? openAuthoring : () => void state.refresh()}
        />
      ) : (
        <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[minmax(260px,0.78fr)_minmax(0,1.42fr)] lg:divide-x lg:divide-slate-200">
          <section className="flex min-h-0 min-w-0 flex-col bg-white" aria-label="Skill 列表">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-100 px-4 py-2.5 text-[11px] text-slate-500">
              <span>{state.visibleSkills.length} / {state.snapshot.skills.length} 项</span>
              <span className="break-words text-right">目录版本 {state.snapshot.catalogRevision}</span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden" data-testid="skills-list-scroll-pane">
              {state.visibleSkills.length === 0 ? (
                <div className="flex min-h-52 items-center justify-center px-6 py-8 text-center" role="status">
                  <div className="min-w-0 max-w-xs">
                    <Search size={26} className="mx-auto text-slate-300" aria-hidden="true" />
                    <h2 className="mt-3 text-[13px] font-semibold text-slate-800">没有匹配的 Skill</h2>
                    <p className="mt-1.5 break-words text-[11px] leading-5 text-slate-500">调整搜索内容或清除筛选条件。</p>
                    <div className="mt-3 flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-slate-200 bg-white px-3 text-[11px] font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                        onClick={state.clearFilters}
                      >
                        <RotateCcw size={13} aria-hidden="true" />
                        清除筛选
                      </button>
                      {surfaces.authoring ? (
                        <button
                          type="button"
                          className="inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-sky-600 px-3 text-[11px] font-medium text-white hover:bg-sky-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                          onClick={openAuthoring}
                        >
                          <Plus size={13} aria-hidden="true" />
                          创建 Skill
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : state.visibleSkills.map((skill) => (
                <SkillListRow
                  key={skill.id}
                  skill={skill}
                  selected={skill.id === state.selectedSkillId}
                  pending={Boolean(state.targetOperations[skill.id]?.pendingAction)}
                  onSelect={() => state.selectSkill(skill.id)}
                />
              ))}
            </div>
          </section>

          <section className="min-h-0 min-w-0 overflow-y-auto overflow-x-hidden bg-slate-50/50" aria-label="Skill 详情">
            {state.selectedSkill ? (
              <SkillDetail
                skill={state.selectedSkill}
                operation={state.targetOperations[state.selectedSkill.id] ?? null}
                state={state}
                stageBinding={stageBinding}
              />
            ) : (
              <CenteredState
                icon={<BookOpenText size={28} className="text-slate-300" />}
                title="选择一个 Skill"
              />
            )}
          </section>
        </div>
      )}

      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {(state.importPending ? '正在导入 Skill' : null)
          ?? (state.directorySelecting ? '正在选择 Skill 目录' : null)
          ?? (state.loading ? '正在刷新 Skill 库' : '')}
      </p>
    </div>
  );
}

function FeedbackStrip({ state }: SkillsLibraryViewProps) {
  if (state.loadError && state.snapshot) {
    return (
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-amber-200 bg-amber-50 px-5 py-2 text-[11px] text-amber-800" role="alert">
        <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 break-words">
          刷新失败，正在显示上次成功读取的数据。{state.loadError}
        </span>
        <button
          type="button"
          className="h-7 shrink-0 rounded-[6px] border border-amber-200 bg-white px-2.5 font-medium hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
          onClick={() => void state.refresh()}
        >
          重试
        </button>
      </div>
    );
  }

  if (state.importError) {
    return (
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-rose-200 bg-rose-50 px-5 py-2 text-[11px] text-rose-700" role="alert">
        <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 break-words">导入未完成。{state.importError}</span>
        {state.importRetryAvailable ? (
          <button
            type="button"
            className="h-7 shrink-0 rounded-[6px] border border-rose-200 bg-white px-2.5 font-medium hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:opacity-50"
            onClick={() => void state.retryImport()}
            disabled={state.importPending}
          >
            重试
          </button>
        ) : null}
        <button
          type="button"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
          onClick={state.clearImportError}
          aria-label="关闭导入错误"
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>
    );
  }

  if (state.createError) {
    return (
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-rose-200 bg-rose-50 px-5 py-2 text-[11px] text-rose-700" role="alert">
        <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 break-words">创建未完成。{state.createError}</span>
        {state.createRetryAvailable ? (
          <button
            type="button"
            className="h-7 shrink-0 rounded-[6px] border border-rose-200 bg-white px-2.5 font-medium hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:opacity-50"
            onClick={() => void state.retryCreate()}
            disabled={state.createPending}
          >
            重试
          </button>
        ) : null}
        <button
          type="button"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
          onClick={state.clearCreateError}
          aria-label="关闭创建错误"
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>
    );
  }

  if (state.successMessage) {
    return (
      <div className="flex shrink-0 items-center gap-2 border-b border-emerald-200 bg-emerald-50 px-5 py-2 text-[11px] text-emerald-700" role="status">
        <CheckCircle2 size={15} className="shrink-0" aria-hidden="true" />
        <span className="min-w-0 break-words">{state.successMessage}</span>
      </div>
    );
  }

  return null;
}

function SkillListRow({
  skill,
  selected,
  pending,
  onSelect,
}: {
  skill: SkillLibraryItem;
  selected: boolean;
  pending: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className={`flex w-full min-w-0 items-start gap-3 border-b border-slate-100 px-4 py-3 text-left transition focus-visible:relative focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400 ${
        selected ? 'bg-sky-50/80' : 'bg-white hover:bg-slate-50'
      }`}
      onClick={onSelect}
      aria-current={selected ? 'true' : undefined}
      aria-label={`查看 ${skill.name}`}
    >
      <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] ${
        selected ? 'bg-sky-100 text-sky-700' : 'bg-slate-100 text-slate-500'
      }`} aria-hidden="true">
        {pending ? <LoaderCircle size={15} className="animate-spin" /> : <BookOpenText size={15} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="min-w-0 break-words text-[12px] font-semibold leading-5 text-slate-900">{skill.name}</span>
          <HealthChip health={skill.health} />
        </span>
        <span className="mt-1 line-clamp-2 break-words text-[10px] leading-4 text-slate-500">{skill.description}</span>
        <span className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-slate-400">
          <span>{skillLibrarySourceLabel(skill.source)}</span>
          <span aria-hidden="true">·</span>
          <span>{skillLibraryEnablementLabel(skill)}</span>
          <span aria-hidden="true">·</span>
          <span className="break-all">v{skill.version}</span>
        </span>
      </span>
    </button>
  );
}

function SkillDetail({
  skill,
  operation,
  state,
  stageBinding,
}: {
  skill: SkillLibraryItem;
  operation: SkillLibraryTargetOperationState | null;
  state: SkillLibraryState;
  stageBinding?: SkillLibraryStageBindingProps;
}) {
  const action: SkillLibraryEnablementAction = skill.enabled ? 'disable' : 'enable';
  const surfaces = state.surfaces;
  const authoringSectionVisible = surfaces.validation || surfaces.packaging || surfaces.authoring;
  const enablementBlocked = skill.enablementPolicy === 'always-on'
    || (!skill.enabled && skill.health === 'invalid');
  const operationPending = operation?.pendingAction !== null && operation?.pendingAction !== undefined;
  const enablementPending = operation?.pendingAction === 'enable'
    || operation?.pendingAction === 'disable';
  const validationPending = operation?.pendingAction === 'validate';
  const packagePending = operation?.pendingAction === 'package';
  const deletePending = operation?.pendingAction === 'delete';
  const packageReady = state.preview.data?.skillId === skill.id
    && state.preview.data.skillRevision === skill.revision
    && state.preview.data.markdown !== null
    && skill.health === 'ready';
  const packagingPresentation = skillLibraryPackagingPresentation(state.capabilities);

  return (
    <div className="min-w-0 px-5 py-4">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="min-w-0 break-words text-[17px] font-semibold text-slate-900">{skill.name}</h2>
            <HealthChip health={skill.health} />
            <StatusChip tone="slate">{skillLibrarySourceLabel(skill.source)}</StatusChip>
          </div>
          <p className="mt-2 max-w-3xl break-words text-[12px] leading-5 text-slate-600">{skill.description}</p>
          <p className="mt-2 break-all font-mono text-[10px] text-slate-400">{skill.id}</p>
        </div>

        {skill.enablementPolicy === 'always-on' ? (
          <div className="inline-flex h-9 shrink-0 items-center gap-2 text-[11px] font-medium text-emerald-700">
            <ShieldCheck size={16} aria-hidden="true" />
            始终启用
          </div>
        ) : (
          <button
            type="button"
            className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-[7px] px-3 text-[12px] font-medium shadow-sm focus-visible:outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50 ${
              skill.enabled
                ? 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 focus-visible:ring-slate-400'
                : 'bg-emerald-600 text-white hover:bg-emerald-500 focus-visible:ring-emerald-400'
            }`}
            onClick={() => void state.setEnablement(skill.id, action)}
            disabled={enablementBlocked || operationPending}
          >
            {enablementPending ? (
              <LoaderCircle size={15} className="animate-spin" />
            ) : skill.enabled ? (
              <PowerOff size={15} />
            ) : (
              <Power size={15} />
            )}
            {enablementPending
              ? operation?.pendingAction === 'enable' ? '启用中' : '停用中'
              : enablementBlocked ? '不可启用'
              : skill.enabled ? '停用' : '启用'}
          </button>
        )}
      </div>

      {operation?.error ? (
        <div className="mt-4 flex min-w-0 flex-wrap items-center gap-3 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700" role="alert">
          <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">{targetActionLabel(operation.failedAction)}未完成。{operation.error}</span>
          {operation.retryAvailable ? (
            <button
              type="button"
              className="h-7 shrink-0 rounded-[6px] border border-rose-200 bg-white px-2.5 font-medium hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
              onClick={() => {
                if (operation.failedAction === 'enable' || operation.failedAction === 'disable') void state.retryEnablement(skill.id);
                else if (operation.failedAction === 'validate') void state.retryValidation(skill.id);
                else if (operation.failedAction === 'package') void state.retryPackage(skill.id);
                else if (operation.failedAction === 'delete') void state.retryDelete(skill.id);
              }}
            >
              重试
            </button>
          ) : null}
        </div>
      ) : null}

      <dl className="mt-5 grid min-w-0 grid-cols-2 gap-x-5 gap-y-3 border-y border-slate-200 py-4 text-[11px] sm:grid-cols-4">
        <Metadata label="版本" value={skill.version} mono />
        <Metadata label="启用状态" value={skillLibraryEnablementLabel(skill)} />
        <Metadata label="Skill 修订" value={String(skill.revision)} />
        <Metadata label="目录顺序" value={String(skill.sortOrder)} />
        <Metadata label="登记时间" value={formatTimestamp(skill.installedAt)} />
        <Metadata label="更新时间" value={formatTimestamp(skill.updatedAt)} />
        <Metadata label="状态检查" value={formatTimestamp(skill.checkedAt)} />
        <Metadata label="来源" value={skillLibrarySourceLabel(skill.source)} />
      </dl>

      {authoringSectionVisible ? (
        <section className="mt-5 min-w-0 rounded-[8px] border border-slate-200 bg-white p-4" aria-labelledby={`skill-actions-${skill.id}`}>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 id={`skill-actions-${skill.id}`} className="text-[12px] font-semibold text-slate-800">Authoring 操作</h3>
              <p className="mt-1 break-words text-[10px] leading-4 text-slate-500">{packagingPresentation.description}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {surfaces.validation ? (
                <button
                  type="button"
                  className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-sky-200 bg-sky-50 px-2.5 text-[11px] font-medium text-sky-700 hover:bg-sky-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => void state.validateSkill(skill.id)}
                  disabled={operationPending}
                >
                  {validationPending ? <LoaderCircle size={13} className="animate-spin" /> : <ShieldCheck size={13} />}
                  {validationPending ? '验证中' : '主动验证'}
                </button>
              ) : null}
              {surfaces.packaging ? (
                <button
                  type="button"
                  className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-violet-200 bg-violet-50 px-2.5 text-[11px] font-medium text-violet-700 hover:bg-violet-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => void state.packageSkill(skill.id)}
                  disabled={operationPending || !packageReady}
                  title={packageReady ? packagingPresentation.actionTitle : '需要有效健康状态和当前预览'}
                >
                  {packagePending ? <LoaderCircle size={13} className="animate-spin" /> : <PackageOpen size={13} />}
                  {packagePending ? '打包中' : packagingPresentation.actionLabel}
                </button>
              ) : null}
              {surfaces.authoring && skill.enablementPolicy !== 'always-on' ? (
                <button
                  type="button"
                  className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-rose-200 bg-white px-2.5 text-[11px] font-medium text-rose-700 hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => void state.deleteSkill(skill.id)}
                  disabled={operationPending || deletePending}
                >
                  {deletePending ? <LoaderCircle size={13} className="animate-spin" /> : <Trash2 size={13} />}
                  {deletePending ? '删除中' : '删除 Skill'}
                </button>
              ) : null}
            </div>
          </div>
          {state.selectedValidationReport ? <ValidationReport report={state.selectedValidationReport} /> : (
            <p className="mt-3 text-[10px] text-slate-400">尚未运行主动验证。</p>
          )}
          {state.selectedPackageArtifact ? <PackageArtifactCard artifact={state.selectedPackageArtifact} /> : null}
        </section>
      ) : null}

      <section className="mt-5 min-w-0" aria-labelledby={`skill-health-${skill.id}`}>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ShieldCheck size={15} className={healthTextClass(skill.health)} aria-hidden="true" />
          <h3 id={`skill-health-${skill.id}`} className="text-[12px] font-semibold text-slate-800">已存储健康状态</h3>
          <HealthChip health={skill.health} />
        </div>
        <p className="mt-2 break-words text-[11px] leading-5 text-slate-600">
          {skill.healthDetail ?? '上次记录未发现需要处理的问题。'}
        </p>
        <p className="mt-1 break-words text-[10px] leading-4 text-slate-400">此处仅展示状态记录，不会运行验证。</p>
      </section>

      <section className="mt-5 min-w-0" aria-labelledby={`skill-tags-${skill.id}`}>
        <div className="flex items-center gap-2">
          <Tags size={14} className="text-slate-400" aria-hidden="true" />
          <h3 id={`skill-tags-${skill.id}`} className="text-[12px] font-semibold text-slate-800">标签</h3>
        </div>
        <div className="mt-2 flex min-w-0 flex-wrap gap-1.5">
          {skill.tags.map((tag) => (
            <span key={tag} className="max-w-full break-words rounded-full border border-slate-200 bg-white px-2 py-1 text-[10px] text-slate-600">
              {tag}
            </span>
          ))}
        </div>
      </section>

      {surfaces.stageBinding ? (
        <StageBindingSection
          skill={skill}
          stageBinding={stageBinding}
        />
      ) : null}

      {surfaces.preview ? (
        <section className="mt-5 min-w-0 border-t border-slate-200 pt-5" aria-labelledby={`skill-preview-${skill.id}`}>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <BookOpenText size={15} className="text-sky-600" aria-hidden="true" />
              <h3 id={`skill-preview-${skill.id}`} className="text-[12px] font-semibold text-slate-800">只读预览</h3>
              <StatusChip tone="slate">源文本</StatusChip>
            </div>
            {state.preview.loading ? (
              <span className="inline-flex items-center gap-1.5 text-[10px] text-slate-500" role="status">
                <LoaderCircle size={13} className="animate-spin" />
                读取中
              </span>
            ) : null}
          </div>

          {state.preview.error ? (
            <div className="mt-3 flex min-w-0 flex-wrap items-center gap-3 rounded-[8px] border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800" role="alert">
              <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 break-words">
                {state.preview.showingRetainedData ? '预览刷新失败，正在显示上次内容。' : '无法读取预览。'}
                {state.preview.error}
              </span>
              <button
                type="button"
                className="h-7 shrink-0 rounded-[6px] border border-amber-200 bg-white px-2.5 font-medium hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                onClick={() => void state.retryPreview()}
              >
                重试
              </button>
            </div>
          ) : null}

          {!state.preview.data && state.preview.loading ? (
            <div className="mt-3 flex min-h-36 items-center justify-center rounded-[8px] border border-slate-200 bg-white text-[11px] text-slate-500">
              <LoaderCircle size={18} className="mr-2 animate-spin text-sky-600" aria-hidden="true" />
              正在读取预览
            </div>
          ) : state.preview.data?.markdown === null ? (
            <div className="mt-3 flex min-h-32 items-center justify-center rounded-[8px] border border-dashed border-slate-300 bg-white px-5 text-center">
              <div className="min-w-0">
                <PackageOpen size={24} className="mx-auto text-slate-300" aria-hidden="true" />
                <p className="mt-2 text-[11px] font-medium text-slate-600">此 Skill 没有可预览的 Markdown 内容</p>
              </div>
            </div>
          ) : state.preview.data?.markdown ? (
            <pre className="mt-3 max-h-[420px] min-w-0 overflow-auto whitespace-pre-wrap break-words rounded-[8px] border border-slate-200 bg-slate-950 p-4 font-mono text-[11px] leading-5 text-slate-100" data-testid="skill-preview-source">
              {state.preview.data.markdown}
            </pre>
          ) : state.preview.error ? null : (
            <div className="mt-3 min-h-24 rounded-[8px] border border-slate-200 bg-white" />
          )}
        </section>
      ) : null}
    </div>
  );
}

function SkillAuthoringForm({
  draft,
  busy,
  error,
  retryAvailable,
  onChange,
  onSubmit,
  onCancel,
  onRetry,
  onKeyDown,
}: {
  draft: SkillAuthoringFormDraft;
  busy: boolean;
  error: string | null;
  retryAvailable: boolean;
  onChange: (draft: SkillAuthoringFormDraft) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
  onRetry: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLFormElement>) => void;
}) {
  return (
    <form
      className="shrink-0 border-b border-slate-200 bg-sky-50/60 px-5 py-4"
      aria-label="创建 Skill 表单"
      onSubmit={onSubmit}
      onKeyDown={onKeyDown}
    >
      <div className="mx-auto max-w-[1120px]">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[13px] font-semibold text-slate-900">创建本地 Skill</h2>
            <p className="mt-1 break-words text-[10px] text-slate-500">内容仅保存在当前 Mock 会话；不会写入目录、下载包或执行 Markdown。</p>
          </div>
          <button type="button" className="icon-button h-8 w-8" onClick={onCancel} disabled={busy} aria-label="取消创建 Skill" title="取消创建 Skill"><X size={14} /></button>
        </div>
        <div className="mt-3 grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-4">
          <AuthoringField label="Canonical ID">
            <input className="settings-input font-mono" value={draft.id} onChange={(event) => onChange({ ...draft, id: event.target.value })} disabled={busy} autoFocus />
          </AuthoringField>
          <AuthoringField label="名称">
            <input className="settings-input" value={draft.name} onChange={(event) => onChange({ ...draft, name: event.target.value })} disabled={busy} />
          </AuthoringField>
          <AuthoringField label="版本">
            <input className="settings-input font-mono" value={draft.version} onChange={(event) => onChange({ ...draft, version: event.target.value })} disabled={busy} />
          </AuthoringField>
          <AuthoringField label="标签（逗号分隔）">
            <input className="settings-input" value={draft.tagsText} onChange={(event) => onChange({ ...draft, tagsText: event.target.value })} disabled={busy} />
          </AuthoringField>
          <AuthoringField label="描述" className="md:col-span-2 xl:col-span-4">
            <textarea className="settings-input min-h-[68px] resize-y" value={draft.description} onChange={(event) => onChange({ ...draft, description: event.target.value })} disabled={busy} />
          </AuthoringField>
          <AuthoringField label="SKILL.md Markdown" className="md:col-span-2 xl:col-span-4">
            <textarea className="settings-input min-h-[132px] resize-y font-mono text-[11px] leading-5" value={draft.markdown} onChange={(event) => onChange({ ...draft, markdown: event.target.value })} disabled={busy} />
          </AuthoringField>
        </div>
        {error ? <p className="mt-3 break-words text-[11px] text-rose-700" role="alert">{error}</p> : null}
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          {retryAvailable ? <button type="button" className="settings-secondary-button" onClick={onRetry} disabled={busy}><RotateCcw size={13} />重试创建</button> : null}
          <button type="button" className="settings-secondary-button" onClick={onCancel} disabled={busy}>取消</button>
          <button type="submit" className="settings-primary-button" disabled={busy}>
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Plus size={14} />}
            {busy ? '创建中' : '创建 Skill'}
          </button>
        </div>
      </div>
    </form>
  );
}

function AuthoringField({
  label,
  className = '',
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return <label className={`min-w-0 text-[10px] font-semibold text-slate-600 ${className}`}><span className="mb-1.5 block">{label}</span>{children}</label>;
}

function ValidationReport({ report }: { report: SkillValidationReport }) {
  const tone = report.status === 'valid'
    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
    : report.status === 'warning'
      ? 'border-amber-200 bg-amber-50 text-amber-800'
      : 'border-rose-200 bg-rose-50 text-rose-800';
  return (
    <div className={`mt-3 min-w-0 rounded-[7px] border px-3 py-2.5 ${tone}`} data-testid="skill-validation-report">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-[10px]">
        <strong>主动验证：{validationStatusLabel(report.status)}</strong>
        <span>{formatTimestamp(report.checkedAt)} · revision {report.skillRevision}</span>
      </div>
      {report.diagnostics.length > 0 ? (
        <ul className="mt-2 space-y-1 text-[10px] leading-4">
          {report.diagnostics.map((diagnostic) => (
            <li key={`${diagnostic.code}:${diagnostic.message}`} className="break-words">{diagnostic.severity === 'error' ? '错误' : '警告'} · {diagnostic.message}</li>
          ))}
        </ul>
      ) : <p className="mt-2 text-[10px]">未发现诊断项。</p>}
    </div>
  );
}

function PackageArtifactCard({ artifact }: { artifact: SkillPackageArtifact }) {
  return (
    <div className="mt-3 min-w-0 rounded-[7px] border border-violet-200 bg-violet-50 px-3 py-2.5 text-[10px] text-violet-800" data-testid="skill-package-artifact">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <PackageOpen size={13} className="shrink-0" />
        <strong className="break-all">模拟 artifact · {artifact.name}</strong>
        <StatusChip tone="slate">仅当前会话</StatusChip>
      </div>
      <dl className="mt-2 grid min-w-0 gap-x-4 gap-y-1 sm:grid-cols-2">
        <Metadata label="Artifact ID" value={artifact.artifactId} mono />
        <Metadata label="格式" value={artifact.format} mono />
        <Metadata label="修订" value={`${artifact.skillRevision} / ${artifact.previewRevision}`} />
        <Metadata label="条目 / 字节" value={`${artifact.entryCount} / ${artifact.byteCount}`} />
        <Metadata label="Checksum" value={artifact.checksum} mono />
        <Metadata label="生成时间" value={formatTimestamp(artifact.createdAt)} />
      </dl>
      <p className="mt-2 break-words text-violet-700">未写入文件，也没有触发下载、网络或包执行。</p>
    </div>
  );
}

function StageBindingSection({
  skill,
  stageBinding,
}: {
  skill: SkillLibraryItem;
  stageBinding?: SkillLibraryStageBindingProps;
}) {
  if (!stageBinding) return null;
  const binding = stageBinding;
  const snapshot = binding.snapshot;
  const boundStages = snapshot?.stages.filter((stage) => stage.skillIds.includes(skill.id)) ?? [];
  const skillAvailable = snapshot?.availableSkills.some((candidate) => candidate.id === skill.id) ?? false;

  async function toggleBinding(stageId: string, bound: boolean) {
    if (!snapshot) return;
    const input = updateStageSkillBindingMutation(snapshot, stageId, skill.id, bound);
    if (input && !stageWorkflowMutationValidationError(input)) await binding.onMutate(input);
  }

  return (
    <section className="mt-5 min-w-0 border-t border-slate-200 pt-5" aria-labelledby={`skill-stage-bindings-${skill.id}`}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 id={`skill-stage-bindings-${skill.id}`} className="text-[12px] font-semibold text-slate-800">当前工作空间 Stage 绑定</h3>
          <p className="mt-1 break-words text-[10px] leading-4 text-slate-500">
            {boundStages.length === 0 ? '未绑定时，此 Skill 对所有 Stage 全局可见。' : `已绑定 ${boundStages.length} 个 Stage，仅在这些 Stage 的配置预览中可见。`}
          </p>
        </div>
        <button type="button" className="icon-button h-8 w-8" onClick={binding.onRefresh} disabled={binding.loading || binding.mutationPending} aria-label="刷新 Stage 绑定" title="刷新 Stage 绑定"><RefreshCw size={14} className={binding.loading ? 'animate-spin' : ''} /></button>
      </div>
      {binding.error ? <p className="mt-2 break-words text-[10px] text-rose-700" role="alert">{binding.error}</p> : null}
      {!snapshot ? (
        <div className="mt-3 rounded-[7px] border border-dashed border-slate-300 bg-white px-3 py-4 text-center text-[10px] text-slate-500">{binding.loading ? '正在读取 Stage 绑定' : '当前工作空间 Stage 绑定不可用'}</div>
      ) : snapshot.stages.length === 0 ? (
        <div className="mt-3 rounded-[7px] border border-dashed border-slate-300 bg-white px-3 py-4 text-center text-[10px] text-slate-500">当前工作空间没有 Stage。</div>
      ) : (
        <div className="mt-3 grid min-w-0 gap-2 sm:grid-cols-2">
          {snapshot.stages.map((stage) => {
            const bound = stage.skillIds.includes(skill.id);
            return (
              <label key={stage.id} className="flex min-w-0 items-start gap-2 rounded-[7px] border border-slate-200 bg-white px-3 py-2.5 text-[10px] text-slate-600">
                <input type="checkbox" checked={bound} onChange={(event) => void toggleBinding(stage.id, event.target.checked)} disabled={!skillAvailable || binding.loading || binding.mutationPending} />
                <span className="min-w-0"><strong className="block break-words text-[11px] text-slate-800">{stage.label}</strong><span className="mt-0.5 block break-all font-mono text-slate-400">{stage.id}</span></span>
              </label>
            );
          })}
        </div>
      )}
      {!skillAvailable && snapshot ? <p className="mt-2 break-words text-[10px] text-amber-700">Skill catalog 已变化，请刷新 Stage 绑定后再操作。</p> : null}
    </section>
  );
}

function validationStatusLabel(status: SkillValidationReport['status']): string {
  switch (status) {
    case 'valid': return '通过';
    case 'warning': return '需要关注';
    case 'invalid': return '无效';
  }
}

function targetActionLabel(action: SkillLibraryTargetOperationState['failedAction']): string {
  switch (action) {
    case 'enable': return '启用';
    case 'disable': return '停用';
    case 'validate': return '主动验证';
    case 'package': return '模拟打包';
    case 'delete': return '删除';
    case null: return '操作';
  }
}

function FilterSelect<T extends string>({
  ariaLabel,
  value,
  options,
  onChange,
}: {
  ariaLabel: string;
  value: T;
  options: readonly SkillLibraryFilterOption<T>[];
  onChange: (value: T) => void;
}) {
  return (
    <select
      aria-label={ariaLabel}
      value={value}
      onChange={(event) => onChange(resolveFilterValue(options, event.target.value, value))}
      className="h-9 min-w-0 rounded-[7px] border border-slate-200 bg-white px-2.5 text-[11px] text-slate-700 outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
    >
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  );
}

function resolveFilterValue<T extends string>(
  options: readonly SkillLibraryFilterOption<T>[],
  value: string,
  fallback: T,
): T {
  return options.find((option) => option.value === value)?.value ?? fallback;
}

function Metadata({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] text-slate-400">{label}</dt>
      <dd className={`mt-1 break-all text-slate-700 ${mono ? 'font-mono' : ''}`}>{value}</dd>
    </div>
  );
}

function HealthChip({ health }: { health: SkillLibraryHealth }) {
  return (
    <span className={`inline-flex max-w-full items-center rounded-full border px-2 py-0.5 text-[9px] font-medium ${healthChipClass(health)}`}>
      {skillLibraryHealthLabel(health)}
    </span>
  );
}

function StatusChip({ children, tone }: { children: React.ReactNode; tone: 'sky' | 'slate' }) {
  return (
    <span className={`inline-flex max-w-full items-center rounded-full border px-2 py-0.5 text-[9px] font-medium ${
      tone === 'sky'
        ? 'border-sky-200 bg-sky-50 text-sky-700'
        : 'border-slate-200 bg-white text-slate-500'
    }`}>
      {children}
    </span>
  );
}

function CenteredState({
  icon,
  title,
  description,
  actionLabel,
  onAction,
}: {
  icon: React.ReactNode;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center px-6 py-10 text-center" role="status">
      <div className="min-w-0 max-w-md">
        <div className="flex justify-center" aria-hidden="true">{icon}</div>
        <h2 className="mt-3 break-words text-[14px] font-semibold text-slate-800">{title}</h2>
        {description ? <p className="mt-2 break-words text-[11px] leading-5 text-slate-500">{description}</p> : null}
        {actionLabel && onAction ? (
          <button
            type="button"
            className="mt-4 inline-flex h-8 items-center rounded-[7px] border border-slate-200 bg-white px-3 text-[11px] font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            onClick={onAction}
          >
            {actionLabel}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function formatTimestamp(value: string): string {
  return new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(new Date(value));
}

function healthChipClass(health: SkillLibraryHealth): string {
  switch (health) {
    case 'ready': return 'border-emerald-200 bg-emerald-50 text-emerald-700';
    case 'needs-attention': return 'border-amber-200 bg-amber-50 text-amber-700';
    case 'invalid': return 'border-rose-200 bg-rose-50 text-rose-700';
  }
}

function healthTextClass(health: SkillLibraryHealth): string {
  switch (health) {
    case 'ready': return 'text-emerald-600';
    case 'needs-attention': return 'text-amber-600';
    case 'invalid': return 'text-rose-600';
  }
}
