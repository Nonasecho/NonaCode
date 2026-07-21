import {
  AlertTriangle,
  BookOpenText,
  CheckCircle2,
  FolderInput,
  LoaderCircle,
  PackageOpen,
  Power,
  PowerOff,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Tags,
  X,
} from 'lucide-react';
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
  skillLibraryEnablementLabel,
  skillLibraryHealthLabel,
  skillLibrarySourceLabel,
} from '../../domain/skillLibrary';
import type {
  SkillLibraryState,
  SkillLibraryTargetOperationState,
} from './useSkillLibraryState';

export interface SkillsLibraryViewProps {
  state: SkillLibraryState;
}

export function SkillsLibraryView({ state }: SkillsLibraryViewProps) {
  const hasFilters = state.query.length > 0
    || state.sourceFilter !== 'all'
    || state.enablementFilter !== 'all'
    || state.healthFilter !== 'all';
  const importBusy = state.directorySelecting || state.importPending;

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
              <StatusChip tone="sky">Mock</StatusChip>
              <StatusChip tone="slate">会话内</StatusChip>
            </div>
            <p className="mt-1.5 max-w-3xl break-words text-[11px] leading-5 text-slate-500">
              应用级 Skill 库。文件系统、网络与包执行均未启用；健康状态来自已存储记录。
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
            <button
              type="button"
              className="inline-flex h-9 items-center gap-2 rounded-[7px] bg-slate-900 px-3 text-[12px] font-medium text-white shadow-sm hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
              onClick={() => void state.importFromDirectory()}
              disabled={state.snapshot === null || state.loading || importBusy}
            >
              {importBusy ? <LoaderCircle size={15} className="animate-spin" /> : <FolderInput size={15} />}
              {state.directorySelecting ? '选择目录中' : state.importPending ? '导入中' : '从目录导入'}
            </button>
          </div>
        </div>
      </header>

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
          description="当前 Mock 场景没有已登记的 Skill。"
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
                    <button
                      type="button"
                      className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-slate-200 bg-white px-3 text-[11px] font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                      onClick={state.clearFilters}
                    >
                      <RotateCcw size={13} aria-hidden="true" />
                      清除筛选
                    </button>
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
}: {
  skill: SkillLibraryItem;
  operation: SkillLibraryTargetOperationState | null;
  state: SkillLibraryState;
}) {
  const action: SkillLibraryEnablementAction = skill.enabled ? 'disable' : 'enable';
  const enablementBlocked = skill.enablementPolicy === 'always-on'
    || (!skill.enabled && skill.health === 'invalid');
  const operationPending = operation?.pendingAction !== null && operation?.pendingAction !== undefined;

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
            {operationPending ? (
              <LoaderCircle size={15} className="animate-spin" />
            ) : skill.enabled ? (
              <PowerOff size={15} />
            ) : (
              <Power size={15} />
            )}
            {operationPending
              ? operation?.pendingAction === 'enable' ? '启用中' : '停用中'
              : enablementBlocked ? '不可启用'
              : skill.enabled ? '停用' : '启用'}
          </button>
        )}
      </div>

      {operation?.error ? (
        <div className="mt-4 flex min-w-0 flex-wrap items-center gap-3 rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700" role="alert">
          <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">启用状态未更新。{operation.error}</span>
          {operation.retryAvailable ? (
            <button
              type="button"
              className="h-7 shrink-0 rounded-[6px] border border-rose-200 bg-white px-2.5 font-medium hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
              onClick={() => void state.retryEnablement(skill.id)}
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
    </div>
  );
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
