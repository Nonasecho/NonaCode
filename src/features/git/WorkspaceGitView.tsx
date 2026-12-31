import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  AlertTriangle,
  Binary,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleDot,
  CloudDownload,
  CloudUpload,
  FileDiff,
  GitBranch,
  GitCommitHorizontal,
  History,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  RotateCcw,
  FolderOpen,
  Trash2,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import type { GitRemoteNotice } from '../../shared/gitMessage';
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
  type GitReviewState,
  type GitReviewTargetKind,
  type ScmWorkspaceSnapshot,
} from '../../domain/workspaceGit';
import type { GitViewState, WorkspaceGitCapabilities, WorkspaceGitTarget } from './gitViewState';

type GitNavigationTab = 'changes' | 'history';

/** A scroll position within this many pixels of the pane bottom counts as "at the bottom". */
const DIFF_SCROLL_BOTTOM_PX = 12;

export function WorkspaceGitView({ state }: { state: GitViewState }) {
  // The body keeps its flat local names: the boundary is the single `state` prop (#7), and
  // spreading it here leaves all ~90 uses below untouched.
  const {
    workspace,
    capabilities,
    repository,
    history,
    target,
    selectedChangeId,
    diff,
    review,
    remoteOpPending,
    remoteNotice,
  } = state;
  const {
    repository: repositoryLoading,
    history: historyLoading,
    diff: diffLoading,
    review: reviewLoading,
    viewedMutation: viewedMutationPending,
    discard: discardPending,
  } = state.loading;
  const {
    repository: repositoryError,
    history: historyError,
    diff: diffError,
    review: reviewError,
  } = state.errors;
  const {
    onRefresh,
    onPullRemote,
    onPushRemote,
    onDismissRemoteNotice,
    onRetryRepository,
    onRetryHistory,
    onRetryDiff,
    onRetryReview,
    onSelectBranch,
    onSelectWorkingTree,
    onSelectCommit,
    onSelectChange,
    onToggleViewed,
    onAutoMarkViewed,
    onDiscardChange,
    onShowInFiles,
    onSendToChat,
  } = state.actions;
  const { t } = useI18n();
  const [tab, setTab] = useState<GitNavigationTab>('changes');
  const [navigationHint, setNavigationHint] = useState<'prev' | 'next' | null>(null);
  const [hunkIndex, setHunkIndex] = useState(0);
  // Commit whose inline file list the user has manually collapsed. Collapsing
  // is purely presentational (it hides the long file list without changing the
  // diff target), so there is no collapse→expand flicker from a target switch.
  const [collapsedCommitHash, setCollapsedCommitHash] = useState<string | null>(null);
  const jumpToLastHunk = useRef(false);
  // Set when the hunk cursor was moved by the scrollspy (manual scrolling):
  // the cursor effect must then NOT scroll the pane and fight the user.
  const spyDrivenRef = useRef(false);
  // Set right before a programmatic scrollIntoView: the scrollspy skips the
  // resulting scroll event so it cannot bounce the cursor back.
  const suppressSpyRef = useRef(false);
  const diffScrollPaneRef = useRef<HTMLDivElement | null>(null);
  const selectedCommit = useMemo(
    () => target?.kind === 'commit'
      ? history?.commits.find((commit) => commit.hash === target.id) ?? null
      : null,
    [history, target],
  );
  // Commit file lists come from the review projection (backend history is
  // light); fall back to the review's change list whenever the history commit
  // has not been enriched (yet), so the UI never depends on enrichment timing.
  const reviewMatchesTarget = review !== null && target !== null
    && review.targetKind === target.kind
    && review.targetId === target.id;
  const selectedCommitChanges = selectedCommit
    ? (selectedCommit.changes.length > 0
      ? selectedCommit.changes
      : (reviewMatchesTarget ? review.changes : []))
    : [];
  const targetChanges = target?.kind === 'commit'
    ? selectedCommitChanges
    : repository?.changes ?? [];
  const selectedChange = targetChanges.find((change) => change.id === selectedChangeId) ?? null;
  const hunkCount = diff?.hunks.length ?? 0;
  // Arrows are available while there is more than one hunk to hop within the
  // current file, or another file to switch to.
  const navigationAvailable = selectedChange !== null
    && (hunkCount > 1 || targetChanges.length > 1);
  // The discard command supports only unstaged and untracked worktree entries.
  const canDiscard = target?.kind === 'working-tree'
    && selectedChange !== null
    && (selectedChange.area === 'unstaged' || selectedChange.area === 'untracked')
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
    if (!jumpToLastHunk.current) {
      setHunkIndex(0);
    }
  }, [selectedChangeId, target?.kind, target?.id]);

  useEffect(() => {
    if (!jumpToLastHunk.current || !diff || diff.changeId !== selectedChangeId) return;
    jumpToLastHunk.current = false;
    setHunkIndex(Math.max(0, diff.hunks.length - 1));
  }, [diff, selectedChangeId]);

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

  // Once the in-file cursor moves, scroll the active hunk into view. When the
  // cursor was updated by the scrollspy itself, do not fight the user's scroll.
  useEffect(() => {
    if (hunkCount === 0) return;
    if (spyDrivenRef.current) {
      spyDrivenRef.current = false;
      return;
    }
    const element = document.getElementById(`git-hunk-${hunkIndex}`);
    if (element && typeof element.scrollIntoView === 'function') {
      suppressSpyRef.current = true;
      element.scrollIntoView({ block: 'nearest' });
    }
  }, [hunkIndex, hunkCount]);

  // IDEA-style diff navigation: the arrows hop between hunks WITHIN the
  // current file. At the file's first/last hunk the first click on the
  // corresponding arrow only hints ("already the first/last change of this
  // file"); a second click moves to the neighbouring file (its first hunk for
  // "next", its last hunk for "prev", wrapping around the change list).
  const isDiffScrollAtBottom = () => {
    const pane = diffScrollPaneRef.current;
    if (!pane || pane.scrollHeight <= pane.clientHeight) return false;
    return pane.scrollHeight - pane.scrollTop - pane.clientHeight <= DIFF_SCROLL_BOTTOM_PX;
  };

  const handleActiveHunkChange = (index: number) => {
    spyDrivenRef.current = true;
    setHunkIndex(index);
    setNavigationHint(null);
  };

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
      const atBottom = isDiffScrollAtBottom();
      const isAtLastHunk = atBottom || hunkIndex >= hunkCount - 1;
      if (!isAtLastHunk) {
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
      if (direction === 'next') {
        const currentChange = targetChanges[currentFileIndex];
        if (currentChange && !review?.viewedChangeIds.includes(currentChange.id)) {
          onAutoMarkViewed(currentChange.id);
        }
      }
      const nextChange = targetChanges[nextFile];
      if (!nextChange) return;
      jumpToLastHunk.current = toLastHunk;
      setHunkIndex(0);
      onSelectChange(nextChange.id);
    }
  };

  // Keyboard navigation for power users (j/k for hunk, v for viewed, e for editor)
  useEffect(() => {
    function handleKeyDown(e: globalThis.KeyboardEvent) {
      // Don't intercept when user is typing in inputs or textareas
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        selectAdjacentChange('next');
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        selectAdjacentChange('prev');
      } else if (e.key === 'v') {
        e.preventDefault();
        if (selectedChange && review && !viewedMutationPending) {
          onToggleViewed();
        }
      } else if (e.key === 'e') {
        e.preventDefault();
        if (selectedChange) {
          onShowInFiles(selectedChange.path);
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [hunkCount, hunkIndex, navigationHint, onShowInFiles, onToggleViewed, review, selectedChange, selectedChangeId, targetChanges, viewedMutationPending]);

  if (!workspace) {
    return (
      <GitUnavailable
        title={t('git.unavailable.noWorkspaceTitle')}
        description={t('git.unavailable.noWorkspaceDescription')}
      />
    );
  }
  if (workspace.status !== 'available') {
    return (
      <GitUnavailable
        title={t('git.unavailable.workspaceTitle')}
        description={t('git.unavailable.workspaceDescription', { path: workspace.path })}
      />
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden px-6 pb-6">
      <GitHeader
        workspace={workspace}
        capabilities={capabilities}
        repository={repository}
        loading={repositoryLoading}
        onRefresh={onRefresh}
        onPullRemote={onPullRemote}
        onPushRemote={onPushRemote}
        remoteOpPending={remoteOpPending}
        remoteNotice={remoteNotice}
        onDismissRemoteNotice={onDismissRemoteNotice}
        onSelectBranch={onSelectBranch}
      />

      {repositoryError ? (
        <GitInlineError message={repositoryError} retryLabel={t('git.retry.repository')} onRetry={onRetryRepository} />
      ) : null}

      {repositoryLoading && !repository ? (
        <GitCenteredState
          icon={Loader2}
          iconClassName="animate-spin text-sky-600"
          title={t('git.loading.repositoryTitle')}
          description={t('git.loading.repositoryDescription')}
        />
      ) : !repository ? (
        <GitCenteredState
          icon={FileDiff}
          title={t('git.empty.repositoryTitle')}
          description={t('git.empty.repositoryDescription')}
        />
      ) : repository.repositoryState === 'no-repository' ? (
        <GitRepositoryEmpty repository={repository} />
      ) : (
        <div className="grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(250px,0.82fr)_minmax(0,1.18fr)] gap-4 overflow-hidden">
          <section className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[10px] border border-line-200 bg-surface-block-50">
            <div
              className="grid h-11 shrink-0 grid-cols-2 border-b border-line-200 p-1"
              role="tablist"
              aria-label={t('git.tabs.aria')}
            >
              <GitTabButton
                id="git-changes-tab"
                panelId="git-changes-panel"
                alternateTabId="git-history-tab"
                label={t('git.tabs.changes')}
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
                label={t('git.tabs.history')}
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
                    title={t('git.workingTree.cleanTitle')}
                    description={t('git.workingTree.cleanDescription')}
                  />
                )
              ) : (
                <GitHistoryNavigation
                  history={history}
                  loading={historyLoading}
                  error={historyError}
                  selectedCommit={selectedCommit}
                  selectedCommitChanges={selectedCommitChanges}
                  selectedChangeId={selectedChangeId}
                  collapsedCommitHash={collapsedCommitHash}
                  viewedChangeIds={review?.targetKind === 'commit' ? review.viewedChangeIds : []}
                  commitFilesLoading={reviewLoading && target?.kind === 'commit'}
                  commitFilesError={target?.kind === 'commit' ? reviewError : null}
                  onRetry={onRetryHistory}
                  onRetryCommitFiles={onRetryReview}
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
            scrollPaneRef={diffScrollPaneRef}
            suppressSpyRef={suppressSpyRef}
            canDiscard={canDiscard}
            discardPending={discardPending}
            onRetryDiff={onRetryDiff}
            onToggleViewed={onToggleViewed}
            onAutoMarkViewed={onAutoMarkViewed}
            onDiscardChange={onDiscardChange}
            onShowInFiles={(path) => onShowInFiles(path)}
            onSendToChat={onSendToChat}
            onActiveHunkChange={handleActiveHunkChange}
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
  onPullRemote,
  onPushRemote,
  remoteOpPending,
  remoteNotice,
  onDismissRemoteNotice,
  onSelectBranch,
}: {
  workspace: Workspace;
  capabilities: WorkspaceGitCapabilities;
  repository: ScmWorkspaceSnapshot | null;
  loading: boolean;
  onRefresh: () => void;
  onPullRemote: () => void;
  onPushRemote: () => void;
  remoteOpPending: 'refresh' | 'pull' | 'push' | null;
  remoteNotice: GitRemoteNotice | null;
  onDismissRemoteNotice: () => void;
  onSelectBranch: (branchName: string) => void;
}) {
  const { t } = useI18n();
  const repositoryPresentation = repository
    ? gitRepositoryStatePresentation(repository.repositoryState)
    : null;

  return (
    <div className="min-w-0 shrink-0">
      <div className="flex min-w-0 items-start justify-between gap-4 pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <GitBranch size={18} className="text-violet-600" />
            <h1 className="text-[17px] font-semibold text-ink-900">{t('git.title')}</h1>
            <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-medium text-sky-700">
              {capabilities.scm.source === 'mock-scenario' ? t('git.badge.mockSource') : capabilities.scm.source}
            </span>
            <span className="rounded-full border border-line-200 bg-surface px-2 py-0.5 text-[10px] font-medium text-ink-muted-600">
              {capabilities.scm.access === 'read-only' ? t('git.badge.readOnly') : capabilities.scm.access}
            </span>
            {repositoryPresentation ? (
              <span className={[
                'rounded-full border px-2 py-0.5 text-[10px] font-medium',
                stateToneClass(repositoryPresentation.tone),
              ].join(' ')}>
                {t(repositoryPresentation.labelKey)}
              </span>
            ) : null}
          </div>
          <p className="mt-1 break-all text-[11px] text-ink-muted-500">{workspace.path}</p>
          <p className="mt-1 text-[10px] leading-4 text-ink-muted-400">
            {t('git.header.branchNote')}
          </p>
        </div>

        <div className="flex shrink-0 items-end gap-2">
          {repository?.repositoryState !== 'no-repository' && repository?.inspectedBranch ? (
            <label className="block min-w-[210px] text-[10px] font-medium text-ink-muted-500" htmlFor="git-inspection-branch">
              {t('git.branch.label')}
              <select
                id="git-inspection-branch"
                className="mt-1 block h-9 w-full rounded-[7px] border border-line-200 bg-surface px-3 text-[12px] text-ink-800 shadow-sm outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-100 disabled:opacity-50"
                value={repository.inspectedBranch}
                onChange={(event) => onSelectBranch(event.target.value)}
                disabled={loading}
              >
                {(() => {
                  const local = repository.branches.filter((branch) => branch.kind === 'local');
                  const remote = repository.branches.filter((branch) => branch.kind === 'remote');
                  return (
                    <>
                      {local.length > 0 ? (
                        <optgroup label={t('git.branch.localGroup')}>
                          {local.map((branch) => (
                            <option key={branch.name} value={branch.name}>
                              {branch.name}{branch.current ? t('git.branch.currentSuffix') : ''}
                            </option>
                          ))}
                        </optgroup>
                      ) : null}
                      {remote.length > 0 ? (
                        <optgroup label={t('git.branch.remoteGroup')}>
                          {remote.map((branch) => (
                            <option key={branch.name} value={branch.name}>
                              {branch.name}
                            </option>
                          ))}
                        </optgroup>
                      ) : null}
                    </>
                  );
                })()}
              </select>
            </label>
          ) : null}
          <button
            className="inline-flex h-9 items-center gap-2 rounded-[7px] border border-line-200 bg-surface px-3 text-[12px] font-medium text-ink-700 shadow-sm hover:bg-surface-base disabled:cursor-not-allowed disabled:opacity-50"
            onClick={onRefresh}
            disabled={loading || remoteOpPending !== null}
            aria-label={t('git.refreshAria')}
          >
            {remoteOpPending === 'refresh' ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
            {t('git.refresh')}
          </button>
          <button
            className="inline-flex h-9 items-center gap-2 rounded-[7px] border border-line-200 bg-surface px-3 text-[12px] font-medium text-ink-700 shadow-sm hover:bg-surface-base disabled:cursor-not-allowed disabled:opacity-50"
            onClick={onPullRemote}
            disabled={loading || remoteOpPending !== null}
            aria-label={t('git.pullAria')}
            title={t('git.pullTitle')}
          >
            {remoteOpPending === 'pull' ? <Loader2 size={15} className="animate-spin" /> : <CloudDownload size={15} />}
            {t('git.pull')}
          </button>
          <button
            className="inline-flex h-9 items-center gap-2 rounded-[7px] border border-line-200 bg-surface px-3 text-[12px] font-medium text-ink-700 shadow-sm hover:bg-surface-base disabled:cursor-not-allowed disabled:opacity-50"
            onClick={onPushRemote}
            disabled={loading || remoteOpPending !== null}
            aria-label={t('git.pushAria')}
            title={t('git.pushTitle')}
          >
            {remoteOpPending === 'push' ? <Loader2 size={15} className="animate-spin" /> : <CloudUpload size={15} />}
            {t('git.push')}
          </button>
        </div>
      </div>
      {remoteNotice ? (
        <div
          role={remoteNotice.tone === 'error' ? 'alert' : 'status'}
          className={[
            'mb-4 flex min-w-0 items-start justify-between gap-3 rounded-[7px] border px-3 py-2 text-[12px] leading-5',
            remoteNotice.tone === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800',
          ].join(' ')}
        >
          <span className="min-w-0 break-words">{remoteNotice.message}</span>
          <button
            className="shrink-0 text-[12px] font-medium underline-offset-2 hover:underline disabled:opacity-50"
            onClick={onDismissRemoteNotice}
            aria-label={t('git.notice.close')}
          >
            {t('git.notice.dismiss')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function GitHistoryNavigation({
  history,
  loading,
  error,
  selectedCommit,
  selectedCommitChanges,
  selectedChangeId,
  collapsedCommitHash,
  viewedChangeIds,
  commitFilesLoading,
  commitFilesError,
  onRetry,
  onRetryCommitFiles,
  onSelectCommit,
  onSetCollapsedCommit,
  onSelectChange,
}: {
  history: GitHistorySnapshot | null;
  loading: boolean;
  error: string | null;
  selectedCommit: GitCommit | null;
  selectedCommitChanges: readonly GitChange[];
  selectedChangeId: string | null;
  collapsedCommitHash: string | null;
  viewedChangeIds: readonly string[];
  commitFilesLoading: boolean;
  commitFilesError: string | null;
  onRetry: () => void;
  onRetryCommitFiles: () => void;
  onSelectCommit: (commitHash: string) => void;
  onSetCollapsedCommit: (commitHash: string | null) => void;
  onSelectChange: (changeId: string) => void;
}) {
  const { t } = useI18n();
  if (loading && !history) {
    return <GitListLoading label={t('git.history.loading')} />;
  }
  if (error && !history) {
    return (
      <div className="p-3">
        <GitInlineError message={error} retryLabel={t('git.history.retry')} onRetry={onRetry} />
      </div>
    );
  }
  if (!history || history.commits.length === 0) {
    return (
      <GitListEmpty
        icon={History}
        title={t('git.history.emptyTitle')}
        description={t('git.history.emptyDescription')}
      />
    );
  }

  return (
    <div className="min-w-0 py-2">
      {error ? (
        <div className="px-2 pb-2">
          <GitInlineError message={error} retryLabel={t('git.history.retry')} onRetry={onRetry} />
        </div>
      ) : null}
      <ul aria-label={t('git.history.listAria')} className="space-y-1.5 px-2">
        {history.commits.map((commit) => {
          const selected = commit.hash === selectedCommit?.hash;
          const expanded = selected && collapsedCommitHash !== commit.hash;
          // Backend history is light; the selected commit's list comes from
          // the review projection when the history row was not enriched.
          const commitChanges = selected ? selectedCommitChanges : commit.changes;
          const additions = commit.changes.length > 0
            ? commit.additions
            : commitChanges.reduce((total, change) => total + change.additions, 0);
          const deletions = commit.changes.length > 0
            ? commit.deletions
            : commitChanges.reduce((total, change) => total + change.deletions, 0);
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
                    : 'text-ink-700 hover:bg-surface',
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
                aria-expanded={selected ? (commitChanges.length > 0) : undefined}
                aria-controls={selected ? `git-commit-files-${commit.hash}` : undefined}
                aria-label={t('git.history.commitAria', { shortHash: commit.shortHash, subject: commit.subject })}
              >
                <span className="flex min-w-0 items-start gap-2">
                  <GitCommitHorizontal size={15} className="mt-0.5 shrink-0 text-violet-500" />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-[12px] font-medium leading-4">{commit.subject}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-ink-muted-500">
                      <span className="font-mono">{commit.shortHash}</span>
                      <span>{commit.authorName}</span>
                      <time dateTime={commit.authoredAt}>{formatGitTimestamp(commit.authoredAt)}</time>
                    </span>
                    {commitChanges.length > 0 ? (
                      <span className="mt-1 block text-[10px]">
                        <span className="text-emerald-600">+{additions}</span>
                        {' · '}
                        <span className="text-rose-600">-{deletions}</span>
                        {' · '}{t('git.history.fileCount', { count: commitChanges.length })}
                      </span>
                    ) : null}
                  </span>
                  <ChevronRight
                    size={14}
                    className={`mt-0.5 shrink-0 text-ink-muted-400 transition-transform ${expanded ? 'rotate-90' : ''}`}
                  />
                </span>
              </button>
              {expanded ? (
                <div id={`git-commit-files-${commit.hash}`}>
                  {commitChanges.length > 0 ? (
                    <GitChangeGroups
                      changes={commitChanges}
                      targetKind="commit"
                      selectedChangeId={selectedChangeId}
                      viewedChangeIds={viewedChangeIds}
                      onSelect={onSelectChange}
                    />
                  ) : commitFilesLoading ? (
                    <GitListLoading label={t('git.history.filesLoading')} />
                  ) : commitFilesError ? (
                    <div className="px-2 py-2">
                      <GitInlineError
                        message={commitFilesError}
                        retryLabel={t('git.history.filesRetry')}
                        onRetry={onRetryCommitFiles}
                      />
                    </div>
                  ) : (
                    <div className="px-3 py-2 text-[11px] text-ink-muted-500">{t('git.history.noFiles')}</div>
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
  const { t } = useI18n();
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
          <section
            key={area}
            aria-label={t('git.changes.groupAria', { area: t(presentation.labelKey) })}
            className="min-w-0 pb-2"
          >
            <div className="flex items-center justify-between px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-muted-500">
              <span>{t(presentation.labelKey)}</span>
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
  const { t } = useI18n();
  const status = gitChangePresentation(change.status);
  const area = gitChangeAreaPresentation(change.area);
  const display = gitChangeDisplayPath(change.path);
  return (
    <button
      id={`git-change-${change.id}`}
      className={[
        'flex w-full min-w-0 items-center gap-2 rounded-[6px] px-2 py-1.5 text-left transition',
        selected ? 'bg-sky-100 text-sky-950' : 'text-ink-700 hover:bg-surface',
      ].join(' ')}
      onClick={() => onSelect(change.id)}
      aria-pressed={selected}
      aria-label={t('git.changes.viewAria', {
        area: t(area.labelKey),
        status: t(status.labelKey),
        path: change.path,
      })}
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
            <span className="min-w-0 flex-1 truncate text-[10px] leading-4 text-ink-muted-400">
              {display.relativeDir}
            </span>
          ) : null}
        </span>
      </span>
      {viewed ? <Check size={14} className="shrink-0 text-emerald-600" aria-label={t('git.changes.viewedAria')} /> : null}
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
  scrollPaneRef,
  suppressSpyRef,
  canDiscard,
  discardPending,
  onRetryDiff,
  onToggleViewed,
  onAutoMarkViewed,
  onActiveHunkChange,
  onDiscardChange,
  onShowInFiles,
  onSendToChat,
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
  scrollPaneRef: RefObject<HTMLDivElement | null>;
  suppressSpyRef: RefObject<boolean>;
  canDiscard: boolean;
  discardPending: boolean;
  onRetryDiff: () => void;
  onToggleViewed: () => void;
  onAutoMarkViewed: (changeId: string) => void;
  onActiveHunkChange: (index: number) => void;
  onDiscardChange: () => void;
  onShowInFiles: (path: string) => void;
  onSendToChat?: (path: string, hunkHeader?: string) => void;
  onPreviousChange: () => void;
  onNextChange: () => void;
}) {
  const { t } = useI18n();
  const targetPresentation = target ? gitReviewTargetPresentation(target.kind) : null;
  const viewed = Boolean(selectedChange && review?.viewedChangeIds.includes(selectedChange.id));
  const progress = review && review.totalChanges > 0
    ? Math.round((review.viewedChanges / review.totalChanges) * 100)
    : 0;
  const hintText = navigationHint === 'next'
    ? t('git.nav.lastHunkHint')
    : navigationHint === 'prev'
      ? t('git.nav.firstHunkHint')
      : null;
  const autoMarkedForChangeRef = useRef<string | null>(null);
  const scrollStateRef = useRef({
    activeHunkIndex,
    hunkCount: diff?.hunks.length ?? 0,
    selectedChangeId: selectedChange?.id ?? null,
    viewed,
    onActiveHunkChange,
    onAutoMarkViewed,
  });
  scrollStateRef.current = {
    activeHunkIndex,
    hunkCount: diff?.hunks.length ?? 0,
    selectedChangeId: selectedChange?.id ?? null,
    viewed,
    onActiveHunkChange,
    onAutoMarkViewed,
  };

  useEffect(() => {
    autoMarkedForChangeRef.current = null;
  }, [selectedChange?.id]);

  useEffect(() => {
    if (reviewError) autoMarkedForChangeRef.current = null;
  }, [reviewError]);

  useEffect(() => {
    if (!diff || diff.hunks.length === 0) return;
    const pane = scrollPaneRef.current;
    if (!pane) return;

    const markViewedIfAtBottom = () => {
      const state = scrollStateRef.current;
      if (state.viewed || state.selectedChangeId === null) return;
      if (autoMarkedForChangeRef.current === state.selectedChangeId) return;
      const atBottom = pane.scrollHeight - pane.scrollTop - pane.clientHeight <= DIFF_SCROLL_BOTTOM_PX;
      if (atBottom) {
        autoMarkedForChangeRef.current = state.selectedChangeId;
        state.onAutoMarkViewed(state.selectedChangeId);
      }
    };
    const handleScroll = () => {
      const state = scrollStateRef.current;
      if (suppressSpyRef.current) {
        suppressSpyRef.current = false;
      } else if (state.hunkCount > 0) {
        const containerRect = pane.getBoundingClientRect();
        let current = 0;
        for (let index = 0; index < state.hunkCount; index += 1) {
          const element = document.getElementById(`git-hunk-${index}`);
          if (!element) continue;
          const rect = element.getBoundingClientRect();
          if (rect.top <= containerRect.top + containerRect.height * 0.4) {
            current = index;
          } else {
            break;
          }
        }
        if (current !== state.activeHunkIndex) state.onActiveHunkChange(current);
      }
      markViewedIfAtBottom();
    };
    pane.addEventListener('scroll', handleScroll, { passive: true });
    if (pane.clientHeight > 0 && pane.scrollHeight <= pane.clientHeight + DIFF_SCROLL_BOTTOM_PX) {
      markViewedIfAtBottom();
    }
    return () => pane.removeEventListener('scroll', handleScroll);
  }, [diff, scrollPaneRef, suppressSpyRef]);

  return (
    <section className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[10px] border border-line-200 bg-surface" aria-label={t('git.diffPane.detailsAria')}>
      <div className="shrink-0 border-b border-line-200 px-4 py-3">
        <div className="flex min-w-0 items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <FileDiff size={16} className="text-sky-600" />
              <h2 className="text-[12px] font-semibold text-ink-900">
                {targetPresentation ? t(targetPresentation.labelKey) : t('git.diffPane.fallbackTitle')}
              </h2>
              {commit ? (
                <span className="rounded bg-surface-raised px-1.5 py-0.5 font-mono text-[10px] text-ink-muted-600">
                  {commit.shortHash}
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-[10px] leading-4 text-ink-muted-500">
              {commit?.subject
                ?? (targetPresentation ? t(targetPresentation.descriptionKey) : t('git.diffPane.selectTarget'))}
            </p>
          </div>
          {selectedChange ? (
            <div className="flex shrink-0 flex-col items-end gap-1.5">
              <div className="flex items-center gap-1.5">
                <button
                  className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-line-200 bg-surface text-ink-700 shadow-sm hover:bg-surface-base disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={onPreviousChange}
                  disabled={!navigationAvailable}
                  aria-label={t('git.nav.previous')}
                  title={t('git.nav.previous')}
                >
                  <ChevronUp size={15} />
                </button>
                <button
                  className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-line-200 bg-surface text-ink-700 shadow-sm hover:bg-surface-base disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={onNextChange}
                  disabled={!navigationAvailable}
                  aria-label={t('git.nav.next')}
                  title={t('git.nav.next')}
                >
                  <ChevronDown size={15} />
                </button>
                <span className="min-w-[42px] text-center font-mono text-[10px] text-ink-muted-500">
                  {diff && diff.hunks.length > 0
                    ? `${Math.min(activeHunkIndex + 1, diff.hunks.length)} / ${diff.hunks.length}`
                    : '—'}
                </span>
                <button
                  className={[
                    'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] border px-2.5 text-[11px] font-medium disabled:cursor-not-allowed disabled:opacity-50',
                    viewed
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                      : 'border-line-200 bg-surface text-ink-700 hover:bg-surface-base',
                  ].join(' ')}
                  onClick={onToggleViewed}
                  disabled={!review || reviewLoading || viewedMutationPending}
                  aria-label={t(viewed ? 'git.viewed.unmarkAria' : 'git.viewed.markAria', { path: selectedChange.path })}
                >
                  {viewedMutationPending ? <Loader2 size={13} className="animate-spin" /> : viewed ? <RotateCcw size={13} /> : <Check size={13} />}
                  {viewed ? t('git.viewed.unmark') : t('git.viewed.mark')}
                </button>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                {hintText ? (
                  <span role="status" aria-live="polite" className="text-[10px] font-medium text-amber-600">
                    {hintText}
                  </span>
                ) : null}
                {canDiscard ? (
                  <button
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] border border-rose-200 bg-surface px-2.5 text-[11px] font-medium text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                    onClick={onDiscardChange}
                    disabled={discardPending}
                    aria-label={t('git.discard.aria', { path: selectedChange.path })}
                  >
                    {discardPending ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                    {t('git.discard.label')}
                  </button>
                ) : null}
                {onSendToChat ? (
                  <button
                    type="button"
                    className="nona-sky-pill-active inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] border px-2.5 text-[11px] font-semibold transition hover:opacity-90"
                    onClick={() => onSendToChat(selectedChange.path)}
                    aria-label={t('git.sendToChat.aria', { path: selectedChange.path })}
                  >
                    <MessageSquarePlus size={13} />
                    {t('git.sendToChat.label')}
                  </button>
                ) : null}
                <button
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] border border-line-200 bg-surface px-2.5 text-[11px] font-medium text-ink-700 hover:bg-surface-base"
                  onClick={() => onShowInFiles(selectedChange.path)}
                  aria-label={t('git.showInFiles.aria', { path: selectedChange.path })}
                >
                  <FolderOpen size={13} />
                  {t('git.showInFiles.label')}
                </button>
              </div>
            </div>
          ) : null}
        </div>

        {review || reviewLoading ? (
          <div className="mt-3" aria-label={t('git.review.progressAria')}>
            <div className="flex items-center justify-between text-[10px] text-ink-muted-500">
              <span>
                {reviewLoading && !review
                  ? t('git.review.progressLoading')
                  : t('git.review.progress', {
                    viewed: review?.viewedChanges ?? 0,
                    total: review?.totalChanges ?? 0,
                  })}
              </span>
              <span>{review ? `${progress}%` : '—'}</span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-raised">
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
            title={t('git.diff.emptyTitle')}
            description={t('git.diff.emptyDescription')}
          />
        ) : diffLoading && !diff ? (
          <GitListLoading label={t('git.diff.loading', { path: selectedChange.path })} />
        ) : diffError ? (
          <div className="p-4">
            <GitInlineError message={diffError} retryLabel={t('git.diff.retry')} onRetry={onRetryDiff} />
          </div>
        ) : diff ? (
          <GitUnifiedDiff
            diff={diff}
            activeHunkIndex={activeHunkIndex}
            scrollPaneRef={scrollPaneRef}
            onSendToChat={onSendToChat}
          />
        ) : (
          <GitListEmpty
            icon={FileDiff}
            title={t('git.diff.notLoadedTitle')}
            description={t('git.diff.notLoadedDescription')}
          />
        )}
      </div>
    </section>
  );
}

type DiffLayoutMode = 'unified' | 'split';

interface SplitDiffPair {
  left: GitFileDiff['hunks'][number]['lines'][number] | null;
  right: GitFileDiff['hunks'][number]['lines'][number] | null;
}

function buildSplitHunkPairs(
  lines: readonly GitFileDiff['hunks'][number]['lines'][number][],
): SplitDiffPair[] {
  const pairs: SplitDiffPair[] = [];
  let index = 0;
  while (index < lines.length) {
    const current = lines[index];
    if (current.kind === 'context') {
      pairs.push({ left: current, right: current });
      index += 1;
      continue;
    }
    const deletions: GitFileDiff['hunks'][number]['lines'][number][] = [];
    const additions: GitFileDiff['hunks'][number]['lines'][number][] = [];
    while (index < lines.length && lines[index].kind === 'deletion') {
      deletions.push(lines[index]);
      index += 1;
    }
    while (index < lines.length && lines[index].kind === 'addition') {
      additions.push(lines[index]);
      index += 1;
    }
    const span = Math.max(deletions.length, additions.length);
    for (let offset = 0; offset < span; offset += 1) {
      pairs.push({
        left: deletions[offset] ?? null,
        right: additions[offset] ?? null,
      });
    }
  }
  return pairs;
}

function GitUnifiedDiff({
  diff,
  activeHunkIndex,
  scrollPaneRef,
  onSendToChat,
}: {
  diff: GitFileDiff;
  activeHunkIndex: number;
  scrollPaneRef: RefObject<HTMLDivElement | null>;
  onSendToChat?: (path: string, hunkHeader?: string) => void;
}) {
  const { t } = useI18n();
  const [diffMode, setDiffMode] = useState<DiffLayoutMode>('unified');
  const status = gitChangePresentation(diff.status);
  const area = gitChangeAreaPresentation(diff.area);
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
      <div className="shrink-0 border-b border-line-100 bg-surface-block-50 px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className={[
              'rounded-[5px] border px-1.5 py-0.5 text-[10px] font-semibold',
              changeToneClass(status.tone),
            ].join(' ')}>{status.code} · {t(status.labelKey)}</span>
            <span className="rounded-[5px] bg-surface px-1.5 py-0.5 text-[10px] text-ink-muted-500">{t(area.labelKey)}</span>
            <span className="font-mono text-[10.5px] font-semibold text-emerald-600">+{diff.additions}</span>
            <span className="font-mono text-[10.5px] font-semibold text-rose-600">-{diff.deletions}</span>
            {diff.binary ? <Binary size={13} className="text-ink-muted-500" aria-label={t('git.diff.binaryAria')} /> : null}
          </div>

          {!diff.binary && !diff.truncated && diff.hunks.length > 0 ? (
            <div className="inline-flex items-center rounded-[6px] border border-line-200 bg-surface p-0.5 text-[10.5px]">
              <button
                type="button"
                onClick={() => setDiffMode('unified')}
                aria-pressed={diffMode === 'unified'}
                className={[
                  'rounded-[4px] px-2 py-0.5 font-medium transition',
                  diffMode === 'unified'
                    ? 'nona-sky-pill-active font-semibold'
                    : 'text-ink-muted-500 hover:text-ink-800',
                ].join(' ')}
              >
                {t('git.diff.modeUnified')}
              </button>
              <button
                type="button"
                onClick={() => setDiffMode('split')}
                aria-pressed={diffMode === 'split'}
                className={[
                  'rounded-[4px] px-2 py-0.5 font-medium transition',
                  diffMode === 'split'
                    ? 'nona-sky-pill-active font-semibold'
                    : 'text-ink-muted-500 hover:text-ink-800',
                ].join(' ')}
              >
                {t('git.diff.modeSplit')}
              </button>
            </div>
          ) : null}
        </div>
        <p className="mt-1.5 break-all font-mono text-[11px] leading-4 text-ink-700">{diff.path}</p>
        {diff.oldPath ? (
          <p className="mt-1 break-all font-mono text-[10px] leading-4 text-ink-muted-400">
            {t('git.diff.renamedFrom', { path: diff.oldPath })}
          </p>
        ) : null}
        {diff.status === 'conflicted' ? (
          <div className="mt-2 flex items-start gap-2 rounded-[6px] border border-rose-200 bg-rose-50 px-2.5 py-2 text-[10px] leading-4 text-rose-700">
            <AlertTriangle size={13} className="mt-0.5 shrink-0" />
            {t('git.diff.conflictNote')}
          </div>
        ) : null}
      </div>

      {diff.binary || diff.truncated ? (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-6 text-center">
          <div className="max-w-md">
            <Binary size={28} className="mx-auto text-ink-muted-400" />
            <h3 className="mt-3 text-[13px] font-semibold text-ink-800">
              {diff.binary ? t('git.diff.binaryTitle') : t('git.diff.truncatedTitle')}
            </h3>
            <p className="mt-2 break-words text-[11px] leading-5 text-ink-muted-500">
              {diff.truncated ? t('git.diff.truncatedMessage') : diff.message}
            </p>
          </div>
        </div>
      ) : diff.hunks.length === 0 ? (
        <GitListEmpty
          icon={CheckCheck}
          title={t('git.diff.noTextTitle')}
          description={t('git.diff.noTextDescription')}
        />
      ) : diffMode === 'split' ? (
        <div ref={scrollPaneRef} className="min-h-0 min-w-0 flex-1 overflow-auto bg-surface-sunken" data-testid="git-diff-scroll-pane">
          <table
            className="w-max min-w-full table-fixed border-collapse font-mono text-[11px] leading-5"
            aria-label={t('git.diff.splitTableAria', { path: diff.path })}
          >
            <tbody>
              {diff.hunks.flatMap((hunk, hunkIndex) => {
                const pairs = buildSplitHunkPairs(hunk.lines);
                return [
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
                    <td colSpan={4} className="px-3 py-1">
                      <div className="flex items-center justify-between gap-3">
                        <span className="whitespace-pre">{hunk.header}</span>
                        {onSendToChat ? (
                          <button
                            type="button"
                            onClick={() => onSendToChat(diff.path, hunk.header)}
                            aria-label={t('git.sendToChat.hunkAria', { path: diff.path })}
                            className="inline-flex items-center gap-1 rounded border border-sky-300/70 bg-white/70 px-1.5 py-0.5 font-sans text-[10px] font-medium text-sky-800 transition hover:bg-white"
                          >
                            <MessageSquarePlus size={11} />
                            <span>{t('git.sendToChat.hunkLabel')}</span>
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>,
                  ...pairs.map((pair, pairIndex) => (
                    <tr key={`pair:${hunkIndex}:${pairIndex}`} className="border-b border-line-100/60">
                      <td className="w-10 select-none border-r border-line-100 px-1.5 text-right text-[10px] text-ink-muted-400">
                        {pair.left?.oldLine ?? ''}
                      </td>
                      <td
                        className={[
                          'w-1/2 whitespace-pre border-r border-line-200 px-2 text-[11px]',
                          pair.left ? diffLineClass(pair.left.kind) : 'bg-surface-raised/40',
                        ].join(' ')}
                      >
                        {pair.left ? `${diffLinePrefix(pair.left.kind)} ${pair.left.text || ' '}` : ' '}
                      </td>
                      <td className="w-10 select-none border-r border-line-100 px-1.5 text-right text-[10px] text-ink-muted-400">
                        {pair.right?.newLine ?? ''}
                      </td>
                      <td
                        className={[
                          'w-1/2 whitespace-pre px-2 text-[11px]',
                          pair.right ? diffLineClass(pair.right.kind) : 'bg-surface-raised/40',
                        ].join(' ')}
                      >
                        {pair.right ? `${diffLinePrefix(pair.right.kind)} ${pair.right.text || ' '}` : ' '}
                      </td>
                    </tr>
                  )),
                ];
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={scrollPaneRef} className="min-h-0 min-w-0 flex-1 overflow-auto bg-surface-sunken" data-testid="git-diff-scroll-pane">
          <table
            className="w-max min-w-full border-collapse font-mono text-[11px] leading-5"
            aria-label={t('git.diff.tableAria', { path: diff.path })}
          >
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
                  <td colSpan={4} className="px-3 py-1">
                    <div className="flex items-center justify-between gap-3">
                      <span className="whitespace-pre">{hunk.header}</span>
                      {onSendToChat ? (
                        <button
                          type="button"
                          onClick={() => onSendToChat(diff.path, hunk.header)}
                          aria-label={t('git.sendToChat.hunkAria', { path: diff.path })}
                          className="inline-flex items-center gap-1 rounded border border-sky-300/70 bg-white/70 px-1.5 py-0.5 font-sans text-[10px] font-medium text-sky-800 transition hover:bg-white"
                        >
                          <MessageSquarePlus size={11} />
                          <span>{t('git.sendToChat.hunkLabel')}</span>
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>,
                ...hunk.lines.map((line, lineIndex) => (
                  <tr key={`line:${hunkIndex}:${lineIndex}`} className={diffLineClass(line.kind)}>
                    <td className="w-12 select-none border-r border-line-100 px-2 text-right font-mono text-[10.5px] text-ink-muted-400">{line.oldLine ?? ''}</td>
                    <td className="w-12 select-none border-r border-line-100 px-2 text-right font-mono text-[10.5px] text-ink-muted-400">{line.newLine ?? ''}</td>
                    <td className="w-6 select-none px-1 text-center font-mono text-[11px] font-bold text-ink-muted-400">{diffLinePrefix(line.kind)}</td>
                    <td className="whitespace-pre pr-6 font-mono text-[11.5px]">{line.text || ' '}</td>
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
        active ? 'bg-surface text-ink-900 shadow-sm' : 'text-ink-muted-500 hover:bg-surface-panel hover:text-ink-700',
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
      <span className="rounded-full bg-surface-raised px-1.5 py-0.5 text-[9px] text-ink-muted-500">{count}</span>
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
      <button className="shrink-0 rounded-[5px] border border-rose-200 bg-surface px-2.5 py-1 font-medium hover:bg-rose-100" onClick={onRetry}>
        {retryLabel}
      </button>
    </div>
  );
}

function GitCenteredState({
  icon: Icon,
  iconClassName = 'text-ink-muted-500',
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
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[10px] bg-surface-raised">
          <Icon size={23} className={iconClassName} />
        </div>
        <h2 className="mt-4 text-[15px] font-semibold text-ink-900">{title}</h2>
        <p className="mt-2 text-[11px] leading-5 text-ink-muted-500">{description}</p>
      </div>
    </div>
  );
}

function GitRepositoryEmpty({ repository }: { repository: ScmWorkspaceSnapshot }) {
  const { t } = useI18n();
  const presentation = gitRepositoryStatePresentation(repository.repositoryState);
  return (
    <GitCenteredState
      icon={GitBranch}
      title={t(presentation.labelKey)}
      description={t(presentation.descriptionKey)}
    />
  );
}

function GitListLoading({ label }: { label: string }) {
  return (
    <div className="flex h-full min-h-40 items-center justify-center gap-2 px-4 text-center text-[11px] text-ink-muted-500" role="status" aria-live="polite">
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
        <Icon size={22} className="mx-auto text-ink-muted-400" />
        <h3 className="mt-3 text-[12px] font-semibold text-ink-800">{title}</h3>
        <p className="mt-1.5 text-[10px] leading-4 text-ink-muted-500">{description}</p>
      </div>
    </div>
  );
}

function GitUnavailable({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center px-8 pb-24 text-center">
      <div className="max-w-md">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[10px] bg-surface-raised text-ink-muted-500">
          <GitBranch size={24} />
        </div>
        <h1 className="mt-4 text-[17px] font-semibold text-ink-900">{title}</h1>
        <p className="mt-2 break-all text-[12px] leading-5 text-ink-muted-500">{description}</p>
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
  return 'border-line-200 bg-surface-base text-ink-muted-600';
}

function changeToneClass(tone: ReturnType<typeof gitChangePresentation>['tone']): string {
  if (tone === 'emerald') return 'border-emerald-200 bg-emerald-50 text-emerald-700';
  if (tone === 'sky') return 'border-sky-200 bg-sky-50 text-sky-700';
  if (tone === 'amber') return 'border-amber-200 bg-amber-50 text-amber-700';
  if (tone === 'rose') return 'border-rose-200 bg-rose-50 text-rose-700';
  if (tone === 'violet') return 'border-violet-200 bg-violet-50 text-violet-700';
  return 'border-line-200 bg-surface-base text-ink-muted-600';
}

function diffLineClass(kind: 'context' | 'addition' | 'deletion'): string {
  if (kind === 'addition') return 'bg-emerald-50/80 text-emerald-950';
  if (kind === 'deletion') return 'bg-rose-50/80 text-rose-950';
  return 'text-ink-700';
}

function diffLinePrefix(kind: 'context' | 'addition' | 'deletion'): string {
  if (kind === 'addition') return '+';
  if (kind === 'deletion') return '-';
  return ' ';
}
