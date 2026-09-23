import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Workspace } from '../../domain/workspace';
import {
  buildGitTextDiffHunks,
  gitChangeAreaPresentation,
  gitChangePresentation,
  gitDiffInput,
  gitHistoryInput,
  gitReviewScopeInput,
  scmScopeInput,
  type GitFileDiff,
  type ScmWorkspaceSnapshot,
} from '../../domain/workspaceGit';
import { MockGitRepositoryStore } from '../../mocks/MockGitRepositoryStore';
import { MockWorkspaceFileStore } from '../../mocks/MockWorkspaceFileStore';
import { WorkspaceGitView } from './WorkspaceGitView';
import type { GitViewState } from './gitViewState';
import { gitMessages } from '../../i18n/messages/git';

// 断言渲染文案时按默认 zh-CN 字典解析 presentation key。
const zhGit = gitMessages['zh-CN'];

const defaultWorkspace: Workspace = {
  id: 'workspace-default',
  name: 'Mock Project',
  path: '/mock/workspace',
  kind: 'default',
  status: 'available',
  lastOpenedAt: '2026-07-19T00:00:00.000Z',
};

const posixWorkspace: Workspace = {
  ...defaultWorkspace,
  id: 'workspace-posix',
  name: 'posix-project',
  path: '/home/user/projects/posix-project',
  kind: 'managed',
};

const windowsWorkspace: Workspace = {
  ...defaultWorkspace,
  id: 'workspace-windows',
  name: 'WindowsProject',
  path: 'D:\\code\\WindowsProject',
  kind: 'managed',
};

const legacyWorkspace: Workspace = {
  ...defaultWorkspace,
  id: 'workspace-legacy',
  name: 'legacy-project',
  path: '/home/user/projects/legacy-project',
  kind: 'history',
};

/**
 * The tests author the view's input as the flat prop list it had before #7; this mirror and
 * `toViewState` are the only places that know the four-part shape, so the individual tests read
 * exactly as they did before the change.
 */
type GitViewFlatState = Omit<GitViewState, 'loading' | 'errors' | 'actions'> & {
  repositoryLoading: boolean;
  historyLoading: boolean;
  diffLoading: boolean;
  reviewLoading: boolean;
  viewedMutationPending: boolean;
  discardPending: boolean;
  repositoryError: string | null;
  historyError: string | null;
  diffError: string | null;
  reviewError: string | null;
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
  onShowInFiles: (path: string) => void;
};

function toViewState(flat: GitViewFlatState): GitViewState {
  return {
    workspace: flat.workspace,
    capabilities: flat.capabilities,
    repository: flat.repository,
    history: flat.history,
    target: flat.target,
    selectedChangeId: flat.selectedChangeId,
    diff: flat.diff,
    review: flat.review,
    remoteOpPending: flat.remoteOpPending,
    remoteNotice: flat.remoteNotice,
    loading: {
      repository: flat.repositoryLoading,
      history: flat.historyLoading,
      diff: flat.diffLoading,
      review: flat.reviewLoading,
      viewedMutation: flat.viewedMutationPending,
      discard: flat.discardPending,
    },
    errors: {
      repository: flat.repositoryError,
      history: flat.historyError,
      diff: flat.diffError,
      review: flat.reviewError,
    },
    actions: {
      onRefresh: flat.onRefresh,
      onPullRemote: flat.onPullRemote,
      onPushRemote: flat.onPushRemote,
      onDismissRemoteNotice: flat.onDismissRemoteNotice,
      onRetryRepository: flat.onRetryRepository,
      onRetryHistory: flat.onRetryHistory,
      onRetryDiff: flat.onRetryDiff,
      onRetryReview: flat.onRetryReview,
      onSelectBranch: flat.onSelectBranch,
      onSelectWorkingTree: flat.onSelectWorkingTree,
      onSelectCommit: flat.onSelectCommit,
      onSelectChange: flat.onSelectChange,
      onToggleViewed: flat.onToggleViewed,
      onAutoMarkViewed: flat.onAutoMarkViewed,
      onDiscardChange: flat.onDiscardChange,
      onShowInFiles: flat.onShowInFiles,
    },
  };
}

function createWorkspaceGitProps(
  workspace: Workspace = defaultWorkspace,
): GitViewFlatState {
  const store = new MockGitRepositoryStore(new MockWorkspaceFileStore());
  const repository = store.load(scmScopeInput(workspace.path));
  const branchName = repository.inspectedBranch;
  const history = branchName ? store.history(gitHistoryInput(workspace.path, branchName)) : null;
  const target = branchName ? { kind: 'working-tree' as const, id: String(repository.generation) } : null;
  const selectedChangeId = repository.changes[0]?.id ?? null;
  const diff = branchName && target && selectedChangeId
    ? store.diff(gitDiffInput(workspace.path, branchName, target.kind, target.id, selectedChangeId))
    : null;
  const review = branchName && target
    ? store.review(gitReviewScopeInput(workspace.path, branchName, target.kind, target.id))
    : null;

  return {
    workspace,
    capabilities: {
      scm: { source: 'mock-scenario', access: 'read-only', persistence: 'memory' },
      review: { source: 'mock-scenario', reviewState: 'memory', comments: 'deferred' },
    },
    repository,
    history,
    target,
    selectedChangeId,
    diff,
    review,
    repositoryLoading: false,
    historyLoading: false,
    diffLoading: false,
    reviewLoading: false,
    viewedMutationPending: false,
    repositoryError: null,
    historyError: null,
    diffError: null,
    reviewError: null,
    onRefresh: vi.fn(),
    onPullRemote: vi.fn(),
    onPushRemote: vi.fn(),
    remoteOpPending: null,
    remoteNotice: null,
    onDismissRemoteNotice: vi.fn(),
    onRetryRepository: vi.fn(),
    onRetryHistory: vi.fn(),
    onRetryDiff: vi.fn(),
    onRetryReview: vi.fn(),
    onSelectBranch: vi.fn(),
    onSelectWorkingTree: vi.fn(),
    onSelectCommit: vi.fn(),
    onSelectChange: vi.fn(),
    onToggleViewed: vi.fn(),
    onAutoMarkViewed: vi.fn(),
    onDiscardChange: vi.fn(),
    discardPending: false,
    onShowInFiles: vi.fn(),
  };
}

function renderGitView(
  overrides: Partial<GitViewFlatState> = {},
  workspace: Workspace = defaultWorkspace,
) {
  const flat = { ...createWorkspaceGitProps(workspace), ...overrides };
  const state = toViewState(flat);
  return { props: { state }, flat, state, ...render(<WorkspaceGitView state={state} />) };
}

describe('WorkspaceGitView', () => {
  it('renders read-only branch inspection, grouped changes, unified diff, and viewed progress', () => {
    const onSelectBranch = vi.fn();
    const onSelectChange = vi.fn();
    const onToggleViewed = vi.fn();
    const { props } = renderGitView({ onSelectBranch, onSelectChange, onToggleViewed });

    expect(screen.getByRole('heading', { name: 'Git 审查' })).toBeInTheDocument();
    expect(screen.getByText(/不会执行 checkout/)).toBeInTheDocument();
    expect(screen.getByLabelText('检查分支')).toHaveValue('feature/workspace-review');
    fireEvent.change(screen.getByLabelText('检查分支'), { target: { value: 'main' } });
    expect(onSelectBranch).toHaveBeenCalledWith('main');

    expect(screen.getByRole('region', { name: '已暂存变更' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '未暂存变更' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '未跟踪变更' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '冲突变更' })).toBeInTheDocument();
    const untracked = screen.getByRole('button', { name: /查看 未跟踪 未跟踪 .*snapshot\.bin/ });
    fireEvent.click(untracked);
    expect(onSelectChange).toHaveBeenCalledWith(expect.stringContaining('untracked'));

    expect(screen.getByRole('table', { name: /统一差异 .*README\.md/ })).toBeInTheDocument();
    expect(screen.getByTestId('git-navigation-scroll-pane')).toHaveClass('overflow-auto');
    expect(screen.getByTestId('git-diff-scroll-pane')).toHaveClass('overflow-auto');
    expect(screen.getByText(`1 / ${props.state.diff!.hunks.length}`)).toBeInTheDocument();
    expect(screen.getByLabelText('审查进度')).toHaveTextContent('已查看 0 / 7');
    fireEvent.click(screen.getByRole('button', { name: `标记 ${props.state.repository!.changes[0].path} 为已查看` }));
    expect(onToggleViewed).toHaveBeenCalledOnce();
  });

  it('renders remote operation buttons and dispatches to their handlers', () => {
    const onRefresh = vi.fn();
    const onPullRemote = vi.fn();
    const onPushRemote = vi.fn();
    renderGitView({
      onRefresh,
      onPullRemote,
      onPushRemote,
    });

    expect(screen.queryByRole('button', { name: '获取远程最新提交' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '刷新 Git 状态' }));
    expect(onRefresh).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: '拉取远程代码' }));
    expect(onPullRemote).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: '推送本地代码到远程' }));
    expect(onPushRemote).toHaveBeenCalledOnce();
  });

  it('disables remote operation buttons while an op is pending', () => {
    renderGitView({ remoteOpPending: 'pull' });
    expect(screen.getByRole('button', { name: '拉取远程代码' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '推送本地代码到远程' })).toBeDisabled();
  });

  it('shows the spinner only on the clicked remote operation button', () => {
    renderGitView({ remoteOpPending: 'pull' });
    const refresh = screen.getByRole('button', { name: '刷新 Git 状态' });
    const pull = screen.getByRole('button', { name: '拉取远程代码' });
    const push = screen.getByRole('button', { name: '推送本地代码到远程' });
    expect(refresh.querySelector('.animate-spin')).toBeNull();
    expect(pull.querySelector('.animate-spin')).not.toBeNull();
    expect(push.querySelector('.animate-spin')).toBeNull();
  });

  it('groups local branches above remote branches in the inspection select', () => {
    const base = createWorkspaceGitProps();
    const repository: ScmWorkspaceSnapshot = {
      ...base.repository!,
      branches: [
        ...base.repository!.branches.filter((b) => b.kind === 'local'),
        { name: 'origin/main', kind: 'remote', current: false, upstream: null, ahead: 0, behind: 0, headCommit: 'abc' },
      ],
    };
    renderGitView({ repository });

    const options = within(screen.getByLabelText('检查分支')).getAllByRole('option').map((o) => o.textContent ?? '');
    expect(options.some((text) => text.includes('feature/workspace-review'))).toBe(true);
    expect(options.some((text) => text.includes('origin/main'))).toBe(true);
  });

  it('shows a green success notice and a red error notice', () => {
    const { rerender } = renderGitView({
      remoteNotice: { message: '已是最新', tone: 'success' },
    });
    const success = screen.getByText('已是最新');
    expect(success.closest('[role="status"]')).not.toBeNull();
    expect(success.closest('[role="alert"]')).toBeNull();

    rerender(<WorkspaceGitView state={toViewState({ ...createWorkspaceGitProps(), remoteNotice: { message: '拉取失败', tone: 'error' }, onDismissRemoteNotice: () => undefined })} />);
    const error = screen.getByText('拉取失败');
    expect(error.closest('[role="alert"]')).not.toBeNull();
    expect(error.closest('[role="status"]')).toBeNull();
  });

  it('switches to history, selects commits, and exposes commit file changes', () => {
    const onSelectCommit = vi.fn();
    const base = createWorkspaceGitProps();
    const { rerender } = render(
      <WorkspaceGitView state={toViewState({ ...base, onSelectCommit: onSelectCommit })} />,
    );

    expect(screen.getByRole('tablist', { name: 'Git 审查导航' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /^历史/ }));
    expect(onSelectCommit).toHaveBeenCalledWith(base.history!.commits[0].hash);
    expect(screen.getByRole('list', { name: '提交历史' })).toBeInTheDocument();

    const store = new MockGitRepositoryStore(new MockWorkspaceFileStore());
    const commit = base.history!.commits[0];
    const target = { kind: 'commit' as const, id: commit.hash };
    const selectedChangeId = commit.changes[0].id;
    const diff = store.diff(gitDiffInput(
      defaultWorkspace.path,
      base.repository!.inspectedBranch!,
      target.kind,
      target.id,
      selectedChangeId,
    ));
    const review = store.review(gitReviewScopeInput(
      defaultWorkspace.path,
      base.repository!.inspectedBranch!,
      target.kind,
      target.id,
    ));
    rerender(<WorkspaceGitView state={toViewState({ ...base, target: target, selectedChangeId: selectedChangeId, diff: diff, review: review, onSelectCommit: onSelectCommit })} />);

    expect(screen.getByRole('button', {
      name: `查看提交 ${commit.shortHash} ${commit.subject}`,
    })).toHaveAttribute('aria-pressed', 'true');
    // The selected commit's file list expands inline, right beneath its row.
    expect(screen.getByRole('region', { name: '提交变更' })).toBeInTheDocument();
    const areaLabel = zhGit[gitChangeAreaPresentation('commit').labelKey];
    for (const change of commit.changes) {
      const status = gitChangePresentation(change.status);
      const changeButton = screen.getByRole('button', {
        name: `查看 ${areaLabel} ${zhGit[status.labelKey]} ${change.path}`,
      });
      expect(changeButton).toBeInTheDocument();
    }
    expect(screen.getAllByText(commit.shortHash).length).toBeGreaterThanOrEqual(2);
  });

  it('shows a loading state while an empty history commit is being enriched by review', () => {
    const base = createWorkspaceGitProps();
    const commit = { ...base.history!.commits[0], additions: 0, deletions: 0, changes: [] };
    renderGitView({
      history: { ...base.history!, commits: [commit, ...base.history!.commits.slice(1)] },
      target: { kind: 'commit', id: commit.hash },
      selectedChangeId: null,
      diff: null,
      review: null,
      reviewLoading: true,
    });

    fireEvent.click(screen.getByRole('tab', { name: /^历史/ }));
    expect(screen.getByText('正在加载提交文件')).toBeInTheDocument();
    expect(screen.queryByText('此提交没有修改文件')).not.toBeInTheDocument();
  });

  it('expands the selected commit file list inline beneath its row', () => {
    const onSelectChange = vi.fn();
    const base = createWorkspaceGitProps();
    const store = new MockGitRepositoryStore(new MockWorkspaceFileStore());
    const commit = base.history!.commits[0];
    const target = { kind: 'commit' as const, id: commit.hash };
    const selectedChange = commit.changes[0];
    const diff = store.diff(gitDiffInput(
      defaultWorkspace.path,
      base.repository!.inspectedBranch!,
      target.kind,
      target.id,
      selectedChange.id,
    ));
    render(<WorkspaceGitView state={toViewState({ ...base, target: target, selectedChangeId: selectedChange.id, diff: diff, onSelectChange: onSelectChange })} />);
    fireEvent.click(screen.getByRole('tab', { name: /^历史/ }));

    const areaLabel = zhGit[gitChangeAreaPresentation('commit').labelKey];
    const status = gitChangePresentation(selectedChange.status);
    const fileButton = screen.getByRole('button', {
      name: `查看 ${areaLabel} ${zhGit[status.labelKey]} ${selectedChange.path}`,
    });
    expect(fileButton).toBeInTheDocument();
    // The expanded commit file list is grouped under "提交", never "已暂存",
    // even though review enrichment can carry 'staged' on the wire.
    expect(screen.getByRole('region', { name: '提交变更' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '已暂存变更' })).not.toBeInTheDocument();
    fireEvent.click(fileButton);
    expect(onSelectChange).toHaveBeenCalledWith(selectedChange.id);
  });

  it('collapses the expanded file list when the selected commit is clicked again', () => {
    const onSelectCommit = vi.fn();
    const base = createWorkspaceGitProps();
    const commit = base.history!.commits[0];
    const target = { kind: 'commit' as const, id: commit.hash };
    const selectedChange = commit.changes[0];
    render(<WorkspaceGitView state={toViewState({ ...base, target: target, selectedChangeId: selectedChange.id, onSelectCommit: onSelectCommit })} />);
    fireEvent.click(screen.getByRole('tab', { name: /^历史/ }));

    const commitButton = screen.getByRole('button', {
      name: `查看提交 ${commit.shortHash} ${commit.subject}`,
    });
    expect(commitButton).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('region', { name: '提交变更' })).toBeInTheDocument();

    // Re-clicking the already-selected commit folds the file list away without
    // changing the diff target (no onSelectCommit call, no collapse flicker).
    fireEvent.click(commitButton);
    expect(screen.queryByRole('region', { name: '提交变更' })).not.toBeInTheDocument();
    expect(onSelectCommit).not.toHaveBeenCalled();

    // A second click re-expands the same commit.
    fireEvent.click(commitButton);
    expect(screen.getByRole('region', { name: '提交变更' })).toBeInTheDocument();
    expect(onSelectCommit).toHaveBeenCalledWith(commit.hash);
  });

  it('renders rename, delete, binary, and conflict details explicitly', () => {
    const store = new MockGitRepositoryStore(new MockWorkspaceFileStore());
    const repository = store.load(scmScopeInput(defaultWorkspace.path));
    const branchName = repository.inspectedBranch!;
    const target = { kind: 'working-tree' as const, id: String(repository.generation) };
    const base = createWorkspaceGitProps();
    const renamed = repository.changes.find((change) => change.status === 'renamed')!;
    const deleted = repository.changes.find((change) => change.status === 'deleted')!;
    const conflicted = repository.changes.find((change) => change.status === 'conflicted')!;
    const { rerender } = render(<WorkspaceGitView state={toViewState({ ...base, repository: repository, target: target, selectedChangeId: renamed.id, diff: store.diff(gitDiffInput(defaultWorkspace.path, branchName, target.kind, target.id, renamed.id)) })} />);

    expect(screen.getAllByText(`from ${renamed.oldPath!}`).some(
      (element) => element.classList.contains('break-all'),
    )).toBe(true);
    expect(screen.getByRole('heading', { name: '二进制差异不可按文本渲染' })).toBeInTheDocument();

    rerender(<WorkspaceGitView state={toViewState({ ...base, repository: repository, target: target, selectedChangeId: deleted.id, diff: store.diff(gitDiffInput(defaultWorkspace.path, branchName, target.kind, target.id, deleted.id)) })} />);
    expect(screen.getByText('D · 删除')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: `统一差异 ${deleted.path}` })).toBeInTheDocument();

    rerender(<WorkspaceGitView state={toViewState({ ...base, repository: repository, target: target, selectedChangeId: conflicted.id, diff: store.diff(gitDiffInput(defaultWorkspace.path, branchName, target.kind, target.id, conflicted.id)) })} />);
    expect(screen.getByText(/不提供冲突解决或写回操作/)).toBeInTheDocument();
  });

  it('distinguishes loading, repository error, clean, no-repository, and unavailable states', () => {
    const base = createWorkspaceGitProps();
    const onRetryRepository = vi.fn();
    const { rerender } = render(<WorkspaceGitView state={toViewState({ ...base, repository: null, history: null, target: null, selectedChangeId: null, diff: null, review: null, repositoryLoading: true })} />);
    expect(screen.getByRole('heading', { name: '正在加载 Git 状态' })).toBeInTheDocument();

    rerender(<WorkspaceGitView state={toViewState({ ...base, repository: null, history: null, target: null, selectedChangeId: null, diff: null, review: null, repositoryLoading: false, repositoryError: 'repository unavailable', onRetryRepository: onRetryRepository })} />);
    fireEvent.click(screen.getByRole('button', { name: '重试仓库状态' }));
    expect(onRetryRepository).toHaveBeenCalledOnce();

    const clean = createWorkspaceGitProps(posixWorkspace);
    rerender(<WorkspaceGitView state={toViewState(clean)} />);
    expect(screen.getAllByText('工作树干净').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('此检查分支没有待审查变更。')).toBeInTheDocument();

    const legacy = createWorkspaceGitProps(legacyWorkspace);
    rerender(<WorkspaceGitView state={toViewState(legacy)} />);
    expect(screen.getAllByText('未检测到仓库').length).toBeGreaterThanOrEqual(1);

    rerender(<WorkspaceGitView state={toViewState({ ...base, workspace: { ...defaultWorkspace, status: 'missing' } })} />);
    expect(screen.getByRole('heading', { name: '工作空间不可用' })).toBeInTheDocument();

    rerender(<WorkspaceGitView state={toViewState({ ...base, workspace: null })} />);
    expect(screen.getByRole('heading', { name: '未选择工作空间' })).toBeInTheDocument();
  });

  it('renders history and diff loading/error retries and supports unmarking a viewed file', () => {
    const base = createWorkspaceGitProps();
    const onRetryHistory = vi.fn();
    const onRetryDiff = vi.fn();
    const onToggleViewed = vi.fn();
    const { rerender } = render(<WorkspaceGitView state={toViewState({ ...base, onRetryHistory: onRetryHistory, onRetryDiff: onRetryDiff, onToggleViewed: onToggleViewed })} />);

    fireEvent.click(screen.getByRole('tab', { name: /^历史/ }));
    rerender(<WorkspaceGitView state={toViewState({ ...base, history: null, historyLoading: true, onRetryHistory: onRetryHistory, onRetryDiff: onRetryDiff, onToggleViewed: onToggleViewed })} />);
    expect(screen.getByText('正在加载提交历史')).toBeInTheDocument();

    rerender(<WorkspaceGitView state={toViewState({ ...base, history: null, historyLoading: false, historyError: 'history unavailable', onRetryHistory: onRetryHistory, onRetryDiff: onRetryDiff, onToggleViewed: onToggleViewed })} />);
    fireEvent.click(screen.getByRole('button', { name: '重试提交历史' }));
    expect(onRetryHistory).toHaveBeenCalledOnce();

    rerender(<WorkspaceGitView state={toViewState({ ...base, diff: null, diffLoading: true, onRetryHistory: onRetryHistory, onRetryDiff: onRetryDiff, onToggleViewed: onToggleViewed })} />);
    expect(screen.getByText(`正在加载 ${base.repository!.changes[0].path} 的差异`)).toBeInTheDocument();

    rerender(<WorkspaceGitView state={toViewState({ ...base, diff: null, diffLoading: false, diffError: 'diff unavailable', onRetryHistory: onRetryHistory, onRetryDiff: onRetryDiff, onToggleViewed: onToggleViewed })} />);
    fireEvent.click(screen.getByRole('button', { name: '重试文件差异' }));
    expect(onRetryDiff).toHaveBeenCalledOnce();

    const selectedChangeId = base.selectedChangeId!;
    rerender(<WorkspaceGitView state={toViewState({ ...base, review: {
        ...base.review!,
        viewedChangeIds: [selectedChangeId],
        viewedChanges: 1,
        revision: base.review!.revision + 1,
      }, onRetryHistory: onRetryHistory, onRetryDiff: onRetryDiff, onToggleViewed: onToggleViewed })} />);
    fireEvent.click(screen.getByRole('button', {
      name: `取消标记 ${base.repository!.changes[0].path} 为已查看`,
    }));
    expect(onToggleViewed).toHaveBeenCalledOnce();
  });

  it('navigates between hunks within a file and switches files on the boundary hint', () => {
    const base = createWorkspaceGitProps();
    const onSelectChange = vi.fn();
    const changes = base.repository!.changes;

    // Two separated edits in one file produce two hunks.
    const oldLines = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`);
    const newLines = [...oldLines];
    newLines[1] = 'L2 changed';
    newLines[12] = 'L13 changed';
    const twoHunkDiff: GitFileDiff = {
      ...base.diff!,
      changeId: changes[0].id,
      path: changes[0].path,
      additions: 2,
      deletions: 2,
      hunks: buildGitTextDiffHunks(oldLines.join('\n'), newLines.join('\n')),
    };

    render(<WorkspaceGitView state={toViewState({ ...base, diff: twoHunkDiff, onSelectChange: onSelectChange })} />);

    expect(screen.getByText(`1 / ${twoHunkDiff.hunks.length}`)).toBeInTheDocument();
    expect(screen.queryByText(`1 / ${changes.length}`)).not.toBeInTheDocument();

    const nextButton = screen.getByRole('button', { name: '下一个变更' });
    const prevButton = screen.getByRole('button', { name: '上一个变更' });

    // Within the file: next hops to the second hunk without switching files.
    fireEvent.click(nextButton);
    expect(onSelectChange).not.toHaveBeenCalled();
    expect(document.getElementById('git-hunk-1')).toBeInTheDocument();

    // Back to the first hunk.
    fireEvent.click(prevButton);
    expect(onSelectChange).not.toHaveBeenCalled();

    // At the first hunk, previous first hints, then switches to the previous
    // file (wrapping to the last change).
    fireEvent.click(prevButton);
    expect(screen.getByText('已是当前文件第一处变更')).toBeInTheDocument();
    expect(onSelectChange).not.toHaveBeenCalled();
    fireEvent.click(prevButton);
    expect(onSelectChange).toHaveBeenLastCalledWith(changes[changes.length - 1].id);
  });

  it('switches to the next file after the last-hunk hint and auto-marks the current file viewed', () => {
    const base = createWorkspaceGitProps();
    const onSelectChange = vi.fn();
    const onAutoMarkViewed = vi.fn();
    const changes = base.repository!.changes;

    // A single-hunk diff: at the file's only change, next first hints then
    // switches to the following file.
    const singleHunkDiff: GitFileDiff = {
      ...base.diff!,
      changeId: changes[0].id,
      path: changes[0].path,
      additions: 1,
      deletions: 1,
      hunks: buildGitTextDiffHunks('a\nb\nc\n', 'a\nB\nc\n'),
    };
    render(<WorkspaceGitView state={toViewState({ ...base, diff: singleHunkDiff, onSelectChange: onSelectChange, onAutoMarkViewed: onAutoMarkViewed })} />);

    const nextButton = screen.getByRole('button', { name: '下一个变更' });
    fireEvent.click(nextButton);
    expect(screen.getByText('已是当前文件最后一处变更')).toBeInTheDocument();
    expect(onSelectChange).not.toHaveBeenCalled();
    fireEvent.click(nextButton);
    expect(onAutoMarkViewed).toHaveBeenCalledOnce();
    expect(onSelectChange).toHaveBeenLastCalledWith(changes[1].id);
  });

  it('auto-marks the selected change viewed when the diff pane scrolls to the bottom', () => {
    const base = createWorkspaceGitProps();
    const onAutoMarkViewed = vi.fn();
    renderGitView({ onAutoMarkViewed });
    const pane = screen.getByTestId('git-diff-scroll-pane');
    Object.defineProperties(pane, {
      scrollHeight: { configurable: true, value: 600 },
      clientHeight: { configurable: true, value: 200 },
      scrollTop: { configurable: true, writable: true, value: 400 },
    });

    fireEvent.scroll(pane);

    expect(onAutoMarkViewed).toHaveBeenCalledOnce();
    expect(onAutoMarkViewed).toHaveBeenCalledWith(base.selectedChangeId);
  });

  it('keeps the hunk cursor where navigation put it when the scroll echo arrives', () => {
    // jsdom lacks scrollIntoView and layout; polyfill the former and mock the
    // latter so the navigation → scroll-echo → scrollspy interplay is real.
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    });
    try {
      const base = createWorkspaceGitProps();
      const changes = base.repository!.changes;
      const multiHunkDiff: GitFileDiff = {
        ...base.diff!,
        changeId: changes[0].id,
        path: changes[0].path,
        additions: 2,
        deletions: 2,
        hunks: buildGitTextDiffHunks(
          Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n'),
          Array.from({ length: 30 }, (_, i) => (i === 2 || i === 25 ? `LINE ${i}` : `line ${i}`)).join('\n'),
        ),
      };
      render(<WorkspaceGitView state={toViewState({ ...base, diff: multiHunkDiff })} />);
      const pane = screen.getByTestId('git-diff-scroll-pane');
      Object.defineProperties(pane, {
        scrollHeight: { configurable: true, value: 600 },
        clientHeight: { configurable: true, value: 200 },
        scrollTop: { configurable: true, writable: true, value: 0 },
      });
      // Layout: the pane viewport is 0..200, the first hunk sits at the top,
      // the second far below the 40% spy line — the spy would resolve hunk 0.
      pane.getBoundingClientRect = () => ({ top: 0, height: 200 } as DOMRect);
      const hunk0 = document.getElementById('git-hunk-0')!;
      const hunk1 = document.getElementById('git-hunk-1')!;
      hunk0.getBoundingClientRect = () => ({ top: 10, height: 40 } as DOMRect);
      hunk1.getBoundingClientRect = () => ({ top: 150, height: 40 } as DOMRect);

      expect(screen.getByText('1 / 2')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: '下一个变更' }));
      expect(screen.getByText('2 / 2')).toBeInTheDocument();
      expect(scrollIntoView).toHaveBeenCalled();
      // The navigation-driven scrollIntoView produces one scroll event; the
      // scrollspy must swallow it instead of recomputing the cursor from the
      // (still unmoved) layout and bouncing the counter back to 1 / 2.
      fireEvent.scroll(pane);
      expect(screen.getByText('2 / 2')).toBeInTheDocument();
      // A real user scroll afterwards re-syncs the cursor from the layout.
      fireEvent.scroll(pane);
      expect(screen.getByText('1 / 2')).toBeInTheDocument();
    } finally {
      delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it('marks a diff that fits the pane without scrolling as viewed on render', () => {
    const clientHeight = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200);
    const scrollHeight = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(200);
    try {
      const base = createWorkspaceGitProps();
      const onAutoMarkViewed = vi.fn();
      render(<WorkspaceGitView state={toViewState({ ...base, onAutoMarkViewed: onAutoMarkViewed })} />);
      expect(onAutoMarkViewed).toHaveBeenCalledWith(base.selectedChangeId);
    } finally {
      clientHeight.mockRestore();
      scrollHeight.mockRestore();
    }
  });

  it('retries the bottom auto-mark after a review error cleared the pending mark', () => {
    const base = createWorkspaceGitProps();
    const onAutoMarkViewed = vi.fn();
    const { rerender } = render(<WorkspaceGitView state={toViewState({ ...base, onAutoMarkViewed: onAutoMarkViewed })} />);
    const pane = screen.getByTestId('git-diff-scroll-pane');
    Object.defineProperties(pane, {
      scrollHeight: { configurable: true, value: 600 },
      clientHeight: { configurable: true, value: 200 },
      scrollTop: { configurable: true, writable: true, value: 400 },
    });
    fireEvent.scroll(pane);
    expect(onAutoMarkViewed).toHaveBeenCalledOnce();

    // A second scroll while the mark is pending stays a no-op...
    fireEvent.scroll(pane);
    expect(onAutoMarkViewed).toHaveBeenCalledOnce();

    // ...but after the mutation failed (review error), scrolling retries.
    rerender(<WorkspaceGitView state={toViewState({ ...base, onAutoMarkViewed: onAutoMarkViewed, reviewError: 'mark failed' })} />);
    fireEvent.scroll(pane);
    expect(onAutoMarkViewed).toHaveBeenCalledTimes(2);
  });

  it('discards a working-tree change and opens the file in the files view', () => {
    const base = createWorkspaceGitProps();
    const store = new MockGitRepositoryStore(new MockWorkspaceFileStore());
    const change = base.repository!.changes.find((candidate) => candidate.area === 'unstaged')!;
    const diff = store.diff(gitDiffInput(
      defaultWorkspace.path,
      base.repository!.inspectedBranch!,
      'working-tree',
      String(base.repository!.generation),
      change.id,
    ));
    const onDiscardChange = vi.fn();
    const onShowInFiles = vi.fn();
    render(<WorkspaceGitView state={toViewState({ ...base, selectedChangeId: change.id, diff: diff, capabilities: {
        scm: { source: 'tauri-git', access: 'read-write', persistence: 'filesystem' },
        review: { source: 'tauri-git', reviewState: 'memory', comments: 'deferred' },
      }, onDiscardChange: onDiscardChange, onShowInFiles: onShowInFiles })} />);

    fireEvent.click(screen.getByRole('button', { name: `放弃 ${change.path} 的更改` }));
    expect(onDiscardChange).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: `在文件树中展示 ${change.path}` }));
    expect(onShowInFiles).toHaveBeenCalledWith(change.path);
  });

  it('hides the discard button for read-only backends', () => {
    const base = createWorkspaceGitProps();
    render(<WorkspaceGitView state={toViewState(base)} />);
    expect(screen.queryByRole('button', { name: /^放弃 .+ 的更改$/ })).toBeNull();
  });

  it('hides the discard button for staged changes because discard only supports worktree edits', () => {
    const base = createWorkspaceGitProps();
    const staged = base.repository!.changes.find((change) => change.area === 'staged')!;
    renderGitView({
      capabilities: {
        scm: { source: 'tauri-git', access: 'read-write', persistence: 'filesystem' },
        review: { source: 'tauri-git', reviewState: 'memory', comments: 'deferred' },
      },
      selectedChangeId: staged.id,
    });

    expect(screen.queryByRole('button', { name: `放弃 ${staged.path} 的更改` })).not.toBeInTheDocument();
  });

  it('disables the navigation arrows when the target has at most one change', () => {
    const base = createWorkspaceGitProps();
    render(<WorkspaceGitView state={toViewState({ ...base, repository: { ...base.repository!, changes: base.repository!.changes.slice(0, 1) } })} />);

    expect(screen.getByRole('button', { name: '下一个变更' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '上一个变更' })).toBeDisabled();
  });

  it('bounds a long Windows path inside local navigation and diff panes', () => {
    const props = createWorkspaceGitProps(windowsWorkspace);
    render(<WorkspaceGitView state={toViewState(props)} />);
    const longPath = props.repository!.changes[0].path;

    expect(screen.getAllByText(longPath).some((element) => element.classList.contains('break-all'))).toBe(true);
    expect(screen.getByTestId('git-navigation-scroll-pane')).toHaveClass('overflow-auto');
    expect(screen.getByTestId('git-diff-scroll-pane')).toHaveClass('overflow-auto');
    expect(within(screen.getByRole('region', { name: 'Git 差异详情' })).getByText(longPath)).toHaveClass('break-all');
  });
});
