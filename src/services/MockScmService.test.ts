import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gitHistoryInput, scmScopeInput } from '../domain/workspaceGit';
import { MockGitRepositoryStore } from '../mocks/MockGitRepositoryStore';
import { MockWorkspaceFileStore } from '../mocks/MockWorkspaceFileStore';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';
import { MockScmService } from './MockScmService';

describe('MockScmService', () => {
  let runtime: ScenarioRuntime;
  let service: MockScmService;

  beforeEach(() => {
    vi.useFakeTimers();
    runtime = new ScenarioRuntime();
    service = new MockScmService(
      runtime,
      new MockGitRepositoryStore(new MockWorkspaceFileStore()),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('advertises read-write Mock capability and loads detached repository/history results', async () => {
    expect(service.capabilities).toEqual({
      source: 'mock-scenario',
      access: 'read-write',
      persistence: 'memory',
    });
    const loadPending = service.load(scmScopeInput('/mock/workspace'));
    await vi.advanceTimersByTimeAsync(75);
    const snapshot = await loadPending;
    expect(snapshot).toMatchObject({ repositoryState: 'ready', currentBranch: 'feature/workspace-review' });
    snapshot.branches[0].name = 'outside mutation';

    const secondPending = service.load(scmScopeInput('/mock/workspace'));
    await vi.advanceTimersByTimeAsync(75);
    expect((await secondPending).branches[0].name).not.toBe('outside mutation');

    const historyPending = service.history(gitHistoryInput('/mock/workspace', 'feature/workspace-review'));
    await vi.advanceTimersByTimeAsync(90);
    const history = await historyPending;
    expect(history.commits).toHaveLength(2);
    // Backend parity: history is light — per-commit files arrive via review.
    expect(history.commits.every((commit) => commit.changes.length === 0)).toBe(true);
    expect(runtime.getEvents()).toEqual(['scm.load', 'scm.load', 'scm.history']);
  });

  it('surfaces operation-specific injected errors before delay without changing canonical data', async () => {
    const loadError = new AppError('NETWORK_ERROR', 'repository unavailable');
    runtime.injectError('scm.load', loadError);
    await expect(service.load(scmScopeInput('/mock/workspace'))).rejects.toBe(loadError);
    runtime.clearError('scm.load');

    const historyError = new AppError('NETWORK_ERROR', 'history unavailable');
    runtime.injectError('scm.history', historyError);
    await expect(service.history(gitHistoryInput('/mock/workspace', 'feature/workspace-review')))
      .rejects.toBe(historyError);
    runtime.clearError('scm.history');

    const pending = service.load(scmScopeInput('/mock/workspace'));
    await vi.advanceTimersByTimeAsync(75);
    expect((await pending).counts.total).toBe(7);
  });
});
