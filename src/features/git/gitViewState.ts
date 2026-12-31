import type { GitRemoteNotice } from '../../shared/gitMessage';
import type { Workspace } from '../../domain/workspace';
import type {
  GitFileDiff,
  GitHistorySnapshot,
  GitReviewCapabilities,
  GitReviewState,
  GitReviewTargetKind,
  ScmCapabilities,
  ScmWorkspaceSnapshot,
} from '../../domain/workspaceGit';

/** What the Git pane is currently inspecting: the working tree or one commit. */
export interface WorkspaceGitTarget {
  kind: GitReviewTargetKind;
  id: string;
}

/** The two capability snapshots the pane renders (source/access/persistence + review support). */
export interface WorkspaceGitCapabilities {
  scm: ScmCapabilities;
  review: GitReviewCapabilities;
}

/**
 * The Git view's whole input, in the four-part shape (`data` / `loading` / `errors` / `actions`)
 * that the feature views share: `MemoryBrowserState` and `SkillsLibraryState` pass a single
 * `state` object too, and `WorkspaceGitView` used to be the outlier with ~30 loose props.
 *
 * The data fields stay at the top level (they are the ones a test overrides most often); the
 * three groups whose members would otherwise be unreadable at the call site — six loading flags,
 * four error slots and sixteen callbacks — are nested.
 */
export interface GitViewState {
  workspace: Workspace | null;
  capabilities: WorkspaceGitCapabilities;
  repository: ScmWorkspaceSnapshot | null;
  history: GitHistorySnapshot | null;
  target: WorkspaceGitTarget | null;
  selectedChangeId: string | null;
  diff: GitFileDiff | null;
  review: GitReviewState | null;
  remoteOpPending: 'refresh' | 'pull' | 'push' | null;
  remoteNotice: GitRemoteNotice | null;
  loading: {
    repository: boolean;
    history: boolean;
    diff: boolean;
    review: boolean;
    viewedMutation: boolean;
    discard: boolean;
  };
  errors: {
    repository: string | null;
    history: string | null;
    diff: string | null;
    review: string | null;
  };
  actions: {
    onRefresh: () => void;
    onPullRemote: () => void;
    onPushRemote: () => void;
    onDismissRemoteNotice: () => void;
    onRetryRepository: () => void;
    onRetryHistory: () => void;
    onRetryDiff: () => void;
    onRetryReview: () => void;
    onSelectBranch: (branchName: string) => void;
    onSelectWorkingTree: () => void;
    onSelectCommit: (commitHash: string) => void;
    onSelectChange: (changeId: string) => void;
    onToggleViewed: () => void;
    onAutoMarkViewed: (changeId: string) => void;
    onDiscardChange: () => void;
    /** Opens the changed file in the Files pane; cross-screen, so `useGitScreenState` takes it as an input. */
    onShowInFiles: (path: string) => void;
    /** Quotes a changed file or diff hunk directly into the active chat composer. */
    onSendToChat?: (path: string, hunkHeader?: string) => void;
  };
}

