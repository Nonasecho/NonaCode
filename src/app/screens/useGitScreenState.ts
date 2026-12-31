import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type Workspace } from '../../domain/workspace';
import { discardGitChangeInput, gitDiffInput, gitHistoryInput, gitReviewScopeInput, mergeGitHistorySnapshots, scmScopeInput, setGitChangeViewedInput, type GitFileDiff, type GitHistorySnapshot, type GitReviewState, type ScmWorkspaceSnapshot } from '../../domain/workspaceGit';
import { withGitRemoteTimeout } from '../../features/git/gitRemoteTimeout';
import { WorkspaceGitController } from '../../features/git/WorkspaceGitController';
import { type GitViewState, type WorkspaceGitTarget } from '../../features/git/gitViewState';
import { gitRemoteNotice as createGitRemoteNotice, localizeGitRemoteMessage, type GitRemoteNotice } from '../../shared/gitMessage';
import type { Translate } from '../../i18n';
import type { AppServices } from '../createAppServices';

/**
 * State for the Git screen, lifted out of `AppShell`.
 *
 * Same shape and same reasoning as `useFilesScreenState`: the shell calls the hook
 * because the Git pane's projections have to survive a navigation away, and because
 * the shell renders the remote-confirm dialog and switches views, neither of which a
 * child component could do for itself.
 *
 * The view takes a single `GitViewState` (#7). The one value the hook cannot compute itself —
 * `onShowInFiles`, which jumps to the Files pane and therefore needs both screens — comes back
 * in as an input instead of being spread on at the call site.
 */
export interface GitScreenStateInput {
  services: AppServices;
  t: Translate;
  /** Whether the Git view is the active view; drives the initial repository load. */
  active: boolean;
  activeWorkspace: Workspace | null;
  /** Shared with the shell: the Git callbacks read the same path ref. */
  activeWorkspacePathRef: { current: string | null };
  /** Cross-screen action owned by the shell: open a changed file in the Files pane. */
  onShowInFiles: (path: string) => void;
  /** Cross-screen action owned by the shell: quote a changed file or diff hunk into the ChatComposer. */
  onSendToChat?: (path: string, hunkHeader?: string) => void;
}

export interface GitScreenState {
  /** The view's single state prop. */
  viewState: GitViewState;
  /** The shell renders its confirm dialog from this pending request. */
  remoteConfirm: { message: string; resolve: (confirmed: boolean) => void } | null;
  resolveRemoteConfirm: (confirmed: boolean) => void;
  /** Clears the projection; called when the active workspace changes. */
  reset: (nextActive: Workspace | null) => void;
  /** Silently refreshes Git status/diff when an agent turn finishes or conversation/worktree changes. */
  notifyExternalChange: (resetInspectedBranch?: boolean) => void;
}

export function useGitScreenState({
  services,
  t,
  active,
  activeWorkspace,
  activeWorkspacePathRef,
  onShowInFiles,
  onSendToChat,
}: GitScreenStateInput): GitScreenState {
  const [gitRepository, setGitRepository] = useState<ScmWorkspaceSnapshot | null>(null);
  const [gitHistory, setGitHistory] = useState<GitHistorySnapshot | null>(null);
  const [gitTarget, setGitTarget] = useState<WorkspaceGitTarget | null>(null);
  const [gitSelectedChangeId, setGitSelectedChangeId] = useState<string | null>(null);
  const [gitDiff, setGitDiff] = useState<GitFileDiff | null>(null);
  const [gitReview, setGitReview] = useState<GitReviewState | null>(null);
  const [gitRepositoryLoading, setGitRepositoryLoading] = useState(false);
  const [gitHistoryLoading, setGitHistoryLoading] = useState(false);
  const [gitDiffLoading, setGitDiffLoading] = useState(false);
  const [gitReviewLoading, setGitReviewLoading] = useState(false);
  const [gitViewedMutationPending, setGitViewedMutationPending] = useState(false);
  const [gitDiscardPending, setGitDiscardPending] = useState(false);
  const [gitRemoteOpPending, setGitRemoteOpPending] = useState<'refresh' | 'pull' | 'push' | null>(null);
  const [gitRemoteNotice, setGitRemoteNotice] = useState<GitRemoteNotice | null>(null);
  const [gitRemoteConfirm, setGitRemoteConfirm] = useState<{
    message: string;
    resolve: (confirmed: boolean) => void;
  } | null>(null);
  const [gitRepositoryError, setGitRepositoryError] = useState<string | null>(null);
  const [gitHistoryError, setGitHistoryError] = useState<string | null>(null);
  const [gitDiffError, setGitDiffError] = useState<string | null>(null);
  const [gitReviewError, setGitReviewError] = useState<string | null>(null);
  const gitLoadedOnceRef = useRef(false);
  const gitInspectedBranchRef = useRef<string | null>(null);
  const gitTargetRef = useRef<WorkspaceGitTarget | null>(null);
  const gitSelectedChangeIdRef = useRef<string | null>(null);
  const gitTargetChangeIdsRef = useRef(new Set<string>());
  const gitRepositoryRequestRef = useRef(0);
  const gitHistoryRequestRef = useRef(0);
  const gitDiffRequestRef = useRef(0);
  const gitReviewRequestRef = useRef(0);
  const gitReviewRef = useRef<GitReviewState | null>(null);
  useEffect(() => {
    if (gitReview) gitReviewRef.current = gitReview;
  }, [gitReview]);
  const workspaceGitController = useMemo(
    () => new WorkspaceGitController(services.scm, services.gitReview),
    [services.gitReview, services.scm],
  );
  const workspaceGitCapabilities = useMemo(
    () => workspaceGitController.getCapabilities(),
    [workspaceGitController],
  );
  const clearGitProjection = useCallback((workspacePath: string | null) => {
    gitLoadedOnceRef.current = false;
    workspaceGitController.setActiveWorkspacePath(workspacePath);
    workspaceGitController.setInspectionBranch(null);
    workspaceGitController.setReviewTarget(null);
    workspaceGitController.setSelectedChangeId(null);
    gitInspectedBranchRef.current = null;
    gitTargetRef.current = null;
    gitSelectedChangeIdRef.current = null;
    gitTargetChangeIdsRef.current = new Set();
    gitRepositoryRequestRef.current += 1;
    gitHistoryRequestRef.current += 1;
    gitDiffRequestRef.current += 1;
    gitReviewRequestRef.current += 1;
    setGitRepository(null);
    setGitHistory(null);
    setGitTarget(null);
    setGitSelectedChangeId(null);
    setGitDiff(null);
    setGitReview(null);
    gitReviewRef.current = null;
    setGitRepositoryLoading(false);
    setGitHistoryLoading(false);
    setGitDiffLoading(false);
    setGitReviewLoading(false);
    setGitViewedMutationPending(false);
    setGitRepositoryError(null);
    setGitHistoryError(null);
    setGitDiffError(null);
    setGitReviewError(null);
  }, [workspaceGitController]);

  const loadGitDiff = useCallback(async (
    workspacePath: string,
    branchName: string,
    target: WorkspaceGitTarget,
    changeId: string,
  ) => {
    const request = ++gitDiffRequestRef.current;
    setGitDiff(null);
    setGitDiffLoading(true);
    setGitDiffError(null);
    try {
      const result = await workspaceGitController.loadDiff(gitDiffInput(
        workspacePath,
        branchName,
        target.kind,
        target.id,
        changeId,
      ));
      if (result === null || request !== gitDiffRequestRef.current) return;
      setGitDiff(result);
      setGitDiffError(null);
    } catch (cause) {
      if (request === gitDiffRequestRef.current) {
        setGitDiff(null);
        setGitDiffError(t('shell.error.gitDiffLoad'));
      }
    } finally {
      if (request === gitDiffRequestRef.current) setGitDiffLoading(false);
    }
  }, [t, workspaceGitController]);

  const applyGitCommitChanges = useCallback((
    workspacePath: string,
    branchName: string,
    target: WorkspaceGitTarget,
    review: GitReviewState,
  ) => {
    // History stays light (no per-commit tree diffs); the review for a commit
    // target carries its full file list. Enrich the matching history commit so
    // the row and file list reflect real counts, keep the selection guard set
    // in sync, and auto-select the first change when the first selection had
    // to pass an empty list.
    if (target.kind !== 'commit') return;
    const changeIds = review.changes.map((change) => change.id);
    if (gitTargetRef.current?.kind === 'commit' && gitTargetRef.current.id === target.id) {
      gitTargetChangeIdsRef.current = new Set(changeIds);
      const selected = gitSelectedChangeIdRef.current;
      if (selected === null && changeIds.length > 0) {
        const changeId = changeIds[0];
        workspaceGitController.setSelectedChangeId(changeId);
        gitSelectedChangeIdRef.current = changeId;
        setGitSelectedChangeId(changeId);
        void loadGitDiff(workspacePath, branchName, target, changeId);
      } else if (selected !== null && !gitTargetChangeIdsRef.current.has(selected)) {
        workspaceGitController.setSelectedChangeId(null);
        gitSelectedChangeIdRef.current = null;
        setGitSelectedChangeId(null);
      }
    }
    setGitHistory((current) => {
      if (!current) return current;
      let updated = false;
      const commits = current.commits.map((commit) => {
        if (commit.hash !== target.id) return commit;
        updated = true;
        const additions = review.changes.reduce((total, change) => total + change.additions, 0);
        const deletions = review.changes.reduce((total, change) => total + change.deletions, 0);
        return { ...commit, additions, deletions, changes: review.changes };
      });
      return updated ? { ...current, commits } : current;
    });
  }, [loadGitDiff, workspaceGitController]);

  const loadGitReview = useCallback(async (
    workspacePath: string,
    branchName: string,
    target: WorkspaceGitTarget,
  ) => {
    const request = ++gitReviewRequestRef.current;
    setGitReview(null);
    setGitReviewLoading(true);
    setGitReviewError(null);
    try {
      const result = await workspaceGitController.loadReview(gitReviewScopeInput(
        workspacePath,
        branchName,
        target.kind,
        target.id,
      ));
      if (result === null || request !== gitReviewRequestRef.current) return;
      const latestReview = gitReviewRef.current;
      const sameTarget = latestReview !== null
        && latestReview.targetKind === result.targetKind
        && latestReview.targetId === result.targetId;
      if (sameTarget && result.revision < latestReview.revision) return;
      gitReviewRef.current = result;
      setGitReview(result);
      setGitReviewError(null);
      applyGitCommitChanges(workspacePath, branchName, target, result);
    } catch (cause) {
      if (request === gitReviewRequestRef.current) {
        setGitReview(null);
        setGitReviewError(t('shell.error.gitReviewLoad'));
      }
    } finally {
      if (request === gitReviewRequestRef.current) setGitReviewLoading(false);
    }
  }, [applyGitCommitChanges, t, workspaceGitController]);

  const activateGitTarget = useCallback(async (
    workspacePath: string,
    branchName: string,
    target: WorkspaceGitTarget,
    changes: readonly { id: string }[],
    preferredChangeId: string | null = null,
  ) => {
    if (!workspaceGitController.isActiveBranch(workspacePath, branchName)) return;
    const targetChangeIds = new Set(changes.map((change) => change.id));
    const selectedChangeId = preferredChangeId && targetChangeIds.has(preferredChangeId)
      ? preferredChangeId
      : changes[0]?.id ?? null;
    const nextTarget = { ...target };
    workspaceGitController.setReviewTarget(nextTarget);
    workspaceGitController.setSelectedChangeId(selectedChangeId);
    gitTargetRef.current = nextTarget;
    gitSelectedChangeIdRef.current = selectedChangeId;
    gitTargetChangeIdsRef.current = targetChangeIds;
    setGitTarget(nextTarget);
    setGitSelectedChangeId(selectedChangeId);
    setGitViewedMutationPending(false);

    if (selectedChangeId === null) {
      gitDiffRequestRef.current += 1;
      setGitDiff(null);
      setGitDiffLoading(false);
      setGitDiffError(null);
      await loadGitReview(workspacePath, branchName, nextTarget);
      return;
    }

    await Promise.all([
      loadGitReview(workspacePath, branchName, nextTarget),
      loadGitDiff(workspacePath, branchName, nextTarget, selectedChangeId),
    ]);
  }, [loadGitDiff, loadGitReview, workspaceGitController]);

  const loadGitHistory = useCallback(async (workspacePath: string, branchName: string) => {
    const request = ++gitHistoryRequestRef.current;
    setGitHistoryLoading(true);
    setGitHistoryError(null);
    try {
      const result = await workspaceGitController.loadHistory(gitHistoryInput(workspacePath, branchName));
      if (result === null || request !== gitHistoryRequestRef.current) return;
      // Preserve commit file lists the review projection already enriched:
      // backend history is light (`changes: []`) and a reload must not blank
      // the file list of the commit the user is inspecting.
      setGitHistory((current) => mergeGitHistorySnapshots(current, result));
      setGitHistoryError(null);
    } catch (cause) {
      if (request === gitHistoryRequestRef.current) {
        setGitHistory(null);
        setGitHistoryError(t('shell.error.gitHistoryLoad'));
      }
    } finally {
      if (request === gitHistoryRequestRef.current) setGitHistoryLoading(false);
    }
  }, [t, workspaceGitController]);

  const loadGitRepository = useCallback(async (
    workspacePath: string,
    branchName: string | null,
  ) => {
    const request = ++gitRepositoryRequestRef.current;
    workspaceGitController.setActiveWorkspacePath(workspacePath);
    workspaceGitController.setInspectionBranch(branchName);
    workspaceGitController.setReviewTarget(null);
    workspaceGitController.setSelectedChangeId(null);
    gitInspectedBranchRef.current = branchName;
    gitTargetRef.current = null;
    gitSelectedChangeIdRef.current = null;
    gitTargetChangeIdsRef.current = new Set();
    gitHistoryRequestRef.current += 1;
    gitDiffRequestRef.current += 1;
    gitReviewRequestRef.current += 1;
    setGitRepository(null);
    setGitHistory(null);
    setGitTarget(null);
    setGitSelectedChangeId(null);
    setGitDiff(null);
    setGitReview(null);
    gitReviewRef.current = null;
    setGitRepositoryLoading(true);
    setGitHistoryLoading(false);
    setGitDiffLoading(false);
    setGitReviewLoading(false);
    setGitViewedMutationPending(false);
    setGitRepositoryError(null);
    setGitHistoryError(null);
    setGitDiffError(null);
    setGitReviewError(null);

    try {
      const result = await workspaceGitController.loadRepository(scmScopeInput(workspacePath, branchName));
      if (result === null || request !== gitRepositoryRequestRef.current) return false;
      gitLoadedOnceRef.current = true;
      setGitRepository(result);
      setGitRepositoryError(null);

      if (result.repositoryState === 'no-repository' || result.inspectedBranch === null) {
        gitInspectedBranchRef.current = null;
        workspaceGitController.setInspectionBranch(null);
        return;
      }

      const inspectedBranch = result.inspectedBranch;
      gitInspectedBranchRef.current = inspectedBranch;
      workspaceGitController.setInspectionBranch(inspectedBranch);
      const target: WorkspaceGitTarget = {
        kind: 'working-tree',
        id: String(result.generation),
      };
      void loadGitHistory(workspacePath, inspectedBranch);
      void activateGitTarget(workspacePath, inspectedBranch, target, result.changes);
    } catch (cause) {
      if (request === gitRepositoryRequestRef.current) {
        setGitRepository(null);
        setGitRepositoryError(t('shell.error.gitRepositoryLoad'));
      }
    } finally {
      if (request === gitRepositoryRequestRef.current) setGitRepositoryLoading(false);
    }
  }, [activateGitTarget, loadGitHistory, t, workspaceGitController]);

  const refreshGitRepository = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    if (!workspacePath) return;
    void loadGitRepository(workspacePath, gitInspectedBranchRef.current);
  }, [loadGitRepository]);

  // Silent refresh used by pull / push / refresh: refetch the repository
  // snapshot and history WITHOUT clearing existing state or flashing a loading
  // state, so the UI keeps its content and only the branch/list data updates.
  const silentlyRefreshGit = useCallback(async (workspacePath: string, branchName: string | null): Promise<boolean> => {
    const request = ++gitRepositoryRequestRef.current;
    try {
      const result = await workspaceGitController.loadRepository(scmScopeInput(workspacePath, branchName));
      if (result === null || request !== gitRepositoryRequestRef.current) return false;
      setGitRepository(result);
      setGitRepositoryError(null);
      if (result.repositoryState === 'no-repository' || result.inspectedBranch === null) return false;
      const inspected = result.inspectedBranch;
      gitInspectedBranchRef.current = inspected;
      workspaceGitController.setInspectionBranch(inspected);
      const histRequest = ++gitHistoryRequestRef.current;
      try {
        const history = await workspaceGitController.loadHistory(gitHistoryInput(workspacePath, inspected));
        if (history !== null && histRequest === gitHistoryRequestRef.current) {
          setGitHistory((current) => mergeGitHistorySnapshots(current, history));
          setGitHistoryError(null);
        }
      } catch (error) {
        if (histRequest === gitHistoryRequestRef.current) setGitHistoryError(t('shell.error.gitHistoryLoad'));
      }
      // Re-resolve the review target against the fresh snapshot. A
      // working-tree target is re-activated with the fresh generation and the
      // preserved selection: pull/refresh may have changed file contents and
      // the generation, so the review and diff must reload. A commit target
      // is immutable; keep it as-is.
      const target = gitTargetRef.current;
      if (!target || target.kind === 'working-tree') {
        await activateGitTarget(
          workspacePath,
          inspected,
          { kind: 'working-tree', id: String(result.generation) },
          result.changes,
          target?.kind === 'working-tree' ? gitSelectedChangeIdRef.current : null,
        );
      }
      return true;
    } catch (error) {
      if (request === gitRepositoryRequestRef.current) setGitRepositoryError(t('shell.error.gitRepositoryLoad'));
      return false;
    }
  }, [activateGitTarget, t, workspaceGitController]);

  const retryGitReview = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    const target = gitTargetRef.current;
    if (workspacePath && branchName && target) {
      void loadGitReview(workspacePath, branchName, { ...target });
    }
  }, [loadGitReview]);

  const retryGitHistory = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    if (workspacePath && branchName) void loadGitHistory(workspacePath, branchName);
  }, [loadGitHistory]);

  const selectGitBranch = useCallback((branchName: string) => {
    const workspacePath = activeWorkspacePathRef.current;
    if (!workspacePath || !branchName) return;
    void loadGitRepository(workspacePath, branchName);
  }, [loadGitRepository]);

  const selectGitWorkingTree = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    if (!workspacePath || !branchName || !gitRepository) return;
    void activateGitTarget(
      workspacePath,
      branchName,
      { kind: 'working-tree', id: String(gitRepository.generation) },
      gitRepository.changes,
      gitTargetRef.current?.kind === 'working-tree' ? gitSelectedChangeIdRef.current : null,
    );
  }, [activateGitTarget, gitRepository]);

  const selectGitCommit = useCallback((commitHash: string) => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    const commit = gitHistory?.commits.find((candidate) => candidate.hash === commitHash);
    if (!workspacePath || !branchName || !commit) return;
    void activateGitTarget(
      workspacePath,
      branchName,
      { kind: 'commit', id: commit.hash },
      commit.changes,
      gitTargetRef.current?.kind === 'commit' && gitTargetRef.current.id === commit.hash
        ? gitSelectedChangeIdRef.current
        : null,
    );
  }, [activateGitTarget, gitHistory]);

  const selectGitChange = useCallback((changeId: string) => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    const target = gitTargetRef.current;
    if (
      !workspacePath
      || !branchName
      || !target
      || !gitTargetChangeIdsRef.current.has(changeId)
    ) return;
    workspaceGitController.setSelectedChangeId(changeId);
    gitSelectedChangeIdRef.current = changeId;
    setGitSelectedChangeId(changeId);
    setGitViewedMutationPending(false);
    void Promise.all([
      loadGitDiff(workspacePath, branchName, target, changeId),
      loadGitReview(workspacePath, branchName, target),
    ]);
  }, [loadGitDiff, loadGitReview, workspaceGitController]);

  const retryGitDiff = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    const target = gitTargetRef.current;
    const changeId = gitSelectedChangeIdRef.current;
    if (workspacePath && branchName && target && changeId) {
      void loadGitDiff(workspacePath, branchName, target, changeId);
    }
  }, [loadGitDiff]);

  const toggleGitViewed = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    const target = gitTargetRef.current;
    const changeId = gitSelectedChangeIdRef.current;
    if (
      !workspacePath
      || !branchName
      || !target
      || !changeId
      || !gitReview
      || gitViewedMutationPending
    ) return;
    const viewed = gitReview.viewedChangeIds.includes(changeId);
    const request = ++gitReviewRequestRef.current;
    setGitViewedMutationPending(true);
    // A pending review load (e.g. the one `selectGitChange` fired) is now
    // superseded; its guarded finally can no longer clear `gitReviewLoading`,
    // so the toggle — the newest review operation — clears it here. Otherwise
    // the flag stays stuck and the viewed button stays disabled after the
    // mutation settles.
    setGitReviewLoading(false);
    setGitReviewError(null);
    void workspaceGitController.setViewed(setGitChangeViewedInput(
      workspacePath,
      branchName,
      target.kind,
      target.id,
      changeId,
      !viewed,
    )).then((result) => {
      if (result && request === gitReviewRequestRef.current) {
        gitReviewRef.current = result;
        setGitReview(result);
      }
    }).catch((cause) => {
      if (request === gitReviewRequestRef.current) setGitReviewError(t('shell.error.gitReviewUpdate'));
    }).finally(() => {
      if (request === gitReviewRequestRef.current) setGitViewedMutationPending(false);
    });
  }, [gitReview, gitViewedMutationPending, t, workspaceGitController]);

  const autoMarkGitChangeViewed = useCallback((changeId: string) => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    const target = gitTargetRef.current;
    if (!workspacePath || !branchName || !target) return;
    if (gitReviewRef.current?.viewedChangeIds.includes(changeId)) return;
    void workspaceGitController.setViewed(setGitChangeViewedInput(
      workspacePath,
      branchName,
      target.kind,
      target.id,
      changeId,
      true,
    )).then((result) => {
      const latestReview = gitReviewRef.current;
      const sameTarget = latestReview !== null
        && result !== null
        && latestReview.targetKind === result.targetKind
        && latestReview.targetId === result.targetId;
      if (
        result
        && workspacePath === activeWorkspacePathRef.current
        && branchName === gitInspectedBranchRef.current
        && target.kind === gitTargetRef.current?.kind
        && target.id === gitTargetRef.current?.id
        && (!latestReview || !sameTarget || result.revision >= latestReview.revision)
      ) {
        gitReviewRef.current = result;
        setGitReview(result);
        setGitReviewError(null);
      }
    }).catch((cause) => {
      if (workspacePath === activeWorkspacePathRef.current && branchName === gitInspectedBranchRef.current) {
        setGitReviewError(t('shell.error.gitReviewUpdate'));
      }
    });
  }, [t, workspaceGitController]);

  const discardGitChange = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    const target = gitTargetRef.current;
    const changeId = gitSelectedChangeIdRef.current;
    if (!workspacePath || !branchName || !target || !changeId || target.kind !== 'working-tree') return;
    setGitDiscardPending(true);
    setGitReviewError(null);
    void workspaceGitController.discardChange(
      discardGitChangeInput(workspacePath, branchName, target.id, changeId),
    ).then(() => {
      // Silent refresh keeps the pane stable and re-activates the working
      // tree against the fresh snapshot (the discarded entry is gone).
      if (target === gitTargetRef.current) void silentlyRefreshGit(workspacePath, branchName);
    }).catch((cause) => {
      if (target === gitTargetRef.current) setGitReviewError(t('shell.error.gitDiscard'));
    }).finally(() => {
      if (target === gitTargetRef.current) setGitDiscardPending(false);
    });
  }, [silentlyRefreshGit, t, workspaceGitController]);

  const requestGitRemoteConfirm = useCallback((message: string): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      setGitRemoteConfirm({ message, resolve });
    });
  }, []);

  // --- Remote operations (pull / push / refresh) ---

  const runGitRemote = useCallback((
    key: 'pull' | 'push',
    confirmMessage: string | null,
  ) => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    if (!workspacePath || !branchName) return;
    void (async () => {
      if (confirmMessage) {
        const ok = await requestGitRemoteConfirm(confirmMessage);
        if (!ok) return;
      }
      setGitRemoteOpPending(key);
      setGitRemoteNotice(null);
      try {
        const result = await withGitRemoteTimeout((async () => {
          if (key === 'pull') {
            return workspaceGitController.pullRemote(workspacePath, branchName);
          }
          return workspaceGitController.pushRemote(workspacePath, branchName);
        })(), t('git.notice.timeout'));
        if (workspacePath === activeWorkspacePathRef.current && branchName === gitInspectedBranchRef.current) {
          // Silent refresh: update data without flickering a loading state.
          await silentlyRefreshGit(workspacePath, branchName);
          if (result.success) {
            const text = key === 'pull'
              ? (localizeGitRemoteMessage(result.message, 'pull', t) || t('git.notice.pullDone'))
              : (localizeGitRemoteMessage(result.message, 'push', t) || t('git.notice.pushDone'));
            setGitRemoteNotice(createGitRemoteNotice(text, 'success'));
          } else {
            setGitRemoteNotice(createGitRemoteNotice(t('shell.error.gitRemote'), 'error'));
          }
        }
      } catch (cause) {
        if (workspacePath === activeWorkspacePathRef.current && branchName === gitInspectedBranchRef.current) {
          const message = cause instanceof Error && cause.message === t('git.notice.timeout')
            ? cause.message
            : t('shell.error.gitRemote');
          setGitRemoteNotice(createGitRemoteNotice(message, 'error'));
        }
      } finally {
        if (workspacePath === activeWorkspacePathRef.current && branchName === gitInspectedBranchRef.current) {
          setGitRemoteOpPending(null);
        }
      }
    })();
  }, [requestGitRemoteConfirm, silentlyRefreshGit, t, workspaceGitController]);

  const refreshGitStatus = useCallback(() => {
    const workspacePath = activeWorkspacePathRef.current;
    const branchName = gitInspectedBranchRef.current;
    if (!workspacePath || !branchName) return;
    setGitRemoteOpPending('refresh');
    void withGitRemoteTimeout(silentlyRefreshGit(workspacePath, branchName), t('git.notice.refreshTimeout'))
      .then((ok) => {
        if (ok && workspacePath === activeWorkspacePathRef.current && branchName === gitInspectedBranchRef.current) {
          setGitRemoteNotice(createGitRemoteNotice(t('git.notice.refreshed'), 'success'));
        }
      })
      .catch((cause) => {
        if (workspacePath === activeWorkspacePathRef.current && branchName === gitInspectedBranchRef.current) {
          const message = cause instanceof Error && cause.message === t('git.notice.refreshTimeout')
            ? cause.message
            : t('shell.error.gitRefresh');
          setGitRemoteNotice(createGitRemoteNotice(message, 'error'));
        }
      })
      .finally(() => {
        if (workspacePath === activeWorkspacePathRef.current && branchName === gitInspectedBranchRef.current) {
          setGitRemoteOpPending(null);
        }
      });
  }, [silentlyRefreshGit, t]);
  useEffect(() => {
    if (!active) return;
    if (!activeWorkspace || activeWorkspace.status !== 'available') {
      clearGitProjection(null);
      return;
    }
    void loadGitRepository(activeWorkspace.path, gitInspectedBranchRef.current);
    // Depend on the workspace identity (path/status), not the catalog object:
    // unrelated catalog refreshes must not reset the whole Git projection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, activeWorkspace?.path, activeWorkspace?.status, clearGitProjection, loadGitRepository]);
  const pullRemote = useCallback(() => {
    void runGitRemote('pull', t('git.confirm.pullMessage'));
  }, [runGitRemote, t]);
  const pushRemote = useCallback(() => {
    void runGitRemote('push', t('git.confirm.pushMessage'));
  }, [runGitRemote, t]);
  const dismissRemoteNotice = useCallback(() => {
    setGitRemoteNotice(null);
  }, []);


  const resolveRemoteConfirm = useCallback((confirmed: boolean) => {
    gitRemoteConfirm?.resolve(confirmed);
    setGitRemoteConfirm(null);
  }, [gitRemoteConfirm]);

  const reset = useCallback((nextActive: Workspace | null) => {
    clearGitProjection(nextActive?.status === 'available' ? nextActive.path : null);
  }, [clearGitProjection]);

  const notifyExternalChange = useCallback((resetInspectedBranch = false) => {
    if (!active && !gitLoadedOnceRef.current) return;
    const workspacePath = activeWorkspacePathRef.current;
    if (!workspacePath) return;
    if (resetInspectedBranch) {
      gitInspectedBranchRef.current = null;
      workspaceGitController.setInspectionBranch(null);
    }
    void silentlyRefreshGit(
      workspacePath,
      resetInspectedBranch ? null : gitInspectedBranchRef.current,
    );
  }, [active, activeWorkspacePathRef, silentlyRefreshGit, workspaceGitController]);

  const viewState: GitViewState = {
    workspace: activeWorkspace,
    capabilities: workspaceGitCapabilities,
    repository: gitRepository,
    history: gitHistory,
    target: gitTarget,
    selectedChangeId: gitSelectedChangeId,
    diff: gitDiff,
    review: gitReview,
    remoteOpPending: gitRemoteOpPending,
    remoteNotice: gitRemoteNotice,
    loading: {
      repository: gitRepositoryLoading,
      history: gitHistoryLoading,
      diff: gitDiffLoading,
      review: gitReviewLoading,
      viewedMutation: gitViewedMutationPending,
      discard: gitDiscardPending,
    },
    errors: {
      repository: gitRepositoryError,
      history: gitHistoryError,
      diff: gitDiffError,
      review: gitReviewError,
    },
    actions: {
      onRefresh: refreshGitStatus,
      onPullRemote: pullRemote,
      onPushRemote: pushRemote,
      onDismissRemoteNotice: dismissRemoteNotice,
      onRetryRepository: refreshGitRepository,
      onRetryHistory: retryGitHistory,
      onRetryDiff: retryGitDiff,
      onRetryReview: retryGitReview,
      onSelectBranch: selectGitBranch,
      onSelectWorkingTree: selectGitWorkingTree,
      onSelectCommit: selectGitCommit,
      onSelectChange: selectGitChange,
      onToggleViewed: toggleGitViewed,
      onAutoMarkViewed: autoMarkGitChangeViewed,
      onDiscardChange: discardGitChange,
      onShowInFiles,
      onSendToChat,
    },
  };

  return {
    viewState,
    remoteConfirm: gitRemoteConfirm,
    resolveRemoteConfirm,
    reset,
    notifyExternalChange,
  };
}