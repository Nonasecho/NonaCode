import type {
  GitDiffInput,
  GitFileDiff,
  GitReviewCapabilities,
  GitReviewScopeInput,
  GitReviewState,
  SetGitChangeViewedInput,
} from '../domain/workspaceGit';

export interface GitReviewService {
  readonly capabilities: GitReviewCapabilities;
  diff(input: GitDiffInput): Promise<GitFileDiff>;
  review(input: GitReviewScopeInput): Promise<GitReviewState>;
  setViewed(input: SetGitChangeViewedInput): Promise<GitReviewState>;
}
