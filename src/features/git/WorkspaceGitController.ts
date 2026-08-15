import type { GitReviewService } from '../../contracts/GitReviewService';
import type { ScmService } from '../../contracts/ScmService';
import {
  cloneGitFileDiff,
  cloneGitHistorySnapshot,
  cloneGitReviewState,
  cloneScmWorkspaceSnapshot,
  gitFileDiffValidationError,
  gitHistorySnapshotValidationError,
  gitReviewStateValidationError,
  scmWorkspaceSnapshotValidationError,
  type DiscardGitChangeInput,
  type GitDiffInput,
  type GitFileDiff,
  type GitHistoryInput,
  type GitHistorySnapshot,
  type GitReviewCapabilities,
  type GitReviewScopeInput,
  type GitReviewState,
  type GitReviewTargetKind,
  type ScmCapabilities,
  type ScmScopeInput,
  type ScmWorkspaceSnapshot,
  type SetGitChangeViewedInput,
} from '../../domain/workspaceGit';
import { AppError } from '../../shared/types';

interface ReviewTargetScope {
  kind: GitReviewTargetKind;
  id: string;
}

export class WorkspaceGitController {
  private activeWorkspacePath: string | null = null;
  private inspectedBranch: string | null = null;
  private target: ReviewTargetScope | null = null;
  private selectedChangeId: string | null = null;
  private repositoryEpoch = 0;
  private historyEpoch = 0;
  private diffEpoch = 0;
  private reviewEpoch = 0;

  constructor(
    private readonly scmService: ScmService,
    private readonly reviewService: GitReviewService,
  ) {}

  getCapabilities(): { scm: ScmCapabilities; review: GitReviewCapabilities } {
    return {
      scm: { ...this.scmService.capabilities },
      review: { ...this.reviewService.capabilities },
    };
  }

  setActiveWorkspacePath(workspacePath: string | null): void {
    if (workspacePath === this.activeWorkspacePath) return;
    this.activeWorkspacePath = workspacePath;
    this.inspectedBranch = null;
    this.target = null;
    this.selectedChangeId = null;
    this.invalidateAll();
  }

  setInspectionBranch(branchName: string | null): void {
    if (branchName === this.inspectedBranch) return;
    this.inspectedBranch = branchName;
    this.target = null;
    this.selectedChangeId = null;
    this.invalidateAll();
  }

  setReviewTarget(target: ReviewTargetScope | null): void {
    if (target?.kind === this.target?.kind && target?.id === this.target?.id) return;
    this.target = target ? { ...target } : null;
    this.selectedChangeId = null;
    this.diffEpoch += 1;
    this.reviewEpoch += 1;
  }

  setSelectedChangeId(changeId: string | null): void {
    if (changeId === this.selectedChangeId) return;
    this.selectedChangeId = changeId;
    this.diffEpoch += 1;
    this.reviewEpoch += 1;
  }

  isActiveWorkspace(workspacePath: string): boolean {
    return workspacePath === this.activeWorkspacePath;
  }

  isActiveBranch(workspacePath: string, branchName: string): boolean {
    return this.isActiveWorkspace(workspacePath) && branchName === this.inspectedBranch;
  }

  isActiveReviewScope(input: GitReviewScopeInput): boolean {
    return this.matchesReviewScope(input);
  }

  async loadRepository(input: ScmScopeInput): Promise<ScmWorkspaceSnapshot | null> {
    this.assertRepositoryScope(input);
    const epoch = ++this.repositoryEpoch;
    try {
      const snapshot = await this.scmService.load(input);
      if (!this.isCurrentRepository(epoch, input)) return null;
      const error = scmWorkspaceSnapshotValidationError(snapshot, input.workspacePath, input.branchName);
      if (error) throw new AppError('VALIDATION_ERROR', error);
      return cloneScmWorkspaceSnapshot(snapshot);
    } catch (error) {
      if (!this.isCurrentRepository(epoch, input)) return null;
      throw error;
    }
  }

  async loadHistory(input: GitHistoryInput): Promise<GitHistorySnapshot | null> {
    this.assertBranchScope(input.workspacePath, input.branchName);
    const epoch = ++this.historyEpoch;
    try {
      const history = await this.scmService.history(input);
      if (!this.isCurrentHistory(epoch, input)) return null;
      const error = gitHistorySnapshotValidationError(history, input);
      if (error) throw new AppError('VALIDATION_ERROR', error);
      return cloneGitHistorySnapshot(history);
    } catch (error) {
      if (!this.isCurrentHistory(epoch, input)) return null;
      throw error;
    }
  }

  async loadDiff(input: GitDiffInput): Promise<GitFileDiff | null> {
    this.assertDiffScope(input);
    const epoch = ++this.diffEpoch;
    try {
      const diff = await this.reviewService.diff(input);
      if (!this.isCurrentDiff(epoch, input)) return null;
      const error = gitFileDiffValidationError(diff, input);
      if (error) throw new AppError('VALIDATION_ERROR', error);
      return cloneGitFileDiff(diff);
    } catch (error) {
      if (!this.isCurrentDiff(epoch, input)) return null;
      throw error;
    }
  }

  async loadReview(input: GitReviewScopeInput): Promise<GitReviewState | null> {
    this.assertReviewScope(input);
    const epoch = ++this.reviewEpoch;
    try {
      const state = await this.reviewService.review(input);
      if (!this.isCurrentReview(epoch, input)) return null;
      const error = gitReviewStateValidationError(state, input);
      if (error) throw new AppError('VALIDATION_ERROR', error);
      return cloneGitReviewState(state);
    } catch (error) {
      if (!this.isCurrentReview(epoch, input)) return null;
      throw error;
    }
  }

  async setViewed(input: SetGitChangeViewedInput): Promise<GitReviewState | null> {
    this.assertDiffScope(input);
    const epoch = ++this.reviewEpoch;
    try {
      const state = await this.reviewService.setViewed(input);
      if (!this.isCurrentReview(epoch, input)) return null;
      const error = gitReviewStateValidationError(state, input);
      if (error) throw new AppError('VALIDATION_ERROR', error);
      return cloneGitReviewState(state);
    } catch (error) {
      if (!this.isCurrentReview(epoch, input)) return null;
      throw error;
    }
  }

  async discardChange(input: DiscardGitChangeInput): Promise<void> {
    this.assertBranchScope(input.workspacePath, input.branchName);
    if (this.target === null) {
      throw new AppError('VALIDATION_ERROR', 'Git discard request is outside the active target');
    }
    await this.scmService.discardChange(input);
  }

  private assertRepositoryScope(input: ScmScopeInput): void {
    if (
      input.workspacePath !== this.activeWorkspacePath
      || input.branchName !== this.inspectedBranch
    ) {
      throw new AppError('VALIDATION_ERROR', 'SCM request is outside the active workspace/branch');
    }
  }

  private assertBranchScope(workspacePath: string, branchName: string): void {
    if (workspacePath !== this.activeWorkspacePath || branchName !== this.inspectedBranch) {
      throw new AppError('VALIDATION_ERROR', 'Git history request is outside the active branch');
    }
  }

  private assertReviewScope(input: GitReviewScopeInput): void {
    if (!this.matchesReviewScope(input)) {
      throw new AppError('VALIDATION_ERROR', 'Git review request is outside the active target');
    }
  }

  private assertDiffScope(input: GitDiffInput): void {
    if (!this.matchesReviewScope(input) || input.changeId !== this.selectedChangeId) {
      throw new AppError('VALIDATION_ERROR', 'Git diff request is outside the active change');
    }
  }

  private isCurrentRepository(epoch: number, input: ScmScopeInput): boolean {
    return epoch === this.repositoryEpoch
      && input.workspacePath === this.activeWorkspacePath
      && input.branchName === this.inspectedBranch;
  }

  private isCurrentHistory(epoch: number, input: GitHistoryInput): boolean {
    return epoch === this.historyEpoch && this.isActiveBranch(input.workspacePath, input.branchName);
  }

  private isCurrentDiff(epoch: number, input: GitDiffInput): boolean {
    return epoch === this.diffEpoch
      && this.matchesReviewScope(input)
      && input.changeId === this.selectedChangeId;
  }

  private isCurrentReview(epoch: number, input: GitReviewScopeInput): boolean {
    return epoch === this.reviewEpoch && this.matchesReviewScope(input);
  }

  private matchesReviewScope(input: GitReviewScopeInput): boolean {
    return this.target !== null
      && input.workspacePath === this.activeWorkspacePath
      && input.branchName === this.inspectedBranch
      && input.targetKind === this.target.kind
      && input.targetId === this.target.id;
  }

  private invalidateAll(): void {
    this.repositoryEpoch += 1;
    this.historyEpoch += 1;
    this.diffEpoch += 1;
    this.reviewEpoch += 1;
  }
}
