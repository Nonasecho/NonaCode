import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Workspace } from '../../domain/workspace';
import {
  gitDiffInput,
  gitHistoryInput,
  gitReviewScopeInput,
  scmScopeInput,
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
    expect(screen.getByText(`提交文件 · ${commit.changes.length}`)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '提交变更' })).toBeInTheDocument();
    expect(screen.getAllByText(commit.shortHash).length).toBeGreaterThanOrEqual(2);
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
