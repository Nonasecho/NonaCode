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
  SkillLibraryEnablementFilter,
  SkillLibraryFilterOption,
  SkillLibraryHealthFilter,
  SkillLibraryHealth,
  SkillLibraryItem,
  SkillLibrarySource,
  SkillLibrarySourceFilter,
} from '../../domain/skillLibrary';
import {
  SKILL_LIBRARY_ENABLEMENT_FILTER_OPTIONS,
  SKILL_LIBRARY_HEALTH_FILTER_OPTIONS,
  SKILL_LIBRARY_QUERY_MAX_LENGTH,
  SKILL_LIBRARY_SOURCE_FILTER_OPTIONS,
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
  SkillPackageFormat,
  SkillValidationReport,
} from '../../domain/skillAuthoring';
import { formatI18nDateTime, useI18n, type Translate } from '../../i18n';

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
  const { t } = useI18n();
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
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-block-50"
      data-testid="skills-library-view"
    >
      <header className="shrink-0 border-b border-line-200 bg-surface px-5 py-4">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <BookOpenText size={19} className="shrink-0 text-sky-600" aria-hidden="true" />
              <h1 className="text-[18px] font-semibold text-ink-900">{t('skills.title')}</h1>
              <StatusChip tone="sky">{skillLibraryAdapterLabel(state.capabilities.adapter, t)}</StatusChip>
              <StatusChip tone="slate">{skillLibraryPersistenceLabel(state.capabilities.persistence, t)}</StatusChip>
            </div>
            <p className="mt-1.5 max-w-3xl break-words text-[11px] leading-5 text-ink-muted-500">
              {skillLibraryScopeDescription(state.capabilities.adapter, t)}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              className="inline-flex h-9 items-center gap-2 rounded-[7px] border border-line-200 bg-surface px-3 text-[12px] font-medium text-ink-700 shadow-sm hover:bg-surface-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
              onClick={() => void state.refresh()}
              disabled={state.loading}
            >
              {state.loading ? <LoaderCircle size={15} className="animate-spin" /> : <RefreshCw size={15} />}
              {t('skills.refresh')}
            </button>
            {surfaces.import ? (
              <button
                type="button"
                className="inline-flex h-9 items-center gap-2 rounded-[7px] bg-accent px-3 text-[12px] font-medium text-white shadow-sm hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
                onClick={() => void state.importFromDirectory()}
                disabled={state.snapshot === null || state.loading || membershipBusy}
              >
                {importBusy ? <LoaderCircle size={15} className="animate-spin" /> : <FolderInput size={15} />}
                {t(state.directorySelecting
                  ? 'skills.import.selecting'
                  : state.importPending
                    ? 'skills.import.pending'
                    : 'skills.import.action')}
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
                {t(authoringOpen ? 'skills.create.close' : 'skills.create.action')}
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

      <div className="shrink-0 border-b border-line-200 bg-surface px-5 py-3">
        <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(180px,1.4fr)_repeat(3,minmax(128px,0.7fr))_auto]">
          <label className="relative min-w-0">
            <span className="sr-only">{t('skills.search.label')}</span>
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={state.query}
              maxLength={SKILL_LIBRARY_QUERY_MAX_LENGTH}
              onChange={(event) => state.setQuery(event.target.value)}
              placeholder={t('skills.search.placeholder')}
              className="h-9 w-full min-w-0 rounded-[7px] border border-line-200 bg-surface-base pl-9 pr-3 text-[12px] text-ink-800 outline-none transition placeholder:text-ink-muted-400 focus:border-sky-300 focus:bg-surface focus:ring-2 focus:ring-sky-100"
            />
          </label>
          <FilterSelect
            ariaLabel={t('skills.filter.sourceAria')}
            value={state.sourceFilter}
            options={SKILL_LIBRARY_SOURCE_FILTER_OPTIONS}
            labelFor={(value) => skillLibrarySourceFilterLabel(value, t)}
            onChange={state.setSourceFilter}
          />
          <FilterSelect
            ariaLabel={t('skills.filter.enablementAria')}
            value={state.enablementFilter}
            options={SKILL_LIBRARY_ENABLEMENT_FILTER_OPTIONS}
            labelFor={(value) => skillLibraryEnablementFilterLabel(value, t)}
            onChange={state.setEnablementFilter}
          />
          <FilterSelect
            ariaLabel={t('skills.filter.healthAria')}
            value={state.healthFilter}
            options={SKILL_LIBRARY_HEALTH_FILTER_OPTIONS}
            labelFor={(value) => skillLibraryHealthFilterLabel(value, t)}
            onChange={state.setHealthFilter}
          />
          <button
            type="button"
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-[7px] border border-line-200 bg-surface px-3 text-[11px] font-medium text-ink-muted-600 hover:bg-surface-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
            onClick={state.clearFilters}
            disabled={!hasFilters}
          >
            <RotateCcw size={14} aria-hidden="true" />
            {t('skills.filter.clear')}
          </button>
        </div>
      </div>

      <FeedbackStrip state={state} />

      {!state.snapshot && state.loading ? (
        <CenteredState
          icon={<LoaderCircle size={26} className="animate-spin text-sky-600" />}
          title={t('skills.loading')}
        />
      ) : !state.snapshot ? (
        <CenteredState
          icon={<AlertTriangle size={28} className="text-rose-400" />}
          title={t('skills.load.unavailable')}
          description={state.loadError ?? t('skills.load.emptyData')}
          actionLabel={t('skills.retry')}
          onAction={() => void state.refresh()}
        />
      ) : state.snapshot.skills.length === 0 ? (
        <CenteredState
          icon={<PackageOpen size={30} className="text-ink-faint" />}
          title={t('skills.empty.title')}
          description={skillLibraryEmptyDescription(state.capabilities.adapter, t)}
          actionLabel={t(surfaces.authoring ? 'skills.create.action' : 'skills.refresh')}
          onAction={surfaces.authoring ? openAuthoring : () => void state.refresh()}
        />
      ) : (
        <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[minmax(260px,0.78fr)_minmax(0,1.42fr)] lg:divide-x lg:divide-divide-line">
          <section className="flex min-h-0 min-w-0 flex-col bg-surface" aria-label={t('skills.list.aria')}>
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line-100 px-4 py-2.5 text-[11px] text-ink-muted-500">
              <span>{t('skills.list.count', { visible: state.visibleSkills.length, total: state.snapshot.skills.length })}</span>
              <span className="break-words text-right">{t('skills.list.revision', { revision: state.snapshot.catalogRevision })}</span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden" data-testid="skills-list-scroll-pane">
              {state.visibleSkills.length === 0 ? (
                <div className="flex min-h-52 items-center justify-center px-6 py-8 text-center" role="status">
                  <div className="min-w-0 max-w-xs">
                    <Search size={26} className="mx-auto text-ink-faint" aria-hidden="true" />
                    <h2 className="mt-3 text-[13px] font-semibold text-ink-800">{t('skills.search.empty')}</h2>
                    <p className="mt-1.5 break-words text-[11px] leading-5 text-ink-muted-500">{t('skills.search.emptyDescription')}</p>
                    <div className="mt-3 flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-line-200 bg-surface px-3 text-[11px] font-medium text-ink-700 hover:bg-surface-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                        onClick={state.clearFilters}
                      >
                        <RotateCcw size={13} aria-hidden="true" />
                        {t('skills.filter.clear')}
                      </button>
                      {surfaces.authoring ? (
                        <button
                          type="button"
                          className="inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-sky-600 px-3 text-[11px] font-medium text-white hover:bg-sky-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                          onClick={openAuthoring}
                        >
                          <Plus size={13} aria-hidden="true" />
                          {t('skills.create.action')}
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

          <section className="min-h-0 min-w-0 overflow-y-auto overflow-x-hidden bg-surface-block-50" aria-label={t('skills.detail.aria')}>
            {state.selectedSkill ? (
              <SkillDetail
                skill={state.selectedSkill}
                operation={state.targetOperations[state.selectedSkill.id] ?? null}
                state={state}
                stageBinding={stageBinding}
              />
            ) : (
              <CenteredState
                icon={<BookOpenText size={28} className="text-ink-faint" />}
                title={t('skills.detail.select')}
              />
            )}
          </section>
        </div>
      )}

      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {(state.importPending ? t('skills.import.srPending') : null)
          ?? (state.directorySelecting ? t('skills.import.srSelecting') : null)
          ?? (state.loading ? t('skills.refreshing') : '')}
      </p>
    </div>
  );
}

function FeedbackStrip({ state }: SkillsLibraryViewProps) {
  const { t } = useI18n();
  if (state.loadError && state.snapshot) {
    return (
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-amber-200 bg-amber-50 px-5 py-2 text-[11px] text-amber-800" role="alert">
        <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 break-words">
          {t('skills.feedback.refreshRetained')} {state.loadError}
        </span>
        <button
          type="button"
          className="h-7 shrink-0 rounded-[6px] border border-amber-200 bg-surface px-2.5 font-medium hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
          onClick={() => void state.refresh()}
        >
          {t('skills.retry')}
        </button>
      </div>
    );
  }

  if (state.importError) {
    return (
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-rose-200 bg-rose-50 px-5 py-2 text-[11px] text-rose-700" role="alert">
        <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 break-words">{t('skills.feedback.importFailed')} {state.importError}</span>
        {state.importRetryAvailable ? (
          <button
            type="button"
            className="h-7 shrink-0 rounded-[6px] border border-rose-200 bg-surface px-2.5 font-medium hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:opacity-50"
            onClick={() => void state.retryImport()}
            disabled={state.importPending}
          >
            {t('skills.retry')}
          </button>
        ) : null}
        <button
          type="button"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
          onClick={state.clearImportError}
          aria-label={t('skills.feedback.closeImportError')}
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
        <span className="min-w-0 flex-1 break-words">{t('skills.feedback.createFailed')} {state.createError}</span>
        {state.createRetryAvailable ? (
          <button
            type="button"
            className="h-7 shrink-0 rounded-[6px] border border-rose-200 bg-surface px-2.5 font-medium hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:opacity-50"
            onClick={() => void state.retryCreate()}
            disabled={state.createPending}
          >
            {t('skills.retry')}
          </button>
        ) : null}
        <button
          type="button"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
          onClick={state.clearCreateError}
          aria-label={t('skills.feedback.closeCreateError')}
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
  const { t } = useI18n();
  return (
    <button
      type="button"
      className={`flex w-full min-w-0 items-start gap-3 border-b border-line-100 px-4 py-3 text-left transition focus-visible:relative focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400 ${
        selected ? 'bg-sky-50/80' : 'bg-surface hover:bg-surface-base'
      }`}
      onClick={onSelect}
      aria-current={selected ? 'true' : undefined}
      aria-label={t('skills.list.viewAria', { name: skill.name })}
    >
      <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] ${
        selected ? 'bg-sky-100 text-sky-700' : 'bg-surface-raised text-ink-muted-500'
      }`} aria-hidden="true">
        {pending ? <LoaderCircle size={15} className="animate-spin" /> : <BookOpenText size={15} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="min-w-0 break-words text-[12px] font-semibold leading-5 text-ink-900">{skill.name}</span>
          <HealthChip health={skill.health} />
        </span>
        <span className="mt-1 line-clamp-2 break-words text-[10px] leading-4 text-ink-muted-500">{skill.description}</span>
        <span className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-ink-muted-400">
          <span>{skillLibrarySourceLabel(skill.source, t)}</span>
          <span aria-hidden="true">·</span>
          <span>{skillLibraryEnablementLabel(skill, t)}</span>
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
  const { t, locale } = useI18n();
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
  const packagingPresentation = skillLibraryPackagingPresentation(state.capabilities.packaging, t);

  return (
    <div className="min-w-0 px-5 py-4">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="min-w-0 break-words text-[17px] font-semibold text-ink-900">{skill.name}</h2>
            <HealthChip health={skill.health} />
            <StatusChip tone="slate">{skillLibrarySourceLabel(skill.source, t)}</StatusChip>
          </div>
          <p className="mt-2 max-w-3xl break-words text-[12px] leading-5 text-ink-muted-600">{skill.description}</p>
          <p className="mt-2 break-all font-mono text-[10px] text-ink-muted-400">{skill.id}</p>
        </div>

        {skill.enablementPolicy === 'always-on' ? (
          <div className="inline-flex h-9 shrink-0 items-center gap-2 text-[11px] font-medium text-emerald-700">
            <ShieldCheck size={16} aria-hidden="true" />
            {t('skills.enablement.alwaysOn')}
          </div>
        ) : (
          <button
            type="button"
            className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-[7px] px-3 text-[12px] font-medium shadow-sm focus-visible:outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50 ${
              skill.enabled
                ? 'border border-line-200 bg-surface text-ink-700 hover:bg-surface-raised focus-visible:ring-ink-muted-400'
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
              ? t(operation?.pendingAction === 'enable' ? 'skills.enablement.enabling' : 'skills.enablement.disabling')
              : enablementBlocked ? t('skills.enablement.blocked')
              : t(skill.enabled ? 'skills.enablement.disable' : 'skills.enablement.enable')}
          </button>
        )}
      </div>

      {operation?.error ? (
        <div className="mt-4 flex min-w-0 flex-wrap items-center gap-3 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700" role="alert">
          <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">{t('skills.operation.failed', { action: targetActionLabel(operation.failedAction, t) })} {operation.error}</span>
          {operation.retryAvailable ? (
            <button
              type="button"
              className="h-7 shrink-0 rounded-[6px] border border-rose-200 bg-surface px-2.5 font-medium hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
              onClick={() => {
                if (operation.failedAction === 'enable' || operation.failedAction === 'disable') void state.retryEnablement(skill.id);
                else if (operation.failedAction === 'validate') void state.retryValidation(skill.id);
                else if (operation.failedAction === 'package') void state.retryPackage(skill.id);
                else if (operation.failedAction === 'delete') void state.retryDelete(skill.id);
              }}
            >
              {t('skills.retry')}
            </button>
          ) : null}
        </div>
      ) : null}

      <dl className="mt-5 grid min-w-0 grid-cols-2 gap-x-5 gap-y-3 border-y border-line-200 py-4 text-[11px] sm:grid-cols-4">
        <Metadata label={t('skills.metadata.version')} value={skill.version} mono />
        <Metadata label={t('skills.metadata.enablement')} value={skillLibraryEnablementLabel(skill, t)} />
        <Metadata label={t('skills.metadata.revision')} value={String(skill.revision)} />
        <Metadata label={t('skills.metadata.order')} value={String(skill.sortOrder)} />
        <Metadata label={t('skills.metadata.installedAt')} value={formatI18nDateTime(skill.installedAt, locale)} />
        <Metadata label={t('skills.metadata.updatedAt')} value={formatI18nDateTime(skill.updatedAt, locale)} />
        <Metadata label={t('skills.metadata.checkedAt')} value={formatI18nDateTime(skill.checkedAt, locale)} />
        <Metadata label={t('skills.metadata.source')} value={skillLibrarySourceLabel(skill.source, t)} />
      </dl>

      {authoringSectionVisible ? (
        <section className="mt-5 min-w-0 rounded-[8px] border border-line-200 bg-surface p-4" aria-labelledby={`skill-actions-${skill.id}`}>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 id={`skill-actions-${skill.id}`} className="text-[12px] font-semibold text-ink-800">{t('skills.authoring.actions')}</h3>
              <p className="mt-1 break-words text-[10px] leading-4 text-ink-muted-500">{packagingPresentation.description}</p>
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
                  {t(validationPending ? 'skills.validation.pending' : 'skills.validation.action')}
                </button>
              ) : null}
              {surfaces.packaging ? (
                <button
                  type="button"
                  className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-violet-200 bg-violet-50 px-2.5 text-[11px] font-medium text-violet-700 hover:bg-violet-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => void state.packageSkill(skill.id)}
                  disabled={operationPending || !packageReady}
                  title={packageReady ? packagingPresentation.actionTitle : t('skills.package.requirements')}
                >
                  {packagePending ? <LoaderCircle size={13} className="animate-spin" /> : <PackageOpen size={13} />}
                  {packagePending ? t('skills.package.pending') : packagingPresentation.actionLabel}
                </button>
              ) : null}
              {surfaces.authoring && skill.enablementPolicy !== 'always-on' ? (
                <button
                  type="button"
                  className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-rose-200 bg-surface px-2.5 text-[11px] font-medium text-rose-700 hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => void state.deleteSkill(skill.id)}
                  disabled={operationPending || deletePending}
                >
                  {deletePending ? <LoaderCircle size={13} className="animate-spin" /> : <Trash2 size={13} />}
                  {t(deletePending ? 'skills.delete.pending' : 'skills.delete.action')}
                </button>
              ) : null}
            </div>
          </div>
          {state.selectedValidationReport ? <ValidationReport report={state.selectedValidationReport} /> : (
            <p className="mt-3 text-[10px] text-ink-muted-400">{t('skills.validation.notRun')}</p>
          )}
          {state.selectedPackageArtifact ? <PackageArtifactCard artifact={state.selectedPackageArtifact} /> : null}
        </section>
      ) : null}

      <section className="mt-5 min-w-0" aria-labelledby={`skill-health-${skill.id}`}>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ShieldCheck size={15} className={healthTextClass(skill.health)} aria-hidden="true" />
          <h3 id={`skill-health-${skill.id}`} className="text-[12px] font-semibold text-ink-800">{t('skills.health.stored')}</h3>
          <HealthChip health={skill.health} />
        </div>
        <p className="mt-2 break-words text-[11px] leading-5 text-ink-muted-600">
          {skill.healthDetail ?? t('skills.health.noIssues')}
        </p>
        <p className="mt-1 break-words text-[10px] leading-4 text-ink-muted-400">{t('skills.health.note')}</p>
      </section>

      <section className="mt-5 min-w-0" aria-labelledby={`skill-tags-${skill.id}`}>
        <div className="flex items-center gap-2">
          <Tags size={14} className="text-ink-muted-400" aria-hidden="true" />
          <h3 id={`skill-tags-${skill.id}`} className="text-[12px] font-semibold text-ink-800">{t('skills.tags')}</h3>
        </div>
        <div className="mt-2 flex min-w-0 flex-wrap gap-1.5">
          {skill.tags.map((tag) => (
            <span key={tag} className="max-w-full break-words rounded-full border border-line-200 bg-surface px-2 py-1 text-[10px] text-ink-muted-600">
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
        <section className="mt-5 min-w-0 border-t border-line-200 pt-5" aria-labelledby={`skill-preview-${skill.id}`}>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <BookOpenText size={15} className="text-sky-600" aria-hidden="true" />
              <h3 id={`skill-preview-${skill.id}`} className="text-[12px] font-semibold text-ink-800">{t('skills.preview.title')}</h3>
              <StatusChip tone="slate">{t('skills.preview.source')}</StatusChip>
            </div>
            {state.preview.loading ? (
              <span className="inline-flex items-center gap-1.5 text-[10px] text-ink-muted-500" role="status">
                <LoaderCircle size={13} className="animate-spin" />
                {t('skills.preview.reading')}
              </span>
            ) : null}
          </div>

          {state.preview.error ? (
            <div className="mt-3 flex min-w-0 flex-wrap items-center gap-3 rounded-[8px] border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800" role="alert">
              <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 break-words">
                {t(state.preview.showingRetainedData ? 'skills.preview.retainedError' : 'skills.preview.error')} {state.preview.error}
              </span>
              <button
                type="button"
                className="h-7 shrink-0 rounded-[6px] border border-amber-200 bg-surface px-2.5 font-medium hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                onClick={() => void state.retryPreview()}
              >
                {t('skills.retry')}
              </button>
            </div>
          ) : null}

          {!state.preview.data && state.preview.loading ? (
            <div className="mt-3 flex min-h-36 items-center justify-center rounded-[8px] border border-line-200 bg-surface text-[11px] text-ink-muted-500">
              <LoaderCircle size={18} className="mr-2 animate-spin text-sky-600" aria-hidden="true" />
              {t('skills.preview.loading')}
            </div>
          ) : state.preview.data?.markdown === null ? (
            <div className="mt-3 flex min-h-32 items-center justify-center rounded-[8px] border border-dashed border-line-300 bg-surface px-5 text-center">
              <div className="min-w-0">
                <PackageOpen size={24} className="mx-auto text-ink-faint" aria-hidden="true" />
                <p className="mt-2 text-[11px] font-medium text-ink-muted-600">{t('skills.preview.empty')}</p>
              </div>
            </div>
          ) : state.preview.data?.markdown ? (
            <pre className="mt-3 max-h-[420px] min-w-0 overflow-auto whitespace-pre-wrap break-words rounded-[8px] border border-line-200 bg-accent-strong p-4 font-mono text-[11px] leading-5 text-ink-on-dark-100" data-testid="skill-preview-source">
              {state.preview.data.markdown}
            </pre>
          ) : state.preview.error ? null : (
            <div className="mt-3 min-h-24 rounded-[8px] border border-line-200 bg-surface" />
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
  const { t } = useI18n();
  return (
    <form
      className="shrink-0 border-b border-line-200 bg-sky-50/60 px-5 py-4"
      aria-label={t('skills.create.formAria')}
      onSubmit={onSubmit}
      onKeyDown={onKeyDown}
    >
      <div className="mx-auto max-w-[1120px]">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[13px] font-semibold text-ink-900">{t('skills.create.localTitle')}</h2>
            <p className="mt-1 break-words text-[10px] text-ink-muted-500">{t('skills.create.description')}</p>
          </div>
          <button type="button" className="icon-button h-8 w-8" onClick={onCancel} disabled={busy} aria-label={t('skills.create.cancelAria')} title={t('skills.create.cancelAria')}><X size={14} /></button>
        </div>
        <div className="mt-3 grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-4">
          <AuthoringField label={t('skills.fields.canonicalId')}>
            <input className="settings-input font-mono" value={draft.id} onChange={(event) => onChange({ ...draft, id: event.target.value })} disabled={busy} autoFocus />
          </AuthoringField>
          <AuthoringField label={t('skills.fields.name')}>
            <input className="settings-input" value={draft.name} onChange={(event) => onChange({ ...draft, name: event.target.value })} disabled={busy} />
          </AuthoringField>
          <AuthoringField label={t('skills.fields.version')}>
            <input className="settings-input font-mono" value={draft.version} onChange={(event) => onChange({ ...draft, version: event.target.value })} disabled={busy} />
          </AuthoringField>
          <AuthoringField label={t('skills.fields.tags')}>
            <input className="settings-input" value={draft.tagsText} onChange={(event) => onChange({ ...draft, tagsText: event.target.value })} disabled={busy} />
          </AuthoringField>
          <AuthoringField label={t('skills.fields.description')} className="md:col-span-2 xl:col-span-4">
            <textarea className="settings-input min-h-[68px] resize-y" value={draft.description} onChange={(event) => onChange({ ...draft, description: event.target.value })} disabled={busy} />
          </AuthoringField>
          <AuthoringField label={t('skills.fields.markdown')} className="md:col-span-2 xl:col-span-4">
            <textarea className="settings-input min-h-[132px] resize-y font-mono text-[11px] leading-5" value={draft.markdown} onChange={(event) => onChange({ ...draft, markdown: event.target.value })} disabled={busy} />
          </AuthoringField>
        </div>
        {error ? <p className="mt-3 break-words text-[11px] text-rose-700" role="alert">{error}</p> : null}
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          {retryAvailable ? <button type="button" className="settings-secondary-button" onClick={onRetry} disabled={busy}><RotateCcw size={13} />{t('skills.create.retry')}</button> : null}
          <button type="button" className="settings-secondary-button" onClick={onCancel} disabled={busy}>{t('skills.cancel')}</button>
          <button type="submit" className="settings-primary-button" disabled={busy}>
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Plus size={14} />}
            {t(busy ? 'skills.create.pending' : 'skills.create.action')}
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
  return <label className={`min-w-0 text-[10px] font-semibold text-ink-muted-600 ${className}`}><span className="mb-1.5 block">{label}</span>{children}</label>;
}

function ValidationReport({ report }: { report: SkillValidationReport }) {
  const { t, locale } = useI18n();
  const tone = report.status === 'valid'
    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
    : report.status === 'warning'
      ? 'border-amber-200 bg-amber-50 text-amber-800'
      : 'border-rose-200 bg-rose-50 text-rose-800';
  return (
    <div className={`mt-3 min-w-0 rounded-[7px] border px-3 py-2.5 ${tone}`} data-testid="skill-validation-report">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-[10px]">
        <strong>{t('skills.validation.result', { status: validationStatusLabel(report.status, t) })}</strong>
        <span>{formatI18nDateTime(report.checkedAt, locale)} · {t('skills.validation.revision', { revision: report.skillRevision })}</span>
      </div>
      {report.diagnostics.length > 0 ? (
        <ul className="mt-2 space-y-1 text-[10px] leading-4">
          {report.diagnostics.map((diagnostic) => (
            <li key={`${diagnostic.code}:${diagnostic.message}`} className="break-words">{t(diagnostic.severity === 'error' ? 'skills.validation.severity.error' : 'skills.validation.severity.warning')} · {validationDiagnosticLabel(diagnostic.code, t)}</li>
          ))}
        </ul>
      ) : <p className="mt-2 text-[10px]">{t('skills.validation.noDiagnostics')}</p>}
    </div>
  );
}

function PackageArtifactCard({ artifact }: { artifact: SkillPackageArtifact }) {
  const { t, locale } = useI18n();
  const presentation = skillPackageArtifactPresentation(artifact.format, t);
  return (
    <div className="mt-3 min-w-0 rounded-[7px] border border-violet-200 bg-violet-50 px-3 py-2.5 text-[10px] text-violet-800" data-testid="skill-package-artifact">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <PackageOpen size={13} className="shrink-0" />
        <strong className="break-all">{presentation.artifactLabel} · {artifact.name}</strong>
        <StatusChip tone="slate">{presentation.storageLabel}</StatusChip>
      </div>
      <dl className="mt-2 grid min-w-0 gap-x-4 gap-y-1 sm:grid-cols-2">
        <Metadata label={t('skills.package.artifactId')} value={artifact.artifactId} mono />
        <Metadata label={t('skills.package.format')} value={artifact.format} mono />
        <Metadata label={t('skills.package.revision')} value={`${artifact.skillRevision} / ${artifact.previewRevision}`} />
        <Metadata label={t('skills.package.entriesBytes')} value={`${artifact.entryCount} / ${artifact.byteCount}`} />
        <Metadata label={t('skills.package.checksum')} value={artifact.checksum} mono />
        <Metadata label={t('skills.package.createdAt')} value={formatI18nDateTime(artifact.createdAt, locale)} />
      </dl>
      <p className="mt-2 break-words text-violet-700">{presentation.detail}</p>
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
  const { t } = useI18n();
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
    <section className="mt-5 min-w-0 border-t border-line-200 pt-5" aria-labelledby={`skill-stage-bindings-${skill.id}`}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 id={`skill-stage-bindings-${skill.id}`} className="text-[12px] font-semibold text-ink-800">{t('skills.stageBinding.title')}</h3>
          <p className="mt-1 break-words text-[10px] leading-4 text-ink-muted-500">
            {t(boundStages.length === 0 ? 'skills.stageBinding.global' : 'skills.stageBinding.bound', { count: boundStages.length })}
          </p>
        </div>
        <button type="button" className="icon-button h-8 w-8" onClick={binding.onRefresh} disabled={binding.loading || binding.mutationPending} aria-label={t('skills.stageBinding.refresh')} title={t('skills.stageBinding.refresh')}><RefreshCw size={14} className={binding.loading ? 'animate-spin' : ''} /></button>
      </div>
      {binding.error ? <p className="mt-2 break-words text-[10px] text-rose-700" role="alert">{binding.error}</p> : null}
      {!snapshot ? (
        <div className="mt-3 rounded-[7px] border border-dashed border-line-300 bg-surface px-3 py-4 text-center text-[10px] text-ink-muted-500">{t(binding.loading ? 'skills.stageBinding.loading' : 'skills.stageBinding.unavailable')}</div>
      ) : snapshot.stages.length === 0 ? (
        <div className="mt-3 rounded-[7px] border border-dashed border-line-300 bg-surface px-3 py-4 text-center text-[10px] text-ink-muted-500">{t('skills.stageBinding.empty')}</div>
      ) : (
        <div className="mt-3 grid min-w-0 gap-2 sm:grid-cols-2">
          {snapshot.stages.map((stage) => {
            const bound = stage.skillIds.includes(skill.id);
            return (
              <label key={stage.id} className="flex min-w-0 items-start gap-2 rounded-[7px] border border-line-200 bg-surface px-3 py-2.5 text-[10px] text-ink-muted-600">
                <input type="checkbox" checked={bound} onChange={(event) => void toggleBinding(stage.id, event.target.checked)} disabled={!skillAvailable || binding.loading || binding.mutationPending} />
                <span className="min-w-0"><strong className="block break-words text-[11px] text-ink-800">{stage.label}</strong><span className="mt-0.5 block break-all font-mono text-ink-muted-400">{stage.id}</span></span>
              </label>
            );
          })}
        </div>
      )}
      {!skillAvailable && snapshot ? <p className="mt-2 break-words text-[10px] text-amber-700">{t('skills.stageBinding.stale')}</p> : null}
    </section>
  );
}

function validationStatusLabel(status: SkillValidationReport['status'], t: Translate): string {
  switch (status) {
    case 'valid': return t('skills.validation.status.valid');
    case 'warning': return t('skills.validation.status.warning');
    case 'invalid': return t('skills.validation.status.invalid');
  }
}

function targetActionLabel(action: SkillLibraryTargetOperationState['failedAction'], t: Translate): string {
  switch (action) {
    case 'enable': return t('skills.enablement.enable');
    case 'disable': return t('skills.enablement.disable');
    case 'validate': return t('skills.validation.action');
    case 'package': return t('skills.package.action');
    case 'delete': return t('skills.delete.label');
    case null: return t('skills.operation.label');
  }
}

function FilterSelect<T extends string>({
  ariaLabel,
  value,
  options,
  labelFor,
  onChange,
}: {
  ariaLabel: string;
  value: T;
  options: readonly SkillLibraryFilterOption<T>[];
  labelFor: (value: T) => string;
  onChange: (value: T) => void;
}) {
  return (
    <select
      aria-label={ariaLabel}
      value={value}
      onChange={(event) => onChange(resolveFilterValue(options, event.target.value, value))}
      className="h-9 min-w-0 rounded-[7px] border border-line-200 bg-surface px-2.5 text-[11px] text-ink-700 outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
    >
      {options.map((option) => <option key={option.value} value={option.value}>{labelFor(option.value)}</option>)}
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
      <dt className="text-[10px] text-ink-muted-400">{label}</dt>
      <dd className={`mt-1 break-all text-ink-700 ${mono ? 'font-mono' : ''}`}>{value}</dd>
    </div>
  );
}

function HealthChip({ health }: { health: SkillLibraryHealth }) {
  const { t } = useI18n();
  return (
    <span className={`inline-flex max-w-full items-center rounded-full border px-2 py-0.5 text-[9px] font-medium ${healthChipClass(health)}`}>
      {skillLibraryHealthLabel(health, t)}
    </span>
  );
}

function StatusChip({ children, tone }: { children: React.ReactNode; tone: 'sky' | 'slate' }) {
  return (
    <span className={`inline-flex max-w-full items-center rounded-full border px-2 py-0.5 text-[9px] font-medium ${
      tone === 'sky'
        ? 'border-sky-200 bg-sky-50 text-sky-700'
        : 'border-line-200 bg-surface text-ink-muted-500'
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
        <h2 className="mt-3 break-words text-[14px] font-semibold text-ink-800">{title}</h2>
        {description ? <p className="mt-2 break-words text-[11px] leading-5 text-ink-muted-500">{description}</p> : null}
        {actionLabel && onAction ? (
          <button
            type="button"
            className="mt-4 inline-flex h-8 items-center rounded-[7px] border border-line-200 bg-surface px-3 text-[11px] font-medium text-ink-700 hover:bg-surface-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            onClick={onAction}
          >
            {actionLabel}
          </button>
        ) : null}
      </div>
    </div>
  );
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

function skillLibraryAdapterLabel(adapter: 'mock-scenario' | 'tauri', t: Translate): string {
  return t(adapter === 'tauri' ? 'skills.capabilities.localBackend' : 'skills.capabilities.mock');
}

function skillLibraryPersistenceLabel(persistence: 'session-only' | 'config', t: Translate): string {
  return t(persistence === 'config' ? 'skills.capabilities.persisted' : 'skills.capabilities.sessionOnly');
}

function skillLibraryScopeDescription(adapter: 'mock-scenario' | 'tauri', t: Translate): string {
  return t(adapter === 'tauri' ? 'skills.capabilities.description.persisted' : 'skills.capabilities.description.mock');
}

function skillLibraryEmptyDescription(adapter: 'mock-scenario' | 'tauri', t: Translate): string {
  return t(adapter === 'tauri' ? 'skills.empty.description.persisted' : 'skills.empty.description.mock');
}

function skillLibrarySourceLabel(source: SkillLibrarySource, t: Translate): string {
  return t(`skills.source.${source}`);
}

function skillLibraryEnablementLabel(skill: SkillLibraryItem, t: Translate): string {
  if (skill.enablementPolicy === 'always-on') return t('skills.enablement.alwaysOn');
  return t(skill.enabled ? 'skills.enablement.enabled' : 'skills.enablement.disabled');
}

function skillLibraryHealthLabel(health: SkillLibraryHealth, t: Translate): string {
  return t(`skills.health.${health}`);
}

function skillLibrarySourceFilterLabel(value: SkillLibrarySourceFilter, t: Translate): string {
  return value === 'all' ? t('skills.filter.source.all') : skillLibrarySourceLabel(value, t);
}

function skillLibraryEnablementFilterLabel(value: SkillLibraryEnablementFilter, t: Translate): string {
  return t(`skills.filter.enablement.${value}`);
}

function skillLibraryHealthFilterLabel(value: SkillLibraryHealthFilter, t: Translate): string {
  return value === 'all' ? t('skills.filter.health.all') : skillLibraryHealthLabel(value, t);
}

function skillLibraryPackagingPresentation(
  packaging: 'simulated-artifact' | 'filesystem-artifact',
  t: Translate,
) {
  const persisted = packaging === 'filesystem-artifact';
  return {
    description: t(persisted ? 'skills.package.description.persisted' : 'skills.package.description.mock'),
    actionLabel: t(persisted ? 'skills.package.action.persisted' : 'skills.package.action.mock'),
    actionTitle: t(persisted ? 'skills.package.title.persisted' : 'skills.package.title.mock'),
  };
}

function skillPackageArtifactPresentation(format: SkillPackageFormat, t: Translate) {
  const persisted = format === 'local-skill-directory';
  return {
    artifactLabel: t(persisted ? 'skills.package.artifact.persisted' : 'skills.package.artifact.mock'),
    storageLabel: t(persisted ? 'skills.capabilities.persisted' : 'skills.capabilities.sessionOnly'),
    detail: t(persisted ? 'skills.package.artifactDetail.persisted' : 'skills.package.artifactDetail.mock'),
  };
}

function validationDiagnosticLabel(
  code: SkillValidationReport['diagnostics'][number]['code'],
  t: Translate,
): string {
  return t(`skills.validation.diagnostic.${code}`);
}
