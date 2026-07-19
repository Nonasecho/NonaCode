import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  gitDiffInput,
  gitReviewScopeInput,
  scmScopeInput,
  setGitChangeViewedInput,
} from '../domain/workspaceGit';
import { MockGitRepositoryStore } from '../mocks/MockGitRepositoryStore';
import { MockWorkspaceFileStore } from '../mocks/MockWorkspaceFileStore';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';
import { MockGitReviewService } from './MockGitReviewService';

describe('MockGitReviewService', () => {
  let runtime: ScenarioRuntime;
  let store: MockGitRepositoryStore;
  let service: MockGitReviewService;
  let branchName: string;
  let targetId: string;
  let changeId: string;

  beforeEach(() => {
    vi.useFakeTimers();
    runtime = new ScenarioRuntime();
    store = new MockGitRepositoryStore(new MockWorkspaceFileStore());
    service = new MockGitReviewService(runtime, store);
    const snapshot = store.load(scmScopeInput('/mock/workspace'));
    branchName = snapshot.inspectedBranch!;
    targetId = String(snapshot.generation);
    changeId = snapshot.changes[0].id;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads diff/review and persists viewed state through deterministic operation keys', async () => {
    expect(service.capabilities).toEqual({
      source: 'mock-scenario',
      reviewState: 'memory',
      comments: 'deferred',
    });
    const diffPending = service.diff(gitDiffInput(
      '/mock/workspace', branchName, 'working-tree', targetId, changeId,
    ));
    await vi.advanceTimersByTimeAsync(80);
    expect((await diffPending).changeId).toBe(changeId);

    const reviewScope = gitReviewScopeInput('/mock/workspace', branchName, 'working-tree', targetId);
    const reviewPending = service.review(reviewScope);
    await vi.advanceTimersByTimeAsync(50);
    expect(await reviewPending).toMatchObject({ viewedChanges: 0, totalChanges: 7 });

    const viewedPending = service.setViewed(setGitChangeViewedInput(
      reviewScope.workspacePath,
      reviewScope.branchName,
      reviewScope.targetKind,
      reviewScope.targetId,
      changeId,
      true,
    ));
    await vi.advanceTimersByTimeAsync(70);
    expect(await viewedPending).toMatchObject({ viewedChanges: 1, revision: 2 });
    expect(runtime.getEvents()).toEqual(['gitReview.diff', 'gitReview.review', 'gitReview.setViewed']);
  });

  it('keeps injected diff/review/viewed errors isolated from canonical review state', async () => {
    const scope = gitReviewScopeInput('/mock/workspace', branchName, 'working-tree', targetId);
    const diffError = new AppError('NETWORK_ERROR', 'diff unavailable');
    runtime.injectError('gitReview.diff', diffError);
    await expect(service.diff(gitDiffInput('/mock/workspace', branchName, 'working-tree', targetId, changeId)))
      .rejects.toBe(diffError);
    runtime.clearError('gitReview.diff');

    const viewedError = new AppError('NETWORK_ERROR', 'review unavailable');
    runtime.injectError('gitReview.setViewed', viewedError);
    await expect(service.setViewed(setGitChangeViewedInput(
      scope.workspacePath, scope.branchName, scope.targetKind, scope.targetId, changeId, true,
    ))).rejects.toBe(viewedError);
    runtime.clearError('gitReview.setViewed');

    const pending = service.review(scope);
    await vi.advanceTimersByTimeAsync(50);
    expect(await pending).toMatchObject({ viewedChanges: 0, revision: 1 });
  });
});
