import { describe, expect, it, vi } from 'vitest';
import type { GitReviewService } from '../../contracts/GitReviewService';
import type { ScmService } from '../../contracts/ScmService';
import {
  gitDiffInput,
  discardGitChangeInput,
  gitHistoryInput,
  gitReviewScopeInput,
  scmScopeInput,
  setGitChangeViewedInput,
  type GitFileDiff,
  type GitHistorySnapshot,
  type GitReviewState,
  type ScmWorkspaceSnapshot,
} from '../../domain/workspaceGit';
import { MockGitRepositoryStore } from '../../mocks/MockGitRepositoryStore';
import { MockWorkspaceFileStore } from '../../mocks/MockWorkspaceFileStore';
import { AppError } from '../../shared/types';
import { WorkspaceGitController } from './WorkspaceGitController';

const store = new MockGitRepositoryStore(new MockWorkspaceFileStore());
const workspacePath = '/mock/workspace';
const repository = store.load(scmScopeInput(workspacePath));
const branchName = repository.inspectedBranch!;
const history = store.history(gitHistoryInput(workspacePath, branchName));
const targetId = String(repository.generation);
const changeId = repository.changes[0].id;
const reviewScope = gitReviewScopeInput(workspacePath, branchName, 'working-tree', targetId);
const diff = store.diff(gitDiffInput(workspacePath, branchName, 'working-tree', targetId, changeId));
const review = store.review(reviewScope);
const viewed: GitReviewState = {
  ...review,
  viewedChangeIds: [changeId],
  viewedChanges: 1,
  revision: 2,
};

function createScmService(overrides: Partial<ScmService> = {}): ScmService {
  return {
    capabilities: { source: 'mock-scenario', access: 'read-write', persistence: 'memory' },
    load: vi.fn().mockResolvedValue(repository),
    history: vi.fn().mockResolvedValue(history),
    discardChange: vi.fn().mockResolvedValue(undefined),
    pullRemote: vi.fn().mockResolvedValue({ success: true, message: 'pulled' }),
    pushRemote: vi.fn().mockResolvedValue({ success: true, message: 'pushed' }),
    ...overrides,
  };
}

function createReviewService(overrides: Partial<GitReviewService> = {}): GitReviewService {
  return {
    capabilities: { source: 'mock-scenario', reviewState: 'memory', comments: 'deferred' },
    diff: vi.fn().mockResolvedValue(diff),
    review: vi.fn().mockResolvedValue(review),
    setViewed: vi.fn().mockResolvedValue(viewed),
    ...overrides,
  };
}

function activateReview(controller: WorkspaceGitController): void {
  controller.setActiveWorkspacePath(workspacePath);
  controller.setInspectionBranch(branchName);
  controller.setReviewTarget({ kind: 'working-tree', id: targetId });
  controller.setSelectedChangeId(changeId);
}

describe('WorkspaceGitController', () => {
  it('exposes detached capabilities and active workspace/branch/review scope', () => {
    const scm = createScmService();
    const gitReview = createReviewService();
    const controller = new WorkspaceGitController(scm, gitReview);
    const capabilities = controller.getCapabilities();
    expect(capabilities).toEqual({ scm: scm.capabilities, review: gitReview.capabilities });
    expect(capabilities.scm).not.toBe(scm.capabilities);
    expect(capabilities.review).not.toBe(gitReview.capabilities);

    activateReview(controller);
    expect(controller.isActiveWorkspace(workspacePath)).toBe(true);
    expect(controller.isActiveBranch(workspacePath, branchName)).toBe(true);
    expect(controller.isActiveReviewScope(reviewScope)).toBe(true);
  });

  it('rejects repository, history, diff, review, and viewed calls outside active scope', async () => {
    const scm = createScmService();
    const gitReview = createReviewService();
    const controller = new WorkspaceGitController(scm, gitReview);
    controller.setActiveWorkspacePath(workspacePath);

    await expect(controller.loadRepository(scmScopeInput('/other')))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' } satisfies Partial<AppError>);
    await expect(controller.loadHistory(gitHistoryInput(workspacePath, branchName)))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    controller.setInspectionBranch(branchName);
    expect(controller.isActiveReviewScope(reviewScope)).toBe(false);
    await expect(controller.loadReview(reviewScope))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(controller.loadDiff(gitDiffInput(
      workspacePath, branchName, 'working-tree', targetId, changeId,
    ))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(controller.setViewed(setGitChangeViewedInput(
      workspacePath, branchName, 'working-tree', targetId, changeId, true,
    ))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    controller.setReviewTarget({ kind: 'working-tree', id: targetId });
    await expect(controller.loadDiff(gitDiffInput(workspacePath, branchName, 'working-tree', targetId, changeId)))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    controller.setSelectedChangeId(changeId);
    await expect(controller.loadReview(gitReviewScopeInput('/other', branchName, 'working-tree', targetId)))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(controller.setViewed(setGitChangeViewedInput(
      workspacePath, branchName, 'working-tree', targetId, 'other-change', true,
    ))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    expect(scm.load).not.toHaveBeenCalled();
    expect(scm.history).not.toHaveBeenCalled();
    expect(gitReview.diff).not.toHaveBeenCalled();
    expect(gitReview.review).not.toHaveBeenCalled();
    expect(gitReview.setViewed).not.toHaveBeenCalled();
  });

  it('returns detached validated current repository, history, diff, review, and viewed results', async () => {
    const controller = new WorkspaceGitController(createScmService(), createReviewService());
    controller.setActiveWorkspacePath(workspacePath);
    const loaded = await controller.loadRepository(scmScopeInput(workspacePath));
    expect(loaded).toEqual(repository);
    expect(loaded).not.toBe(repository);
    expect(loaded?.changes[0]).not.toBe(repository.changes[0]);

    controller.setInspectionBranch(branchName);
    const loadedHistory = await controller.loadHistory(gitHistoryInput(workspacePath, branchName));
    expect(loadedHistory).toEqual(history);
    expect(loadedHistory?.commits[0]).not.toBe(history.commits[0]);

    controller.setReviewTarget({ kind: 'working-tree', id: targetId });
    controller.setSelectedChangeId(changeId);
    const loadedDiff = await controller.loadDiff(gitDiffInput(
      workspacePath, branchName, 'working-tree', targetId, changeId,
    ));
    expect(loadedDiff).toEqual(diff);
    expect(loadedDiff?.hunks[0]).not.toBe(diff.hunks[0]);
    expect(await controller.loadReview(reviewScope)).toEqual(review);
    expect(await controller.setViewed(setGitChangeViewedInput(
      workspacePath, branchName, 'working-tree', targetId, changeId, true,
    ))).toEqual(viewed);
  });

  it('binds discard requests to the active working-tree target and selected change', async () => {
    const scm = createScmService();
    const controller = new WorkspaceGitController(scm, createReviewService());
    activateReview(controller);
    const input = discardGitChangeInput(workspacePath, branchName, targetId, changeId);

    await controller.discardChange(input);
    expect(scm.discardChange).toHaveBeenCalledWith(input);

    await expect(controller.discardChange({ ...input, targetId: 'stale' }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(controller.discardChange({ ...input, changeId: 'unstaged:other.txt' }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    controller.setReviewTarget({ kind: 'commit', id: targetId });
    await expect(controller.discardChange(input))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(scm.discardChange).toHaveBeenCalledTimes(1);
  });

  it('drops replaced repository success and workspace-switch repository failure', async () => {
    let resolveFirst!: (value: ScmWorkspaceSnapshot) => void;
    let rejectSecond!: (reason: Error) => void;
    const scm = createScmService({
      load: vi.fn()
        .mockImplementationOnce(() => new Promise<ScmWorkspaceSnapshot>((resolve) => { resolveFirst = resolve; }))
        .mockImplementationOnce(() => new Promise<ScmWorkspaceSnapshot>((_, reject) => { rejectSecond = reject; })),
    });
    const controller = new WorkspaceGitController(scm, createReviewService());
    controller.setActiveWorkspacePath(workspacePath);
    const first = controller.loadRepository(scmScopeInput(workspacePath));
    const second = controller.loadRepository(scmScopeInput(workspacePath));
    resolveFirst(repository);
    controller.setActiveWorkspacePath('/other');
    rejectSecond(new Error('late repository failure'));
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toBeNull();
  });

  it('drops replaced history/diff success and branch/selection-switch failure', async () => {
    let resolveHistory!: (value: GitHistorySnapshot) => void;
    let rejectHistory!: (reason: Error) => void;
    let resolveDiff!: (value: GitFileDiff) => void;
    let rejectDiff!: (reason: Error) => void;
    const scm = createScmService({
      history: vi.fn()
        .mockImplementationOnce(() => new Promise<GitHistorySnapshot>((resolve) => { resolveHistory = resolve; }))
        .mockImplementationOnce(() => new Promise<GitHistorySnapshot>((_, reject) => { rejectHistory = reject; })),
    });
    const gitReview = createReviewService({
      diff: vi.fn()
        .mockImplementationOnce(() => new Promise<GitFileDiff>((resolve) => { resolveDiff = resolve; }))
        .mockImplementationOnce(() => new Promise<GitFileDiff>((_, reject) => { rejectDiff = reject; })),
    });
    const controller = new WorkspaceGitController(scm, gitReview);
    activateReview(controller);
    const firstHistory = controller.loadHistory(gitHistoryInput(workspacePath, branchName));
    const secondHistory = controller.loadHistory(gitHistoryInput(workspacePath, branchName));
    resolveHistory(history);
    controller.setInspectionBranch('main');
    rejectHistory(new Error('late history failure'));
    await expect(firstHistory).resolves.toBeNull();
    await expect(secondHistory).resolves.toBeNull();

    activateReview(controller);
    const input = gitDiffInput(workspacePath, branchName, 'working-tree', targetId, changeId);
    const firstDiff = controller.loadDiff(input);
    const secondDiff = controller.loadDiff(input);
    resolveDiff(diff);
    controller.setSelectedChangeId('other-change');
    rejectDiff(new Error('late diff failure'));
    await expect(firstDiff).resolves.toBeNull();
    await expect(secondDiff).resolves.toBeNull();
  });

  it('keeps repository/history, diff, and review epochs independent', async () => {
    let resolveRepository!: (value: ScmWorkspaceSnapshot) => void;
    let resolveHistory!: (value: GitHistorySnapshot) => void;
    let resolveDiff!: (value: GitFileDiff) => void;
    let resolveReview!: (value: GitReviewState) => void;
    const controller = new WorkspaceGitController(
      createScmService({
        load: vi.fn().mockImplementation(() => new Promise<ScmWorkspaceSnapshot>((resolve) => { resolveRepository = resolve; })),
        history: vi.fn().mockImplementation(() => new Promise<GitHistorySnapshot>((resolve) => { resolveHistory = resolve; })),
      }),
      createReviewService({
        diff: vi.fn().mockImplementation(() => new Promise<GitFileDiff>((resolve) => { resolveDiff = resolve; })),
        review: vi.fn().mockImplementation(() => new Promise<GitReviewState>((resolve) => { resolveReview = resolve; })),
      }),
    );
    controller.setActiveWorkspacePath(workspacePath);
    const repositoryPending = controller.loadRepository(scmScopeInput(workspacePath));
    controller.setInspectionBranch(branchName);
    const historyPending = controller.loadHistory(gitHistoryInput(workspacePath, branchName));
    controller.setReviewTarget({ kind: 'working-tree', id: targetId });
    controller.setSelectedChangeId(changeId);
    const diffPending = controller.loadDiff(gitDiffInput(workspacePath, branchName, 'working-tree', targetId, changeId));
    const reviewPending = controller.loadReview(reviewScope);

    resolveRepository(repository);
    resolveHistory(history);
    resolveDiff(diff);
    resolveReview(review);
    await expect(repositoryPending).resolves.toBeNull();
    await expect(historyPending).resolves.toEqual(history);
    await expect(diffPending).resolves.toEqual(diff);
    await expect(reviewPending).resolves.toEqual(review);
  });

  it('rejects invalid current service outputs after stale checks', async () => {
    const invalidRepository = { ...repository, counts: { ...repository.counts, total: 99 } };
    const repositoryController = new WorkspaceGitController(
      createScmService({ load: vi.fn().mockResolvedValue(invalidRepository) }),
      createReviewService(),
    );
    repositoryController.setActiveWorkspacePath(workspacePath);
    await expect(repositoryController.loadRepository(scmScopeInput(workspacePath)))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    const invalidHistory = { ...history, branchName: 'other' };
    const historyController = new WorkspaceGitController(
      createScmService({ history: vi.fn().mockResolvedValue(invalidHistory) }),
      createReviewService(),
    );
    activateReview(historyController);
    await expect(historyController.loadHistory(gitHistoryInput(workspacePath, branchName)))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    const invalidDiff = { ...diff, changeId: 'other-change' };
    const diffController = new WorkspaceGitController(
      createScmService(),
      createReviewService({ diff: vi.fn().mockResolvedValue(invalidDiff) }),
    );
    activateReview(diffController);
    await expect(diffController.loadDiff(gitDiffInput(
      workspacePath, branchName, 'working-tree', targetId, changeId,
    ))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    const invalidReview = { ...review, revision: 0 };
    const reviewController = new WorkspaceGitController(
      createScmService(),
      createReviewService({ review: vi.fn().mockResolvedValue(invalidReview) }),
    );
    activateReview(reviewController);
    await expect(reviewController.loadReview(reviewScope)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});
