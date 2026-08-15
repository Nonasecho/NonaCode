import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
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
} from '../../domain/workspaceGit';
import { MockGitRepositoryStore } from '../../mocks/MockGitRepositoryStore';
import { MockWorkspaceFileStore } from '../../mocks/MockWorkspaceFileStore';
import { WorkspaceGitView } from './WorkspaceGitView';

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

function createWorkspaceGitProps(
  workspace: Workspace = defaultWorkspace,
): ComponentProps<typeof WorkspaceGitView> {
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
    onRetryRepository: vi.fn(),
    onRetryHistory: vi.fn(),
    onRetryDiff: vi.fn(),
    onSelectBranch: vi.fn(),
    onSelectWorkingTree: vi.fn(),
    onSelectCommit: vi.fn(),
    onSelectChange: vi.fn(),
    onToggleViewed: vi.fn(),
    onDiscardChange: vi.fn(),
    discardPending: false,
    onShowInFiles: vi.fn(),
  };
}

function renderGitView(
  overrides: Partial<ComponentProps<typeof WorkspaceGitView>> = {},
  workspace: Workspace = defaultWorkspace,
) {
  const props = { ...createWorkspaceGitProps(workspace), ...overrides };
  return { props, ...render(<WorkspaceGitView {...props} />) };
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
    expect(screen.getByLabelText('审查进度')).toHaveTextContent('已查看 0 / 7');
    fireEvent.click(screen.getByRole('button', { name: `标记 ${props.repository!.changes[0].path} 为已查看` }));
    expect(onToggleViewed).toHaveBeenCalledOnce();
  });

  it('switches to history, selects commits, and exposes commit file changes', () => {
    const onSelectCommit = vi.fn();
    const base = createWorkspaceGitProps();
    const { rerender } = render(
      <WorkspaceGitView {...base} onSelectCommit={onSelectCommit} />,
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
    rerender(<WorkspaceGitView
      {...base}
      target={target}
      selectedChangeId={selectedChangeId}
      diff={diff}
      review={review}
      onSelectCommit={onSelectCommit}
    />);

    expect(screen.getByRole('button', {
      name: `查看提交 ${commit.shortHash} ${commit.subject}`,
    })).toHaveAttribute('aria-pressed', 'true');
    // The selected commit's file list expands inline, right beneath its row.
    expect(screen.getByRole('region', { name: '提交变更' })).toBeInTheDocument();
    const areaLabel = gitChangeAreaPresentation('commit').label;
    for (const change of commit.changes) {
      const status = gitChangePresentation(change.status);
      const changeButton = screen.getByRole('button', {
        name: `查看 ${areaLabel} ${status.label} ${change.path}`,
      });
      expect(changeButton).toBeInTheDocument();
    }
    expect(screen.getAllByText(commit.shortHash).length).toBeGreaterThanOrEqual(2);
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
    render(<WorkspaceGitView
      {...base}
      target={target}
      selectedChangeId={selectedChange.id}
      diff={diff}
      onSelectChange={onSelectChange}
    />);
    fireEvent.click(screen.getByRole('tab', { name: /^历史/ }));

    const areaLabel = gitChangeAreaPresentation('commit').label;
    const status = gitChangePresentation(selectedChange.status);
    const fileButton = screen.getByRole('button', {
      name: `查看 ${areaLabel} ${status.label} ${selectedChange.path}`,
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
    render(<WorkspaceGitView
      {...base}
      target={target}
      selectedChangeId={selectedChange.id}
      onSelectCommit={onSelectCommit}
    />);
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
    const { rerender } = render(<WorkspaceGitView
      {...base}
      repository={repository}
      target={target}
      selectedChangeId={renamed.id}
      diff={store.diff(gitDiffInput(defaultWorkspace.path, branchName, target.kind, target.id, renamed.id))}
    />);

    expect(screen.getAllByText(`from ${renamed.oldPath!}`).some(
      (element) => element.classList.contains('break-all'),
    )).toBe(true);
    expect(screen.getByRole('heading', { name: '二进制差异不可按文本渲染' })).toBeInTheDocument();

    rerender(<WorkspaceGitView
      {...base}
      repository={repository}
      target={target}
      selectedChangeId={deleted.id}
      diff={store.diff(gitDiffInput(defaultWorkspace.path, branchName, target.kind, target.id, deleted.id))}
    />);
    expect(screen.getByText('D · 删除')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: `统一差异 ${deleted.path}` })).toBeInTheDocument();

    rerender(<WorkspaceGitView
      {...base}
      repository={repository}
      target={target}
      selectedChangeId={conflicted.id}
      diff={store.diff(gitDiffInput(defaultWorkspace.path, branchName, target.kind, target.id, conflicted.id))}
    />);
    expect(screen.getByText(/不提供冲突解决或写回操作/)).toBeInTheDocument();
  });

  it('distinguishes loading, repository error, clean, no-repository, and unavailable states', () => {
    const base = createWorkspaceGitProps();
    const onRetryRepository = vi.fn();
    const { rerender } = render(<WorkspaceGitView
      {...base}
      repository={null}
      history={null}
      target={null}
      selectedChangeId={null}
      diff={null}
      review={null}
      repositoryLoading
    />);
    expect(screen.getByRole('heading', { name: '正在加载 Mock Git 状态' })).toBeInTheDocument();

    rerender(<WorkspaceGitView
      {...base}
      repository={null}
      history={null}
      target={null}
      selectedChangeId={null}
      diff={null}
      review={null}
      repositoryLoading={false}
      repositoryError="repository unavailable"
      onRetryRepository={onRetryRepository}
    />);
    fireEvent.click(screen.getByRole('button', { name: '重试仓库状态' }));
    expect(onRetryRepository).toHaveBeenCalledOnce();

    const clean = createWorkspaceGitProps(posixWorkspace);
    rerender(<WorkspaceGitView {...clean} />);
    expect(screen.getAllByText('工作树干净').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('此检查分支没有待审查变更。')).toBeInTheDocument();

    const legacy = createWorkspaceGitProps(legacyWorkspace);
    rerender(<WorkspaceGitView {...legacy} />);
    expect(screen.getAllByText('未检测到仓库').length).toBeGreaterThanOrEqual(1);

    rerender(<WorkspaceGitView {...base} workspace={{ ...defaultWorkspace, status: 'missing' }} />);
    expect(screen.getByRole('heading', { name: '工作空间不可用' })).toBeInTheDocument();

    rerender(<WorkspaceGitView {...base} workspace={null} />);
    expect(screen.getByRole('heading', { name: '未选择工作空间' })).toBeInTheDocument();
  });

  it('renders history and diff loading/error retries and supports unmarking a viewed file', () => {
    const base = createWorkspaceGitProps();
    const onRetryHistory = vi.fn();
    const onRetryDiff = vi.fn();
    const onToggleViewed = vi.fn();
    const { rerender } = render(<WorkspaceGitView
      {...base}
      onRetryHistory={onRetryHistory}
      onRetryDiff={onRetryDiff}
      onToggleViewed={onToggleViewed}
    />);

    fireEvent.click(screen.getByRole('tab', { name: /^历史/ }));
    rerender(<WorkspaceGitView
      {...base}
      history={null}
      historyLoading
      onRetryHistory={onRetryHistory}
      onRetryDiff={onRetryDiff}
      onToggleViewed={onToggleViewed}
    />);
    expect(screen.getByText('正在加载提交历史')).toBeInTheDocument();

    rerender(<WorkspaceGitView
      {...base}
      history={null}
      historyLoading={false}
      historyError="history unavailable"
      onRetryHistory={onRetryHistory}
      onRetryDiff={onRetryDiff}
      onToggleViewed={onToggleViewed}
    />);
    fireEvent.click(screen.getByRole('button', { name: '重试提交历史' }));
    expect(onRetryHistory).toHaveBeenCalledOnce();

    rerender(<WorkspaceGitView
      {...base}
      diff={null}
      diffLoading
      onRetryHistory={onRetryHistory}
      onRetryDiff={onRetryDiff}
      onToggleViewed={onToggleViewed}
    />);
    expect(screen.getByText(`正在加载 ${base.repository!.changes[0].path} 的差异`)).toBeInTheDocument();

    rerender(<WorkspaceGitView
      {...base}
      diff={null}
      diffLoading={false}
      diffError="diff unavailable"
      onRetryHistory={onRetryHistory}
      onRetryDiff={onRetryDiff}
      onToggleViewed={onToggleViewed}
    />);
    fireEvent.click(screen.getByRole('button', { name: '重试文件差异' }));
    expect(onRetryDiff).toHaveBeenCalledOnce();

    const selectedChangeId = base.selectedChangeId!;
    rerender(<WorkspaceGitView
      {...base}
      review={{
        ...base.review!,
        viewedChangeIds: [selectedChangeId],
        viewedChanges: 1,
        revision: base.review!.revision + 1,
      }}
      onRetryHistory={onRetryHistory}
      onRetryDiff={onRetryDiff}
      onToggleViewed={onToggleViewed}
    />);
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

    render(<WorkspaceGitView {...base} diff={twoHunkDiff} onSelectChange={onSelectChange} />);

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

  it('switches to the next file after the last-hunk hint', () => {
    const base = createWorkspaceGitProps();
    const onSelectChange = vi.fn();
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
    render(<WorkspaceGitView {...base} diff={singleHunkDiff} onSelectChange={onSelectChange} />);

    const nextButton = screen.getByRole('button', { name: '下一个变更' });
    fireEvent.click(nextButton);
    expect(screen.getByText('已是当前文件最后一处变更')).toBeInTheDocument();
    expect(onSelectChange).not.toHaveBeenCalled();
    fireEvent.click(nextButton);
    expect(onSelectChange).toHaveBeenLastCalledWith(changes[1].id);
  });

  it('discards a working-tree change and opens the file in the files view', () => {
    const base = createWorkspaceGitProps();
    const onDiscardChange = vi.fn();
    const onShowInFiles = vi.fn();
    render(<WorkspaceGitView
      {...base}
      capabilities={{
        scm: { source: 'tauri-git', access: 'read-write', persistence: 'filesystem' },
        review: { source: 'tauri-git', reviewState: 'memory', comments: 'deferred' },
      }}
      onDiscardChange={onDiscardChange}
      onShowInFiles={onShowInFiles}
    />);

    const change = base.repository!.changes[0];
    fireEvent.click(screen.getByRole('button', { name: `放弃 ${change.path} 的更改` }));
    expect(onDiscardChange).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: `在文件树中展示 ${change.path}` }));
    expect(onShowInFiles).toHaveBeenCalledWith(change.path);
  });

  it('hides the discard button for read-only backends', () => {
    const base = createWorkspaceGitProps();
    render(<WorkspaceGitView {...base} />);
    expect(screen.queryByRole('button', { name: /^放弃 .+ 的更改$/ })).toBeNull();
  });

  it('disables the navigation arrows when the target has at most one change', () => {
    const base = createWorkspaceGitProps();
    render(<WorkspaceGitView
      {...base}
      repository={{ ...base.repository!, changes: base.repository!.changes.slice(0, 1) }}
    />);

    expect(screen.getByRole('button', { name: '下一个变更' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '上一个变更' })).toBeDisabled();
  });

  it('bounds a long Windows path inside local navigation and diff panes', () => {
    const props = createWorkspaceGitProps(windowsWorkspace);
    render(<WorkspaceGitView {...props} />);
    const longPath = props.repository!.changes[0].path;

    expect(screen.getAllByText(longPath).some((element) => element.classList.contains('break-all'))).toBe(true);
    expect(screen.getByTestId('git-navigation-scroll-pane')).toHaveClass('overflow-auto');
    expect(screen.getByTestId('git-diff-scroll-pane')).toHaveClass('overflow-auto');
    expect(within(screen.getByRole('region', { name: 'Git 差异详情' })).getByText(longPath)).toHaveClass('break-all');
  });
});
