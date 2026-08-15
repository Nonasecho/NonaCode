import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Binary,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleDot,
  FileDiff,
  GitBranch,
  GitCommitHorizontal,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  FolderOpen,
  Trash2,
} from 'lucide-react';
import type { Workspace } from '../../domain/workspace';
import {
  gitChangeAreaPresentation,
  gitChangeDisplayPath,
  gitChangePresentation,
  gitRepositoryStatePresentation,
  gitReviewTargetPresentation,
  gitWorkingTreeAreas,
  type GitChange,
  type GitChangeArea,
  type GitCommit,
  type GitFileDiff,
  type GitHistorySnapshot,
  type GitReviewCapabilities,
  type GitReviewState,
  type GitReviewTargetKind,
  type ScmCapabilities,
  type ScmWorkspaceSnapshot,
} from '../../domain/workspaceGit';

type GitNavigationTab = 'changes' | 'history';

export interface WorkspaceGitTarget {
  kind: GitReviewTargetKind;
  id: string;
}

export interface WorkspaceGitCapabilities {
  scm: ScmCapabilities;
  review: GitReviewCapabilities;
}

export function WorkspaceGitView({
  workspace,
  capabilities,
  repository,
  history,
  target,
  selectedChangeId,
  diff,
  review,
  repositoryLoading,
  historyLoading,
  diffLoading,
  reviewLoading,
  viewedMutationPending,
  repositoryError,
  historyError,
  diffError,
  reviewError,
  onRefresh,
  onRetryRepository,
  onRetryHistory,
  onRetryDiff,
  onSelectBranch,
  onSelectWorkingTree,
  onSelectCommit,
  onSelectChange,
  onToggleViewed,
  onDiscardChange,
  discardPending,
  onShowInFiles,
}: {
  workspace: Workspace | null;
  capabilities: WorkspaceGitCapabilities;
  repository: ScmWorkspaceSnapshot | null;
  history: GitHistorySnapshot | null;
  target: WorkspaceGitTarget | null;
  selectedChangeId: string | null;
  diff: GitFileDiff | null;
  review: GitReviewState | null;
  repositoryLoading: boolean;
  historyLoading: boolean;
  diffLoading: boolean;
  reviewLoading: boolean;
  viewedMutationPending: boolean;
  repositoryError: string | null;
  historyError: string | null;
  diffError: string | null;
  reviewError: string | null;
  onRefresh: () => void;
  onRetryRepository: () => void;
  onRetryHistory: () => void;
  onRetryDiff: () => void;
  onSelectBranch: (branchName: string) => void;
  onSelectWorkingTree: () => void;
  onSelectCommit: (commitHash: string) => void;
  onSelectChange: (changeId: string) => void;
  onToggleViewed: () => void;
  onDiscardChange: () => void;
  discardPending: boolean;
  onShowInFiles: (path: string) => void;
}) {
  const [tab, setTab] = useState<GitNavigationTab>('changes');
  const [navigationHint, setNavigationHint] = useState<'prev' | 'next' | null>(null);
  const [hunkIndex, setHunkIndex] = useState(0);
  // Commit whose inline file list the user has manually collapsed. Collapsing
  // is purely presentational (it hides the long file list without changing the
  // diff target), so there is no collapse→expand flicker from a target switch.
  const [collapsedCommitHash, setCollapsedCommitHash] = useState<string | null>(null);
  const jumpToLastHunk = useRef(false);
  const selectedCommit = useMemo(
    () => target?.kind === 'commit'
      ? history?.commits.find((commit) => commit.hash === target.id) ?? null
      : null,
    [history, target],
  );
  const targetChanges = target?.kind === 'commit'
    ? selectedCommit?.changes ?? []
    : repository?.changes ?? [];
  const selectedChange = targetChanges.find((change) => change.id === selectedChangeId) ?? null;
  const hunkCount = diff?.hunks.length ?? 0;
  // Arrows are available while there is more than one hunk to hop within the
  // current file, or another file to switch to.
  const navigationAvailable = selectedChange !== null
    && (hunkCount > 1 || targetChanges.length > 1);
  // Discarding a working-tree change restores it to HEAD; only offered for
  // writable backends and non-conflicted working-tree entries.
  const canDiscard = target?.kind === 'working-tree'
    && selectedChange !== null
    && selectedChange.status !== 'conflicted'
    && capabilities.scm.access === 'read-write';

  useEffect(() => {
    setTab('changes');
  }, [workspace?.path]);

  useEffect(() => {
    if (tab !== 'history' || target?.kind === 'commit' || !history?.commits[0]) return;
    onSelectCommit(history.commits[0].hash);
  }, [history, onSelectCommit, tab, target?.kind]);

  // Selecting a new change (or target) resets the hint and the in-file hunk
  // cursor. A "previous" navigation requests the previous file's LAST hunk, so
  // the cursor resolves against the freshly loaded diff instead of zero.
  useEffect(() => {
    setNavigationHint(null);
    if (jumpToLastHunk.current) {
      jumpToLastHunk.current = false;
      setHunkIndex(Math.max(0, hunkCount - 1));
    } else {
      setHunkIndex(0);
    }
    // hunkCount is intentionally omitted: the cursor resets on selection
    // change, and the resolver above reads the hunkCount current at that time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedChangeId, target?.kind, target?.id]);

  // The hint is transient: it clears on its own if the user stops clicking.
  useEffect(() => {
    if (navigationHint === null) return;
    const timer = window.setTimeout(() => { setNavigationHint(null); }, 3000);
    return () => { window.clearTimeout(timer); };
  }, [navigationHint]);

  // Follow the selection like IDEA's diff navigation: the change list scrolls
  // the active entry into view instead of letting it sit off-screen.
  useEffect(() => {
    if (selectedChangeId === null) return;
    const element = document.getElementById(`git-change-${selectedChangeId}`);
    if (element && typeof element.scrollIntoView === 'function') {
      element.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedChangeId]);

  // Once the in-file cursor moves, scroll the active hunk into view.
  useEffect(() => {
    if (hunkCount === 0) return;
    const element = document.getElementById(`git-hunk-${hunkIndex}`);
    if (element && typeof element.scrollIntoView === 'function') {
      element.scrollIntoView({ block: 'nearest' });
    }
  }, [hunkIndex, hunkCount]);

  // IDEA-style diff navigation: the arrows hop between hunks WITHIN the
  // current file. At the file's first/last hunk the first click on the
  // corresponding arrow only hints ("already the first/last change of this
  // file"); a second click moves to the neighbouring file (its first hunk for
  // "next", its last hunk for "prev", wrapping around the change list).
  const selectAdjacentChange = (direction: 'prev' | 'next') => {
    if (targetChanges.length === 0) return;
    const lastFileIndex = targetChanges.length - 1;
    const currentFileIndex = selectedChangeId === null
      ? -1
      : targetChanges.findIndex((change) => change.id === selectedChangeId);

    let nextHunk: number | null = null;
    let nextFile: number | null = null;
    let toLastHunk = false;

    if (direction === 'next') {
      if (hunkIndex < hunkCount - 1) {
        nextHunk = hunkIndex + 1;
      } else if (navigationHint === 'next') {
        nextFile = currentFileIndex < lastFileIndex ? currentFileIndex + 1 : 0;
        toLastHunk = false;
      } else {
        setNavigationHint('next');
      }
    } else if (hunkIndex > 0) {
      nextHunk = hunkIndex - 1;
    } else if (navigationHint === 'prev') {
      nextFile = currentFileIndex > 0 ? currentFileIndex - 1 : lastFileIndex;
      toLastHunk = true;
    } else {
      setNavigationHint('prev');
    }

    if (nextHunk !== null) {
      setNavigationHint(null);
      setHunkIndex(nextHunk);
      return;
    }
    if (nextFile !== null) {
      setNavigationHint(null);
      const nextChange = targetChanges[nextFile];
      if (!nextChange) return;
      jumpToLastHunk.current = toLastHunk;
      setHunkIndex(0);
      onSelectChange(nextChange.id);
    }
  };

  if (!workspace) {
    return <GitUnavailable title="未选择工作空间" description="选择一个可用工作空间后即可查看 Mock Git 状态。" />;
  }
  if (workspace.status !== 'available') {
    return <GitUnavailable title="工作空间不可用" description={`无法检查缺失目录：${workspace.path}`} />;
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden px-6 pb-6">
      <GitHeader
        workspace={workspace}
        capabilities={capabilities}
        repository={repository}
        loading={repositoryLoading}
        onRefresh={onRefresh}
        onSelectBranch={onSelectBranch}
      />

      {repositoryError ? (
        <GitInlineError message={repositoryError} retryLabel="重试仓库状态" onRetry={onRetryRepository} />
      ) : null}

      {repositoryLoading && !repository ? (
        <GitCenteredState
          icon={Loader2}
          iconClassName="animate-spin text-sky-600"
          title="正在加载 Mock Git 状态"
          description="正在比较分支基线、index 与共享的已保存工作树。"
        />
      ) : !repository ? (
        <GitCenteredState
          icon={FileDiff}
          title="仓库状态尚未加载"
          description="刷新后可查看分支、工作树状态、提交历史和统一差异。"
        />
      ) : repository.repositoryState === 'no-repository' ? (
        <GitRepositoryEmpty repository={repository} />
      ) : (
        <div className="grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(250px,0.82fr)_minmax(0,1.18fr)] gap-4 overflow-hidden">
          <section className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[10px] border border-slate-200 bg-slate-50/60">
            <div
              className="grid h-11 shrink-0 grid-cols-2 border-b border-slate-200 p-1"
              role="tablist"
              aria-label="Git 审查导航"
            >
              <GitTabButton
                id="git-changes-tab"
                panelId="git-changes-panel"
                alternateTabId="git-history-tab"
                label="变更"
                count={repository.counts.total}
                active={tab === 'changes'}
                onClick={() => {
                  setTab('changes');
                  onSelectWorkingTree();
                }}
              />
              <GitTabButton
                id="git-history-tab"
                panelId="git-history-panel"
                alternateTabId="git-changes-tab"
                label="历史"
                count={history?.commits.length ?? 0}
                active={tab === 'history'}
                onClick={() => setTab('history')}
              />
            </div>

            <div
              id={tab === 'changes' ? 'git-changes-panel' : 'git-history-panel'}
              role="tabpanel"
              aria-labelledby={tab === 'changes' ? 'git-changes-tab' : 'git-history-tab'}
              className="min-h-0 min-w-0 flex-1 overflow-auto"
              data-testid="git-navigation-scroll-pane"
            >
              {tab === 'changes' ? (
                repository.changes.length > 0 ? (
                  <GitChangeGroups
                    changes={repository.changes}
                    targetKind="working-tree"
                    selectedChangeId={selectedChangeId}
                    viewedChangeIds={review?.targetKind === 'working-tree' ? review.viewedChangeIds : []}
                    onSelect={onSelectChange}
                  />
                ) : (
                  <GitListEmpty
                    icon={CheckCheck}
                    title="工作树干净"
                    description="此检查分支没有待审查变更。"
                  />
                )
              ) : (
                <GitHistoryNavigation
                  history={history}
                  loading={historyLoading}
                  error={historyError}
                  selectedCommit={selectedCommit}
                  selectedChangeId={selectedChangeId}
                  collapsedCommitHash={collapsedCommitHash}
                  viewedChangeIds={review?.targetKind === 'commit' ? review.viewedChangeIds : []}
                  onRetry={onRetryHistory}
                  onSelectCommit={onSelectCommit}
                  onSetCollapsedCommit={setCollapsedCommitHash}
                  onSelectChange={onSelectChange}
                />
              )}
            </div>
          </section>

          <GitDiffPane
            target={target}
            commit={selectedCommit}
            selectedChange={selectedChange}
            diff={diff}
            review={review}
            diffLoading={diffLoading}
            reviewLoading={reviewLoading}
            viewedMutationPending={viewedMutationPending}
            diffError={diffError}
            reviewError={reviewError}
            navigationAvailable={navigationAvailable}
            navigationHint={navigationHint}
            activeHunkIndex={hunkIndex}
            canDiscard={canDiscard}
            discardPending={discardPending}
            onRetryDiff={onRetryDiff}
            onToggleViewed={onToggleViewed}
            onDiscardChange={onDiscardChange}
            onShowInFiles={(path) => onShowInFiles(path)}
            onPreviousChange={() => { selectAdjacentChange('prev'); }}
            onNextChange={() => { selectAdjacentChange('next'); }}
          />
        </div>
      )}
    </div>
  );
}

function GitHeader({
  workspace,
  capabilities,
  repository,
  loading,
  onRefresh,
  onSelectBranch,
}: {
  workspace: Workspace;
  capabilities: WorkspaceGitCapabilities;
  repository: ScmWorkspaceSnapshot | null;
  loading: boolean;
  onRefresh: () => void;
  onSelectBranch: (branchName: string) => void;
}) {
  const repositoryPresentation = repository
    ? gitRepositoryStatePresentation(repository.repositoryState)
    : null;

  return (
    <div className="flex min-w-0 shrink-0 items-start justify-between gap-4 pb-4">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <GitBranch size={18} className="text-violet-600" />
          <h1 className="text-[17px] font-semibold text-slate-900">Git 审查</h1>
          <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-medium text-sky-700">
            {capabilities.scm.source === 'mock-scenario' ? 'Mock 场景' : capabilities.scm.source}
          </span>
          <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-600">
            {capabilities.scm.access === 'read-only' ? '只读检查' : capabilities.scm.access}
          </span>
          {repositoryPresentation ? (
            <span className={[
              'rounded-full border px-2 py-0.5 text-[10px] font-medium',
              stateToneClass(repositoryPresentation.tone),
            ].join(' ')}>
              {repositoryPresentation.label}
            </span>
          ) : null}
        </div>
        <p className="mt-1 break-all text-[11px] text-slate-500">{workspace.path}</p>
        <p className="mt-1 text-[10px] leading-4 text-slate-400">
          分支选择仅切换审查上下文，不会执行 checkout，也不会改写文件树或编辑器草稿。
        </p>
      </div>

      <div className="flex shrink-0 items-end gap-2">
        {repository?.repositoryState !== 'no-repository' && repository?.inspectedBranch ? (
          <label className="block min-w-[210px] text-[10px] font-medium text-slate-500" htmlFor="git-inspection-branch">
            检查分支
            <select
              id="git-inspection-branch"
              className="mt-1 block h-9 w-full rounded-[7px] border border-slate-200 bg-white px-3 text-[12px] text-slate-800 shadow-sm outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-100 disabled:opacity-50"
              value={repository.inspectedBranch}
              onChange={(event) => onSelectBranch(event.target.value)}
              disabled={loading}
            >
              {repository.branches.map((branch) => (
                <option key={branch.name} value={branch.name}>
                  {branch.name}{branch.current ? ' · current' : ''}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <button
          className="inline-flex h-9 items-center gap-2 rounded-[7px] border border-slate-200 bg-white px-3 text-[12px] font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          onClick={onRefresh}
          disabled={loading}
          aria-label="刷新 Git 状态"
        >
          {loading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
          刷新
        </button>
      </div>
    </div>
  );
}

function GitHistoryNavigation({
  history,
  loading,
  error,
  selectedCommit,
  selectedChangeId,
  collapsedCommitHash,
  viewedChangeIds,
  onRetry,
  onSelectCommit,
  onSetCollapsedCommit,
  onSelectChange,
}: {
  history: GitHistorySnapshot | null;
  loading: boolean;
  error: string | null;
  selectedCommit: GitCommit | null;
  selectedChangeId: string | null;
  collapsedCommitHash: string | null;
  viewedChangeIds: readonly string[];
  onRetry: () => void;
  onSelectCommit: (commitHash: string) => void;
  onSetCollapsedCommit: (commitHash: string | null) => void;
  onSelectChange: (changeId: string) => void;
}) {
  if (loading && !history) {
    return <GitListLoading label="正在加载提交历史" />;
  }
  if (error && !history) {
    return (
      <div className="p-3">
        <GitInlineError message={error} retryLabel="重试提交历史" onRetry={onRetry} />
      </div>
    );
  }
  if (!history || history.commits.length === 0) {
    return <GitListEmpty icon={History} title="没有提交历史" description="当前检查分支没有可展示的提交。" />;
  }

  return (
    <div className="min-w-0 py-2">
      {error ? (
        <div className="px-2 pb-2">
          <GitInlineError message={error} retryLabel="重试提交历史" onRetry={onRetry} />
        </div>
      ) : null}
      <ul aria-label="提交历史" className="space-y-1.5 px-2">
        {history.commits.map((commit) => {
          const selected = commit.hash === selectedCommit?.hash;
          const expanded = selected && collapsedCommitHash !== commit.hash;
          return (
            <li
              key={commit.hash}
              className={`rounded-[8px] border ${
                selected ? 'border-violet-200 bg-violet-50 shadow-sm' : 'border-transparent'
              }`}
            >
              <button
                className={[
                  'w-full min-w-0 px-3 py-2.5 text-left transition',
                  // When the file list is expanded, keep the commit header
                  // pinned to the top of the scroll pane so it stays reachable
                  // while the (long) list scrolls beneath it.
                  expanded ? 'sticky top-0 z-10' : '',
                  selected
                    ? 'border-b border-violet-100 bg-violet-50 text-violet-950'
                    : 'text-slate-700 hover:bg-white',
                ].join(' ')}
                onClick={() => {
                  if (expanded) {
                    // Collapse locally; do not switch the diff target, so the
                    // list simply folds away without a collapse→expand flicker.
                    onSetCollapsedCommit(commit.hash);
                  } else {
                    onSetCollapsedCommit(null);
                    onSelectCommit(commit.hash);
                  }
                }}
                aria-pressed={selected}
                aria-expanded={selected ? (commit.changes.length > 0) : undefined}
                aria-controls={selected ? `git-commit-files-${commit.hash}` : undefined}
                aria-label={`查看提交 ${commit.shortHash} ${commit.subject}`}
              >
                <span className="flex min-w-0 items-start gap-2">
                  <GitCommitHorizontal size={15} className="mt-0.5 shrink-0 text-violet-500" />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-[12px] font-medium leading-4">{commit.subject}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-slate-500">
                      <span className="font-mono">{commit.shortHash}</span>
                      <span>{commit.authorName}</span>
                      <time dateTime={commit.authoredAt}>{formatGitTimestamp(commit.authoredAt)}</time>
                    </span>
                    {commit.changes.length > 0 ? (
                      <span className="mt-1 block text-[10px]">
                        <span className="text-emerald-600">+{commit.additions}</span>
                        {' · '}
                        <span className="text-rose-600">-{commit.deletions}</span>
                        {' · '}{commit.changes.length} files
                      </span>
                    ) : null}
                  </span>
                  <ChevronRight
                    size={14}
                    className={`mt-0.5 shrink-0 text-slate-400 transition-transform ${expanded ? 'rotate-90' : ''}`}
                  />
                </span>
              </button>
              {expanded ? (
                <div id={`git-commit-files-${commit.hash}`}>
                  {commit.changes.length > 0 ? (
                    <GitChangeGroups
                      changes={commit.changes}
                      targetKind="commit"
                      selectedChangeId={selectedChangeId}
                      viewedChangeIds={viewedChangeIds}
                      onSelect={onSelectChange}
                    />
                  ) : (
                    <div className="px-3 py-2 text-[11px] text-slate-500">此提交没有修改文件</div>
                  )}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function GitChangeGroups({
  changes,
  targetKind,
  selectedChangeId,
  viewedChangeIds,
  onSelect,
}: {
  changes: readonly GitChange[];
  targetKind: GitReviewTargetKind;
  selectedChangeId: string | null;
  viewedChangeIds: readonly string[];
  onSelect: (changeId: string) => void;
}) {
  const viewed = new Set(viewedChangeIds);
  // Commit targets always group under the "提交" area, regardless of each
  // change's stored area (review enrichment can carry 'staged'). Normalize so
  // the header never mislabels committed files as working-tree stage entries.
  const areas: readonly GitChangeArea[] = targetKind === 'working-tree'
    ? gitWorkingTreeAreas()
    : changes.length > 0 ? ['commit'] : [];
  const changeArea = (change: GitChange): GitChangeArea => (
    targetKind === 'commit' ? 'commit' : change.area
  );

  return (
    <div className="min-w-0 py-2">
      {areas.map((area) => {
        const areaChanges = changes.filter((change) => changeArea(change) === area);
        if (areaChanges.length === 0) return null;
        const presentation = gitChangeAreaPresentation(area);
        return (
          <section key={area} aria-label={`${presentation.label}变更`} className="min-w-0 pb-2">
            <div className="flex items-center justify-between px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500">
              <span>{presentation.label}</span>
              <span>{areaChanges.length}</span>
            </div>
            <div className="space-y-0.5 px-2">
              {areaChanges.map((change) => (
                <GitChangeButton
                  key={change.id}
                  change={change}
                  selected={change.id === selectedChangeId}
                  viewed={viewed.has(change.id)}
                  onSelect={onSelect}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function GitChangeButton({
  change,
  selected,
  viewed,
  onSelect,
}: {
  change: GitChange;
  selected: boolean;
  viewed: boolean;
  onSelect: (changeId: string) => void;
}) {
  const status = gitChangePresentation(change.status);
  const area = gitChangeAreaPresentation(change.area);
  const display = gitChangeDisplayPath(change.path);
  return (
    <button
      id={`git-change-${change.id}`}
      className={[
        'flex w-full min-w-0 items-center gap-2 rounded-[6px] px-2 py-1.5 text-left transition',
        selected ? 'bg-sky-100 text-sky-950' : 'text-slate-700 hover:bg-white',
      ].join(' ')}
      onClick={() => onSelect(change.id)}
      aria-pressed={selected}
      aria-label={`查看 ${area.label} ${status.label} ${change.path}`}
      title={change.path}
    >
      <span className={[
        'w-4 shrink-0 text-center text-[11px] font-semibold leading-none',
        changeToneClass(status.tone),
      ].join(' ')}>
        {status.code}
      </span>
      <span className="min-w-0 flex-1 leading-4">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="break-all text-[11px] font-medium leading-4">
            {change.oldPath ? `${gitChangeDisplayPath(change.oldPath).basename} → ` : ''}
            {display.basename}
          </span>
          {display.relativeDir ? (
            <span className="min-w-0 flex-1 truncate text-[10px] leading-4 text-slate-400">
              {display.relativeDir}
            </span>
          ) : null}
        </span>
      </span>
      {viewed ? <Check size={14} className="shrink-0 text-emerald-600" aria-label="已查看" /> : null}
    </button>
  );
}

function GitDiffPane({
  target,
  commit,
  selectedChange,
  diff,
  review,
  diffLoading,
  reviewLoading,
  viewedMutationPending,
  diffError,
  reviewError,
  navigationAvailable,
  navigationHint,
  activeHunkIndex,
  canDiscard,
  discardPending,
  onRetryDiff,
  onToggleViewed,
  onDiscardChange,
  onShowInFiles,
  onPreviousChange,
  onNextChange,
}: {
  target: WorkspaceGitTarget | null;
  commit: GitCommit | null;
  selectedChange: GitChange | null;
  diff: GitFileDiff | null;
  review: GitReviewState | null;
  diffLoading: boolean;
  reviewLoading: boolean;
  viewedMutationPending: boolean;
  diffError: string | null;
  reviewError: string | null;
  navigationAvailable: boolean;
  navigationHint: 'prev' | 'next' | null;
  activeHunkIndex: number;
  canDiscard: boolean;
  discardPending: boolean;
  onRetryDiff: () => void;
  onToggleViewed: () => void;
  onDiscardChange: () => void;
  onShowInFiles: (path: string) => void;
  onPreviousChange: () => void;
  onNextChange: () => void;
}) {
  const targetPresentation = target ? gitReviewTargetPresentation(target.kind) : null;
  const viewed = Boolean(selectedChange && review?.viewedChangeIds.includes(selectedChange.id));
  const progress = review && review.totalChanges > 0
    ? Math.round((review.viewedChanges / review.totalChanges) * 100)
    : 0;
  const hintText = navigationHint === 'next'
    ? '已是当前文件最后一处变更'
    : navigationHint === 'prev'
      ? '已是当前文件第一处变更'
      : null;

  return (
    <section className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[10px] border border-slate-200 bg-white" aria-label="Git 差异详情">
      <div className="shrink-0 border-b border-slate-200 px-4 py-3">
        <div className="flex min-w-0 items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <FileDiff size={16} className="text-sky-600" />
              <h2 className="text-[12px] font-semibold text-slate-900">
                {targetPresentation?.label ?? '差异详情'}
              </h2>
              {commit ? (
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                  {commit.shortHash}
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-[10px] leading-4 text-slate-500">
              {commit?.subject ?? targetPresentation?.description ?? '从左侧选择一个审查目标。'}
            </p>
          </div>
          {selectedChange ? (
            <div className="flex shrink-0 flex-col items-end gap-1.5">
              <div className="flex items-center gap-1.5">
                <button
                  className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-slate-200 bg-white text-slate-700 shadow-sm hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={onPreviousChange}
                  disabled={!navigationAvailable}
                  aria-label="上一个变更"
                  title="上一个变更"
                >
                  <ChevronUp size={15} />
                </button>
                <button
                  className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-slate-200 bg-white text-slate-700 shadow-sm hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={onNextChange}
                  disabled={!navigationAvailable}
                  aria-label="下一个变更"
                  title="下一个变更"
                >
                  <ChevronDown size={15} />
                </button>
                <button
                  className={[
                    'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] border px-2.5 text-[11px] font-medium disabled:cursor-not-allowed disabled:opacity-50',
                    viewed
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
                  ].join(' ')}
                  onClick={onToggleViewed}
                  disabled={!review || reviewLoading || viewedMutationPending}
                  aria-label={`${viewed ? '取消标记' : '标记'} ${selectedChange.path} 为已查看`}
                >
                  {viewedMutationPending ? <Loader2 size={13} className="animate-spin" /> : viewed ? <RotateCcw size={13} /> : <Check size={13} />}
                  {viewed ? '取消已查看' : '标记已查看'}
                </button>
              </div>
              {hintText ? (
                <span role="status" aria-live="polite" className="text-[10px] font-medium text-amber-600">
                  {hintText}
                </span>
              ) : null}
              <div className="flex items-center gap-1.5">
                {canDiscard ? (
                  <button
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] border border-rose-200 bg-white px-2.5 text-[11px] font-medium text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                    onClick={onDiscardChange}
                    disabled={discardPending}
                    aria-label={`放弃 ${selectedChange.path} 的更改`}
                  >
                    {discardPending ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                    放弃更改
                  </button>
                ) : null}
                <button
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  onClick={() => onShowInFiles(selectedChange.path)}
                  aria-label={`在文件树中展示 ${selectedChange.path}`}
                >
                  <FolderOpen size={13} />
                  在文件树中展示
                </button>
              </div>
            </div>
          ) : null}
        </div>

        {review || reviewLoading ? (
          <div className="mt-3" aria-label="审查进度">
            <div className="flex items-center justify-between text-[10px] text-slate-500">
              <span>{reviewLoading && !review ? '正在加载审查进度' : `已查看 ${review?.viewedChanges ?? 0} / ${review?.totalChanges ?? 0}`}</span>
              <span>{review ? `${progress}%` : '—'}</span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-emerald-500 transition-[width]" style={{ width: `${progress}%` }} />
            </div>
          </div>
        ) : null}
        {reviewError ? <p role="alert" className="mt-2 break-words text-[10px] text-rose-600">{reviewError}</p> : null}
      </div>

      <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
        {!selectedChange ? (
          <GitListEmpty
            icon={CircleDot}
            title="没有可显示的文件差异"
            description="从左侧选择一个变更或包含文件变更的提交。"
          />
        ) : diffLoading && !diff ? (
          <GitListLoading label={`正在加载 ${selectedChange.path} 的差异`} />
        ) : diffError ? (
          <div className="p-4">
            <GitInlineError message={diffError} retryLabel="重试文件差异" onRetry={onRetryDiff} />
          </div>
        ) : diff ? (
          <GitUnifiedDiff diff={diff} activeHunkIndex={activeHunkIndex} />
        ) : (
          <GitListEmpty icon={FileDiff} title="差异尚未加载" description="重新选择此文件或重试加载。" />
        )}
      </div>
    </section>
  );
}

function GitUnifiedDiff({ diff, activeHunkIndex }: { diff: GitFileDiff; activeHunkIndex: number }) {
  const status = gitChangePresentation(diff.status);
  const area = gitChangeAreaPresentation(diff.area);
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
      <div className="shrink-0 border-b border-slate-100 bg-slate-50/70 px-4 py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className={[
            'rounded-[5px] border px-1.5 py-0.5 text-[10px] font-semibold',
            changeToneClass(status.tone),
          ].join(' ')}>{status.code} · {status.label}</span>
          <span className="rounded-[5px] bg-white px-1.5 py-0.5 text-[10px] text-slate-500">{area.label}</span>
          <span className="text-[10px] text-emerald-600">+{diff.additions}</span>
          <span className="text-[10px] text-rose-600">-{diff.deletions}</span>
          {diff.binary ? <Binary size={13} className="text-slate-500" aria-label="二进制差异" /> : null}
        </div>
        <p className="mt-2 break-all font-mono text-[11px] leading-4 text-slate-700">{diff.path}</p>
        {diff.oldPath ? (
          <p className="mt-1 break-all font-mono text-[10px] leading-4 text-slate-400">from {diff.oldPath}</p>
        ) : null}
        {diff.status === 'conflicted' ? (
          <div className="mt-2 flex items-start gap-2 rounded-[6px] border border-rose-200 bg-rose-50 px-2.5 py-2 text-[10px] leading-4 text-rose-700">
            <AlertTriangle size={13} className="mt-0.5 shrink-0" />
            冲突差异仅用于只读审查；此表面不提供冲突解决或写回操作。
          </div>
        ) : null}
      </div>

      {diff.binary || diff.truncated ? (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-6 text-center">
          <div className="max-w-md">
            <Binary size={28} className="mx-auto text-slate-400" />
            <h3 className="mt-3 text-[13px] font-semibold text-slate-800">
              {diff.binary ? '二进制差异不可按文本渲染' : '差异超过渲染上限'}
            </h3>
            <p className="mt-2 break-words text-[11px] leading-5 text-slate-500">{diff.message}</p>
          </div>
        </div>
      ) : diff.hunks.length === 0 ? (
        <GitListEmpty icon={CheckCheck} title="没有文本行差异" description="路径或元数据发生变化，但没有可渲染的文本行。" />
      ) : (
        <div className="min-h-0 min-w-0 flex-1 overflow-auto bg-[#fbfcfe]" data-testid="git-diff-scroll-pane">
          <table className="w-max min-w-full border-collapse font-mono text-[11px] leading-5" aria-label={`统一差异 ${diff.path}`}>
            <tbody>
              {diff.hunks.flatMap((hunk, hunkIndex) => [
                <tr
                  key={`hunk:${hunkIndex}`}
                  id={`git-hunk-${hunkIndex}`}
                  className={[
                    'border-y',
                    hunkIndex === activeHunkIndex
                      ? 'border-sky-300 bg-sky-100 text-sky-900'
                      : 'border-sky-100 bg-sky-50 text-sky-700',
                  ].join(' ')}
                >
                  <td colSpan={4} className="whitespace-pre px-3 py-1">{hunk.header}</td>
                </tr>,
                ...hunk.lines.map((line, lineIndex) => (
                  <tr key={`line:${hunkIndex}:${lineIndex}`} className={diffLineClass(line.kind)}>
                    <td className="w-12 select-none border-r border-slate-100 px-2 text-right text-slate-400">{line.oldLine ?? ''}</td>
                    <td className="w-12 select-none border-r border-slate-100 px-2 text-right text-slate-400">{line.newLine ?? ''}</td>
                    <td className="w-6 select-none px-1 text-center text-slate-500">{diffLinePrefix(line.kind)}</td>
                    <td className="whitespace-pre pr-6">{line.text || ' '}</td>
                  </tr>
                )),
              ])}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function GitTabButton({
  id,
  panelId,
  alternateTabId,
  label,
  count,
  active,
  onClick,
}: {
  id: string;
  panelId: string;
  alternateTabId: string;
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      id={id}
      role="tab"
      className={[
        'flex items-center justify-center gap-2 rounded-[6px] text-[11px] font-medium transition',
        active ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:bg-white/70 hover:text-slate-700',
      ].join(' ')}
      onClick={onClick}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const alternate = document.getElementById(alternateTabId) as HTMLButtonElement | null;
        alternate?.focus();
        alternate?.click();
      }}
      aria-selected={active}
      aria-controls={panelId}
      tabIndex={active ? 0 : -1}
    >
      {label}
      <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[9px] text-slate-500">{count}</span>
    </button>
  );
}

function GitInlineError({
  message,
  retryLabel,
  onRetry,
}: {
  message: string;
  retryLabel: string;
  onRetry: () => void;
}) {
  return (
    <div role="alert" className="mb-3 flex min-w-0 shrink-0 items-center gap-3 rounded-[7px] border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
      <span className="min-w-0 flex-1 break-words">{message}</span>
      <button className="shrink-0 rounded-[5px] border border-rose-200 bg-white px-2.5 py-1 font-medium hover:bg-rose-100" onClick={onRetry}>
        {retryLabel}
      </button>
    </div>
  );
}

function GitCenteredState({
  icon: Icon,
  iconClassName = 'text-slate-500',
  title,
  description,
}: {
  icon: typeof FileDiff;
  iconClassName?: string;
  title: string;
  description: string;
}) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center px-8 pb-24 text-center" role="status" aria-live="polite">
      <div className="max-w-md">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[10px] bg-slate-100">
          <Icon size={23} className={iconClassName} />
        </div>
        <h2 className="mt-4 text-[15px] font-semibold text-slate-900">{title}</h2>
        <p className="mt-2 text-[11px] leading-5 text-slate-500">{description}</p>
      </div>
    </div>
  );
}

function GitRepositoryEmpty({ repository }: { repository: ScmWorkspaceSnapshot }) {
  const presentation = gitRepositoryStatePresentation(repository.repositoryState);
  return (
    <GitCenteredState
      icon={GitBranch}
      title={presentation.label}
      description={presentation.description}
    />
  );
}

function GitListLoading({ label }: { label: string }) {
  return (
    <div className="flex h-full min-h-40 items-center justify-center gap-2 px-4 text-center text-[11px] text-slate-500" role="status" aria-live="polite">
      <Loader2 size={16} className="animate-spin" />
      {label}
    </div>
  );
}

function GitListEmpty({
  icon: Icon,
  title,
  description,
}: {
  icon: typeof FileDiff;
  title: string;
  description: string;
}) {
  return (
    <div className="flex h-full min-h-40 items-center justify-center px-5 py-8 text-center" role="status" aria-live="polite">
      <div className="max-w-sm">
        <Icon size={22} className="mx-auto text-slate-400" />
        <h3 className="mt-3 text-[12px] font-semibold text-slate-800">{title}</h3>
        <p className="mt-1.5 text-[10px] leading-4 text-slate-500">{description}</p>
      </div>
    </div>
  );
}

function GitUnavailable({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center px-8 pb-24 text-center">
      <div className="max-w-md">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[10px] bg-slate-100 text-slate-500">
          <GitBranch size={24} />
        </div>
        <h1 className="mt-4 text-[17px] font-semibold text-slate-900">{title}</h1>
        <p className="mt-2 break-all text-[12px] leading-5 text-slate-500">{description}</p>
      </div>
    </div>
  );
}

function formatGitTimestamp(value: string): string {
  return value.replace('T', ' ').replace('.000Z', ' UTC');
}

function stateToneClass(tone: ReturnType<typeof gitRepositoryStatePresentation>['tone']): string {
  if (tone === 'emerald') return 'border-emerald-200 bg-emerald-50 text-emerald-700';
  if (tone === 'sky') return 'border-sky-200 bg-sky-50 text-sky-700';
  if (tone === 'amber') return 'border-amber-200 bg-amber-50 text-amber-700';
  return 'border-slate-200 bg-slate-50 text-slate-600';
}

function changeToneClass(tone: ReturnType<typeof gitChangePresentation>['tone']): string {
  if (tone === 'emerald') return 'border-emerald-200 bg-emerald-50 text-emerald-700';
  if (tone === 'sky') return 'border-sky-200 bg-sky-50 text-sky-700';
  if (tone === 'amber') return 'border-amber-200 bg-amber-50 text-amber-700';
  if (tone === 'rose') return 'border-rose-200 bg-rose-50 text-rose-700';
  if (tone === 'violet') return 'border-violet-200 bg-violet-50 text-violet-700';
  return 'border-slate-200 bg-slate-50 text-slate-600';
}

function diffLineClass(kind: 'context' | 'addition' | 'deletion'): string {
  if (kind === 'addition') return 'bg-emerald-50/80 text-emerald-950';
  if (kind === 'deletion') return 'bg-rose-50/80 text-rose-950';
  return 'text-slate-700';
}

function diffLinePrefix(kind: 'context' | 'addition' | 'deletion'): string {
  if (kind === 'addition') return '+';
  if (kind === 'deletion') return '-';
  return ' ';
}
