/**
 * The workspace git domain model. Re-exports only: callers keep importing the former path,
 * and every symbol that was public before the split is public after it.
 */
export { tauriScmCapabilities, tauriGitReviewCapabilities, type GitRepositoryState, type GitChangeArea, type GitChangeStatus, type GitReviewTargetKind, type GitDiffLineKind, type ScmCapabilities, type GitReviewCapabilities, type GitBranch, type GitChange, type GitChangeCounts, type ScmWorkspaceSnapshot, type GitCommit, type GitHistorySnapshot, type GitDiffLine, type GitDiffHunk, type GitFileDiff, type GitReviewState, type ScmScopeInput, type GitHistoryInput, type GitReviewScopeInput, type GitDiffInput, type SetGitChangeViewedInput, type DiscardGitChangeInput, type GitChangePresentation, type GitStatePresentation, type GitRemoteOpInput, type GitRemoteOpResult, type GitChangeDisplayPath } from './types';
export { MAX_GIT_DIFF_RENDER_BYTES, MAX_GIT_DIFF_RENDER_LINES } from './constraints';
export { buildGitTextDiffHunks, gitDiffLineCounts } from './diff';
export { scmScopeInput, gitHistoryInput, gitReviewScopeInput, gitDiffInput, setGitChangeViewedInput, discardGitChangeInput, gitRemoteOpInput, cloneGitRemoteOpResult, gitChangePresentation, gitChangeAreaPresentation, gitWorkingTreeAreas, gitRepositoryStatePresentation, gitReviewTargetPresentation, compareGitChanges, gitChangeDisplayPath, gitChangeCounts, cloneGitBranch, cloneGitChange, cloneScmWorkspaceSnapshot, cloneGitCommit, cloneGitHistorySnapshot, mergeGitHistorySnapshots, cloneGitDiffLine, cloneGitFileDiff, cloneGitReviewState } from './model';
export { gitChangeValidationError, scmWorkspaceSnapshotValidationError, gitHistorySnapshotValidationError, gitFileDiffValidationError, gitReviewStateValidationError } from './validators';
