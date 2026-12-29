import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { AppShell } from './AppShell';
import { createAppServices } from './createAppServices';
import { MockWorkspaceFileStore } from '../mocks/MockWorkspaceFileStore';
import { MockGitRepositoryStore } from '../mocks/MockGitRepositoryStore';
import { gitDiffInput, scmScopeInput, type GitFileDiff, type ScmWorkspaceSnapshot } from '../domain/workspaceGit';
import { installAppShellTestEnvironment, renderAppShell, renderAppShellWithServices } from '../test/appShellTestHarness';

const appShellMermaidMocks = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({
  default: appShellMermaidMocks,
}));

describe('AppShell · Git', () => {
  installAppShellTestEnvironment(appShellMermaidMocks);

  it('opens Git in the Right Inspector, switches Unified and Split diff views, and preserves a Files draft', async () => {
    renderAppShell();

    fireEvent.click(screen.getByRole('button', { name: 'Git' }));
    expect(await screen.findByRole('heading', { name: 'Git 审查' })).toBeInTheDocument();
    expect(await screen.findByLabelText('检查分支')).toHaveValue('feature/workspace-review');
    expect(document.querySelector('textarea')).toBeTruthy();

    expect(await screen.findByRole('table', { name: /统一差异 .*README\.md/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    expect(await screen.findByRole('table', { name: /双栏差异 .*README\.md/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Unified' }));
    expect(await screen.findByRole('table', { name: /统一差异 .*README\.md/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    await screen.findByRole('tree', { name: 'Mock Project 文件树' });
    fireEvent.click(screen.getByRole('button', { name: '选择 README.md' }));
    expect(await screen.findByRole('heading', { name: 'NonaCode Mock Workspace' })).toBeInTheDocument();
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    fireEvent.change(await screen.findByRole('textbox', { name: '编辑 README.md' }, { timeout: 3_000 }), {
      target: { value: '# Draft survives Git navigation' },
    });

    fireEvent.click(screen.getByLabelText('收起左侧栏'));
    fireEvent.click(screen.getByRole('button', { name: 'Git' }));
    expect(await screen.findByRole('heading', { name: 'Git 审查' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    expect(await screen.findByRole('heading', { name: 'Draft survives Git navigation' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '隐藏右侧栏' }));
    expect(await screen.findByRole('textbox', { name: '消息内容' })).toBeInTheDocument();
  });

  it('excludes an unsaved Files draft from Git diff and includes it after explicit save and refresh', async () => {
    renderAppShell();
    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    await screen.findByRole('tree', { name: 'Mock Project 文件树' });

    const createFile = screen.getByRole('button', { name: '新建文件' });
    await waitFor(() => expect(createFile).toBeEnabled());
    fireEvent.click(createFile);
    const createForm = await screen.findByRole('form', { name: '新建文件' });
    fireEvent.change(within(createForm).getByLabelText('名称'), { target: { value: 'review-visible.md' } });
    fireEvent.submit(createForm);
    expect(await screen.findByRole('button', { name: '选择 review-visible.md' })).toBeInTheDocument();
    const reviewVisibleEdit = await screen.findByRole('button', { name: '编辑' });
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(reviewVisibleEdit);
    fireEvent.change(await screen.findByRole('textbox', { name: '编辑 review-visible.md' }), {
      target: { value: '# Saved review content' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Git' }));
    const runtimeChange = await screen.findByRole('button', {
      name: /查看 未跟踪 未跟踪 .*review-visible\.md/,
    });
    fireEvent.click(runtimeChange);
    const diffDetails = screen.getByRole('region', { name: 'Git 差异详情' });
    expect(await within(diffDetails).findByRole('heading', { name: '没有文本行差异' })).toBeInTheDocument();
    expect(within(diffDetails).queryByText('# Saved review content')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '文件' }));
    expect(await screen.findByRole('heading', { name: 'Saved review content' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '保存文件' }));
    await waitFor(() => expect(screen.getByText('已保存')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Git' }));
    fireEvent.click(await screen.findByRole('button', {
      name: /查看 未跟踪 未跟踪 .*review-visible\.md/,
    }));
    expect(await screen.findByRole('table', {
      name: /统一差异 .*review-visible\.md/,
    })).toHaveTextContent('# Saved review content');
  });

  it('switches inspection branches, reviews commit files, and isolates viewed progress by target', async () => {
    const { services } = renderAppShellWithServices();
    const setViewed = vi.spyOn(services.gitReview, 'setViewed');
    fireEvent.click(screen.getByRole('button', { name: 'Git' }));
    const branch = await screen.findByLabelText('检查分支');
    await screen.findByRole('table', { name: /统一差异 .*README\.md/ });

    fireEvent.click(screen.getByRole('tab', { name: /^历史/ }));
    // The newest commit is auto-selected and its file list auto-expanded, so
    // its change buttons are rendered without an extra click.
    await screen.findAllByRole('button', { name: /查看提交/ });
    const commitChange = (await screen.findAllByRole('button', { name: /查看 提交/ }))[0];
    fireEvent.click(commitChange);
    const markViewed = await screen.findByRole('button', { name: /标记 .* 为已查看/ });
    await waitFor(() => expect(markViewed).toBeEnabled());
    fireEvent.click(markViewed);
    await waitFor(() => expect(setViewed).toHaveBeenCalledOnce());
    expect((await setViewed.mock.results[0].value).viewedChanges).toBe(1);
    await waitFor(() => expect(screen.getByLabelText('审查进度')).toHaveTextContent('已查看 1 /'));

    fireEvent.change(branch, { target: { value: 'main' } });
    await waitFor(() => expect(screen.getByLabelText('检查分支')).toHaveValue('main'));
    expect(await screen.findByText(/分支选择仅切换审查上下文/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('审查进度')).toHaveTextContent('已查看 0 /'));
  });

  it('enriches history commits from the review and survives a light history refresh', async () => {
    // Backend parity: history commits arrive WITHOUT change lists; the
    // selected commit's files come from the review projection, and a refresh
    // (which reloads the light history) must not clobber them.
    renderAppShell();
    fireEvent.click(screen.getByRole('button', { name: 'Git' }));
    await screen.findByLabelText('检查分支');
    fireEvent.click(await screen.findByRole('tab', { name: /^历史/ }));

    await screen.findAllByRole('button', { name: /查看提交/ });
    expect((await screen.findAllByRole('button', { name: /查看 提交/ })).length).toBeGreaterThan(0);
    await waitFor(() => {
      expect(screen.queryByText('此提交没有修改文件')).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.queryByText('没有可显示的文件差异')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '刷新 Git 状态' }));
    await screen.findByText('已刷新');
    expect(screen.queryByText('此提交没有修改文件')).not.toBeInTheDocument();
    expect(screen.queryByText('没有可显示的文件差异')).not.toBeInTheDocument();
    expect((await screen.findAllByRole('button', { name: /查看 提交/ })).length).toBeGreaterThan(0);
  });

  it('keeps the newest selected Git change when an older diff resolves late', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const fixtureStore = new MockGitRepositoryStore(new MockWorkspaceFileStore());
    const repository = fixtureStore.load(scmScopeInput('/mock/workspace'));
    const firstChange = repository.changes[0];
    const binaryChange = repository.changes.find((change) => change.binary && change.area === 'untracked')!;
    const originalDiff = services.gitReview.diff.bind(services.gitReview);
    let resolveFirst!: (diff: GitFileDiff) => void;
    let holdFirst = true;
    services.gitReview.diff = vi.fn((input) => {
      if (holdFirst && input.changeId === firstChange.id) {
        holdFirst = false;
        return new Promise<GitFileDiff>((resolve) => { resolveFirst = resolve; });
      }
      return originalDiff(input);
    });
    render(<AppShell services={services} />);

    fireEvent.click(screen.getByRole('button', { name: 'Git' }));
    const binaryButton = await screen.findByRole('button', {
      name: /查看 未跟踪 未跟踪 .*snapshot\.bin/,
    });
    fireEvent.click(binaryButton);
    expect(await screen.findByRole('heading', { name: '二进制差异不可按文本渲染' })).toBeInTheDocument();

    await act(async () => {
      resolveFirst(fixtureStore.diff(gitDiffInput(
        '/mock/workspace',
        repository.inspectedBranch!,
        'working-tree',
        String(repository.generation),
        firstChange.id,
      )));
      await Promise.resolve();
    });
    expect(screen.getByRole('heading', { name: '二进制差异不可按文本渲染' })).toBeInTheDocument();
    // Repository-relative paths appear in both the file-list button (basename)
    // and the diff pane header.
    expect(screen.getAllByText(binaryChange.path).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByRole('table', { name: /统一差异 .*README\.md/ })).not.toBeInTheDocument();
  });

  it('reloads Git per workspace and ignores a late repository from the previous workspace', async () => {
    const services = createAppServices({
      dataSource: 'mock',
      features: { health: 'mock', workspace: 'mock', pipeline: 'mock', conversationCatalog: 'mock', chatTranscript: 'mock' as const, historySearch: 'mock', providerModelSettings: 'mock', agentCatalog: 'mock', delegation: 'mock', skillLibrary: 'mock', memoryBrowser: 'mock', memoryMutation: 'mock', memoryOrganizer: 'mock' as const, cronTasks: 'mock' as const, cronRuns: 'mock' as const, fileTree: 'mock' as const, workspaceDocument: 'mock' as const, scm: 'mock' as const, chatComposer: 'mock' as const, chatTurnQueue: 'mock' as const, chatStreaming: 'mock' as const, chatContext: 'mock' as const, stageWorkflow: 'mock' as const, executionPolicy: 'mock' as const, messageBus: 'mock' as const, mcpHub: 'mock' as const, mcpServer: 'mock' as const, clawHub: 'mock' as const, terminal: 'mock' as const, backgroundJobs: 'mock' as const, tunnel: 'mock' as const, todo: 'mock' as const, appSettings: 'mock' as const, appUpdates: 'mock' as const, systemToolSettings: 'mock' as const, hooks: 'mock' as const},
      platform: 'mock',
    });
    const fixtureStore = new MockGitRepositoryStore(new MockWorkspaceFileStore());
    const defaultRepository = fixtureStore.load(scmScopeInput('/mock/workspace'));
    const posixRepository = fixtureStore.load(scmScopeInput('/home/user/projects/posix-project'));
    let resolveDefault!: (snapshot: ScmWorkspaceSnapshot) => void;
    services.scm.load = vi.fn(({ workspacePath }) => {
      if (workspacePath === '/mock/workspace') {
        return new Promise<ScmWorkspaceSnapshot>((resolve) => { resolveDefault = resolve; });
      }
      return Promise.resolve(posixRepository);
    });
    render(<AppShell services={services} />);

    fireEvent.click(screen.getByRole('button', { name: 'Git' }));
    await waitFor(() => expect(services.scm.load).toHaveBeenCalledWith({
      workspacePath: '/mock/workspace',
      branchName: null,
    }));
    fireEvent.click(screen.getByRole('button', {
      name: /posix-project.*\/home\/user\/projects\/posix-project/,
    }));

    expect(await screen.findByLabelText('检查分支')).toHaveValue('main');
    expect(screen.getAllByText('工作树干净').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('/home/user/projects/posix-project').length).toBeGreaterThanOrEqual(1);
    await act(async () => {
      resolveDefault(defaultRepository);
      await Promise.resolve();
    });
    expect(screen.getByLabelText('检查分支')).toHaveValue('main');
    expect(screen.getAllByText('/home/user/projects/posix-project').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole('region', { name: '已暂存变更' })).not.toBeInTheDocument();
  });
});
